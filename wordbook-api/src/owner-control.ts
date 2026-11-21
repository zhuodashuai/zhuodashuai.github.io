import { AI_DAILY_REQUEST_LIMIT, OWNER_USER_ID, readConfig, requireOwnerSecrets, REMEMBER_SESSION_TTL_SECONDS, SESSION_TTL_SECONDS, type AppConfig } from "./config";
import {
  readRemoteWordbook,
  refreshOAuthToken,
  revokeOAuthToken,
  verifyOwnerAndRepository,
  writeRemoteWordbook,
  type GitHubIdentity,
  type RemoteWordbook
} from "./github";
import { PublishRequestSchema, PublicSnapshotSchema, SynonymScanSchema, normalizeEnglish, validateSnapshot, type PublicEntry, type PublicSnapshot, type PublishRequest } from "./schema";
import { DictionaryCollectionRequestSchema, findCollectedEntry, resolveDictionaryCollection } from "./dictionary-collection";
import { appendScopedPublicSense, hasScopedPublicSense, resolveScopedDictionarySelection, type ResolvedDictionarySense } from "./dictionary-selection";
import { readPublicSnapshotRecord, writePublicSnapshotRecord } from "./public-snapshot-cache";
import { recognizeSynonyms } from "./synonym-recognizer";
import { SYNONYM_FEATURE_ENABLED, candidateSynonymFingerprint, entrySynonymFingerprint, isSynonymLexicalEntry, pendingSynonymScan } from "../../vocab/js/synonym-evidence.js";
import {
  ApiError,
  decryptSecret,
  encryptSecret,
  jsonResponse,
  randomToken,
  readJsonBody,
  sha256Hex
} from "./security";
import { applyPublishMutation } from "./wordbook";

interface OAuthTransaction {
  verifier: string;
  expiresAt: number;
  createdAt: number;
  remember?: boolean;
  returnToLibrary?: boolean;
}

interface OwnerSession {
  githubTokenCipher: string;
  githubTokenExpiresAt: number;
  githubRefreshTokenCipher?: string;
  githubRefreshExpiresAt?: number;
  githubVerifiedAt?: number;
  login: string;
  userId: number;
  avatarUrl: string;
  installationId: number;
  repositoryId: number;
  csrfHashes: string[];
  createdAt: number;
  absoluteExpiresAt: number;
  lastSeenAt: number;
  encryptionKeyVersion: 1;
}

interface RateRecord {
  count: number;
  resetAt: number;
}

interface MutationRecord {
  semanticHash: string;
  status: "pending" | "committed";
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
}

interface SynonymBatchRecord {
  matches: NonNullable<PublicEntry["synonymScan"]>["matches"];
  expiresAt: number;
}

const MUTATION_TTL_MS = 90 * 24 * 60 * 60 * 1000;
const STORAGE_DELETE_BATCH_SIZE = 128;

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function bodyRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ApiError(400, "invalid_internal_request", "Internal request body is invalid");
  }
  return value as Record<string, unknown>;
}

function internalString(body: Record<string, unknown>, key: string, minimum = 1, maximum = 5000): string {
  const value = body[key];
  if (typeof value !== "string" || value.length < minimum || value.length > maximum) {
    throw new ApiError(400, "invalid_internal_request", `Invalid ${key}`);
  }
  return value;
}

export class OwnerControl implements DurableObject {
  private readonly config: AppConfig;
  private publishTail: Promise<void> = Promise.resolve();
  private readonly sessionTails = new Map<string, Promise<void>>();
  // Public data only. Eviction simply restores the full verified read path.
  // It is never served without a fresh, matching GitHub Contents SHA.
  private lastRemote: RemoteWordbook | null = null;

  /** Refresh rotation, CSRF issuance and logout share one per-session queue. */
  private async withSessionLock<T>(hash: string, work: () => Promise<T>): Promise<T> {
    const previous = this.sessionTails.get(hash) || Promise.resolve();
    let unlock!: () => void;
    const tail = new Promise<void>((resolve) => { unlock = resolve; });
    this.sessionTails.set(hash, tail);
    await previous;
    try { return await work(); }
    finally { unlock(); if (this.sessionTails.get(hash) === tail) this.sessionTails.delete(hash); }
  }

  constructor(private readonly ctx: DurableObjectState, private readonly env: Env) {
    this.config = readConfig(env);
  }

  private async cleanupExpired(now = Date.now()): Promise<void> {
    const [oauth, sessions, rates, mutations, synonymBatches] = await Promise.all([
      this.ctx.storage.list<OAuthTransaction>({ prefix: "oauth:", limit: 100 }),
      this.ctx.storage.list<OwnerSession>({ prefix: "session:", limit: 100 }),
      this.ctx.storage.list<RateRecord>({ prefix: "rate:", limit: 100 }),
      this.ctx.storage.list<MutationRecord>({ prefix: "mutation:", limit: 100 }),
      this.ctx.storage.list<SynonymBatchRecord>({ prefix: "synonym-batch:", limit: 100 })
    ]);
    const expired: string[] = [];
    for (const [key, value] of oauth) if (value.expiresAt <= now) expired.push(key);
    for (const [key] of sessions) await this.withSessionLock(key.slice("session:".length), async () => {
      const value = await this.ctx.storage.get<OwnerSession>(key);
      const currentTime = Date.now();
      if (value && (value.absoluteExpiresAt <= currentTime
        || (value.githubTokenExpiresAt <= currentTime && !(value.githubRefreshTokenCipher && (value.githubRefreshExpiresAt || 0) > currentTime)))) {
        await this.ctx.storage.delete(key);
      }
    });
    for (const [key, value] of rates) if (value.resetAt <= now) expired.push(key);
    for (const [key, value] of mutations) if (value.expiresAt <= now) expired.push(key);
    for (const [key, value] of synonymBatches) if (value.expiresAt <= now) expired.push(key);
    for (let index = 0; index < expired.length; index += STORAGE_DELETE_BATCH_SIZE) {
      await this.ctx.storage.delete(expired.slice(index, index + STORAGE_DELETE_BATCH_SIZE));
    }
  }

  private async loadSession(sessionHash: string, csrfToken = "", issueCsrf?: string): Promise<OwnerSession> {
    return this.withSessionLock(sessionHash, () => this.loadSessionLocked(sessionHash, csrfToken, issueCsrf));
  }

  private async loadSessionLocked(sessionHash: string, csrfToken = "", issueCsrf?: string): Promise<OwnerSession> {
    const key = `session:${sessionHash}`;
    const session = await this.ctx.storage.get<OwnerSession>(key);
    const now = Date.now();
    if (!session || session.absoluteExpiresAt <= now || session.userId !== OWNER_USER_ID || session.login !== "zhuodashuai"
      || session.repositoryId !== Number(this.config.GITHUB_REPOSITORY_ID)) {
      if (session) await this.ctx.storage.delete(key);
      throw new ApiError(401, "authentication_required", "请先以卓本人身份登录。");
    }
    if (csrfToken) {
      const hash = await sha256Hex(csrfToken);
      if (!session.csrfHashes.includes(hash)) {
        throw new ApiError(403, "csrf_failed", "页面验证已失效，请刷新后重试。");
      }
    }
    const canRefresh = Boolean(session.githubRefreshTokenCipher && (session.githubRefreshExpiresAt || 0) > now);
    if (session.githubTokenExpiresAt <= now && !canRefresh) {
      await this.ctx.storage.delete(key);
      throw new ApiError(401, "authentication_required", "GitHub 登录已失效，请重新登录。");
    }
    const secrets = requireOwnerSecrets(this.config);
    let refreshed = false;
    try {
      if (canRefresh && session.githubTokenExpiresAt <= now + 60_000) {
        const token = await refreshOAuthToken(secrets.GITHUB_APP_CLIENT_ID, secrets.GITHUB_APP_CLIENT_SECRET,
          await decryptSecret(session.githubRefreshTokenCipher!, secrets.SESSION_SECRET));
        session.githubTokenCipher = await encryptSecret(token.accessToken, secrets.SESSION_SECRET);
        session.githubTokenExpiresAt = token.expiresAt;
        session.githubRefreshTokenCipher = await encryptSecret(token.refreshToken!, secrets.SESSION_SECRET);
        session.githubRefreshExpiresAt = token.refreshExpiresAt;
        session.absoluteExpiresAt = Math.min(session.absoluteExpiresAt, token.refreshExpiresAt!);
        session.githubVerifiedAt = 0;
        if (session.absoluteExpiresAt <= Date.now()) throw new ApiError(401, "authentication_required", "GitHub 登录已到期，请重新登录。");
        // Save the rotated pair before further network I/O: the old refresh
        // token is now consumed even if identity verification is unavailable.
        await this.ctx.storage.put(key, session);
        refreshed = true;
      }
      if (session.githubRefreshTokenCipher && (refreshed || !session.githubVerifiedAt || session.githubVerifiedAt <= now - 15 * 60_000)) {
        const identity = await verifyOwnerAndRepository(await this.tokenForSession(session), this.config);
        session.installationId = identity.installationId;
        session.avatarUrl = identity.avatarUrl;
        session.githubVerifiedAt = Date.now();
      }
      if (session.absoluteExpiresAt <= Date.now()) throw new ApiError(401, "authentication_required", "GitHub 登录已到期，请重新登录。");
    } catch (error) {
      if (error instanceof ApiError && [401, 403, 404].includes(error.status)) {
        await this.ctx.storage.delete(key);
        await revokeOAuthToken(secrets.GITHUB_APP_CLIENT_ID, secrets.GITHUB_APP_CLIENT_SECRET, await this.tokenForSession(session));
        throw new ApiError(401, "authentication_required", "GitHub 登录或仓库授权已失效，请重新登录。");
      }
      throw new ApiError(503, "oauth_refresh_unavailable", "暂时无法确认 GitHub 登录，请稍后重新确认。");
    }
    if (issueCsrf) session.csrfHashes = [...session.csrfHashes.slice(-4), await sha256Hex(issueCsrf)];
    session.lastSeenAt = now;
    await this.ctx.storage.put(key, session);
    return session;
  }

  private async tokenForSession(session: OwnerSession): Promise<string> {
    const { SESSION_SECRET } = requireOwnerSecrets(this.config);
    return decryptSecret(session.githubTokenCipher, SESSION_SECRET);
  }

  private async createOAuth(body: Record<string, unknown>): Promise<Response> {
    const stateHash = internalString(body, "stateHash", 64, 64);
    const verifier = internalString(body, "verifier", 43, 128);
    const expiresAt = Number(body.expiresAt);
    if (body.remember !== undefined && typeof body.remember !== "boolean") throw new ApiError(400, "invalid_internal_request", "Invalid remember choice");
    if (body.returnToLibrary !== undefined && typeof body.returnToLibrary !== "boolean") throw new ApiError(400, "invalid_internal_request", "Invalid library return choice");
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now() || expiresAt > Date.now() + 15 * 60 * 1000) {
      throw new ApiError(400, "invalid_internal_request", "Invalid OAuth expiry");
    }
    await this.cleanupExpired();
    await this.ctx.storage.put<OAuthTransaction>(`oauth:${stateHash}`, {
      verifier,
      expiresAt,
      createdAt: Date.now(),
      remember: body.remember === true,
      returnToLibrary: body.returnToLibrary === true
    });
    return jsonResponse({ ok: true });
  }

  private async consumeOAuth(body: Record<string, unknown>): Promise<Response> {
    const stateHash = internalString(body, "stateHash", 64, 64);
    const key = `oauth:${stateHash}`;
    const transaction = await this.ctx.storage.transaction(async (storage) => {
      const value = await storage.get<OAuthTransaction>(key);
      await storage.delete(key);
      return value;
    });
    if (!transaction || transaction.expiresAt <= Date.now()) {
      throw new ApiError(401, "oauth_state_invalid", "登录请求已过期或已使用，请重新开始。");
    }
    return jsonResponse({ verifier: transaction.verifier, remember: transaction.remember === true,
      returnToLibrary: transaction.returnToLibrary === true });
  }

  private async createSession(body: Record<string, unknown>): Promise<Response> {
    const secrets = requireOwnerSecrets(this.config);
    const sessionHash = internalString(body, "sessionHash", 64, 64);
    const githubToken = internalString(body, "githubToken", 20, 1000);
    const githubTokenExpiresAt = Number(body.githubTokenExpiresAt);
    if (body.remember !== undefined && typeof body.remember !== "boolean") throw new ApiError(400, "invalid_internal_request", "Invalid remember choice");
    const refreshExpiresAt = Number(body.githubRefreshExpiresAt);
    const remembered = body.remember === true && typeof body.githubRefreshToken === "string"
      && body.githubRefreshToken.length >= 20 && body.githubRefreshToken.length <= 1000
      && Number.isFinite(refreshExpiresAt) && refreshExpiresAt > Date.now();
    const identityValue = body.identity;
    if (!identityValue || typeof identityValue !== "object" || Array.isArray(identityValue)) {
      throw new ApiError(400, "invalid_internal_request", "Invalid GitHub identity");
    }
    const identity = identityValue as unknown as GitHubIdentity;
    const now = Date.now();
    if (identity.login !== "zhuodashuai" || identity.id !== OWNER_USER_ID
      || !Number.isInteger(identity.installationId) || identity.installationId <= 0
      || !Number.isFinite(githubTokenExpiresAt) || githubTokenExpiresAt <= now) {
      throw new ApiError(400, "invalid_internal_request", "Invalid owner session");
    }
    const session: OwnerSession = {
      githubTokenCipher: await encryptSecret(githubToken, secrets.SESSION_SECRET),
      githubTokenExpiresAt,
      ...(remembered ? { githubRefreshTokenCipher: await encryptSecret(body.githubRefreshToken as string, secrets.SESSION_SECRET),
        githubRefreshExpiresAt: refreshExpiresAt, githubVerifiedAt: now } : {}),
      login: identity.login,
      userId: identity.id,
      avatarUrl: identity.avatarUrl,
      installationId: identity.installationId,
      repositoryId: Number(this.config.GITHUB_REPOSITORY_ID),
      csrfHashes: [],
      createdAt: now,
      absoluteExpiresAt: remembered ? Math.min(now + REMEMBER_SESSION_TTL_SECONDS * 1000, refreshExpiresAt)
        : Math.min(now + SESSION_TTL_SECONDS * 1000, githubTokenExpiresAt),
      lastSeenAt: now,
      encryptionKeyVersion: 1
    };
    await this.cleanupExpired(now);
    await this.ctx.storage.put(`session:${sessionHash}`, session);
    return jsonResponse({ expiresAt: session.absoluteExpiresAt });
  }

  private async sessionView(body: Record<string, unknown>): Promise<Response> {
    const sessionHash = internalString(body, "sessionHash", 64, 64);
    const csrfToken = randomToken(32);
    const session = await this.loadSession(sessionHash, "", csrfToken);
    return jsonResponse({
      authenticated: true,
      user: { login: session.login, id: session.userId, avatarUrl: session.avatarUrl },
      csrfToken,
      expiresAt: session.absoluteExpiresAt
    });
  }

  private async assertSession(body: Record<string, unknown>): Promise<Response> {
    const sessionHash = internalString(body, "sessionHash", 64, 64);
    const csrfToken = internalString(body, "csrfToken", 16, 500);
    const session = await this.loadSession(sessionHash, csrfToken);
    return jsonResponse({ authenticated: true, user: { login: session.login, id: session.userId, avatarUrl: session.avatarUrl } });
  }

  /** Narrow bridge for the owner's private book: no token or CSRF rotation. */
  private async readAssertSession(body: Record<string, unknown>): Promise<Response> {
    const sessionHash = internalString(body, "sessionHash", 64, 64);
    const session = await this.loadSession(sessionHash);
    return jsonResponse({ authenticated: true, user: { login: session.login, id: session.userId },
      expiresAt: session.absoluteExpiresAt });
  }

  private async deleteSession(body: Record<string, unknown>): Promise<Response> {
    const sessionHash = internalString(body, "sessionHash", 64, 64);
    const csrfToken = internalString(body, "csrfToken", 16, 500);
    const token = await this.withSessionLock(sessionHash, async () => {
      const key = `session:${sessionHash}`;
      const session = await this.ctx.storage.get<OwnerSession>(key);
      if (!session || !session.csrfHashes.includes(await sha256Hex(csrfToken))) {
        throw new ApiError(401, "authentication_required", "请先以卓本人身份登录。");
      }
      // Local logout never depends on GitHub refresh or availability.
      await this.ctx.storage.delete(key);
      return this.tokenForSession(session);
    });
    const secrets = requireOwnerSecrets(this.config);
    await revokeOAuthToken(secrets.GITHUB_APP_CLIENT_ID, secrets.GITHUB_APP_CLIENT_SECRET, token);
    return jsonResponse({ ok: true });
  }

  private async applyRate(body: Record<string, unknown>): Promise<Response> {
    const subject = internalString(body, "subject", 8, 200);
    const kind = internalString(body, "kind", 2, 30);
    const allowed: Record<string, { limit: number; windowMs: number }> = {
      auth: { limit: 10, windowMs: 60_000 },
      callback: { limit: 20, windowMs: 60_000 },
      publish: { limit: 10, windowMs: 60_000 },
      ai: { limit: 6, windowMs: 60_000 },
      "ai-daily": { limit: AI_DAILY_REQUEST_LIMIT, windowMs: 24 * 60 * 60_000 }
    };
    const rule = allowed[kind];
    if (!rule) throw new ApiError(400, "invalid_internal_request", "Unknown rate kind");
    const bucket = Math.floor(Date.now() / rule.windowMs);
    const key = `rate:${kind}:${subject}:${bucket}`;
    const record = await this.ctx.storage.transaction(async (transaction) => {
      const current = await transaction.get<RateRecord>(key);
      const next: RateRecord = current && current.resetAt > Date.now()
        ? { ...current, count: current.count + 1 }
        : { count: 1, resetAt: (bucket + 1) * rule.windowMs };
      await transaction.put(key, next);
      return next;
    });
    if (record.count > rule.limit) {
      const retryAfter = Math.max(1, Math.ceil((record.resetAt - Date.now()) / 1000));
      throw kind === "ai-daily"
        ? new ApiError(429, "free_ai_daily_limit", `为保护免费额度，今天的 ${AI_DAILY_REQUEST_LIMIT} 次 AI 整理／同义词比对共用额度已经用完；请在 UTC 00:00 后再试，手动保存与发布仍可使用。`, { retryAfter, resetAt: record.resetAt })
        : new ApiError(429, "rate_limited", "操作过于频繁，请稍后再试。", { retryAfter });
    }
    return jsonResponse({ ok: true, remaining: rule.limit - record.count, resetAt: record.resetAt });
  }

  private async ownerSnapshot(body: Record<string, unknown>): Promise<Response> {
    const sessionHash = internalString(body, "sessionHash", 64, 64);
    const session = await this.loadSession(sessionHash);
    const token = await this.tokenForSession(session);
    const remote = await readRemoteWordbook(token, this.config);
    await this.rememberPublicSnapshot(remote);
    return jsonResponse(remote);
  }

  private async rememberPublicSnapshot(remote: { snapshot: PublicSnapshot; sha: string; htmlUrl?: string }): Promise<boolean> {
    this.lastRemote = { snapshot: structuredClone(remote.snapshot), sha: remote.sha, htmlUrl: remote.htmlUrl || "" };
    try {
      await writePublicSnapshotRecord(this.ctx.storage, {
        snapshot: remote.snapshot,
        sha: remote.sha,
        htmlUrl: remote.htmlUrl || "",
        confirmedAt: Date.now()
      });
      return true;
    } catch {
      // GitHub is canonical. A cache acceleration failure must never turn an
      // already-confirmed publish into an apparent failure for the Owner.
      console.error("Public snapshot cache write failed after canonical confirmation");
      return false;
    }
  }

  private async publicSnapshot(): Promise<Response> {
    const current = await readPublicSnapshotRecord(this.ctx.storage);
    if (!current) {
      throw new ApiError(503, "public_snapshot_unavailable", "最新公开词库尚未进入即时缓存。");
    }
    return jsonResponse(current);
  }

  private async scanSynonyms(entry: PublicEntry, entries: PublicEntry[], previous?: PublicEntry): Promise<PublicEntry> {
    if (!SYNONYM_FEATURE_ENABLED) {
      // The quality pause is not a destructive migration. Retain only the
      // canonical historical record, including when its lexical body changes;
      // never accept forged client scan metadata or spend an optional AI call.
      const { synonymScan: _ignored, ...withoutScan } = entry;
      return previous?.synonymScan ? { ...withoutScan, synonymScan: previous.synonymScan } : withoutScan;
    }
    if (!isSynonymLexicalEntry(entry)) {
      const { synonymScan: _ignored, ...withoutScan } = entry;
      return withoutScan;
    }
    const sourceFingerprint = entrySynonymFingerprint(entry);
    const candidatesFingerprint = candidateSynonymFingerprint(entries.filter((item) => item.id !== entry.id));
    // Only trust the canonical server copy, never client-supplied AI evidence.
    if (previous?.synonymScan?.status === "complete"
      && previous.synonymScan.sourceFingerprint === sourceFingerprint
      && previous.synonymScan.candidatesFingerprint === candidatesFingerprint) {
      return { ...entry, synonymScan: previous.synonymScan };
    }
    try {
      const synonymScan = await recognizeSynonyms(entry, entries, this.config, {
        consumeBudget: async () => { await this.applyRate({ subject: "zhuo-owner-account", kind: "ai-daily" }); },
        readBatchCache: async (key) => {
          const cached = await this.ctx.storage.get<SynonymBatchRecord>(key);
          return cached && cached.expiresAt > Date.now() ? cached.matches : null;
        },
        writeBatchCache: async (key, matches) => {
          await this.ctx.storage.put<SynonymBatchRecord>(key, { matches, expiresAt: Date.now() + 7 * 24 * 60 * 60_000 });
        }
      });
      return { ...entry, synonymScan: SynonymScanSchema.parse(synonymScan) };
    } catch {
      // Saving vocabulary is independent from optional semantic enrichment.
      return { ...entry, synonymScan: pendingSynonymScan(entry, entries, new Date().toISOString(), "scan_failed") };
    }
  }

  private async runSynonymScan(body: Record<string, unknown>): Promise<Response> {
    const sessionHash = internalString(body, "sessionHash", 64, 64);
    const csrfToken = internalString(body, "csrfToken", 16, 500);
    const entryId = internalString(body, "entryId", 1, 180);
    const session = await this.loadSession(sessionHash, csrfToken);
    if (!SYNONYM_FEATURE_ENABLED) {
      throw new ApiError(409, "synonym_feature_paused", "同义词功能暂时停用，已有单词和学习记录不受影响。");
    }
    await this.applyRate({ subject: sessionHash, kind: "publish" });
    const token = await this.tokenForSession(session);
    await verifyOwnerAndRepository(token, this.config);
    const remote = await readRemoteWordbook(token, this.config);
    const previous = remote.snapshot.entries.find((entry) => entry.id === entryId);
    if (!previous) throw new ApiError(404, "entry_missing", "词条已不存在，已停止识别。");
    const entry = await this.scanSynonyms(previous, remote.snapshot.entries, previous);
    if (canonicalJson(entry) === canonicalJson(previous)) {
      await this.rememberPublicSnapshot(remote);
      return jsonResponse({ ...remote, entry, action: "idempotent", synonymScan: entry.synonymScan });
    }
    const now = new Date().toISOString();
    const updated = { ...entry, revision: previous.revision + 1, updatedAt: now };
    const snapshot = PublicSnapshotSchema.parse({
      ...remote.snapshot, exportedAt: now, revisionId: crypto.randomUUID(), lastMutationId: `synonyms-${crypto.randomUUID()}`,
      entries: remote.snapshot.entries.map((item) => item.id === entryId ? updated : item)
    });
    // GitHub SHA compare-and-swap protects concurrent UI/import edits. The
    // cached fingerprints make a retry after a lost response non-duplicating.
    const written = await writeRemoteWordbook({ token, config: this.config, expectedSha: remote.sha, snapshot,
      message: `Recognize collected synonyms for ${entry.term}` });
    await this.rememberPublicSnapshot({ ...written, snapshot });
    return jsonResponse({ ...written, snapshot, entry: updated, action: "synonyms", synonymScan: updated.synonymScan });
  }

  private async runPublish(body: Record<string, unknown>): Promise<Response> {
    const sessionHash = internalString(body, "sessionHash", 64, 64);
    const csrfToken = internalString(body, "csrfToken", 16, 500);
    const rawRequest = body.publishRequest;
    const parsed = PublishRequestSchema.safeParse(rawRequest);
    if (!parsed.success) throw new ApiError(400, "invalid_publish_request", "发布内容没有通过严格校验。", parsed.error.issues);
    const request: PublishRequest = parsed.data;
    const session = await this.loadSession(sessionHash, csrfToken);
    await this.applyRate({ subject: sessionHash, kind: "publish" });
    const token = await this.tokenForSession(session);
    const semanticHash = await sha256Hex(canonicalJson(request.mutation));
    const mutationKey = `mutation:${request.mutationId}`;
    const now = Date.now();
    let mutationRecord = await this.ctx.storage.get<MutationRecord>(mutationKey);
    if (mutationRecord && mutationRecord.expiresAt <= now) {
      await this.ctx.storage.delete(mutationKey);
      mutationRecord = undefined;
    }
    if (mutationRecord && mutationRecord.semanticHash !== semanticHash) {
      throw new ApiError(409, "idempotency_key_reused", "这个 Idempotency-Key 已绑定到另一项发布内容；请为新修改生成新的 mutationId。", {
        mutationId: request.mutationId
      });
    }
    const recordWasPresent = Boolean(mutationRecord);
    if (!mutationRecord) {
      mutationRecord = {
        semanticHash,
        status: "pending",
        createdAt: now,
        updatedAt: now,
        expiresAt: now + MUTATION_TTL_MS
      };
      await this.ctx.storage.put(mutationKey, mutationRecord);
    }
    const boundMutationRecord = mutationRecord;
    const commitMutationRecord = async (): Promise<void> => {
      const committedAt = Date.now();
      await this.ctx.storage.put<MutationRecord>(mutationKey, {
        ...boundMutationRecord,
        status: "committed",
        updatedAt: committedAt,
        expiresAt: committedAt + MUTATION_TTL_MS
      });
    };
    await verifyOwnerAndRepository(token, this.config);
    const remote = await readRemoteWordbook(token, this.config);
    if (boundMutationRecord.status === "committed") {
      await this.rememberPublicSnapshot(remote);
      return jsonResponse({ ...remote, action: "idempotent", recovered: true });
    }
    if (remote.snapshot.lastMutationId === request.mutationId) {
      if (!recordWasPresent) {
        await this.ctx.storage.delete(mutationKey);
        throw new ApiError(409, "idempotency_unverifiable", "远端出现了同名 mutationId，但本地没有可核对的语义记录；已停止发布，请换用新的 mutationId。", {
          mutationId: request.mutationId
        });
      }
      await commitMutationRecord();
      await this.rememberPublicSnapshot(remote);
      return jsonResponse({ ...remote, action: "idempotent", recovered: true });
    }
    if (remote.sha.toLowerCase() !== request.baseSha.toLowerCase()) {
      throw new ApiError(409, "remote_conflict", "GitHub 公开词库已变化；草稿没有覆盖远端内容。", {
        sha: remote.sha,
        snapshot: remote.snapshot
      });
    }
    const result = applyPublishMutation(remote.snapshot, request);
    if (result.entry && result.action !== "deleted" && result.action !== "idempotent") {
      const previous = remote.snapshot.entries.find((entry) => entry.id === result.entry!.id);
      result.entry = await this.scanSynonyms(result.entry, result.snapshot.entries, previous);
      result.snapshot = PublicSnapshotSchema.parse({ ...result.snapshot,
        entries: result.snapshot.entries.map((entry) => entry.id === result.entry!.id ? result.entry : entry)
      });
    }
    try {
      const written = await writeRemoteWordbook({
        token,
        config: this.config,
        expectedSha: remote.sha,
        snapshot: result.snapshot,
        message: `${result.action === "deleted" ? "Remove" : "Update"} ${result.entry?.term || "entry"} in Zhuo's public wordbook`
      });
      await commitMutationRecord();
      await this.rememberPublicSnapshot({ ...written, snapshot: result.snapshot });
      return jsonResponse({ ...written, snapshot: result.snapshot, entry: result.entry, action: result.action, recovered: false });
    } catch (error) {
      if (error instanceof ApiError && [409, 401, 403, 413, 429].includes(error.status)) throw error;
      try {
        const confirmed = await readRemoteWordbook(token, this.config);
        if (confirmed.snapshot.lastMutationId === request.mutationId) {
          await commitMutationRecord();
          await this.rememberPublicSnapshot(confirmed);
          return jsonResponse({ ...confirmed, entry: result.entry, action: result.action, recovered: true });
        }
        if (confirmed.sha !== remote.sha) {
          throw new ApiError(409, "publish_result_conflict", "发布结果无法确认，且远端已经变化；请刷新后核对。", {
            sha: confirmed.sha,
            snapshot: confirmed.snapshot
          });
        }
      } catch (confirmationError) {
        if (confirmationError instanceof ApiError && confirmationError.status === 409) throw confirmationError;
      }
      throw error;
    }
  }

  /** A deliberately narrow add-only path for source-verified dictionary data.
   * It does not relax the structured-sense gate on manually/AI-authored cards.
   * Browser-supplied definitions, examples and synonym evidence never enter it.
   */
  private async runDictionaryCollection(body: Record<string, unknown>): Promise<Response> {
    const sessionHash = internalString(body, "sessionHash", 64, 64);
    const csrfToken = internalString(body, "csrfToken", 16, 500);
    const parsed = DictionaryCollectionRequestSchema.safeParse(body.collectionRequest);
    if (!parsed.success) throw new ApiError(400, "invalid_dictionary_collection", "自动收录请求格式不正确。");
    const request = parsed.data;
    const session = await this.loadSession(sessionHash, csrfToken);
    await this.applyRate({ subject: sessionHash, kind: "publish" });
    const key = `mutation:${request.mutationId}`;
    const semanticHash = await sha256Hex(canonicalJson({ type: "dictionary-collection", term: normalizeEnglish(request.term),
      ...(request.selection ? { selection: request.selection } : {}) }));
    const now = Date.now();
    const prior = await this.ctx.storage.get<MutationRecord>(key);
    const record = prior && prior.expiresAt > now ? prior : undefined;
    if (record && record.semanticHash !== semanticHash) throw new ApiError(409, "idempotency_key_reused", "这次操作标识已用于另一个词，请重新查词。");
    const pending: MutationRecord = record || { semanticHash, status: "pending", createdAt: now, updatedAt: now, expiresAt: now + MUTATION_TTL_MS };
    await this.ctx.storage.put(key, pending);
    const commit = () => this.ctx.storage.put<MutationRecord>(key, { ...pending, status: "committed", updatedAt: Date.now(), expiresAt: Date.now() + MUTATION_TTL_MS });
    let token = await this.tokenForSession(session);
    await verifyOwnerAndRepository(token, this.config);
    const remote = await readRemoteWordbook(token, this.config, this.lastRemote);
    if (request.selection) {
      if (!this.env.ASSETS) throw new ApiError(503, "dictionary_collection_unavailable", "本站词典暂不可核对。");
      const selected = await resolveScopedDictionarySelection(request.term, request.selection, this.env.ASSETS);
      const existing = remote.snapshot.entries.find(entry => entry.normalized === normalizeEnglish(selected.term));
      if (!existing && findCollectedEntry(remote.snapshot, selected.term)) throw new ApiError(409, "dictionary_head_conflict", "这个英文已用作另一张词卡的拼写别名；原词卡没有改变，请先核对词卡后再收录。");
      if (existing && hasScopedPublicSense(existing, selected)) {
        await commit(); await this.rememberPublicSnapshot(remote);
        return jsonResponse({ entry: existing, added: false, senseAdded: false, selection: selected.selection, sha: remote.sha });
      }
      if (record?.status === "committed") throw new ApiError(409, "collected_sense_removed", "这次操作收录的义项已被移除，没有重新添加；请重新查词后再收录。");
      if (remote.snapshot.lastMutationId === request.mutationId) throw new ApiError(409, "dictionary_selection_unconfirmed", "远端操作标识存在，但对应义项内容不一致；没有覆盖或补写，请刷新核对。");
      return this.writeScopedDictionaryCollection({ selected, existing, remote, sessionHash, csrfToken, mutationId: request.mutationId, commit });
    }
    const existing = findCollectedEntry(remote.snapshot, request.term);
    if (existing) {
      await commit();
      await this.rememberPublicSnapshot(remote);
      return jsonResponse({ entry: existing, added: false, sha: remote.sha });
    }
    // A retry of an acknowledged operation must not resurrect a later deletion.
    if (record?.status === "committed") throw new ApiError(409, "collected_entry_removed", "这次操作收录的词已被移除，没有重新添加；如需收录请重新查词。");
    if (!this.env.ASSETS) throw new ApiError(503, "dictionary_collection_unavailable", "本站词典暂不可核对。");
    const entry = await resolveDictionaryCollection(request.term, this.env.ASSETS);
    const snapshot = validateSnapshot({ ...remote.snapshot, exportedAt: new Date().toISOString(), revisionId: crypto.randomUUID(),
      lastMutationId: request.mutationId, entries: [...remote.snapshot.entries, entry] });
    // A logout/revocation during the preceding reads must stop the write.
    token = await this.tokenForSession(await this.loadSession(sessionHash, csrfToken));
    try {
      const written = await writeRemoteWordbook({ token, config: this.config, expectedSha: remote.sha, snapshot,
        message: `Collect ${entry.term} from the local dictionary` });
      await commit();
      await this.rememberPublicSnapshot({ ...written, snapshot });
      return jsonResponse({ entry, added: true, sha: written.sha });
    } catch (error) {
      if (error instanceof ApiError && [401, 403, 409, 413, 429].includes(error.status)) throw error;
      // GitHub may commit before a response is lost. Confirm the exact mutation
      // or already-present canonical card before allowing an explicit retry.
      try {
        const confirmed = await readRemoteWordbook(token, this.config);
        const found = findCollectedEntry(confirmed.snapshot, entry.term);
        if (found) {
          await commit();
          await this.rememberPublicSnapshot(confirmed);
          return jsonResponse({ entry: found, added: confirmed.snapshot.lastMutationId === request.mutationId, sha: confirmed.sha });
        }
      } catch { /* original error retains its classification */ }
      throw error;
    }
  }

  private async writeScopedDictionaryCollection({ selected, existing, remote, sessionHash, csrfToken, mutationId, commit }: {
    selected: ResolvedDictionarySense; existing: PublicEntry | undefined; remote: RemoteWordbook;
    sessionHash: string; csrfToken: string; mutationId: string; commit: () => Promise<void>;
  }): Promise<Response> {
    const entry = appendScopedPublicSense(existing, selected);
    const snapshot = validateSnapshot({ ...remote.snapshot, exportedAt: new Date().toISOString(), revisionId: crypto.randomUUID(), lastMutationId: mutationId,
      entries: existing ? remote.snapshot.entries.map(row => row.id === existing.id ? entry : row) : [...remote.snapshot.entries, entry] });
    const token = await this.tokenForSession(await this.loadSession(sessionHash, csrfToken));
    try {
      const written = await writeRemoteWordbook({ token, config: this.config, expectedSha: remote.sha, snapshot,
        message: `Collect selected dictionary sense for ${selected.term}` });
      await commit(); await this.rememberPublicSnapshot({ ...written, snapshot });
      return jsonResponse({ entry, added: !existing, senseAdded: true, selection: selected.selection, sha: written.sha });
    } catch (error) {
      if (error instanceof ApiError && [401, 403, 409, 413, 429].includes(error.status)) throw error;
      try {
        const confirmed = await readRemoteWordbook(token, this.config);
        const found = confirmed.snapshot.entries.find(row => row.normalized === normalizeEnglish(selected.term));
        // A head by itself cannot confirm a selected-sense append. Match the
        // complete server-built sense AND its finite original source record.
        if (found && hasScopedPublicSense(found, selected)) {
          await commit(); await this.rememberPublicSnapshot(confirmed);
          return jsonResponse({ entry: found, added: !existing, senseAdded: true, selection: selected.selection, sha: confirmed.sha });
        }
      } catch { /* Preserve the original write/transport error. */ }
      throw error;
    }
  }

  private publish(body: Record<string, unknown>, synonymsOnly = false, dictionaryOnly = false): Promise<Response> {
    let resolveTask: (response: Response) => void;
    let rejectTask: (reason: unknown) => void;
    const task = new Promise<Response>((resolve, reject) => {
      resolveTask = resolve;
      rejectTask = reject;
    });
    this.publishTail = this.publishTail
      .catch(() => {})
      .then(async () => {
        try { resolveTask(await (dictionaryOnly ? this.runDictionaryCollection(body) : synonymsOnly ? this.runSynonymScan(body) : this.runPublish(body))); } catch (error) { rejectTask(error); }
      });
    return task;
  }

  async fetch(request: Request): Promise<Response> {
    try {
      if (request.method !== "POST") throw new ApiError(405, "method_not_allowed", "Method not allowed");
      const body = bodyRecord(await readJsonBody(request, 1_200_000));
      switch (new URL(request.url).pathname) {
        case "/oauth/create": return await this.createOAuth(body);
        case "/oauth/consume": return await this.consumeOAuth(body);
        case "/session/create": return await this.createSession(body);
        case "/session/view": return await this.sessionView(body);
        case "/session/assert": return await this.assertSession(body);
        case "/session/read-assert": return await this.readAssertSession(body);
        case "/session/delete": return await this.deleteSession(body);
        case "/rate": return await this.applyRate(body);
        case "/public/snapshot": return await this.publicSnapshot();
        case "/owner/snapshot": return await this.ownerSnapshot(body);
        case "/owner/publish": return await this.publish(body);
        case "/owner/dictionary-collection": return await this.publish(body, false, true);
        case "/owner/synonyms": return await this.publish(body, true);
        default: throw new ApiError(404, "internal_not_found", "Internal route not found");
      }
    } catch (error) {
      const apiError = error instanceof ApiError ? error : new ApiError(500, "internal_error", "Internal owner control error");
      return jsonResponse({ error: { code: apiError.code, message: apiError.message, details: apiError.details } }, apiError.status);
    }
  }
}
