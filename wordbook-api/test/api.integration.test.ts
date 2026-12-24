import { env } from "cloudflare:workers";
import { reset, runInDurableObject } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import type { AppConfig } from "../src/config";
import { verifyOwnerAndRepository } from "../src/github";
import { encryptSecret, sha256Hex } from "../src/security";
import { entry, snapshot } from "./fixtures";

const testEnv = env as unknown as Env;
const SESSION_SECRET = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const SESSION_ID = "s".repeat(64);
const SESSION_COOKIE = `__Host-zhuo_session=${SESSION_ID}`;
const GITHUB_CONFIG: AppConfig = {
  PUBLIC_SITE_URL: "https://zhuodashuai.github.io/vocab/", GITHUB_OWNER: "zhuodashuai", GITHUB_OWNER_ID: 156042078,
  GITHUB_REPOSITORY: "zhuodashuai.github.io", GITHUB_REPOSITORY_ID: 1309360291, GITHUB_BRANCH: "main",
  GITHUB_WORDBOOK_PATH: "vocab/data/owner-wordbook.json", AI_PROVIDER: "openai"
};
const V38_PROTOCOL = { clientProtocol: "v38", queueProtocol: "v38" } as const;

function api(path: string, init: RequestInit = {}) {
  return worker.fetch(new Request(`https://admin.example${path}`, init), testEnv);
}

function encode(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function asUrl(input: RequestInfo | URL): URL {
  if (typeof input === "string") return new URL(input);
  if (input instanceof URL) return input;
  return new URL(input.url);
}

async function seedSession(): Promise<string> {
  const hash = await sha256Hex(SESSION_ID);
  const stub = testEnv.OWNER_CONTROL.get(testEnv.OWNER_CONTROL.idFromName("owner:zhuodashuai"));
  await runInDurableObject(stub, async (_instance, state) => {
    await state.storage.put(`session:${hash}`, {
      githubTokenCipher: await encryptSecret("github-test-token", SESSION_SECRET),
      githubTokenExpiresAt: Date.now() + 7_200_000,
      login: "zhuodashuai",
      userId: 156042078,
      avatarUrl: "https://avatars.githubusercontent.com/u/156042078?v=4",
      installationId: 99,
      repositoryId: 1309360291,
      csrfHashes: [],
      createdAt: Date.now(),
      absoluteExpiresAt: Date.now() + 3_600_000,
      lastSeenAt: Date.now(),
      encryptionKeyVersion: 1
    });
  });
  const response = await api("/api/v1/session", { headers: { Cookie: SESSION_COOKIE } });
  expect(response.status).toBe(200);
  return (await response.json() as { csrfToken: string }).csrfToken;
}

function ownerGitHubMock(initialSnapshot = snapshot([]), initialSha = "a".repeat(40)) {
  let remoteSnapshot = structuredClone(initialSnapshot);
  let remoteSha = initialSha;
  const mock = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = asUrl(input);
    if (url.pathname === "/user") return Response.json({ login: "zhuodashuai", id: 156042078, avatar_url: "https://avatars.githubusercontent.com/u/156042078?v=4" });
    if (url.pathname === "/user/installations") return Response.json({ installations: [{ id: 99, account: { id: 156042078 }, permissions: { contents: "write" } }] });
    if (url.pathname === "/user/installations/99/repositories") return Response.json({ repositories: [{ id: 1309360291, full_name: "zhuodashuai/zhuodashuai.github.io" }] });
    if (url.pathname === "/repos/zhuodashuai/zhuodashuai.github.io") {
      return Response.json({
        id: 1309360291, full_name: "zhuodashuai/zhuodashuai.github.io", default_branch: "main", fork: false,
        archived: false, disabled: false, owner: { id: 156042078 }, permissions: { push: true }
      });
    }
    if (url.pathname === "/repos/zhuodashuai/zhuodashuai.github.io/contents/vocab/data/owner-wordbook.json" && (init.method || "GET") === "GET") {
      return Response.json({ type: "file", sha: remoteSha, html_url: "https://github.com/file", content: encode(JSON.stringify(remoteSnapshot)) });
    }
    if (url.pathname === "/repos/zhuodashuai/zhuodashuai.github.io/contents/vocab/data/owner-wordbook.json" && init.method === "PUT") {
      const body = JSON.parse(String(init.body));
      if (body.sha !== remoteSha) return Response.json({ message: "sha does not match" }, { status: 409 });
      const binary = atob(body.content);
      remoteSnapshot = JSON.parse(new TextDecoder().decode(Uint8Array.from(binary, (character) => character.charCodeAt(0))));
      remoteSha = "b".repeat(40);
      return Response.json({ content: { sha: remoteSha, html_url: "https://github.com/file" }, commit: { sha: "c".repeat(40) } });
    }
    throw new Error(`Unexpected mocked URL: ${url.href}`);
  });
  return { mock, state: () => ({ remoteSnapshot, remoteSha }) };
}

beforeEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await reset();
});

describe("read-only owner explanations", () => {
  const path = "/api/v1/owner/ai/explain";
  const query = "I'm down 是什么意思（补充语境：朋友问我周六去不去）";
  const answer = {
    term: "I'm down", meaning: "在回应邀请时，口语里表示我愿意参加。",
    exampleEn: "Coffee after class? I'm down.", exampleZh: "下课喝杯咖啡？我去。",
    alternatives: [{ term: "feel down", meaning: "情绪低落" }], clarification: ""
  };
  function explain(csrf: string, run: unknown, body: unknown = { input: query }, headers: Record<string, string> = {}) {
    return worker.fetch(new Request("https://admin.example" + path, {
      method: "POST", body: JSON.stringify(body),
      headers: { Cookie: SESSION_COOKIE, Origin: "https://admin.example", "Content-Type": "application/json", "X-CSRF-Token": csrf, ...headers }
    }), { ...testEnv, AI_PROVIDER: "cloudflare", AI: run ? { run } as Ai : undefined as unknown as Ai });
  }
  const owner = () => testEnv.OWNER_CONTROL.get(testEnv.OWNER_CONTROL.idFromName("owner:zhuodashuai"));

  it("accepts a mixed query with personal GitHub-owner CSRF, never publishes, and sends only the query", async () => {
    await seedSession();
    const session = await api("/api/v1/member/session", { headers: { Cookie: SESSION_COOKIE, "X-Wordbook-Auth": "github-owner" } });
    const { csrfToken } = await session.json() as { csrfToken: string };
    const run = vi.fn().mockResolvedValue({ response: JSON.stringify(answer) });
    const external = vi.fn(() => { throw Error("unexpected external call"); });
    vi.stubGlobal("fetch", external);
    const response = await explain(csrfToken, run);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(answer);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.has("access-control-allow-origin")).toBe(false);
    expect(external).not.toHaveBeenCalled();
    expect(run).toHaveBeenCalledTimes(1);
    const [model, options, transport] = run.mock.calls[0];
    expect(model).toBe("@cf/zai-org/glm-4.7-flash");
    expect(options.messages).toEqual([{ role: "system", content: expect.any(String) }, { role: "user", content: JSON.stringify({ input: query }) }]);
    expect(options.response_format.json_schema.required.sort()).toEqual(Object.keys(answer).sort());
    expect(transport.signal).toBeInstanceOf(AbortSignal);
    const stored = await runInDurableObject(owner(), async (_instance, state) => [...await state.storage.list()]);
    expect(stored.every(([key]) => /^(?:session:|rate:ai:|rate:ai-daily:)/u.test(key))).toBe(true);
    expect(JSON.stringify(stored)).not.toContain("朋友问我");
  });

  it("allows a clarification without an invented meaning and accepts the full 200-character input", async () => {
    const uncertain = { term: "", meaning: "", exampleEn: "", exampleZh: "", alternatives: [], clarification: "能补充前后几个词吗？" };
    const run = vi.fn().mockResolvedValue({ choices: [{ message: { content: JSON.stringify(uncertain) } }] });
    const response = await explain(await seedSession(), run, { input: "词".repeat(200) });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(uncertain);
  });

  it("checks owner, origin, CSRF, body and provider before consuming quota", async () => {
    const token = await seedSession(), run = vi.fn();
    expect((await explain(token, run, undefined, { Cookie: "" })).status).toBe(401);
    expect((await explain(token, run, undefined, { Origin: "https://other.example" })).status).toBe(403);
    expect((await explain("x".repeat(43), run)).status).toBe(403);
    for (const body of [{ input: "" }, { input: "词".repeat(201) }, { input: "word\u202e" }, { input: query, publish: true }]) {
      expect((await explain(token, run, body)).status).toBe(400);
    }
    expect((await explain(token, run, { input: "词".repeat(1000) })).status).toBe(413);
    expect((await explain(token, null)).status).toBe(503);
    expect(run).not.toHaveBeenCalled();
    const count = await runInDurableObject(owner(), async (_instance, state) => (await state.storage.list({ prefix: "rate:" })).size);
    expect(count).toBe(0);
  });

  it("does not expose raw errors, retry or fall back to a paid model", async () => {
    const token = await seedSession(), run = vi.fn();
    const external = vi.fn();
    vi.stubGlobal("fetch", external);
    for (const raw of ["malformed", { ...answer, meaning: "English only" }, { ...answer, term: "<i>wrong</i>" },
      { ...answer, exampleZh: "" }, { ...answer, extra: query }]) {
      run.mockResolvedValueOnce({ response: raw });
      const response = await explain(token, run);
      expect(response.status).toBe(502);
      expect(await response.text()).not.toContain(query);
    }
    run.mockRejectedValueOnce(new Error(query));
    const failed = await explain(token, run);
    expect(failed.status).toBe(503);
    expect(await failed.text()).not.toContain(query);
    expect(run).toHaveBeenCalledTimes(6);
    expect(external).not.toHaveBeenCalled();
  });

  it.each(["ai", "ai-daily"])("uses the same %s budget as the organizer", async kind => {
    // Keep all debits in the same minute and UTC day, even at a boundary.
    vi.spyOn(Date, "now").mockReturnValue(Date.now());
    const token = await seedSession(), run = vi.fn().mockResolvedValue({ response: answer });
    const subject = kind === "ai" ? await sha256Hex(SESSION_ID) : "zhuo-owner-account";
    for (let index = 0; index < (kind === "ai" ? 6 : 20); index++) {
      const debit = await owner().fetch("https://owner.internal/rate", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, subject })
      });
      expect(debit.status).toBe(200);
    }
    const blocked = await explain(token, run);
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(run).not.toHaveBeenCalled();
  });
});

describe("worker API integration", () => {
  it("redirects every HTTP request to the same HTTPS URL before routing", async () => {
    const response = await worker.fetch(new Request("http://admin.example/owner?release=test", {
      redirect: "manual"
    }), testEnv);
    expect(response.status).toBe(308);
    expect(response.headers.get("location")).toBe("https://admin.example/owner?release=test");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("serves health and hardened static owner assets", async () => {
    const health = await api("/api/v1/health");
    expect(health.status).toBe(200);
    expect(await health.json()).toMatchObject({
      ok: true,
      version: "2.6.13",
      ownerAuthConfigured: true,
      aiConfigured: true,
      aiEffectiveProvider: "openai",
      aiAccessMode: "provider-api-billing",
      aiDailyRequestLimit: 20
    });
    const asset = await api("/owner.html");
    expect(asset.status).toBe(200);
    expect(asset.headers.get("x-frame-options")).toBe("DENY");
    expect(asset.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
    expect(asset.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
  });

  it("rejects a malformed allowedSynonyms contract before consuming an AI request", async () => {
    const csrf = await seedSession();
    const response = await api("/api/v1/owner/ai/organize", {
      method: "POST",
      headers: {
        Cookie: SESSION_COOKIE,
        Origin: "https://admin.example",
        "Content-Type": "application/json",
        "X-CSRF-Token": csrf
      },
      body: JSON.stringify({ input: "hip", allowedSynonyms: "stylish" })
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: "invalid_allowed_synonyms" } });
  });

  it("enforces one account-wide UTC-day ceiling for free AI requests", async () => {
    const stub = testEnv.OWNER_CONTROL.get(testEnv.OWNER_CONTROL.idFromName("owner:zhuodashuai"));
    const request = (subject = "zhuo-owner-account") => stub.fetch("https://owner.internal/rate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ subject, kind: "ai-daily" })
    });
    for (let index = 0; index < 20; index += 1) {
      expect((await request()).status, `request ${index + 1}`).toBe(200);
    }
    const blocked = await request();
    expect(blocked.status).toBe(429);
    expect(await blocked.json()).toMatchObject({
      error: {
        code: "free_ai_daily_limit",
        message: expect.stringContaining("20 次 AI 整理"),
        details: { retryAfter: expect.any(Number), resetAt: expect.any(Number) }
      }
    });

    const concurrent = await Promise.all(Array.from({ length: 25 }, () => request("zhuo-owner-concurrent")));
    expect(concurrent.filter((response) => response.status === 200)).toHaveLength(20);
    expect(concurrent.filter((response) => response.status === 429)).toHaveLength(5);
  });

  it("serves an exact local dictionary draft after the account AI-day ceiling without admitting spelling candidates", async () => {
    const csrf = await seedSession();
    const stub = testEnv.OWNER_CONTROL.get(testEnv.OWNER_CONTROL.idFromName("owner:zhuodashuai"));
    for (let index = 0; index < 20; index += 1) {
      const response = await stub.fetch("https://owner.internal/rate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subject: "zhuo-owner-account", kind: "ai-daily" })
      });
      expect(response.status).toBe(200);
    }

    const exact = await api("/api/v1/owner/ai/organize", {
      method: "POST",
      headers: {
        Cookie: SESSION_COOKIE,
        Origin: "https://admin.example",
        "Content-Type": "application/json",
        "X-CSRF-Token": csrf
      },
      body: JSON.stringify({ input: "hip" })
    });
    expect(exact.status).toBe(200);
    expect(await exact.json()).toMatchObject({
      provider: "local-dictionary",
      warnings: expect.arrayContaining([expect.stringContaining("今日免费 AI 整理次数已达到上限")]),
      entry: {
        originalInput: "hip",
        term: "hip",
        phonetic: "/hɪp/",
        organizationMethod: "local-dictionary",
        meaning: expect.stringContaining("髋部"),
        definition: expect.stringContaining("either side of the body")
      }
    });

    const candidateOnly = await api("/api/v1/owner/ai/organize", {
      method: "POST",
      headers: {
        Cookie: SESSION_COOKIE,
        Origin: "https://admin.example",
        "Content-Type": "application/json",
        "X-CSRF-Token": csrf
      },
      body: JSON.stringify({ input: "hep" })
    });
    expect(candidateOnly.status).toBe(429);
    expect(await candidateOnly.json()).toMatchObject({ error: { code: "free_ai_daily_limit" } });
  });

  it("serves only exact local dictionary evidence after the per-minute AI ceiling", async () => {
    const csrf = await seedSession();
    const sessionHash = await sha256Hex(SESSION_ID);
    const stub = testEnv.OWNER_CONTROL.get(testEnv.OWNER_CONTROL.idFromName("owner:zhuodashuai"));
    for (let index = 0; index < 6; index += 1) {
      const response = await stub.fetch("https://owner.internal/rate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subject: sessionHash, kind: "ai" })
      });
      expect(response.status).toBe(200);
    }
    const providerFetch = vi.fn(async () => { throw new Error("provider must not be called after the minute ceiling"); });
    vi.stubGlobal("fetch", providerFetch);
    const request = (input: string) => api("/api/v1/owner/ai/organize", {
      method: "POST",
      headers: {
        Cookie: SESSION_COOKIE,
        Origin: "https://admin.example",
        "Content-Type": "application/json",
        "X-CSRF-Token": csrf
      },
      body: JSON.stringify({ input })
    });

    const exact = await request("hip");
    expect(exact.status).toBe(200);
    expect(await exact.json()).toMatchObject({
      provider: "local-dictionary",
      warnings: expect.arrayContaining([expect.stringContaining("本分钟的 AI 请求过于频繁")]),
      entry: {
        originalInput: "hip",
        meaning: expect.stringContaining("髋部"),
        organizationMethod: "local-dictionary"
      }
    });

    const unknown = await request("xyzzy");
    expect(unknown.status).toBe(429);
    expect(await unknown.json()).toMatchObject({ error: { code: "rate_limited" } });
    expect(providerFetch).not.toHaveBeenCalled();
  });

  it("fails closed for unauthenticated session and publish requests", async () => {
    const sessionResponse = await api("/api/v1/session");
    expect(await sessionResponse.json()).toEqual({ authenticated: false });
    const publishResponse = await api("/api/v1/owner/publish", {
      method: "POST",
      headers: { Origin: "https://admin.example", "Content-Type": "application/json", "Idempotency-Key": "mutation-unauth-01" },
      body: JSON.stringify({})
    });
    expect(publishResponse.status).toBe(401);
  });

  it.each([
    { id: 42, installationId: 99 },
    { id: 156042078, installationId: 0 }
  ])("durable session creation independently rejects an invalid fixed owner identity %#", async (identity) => {
    const stub = testEnv.OWNER_CONTROL.get(testEnv.OWNER_CONTROL.idFromName("owner:zhuodashuai"));
    const response = await stub.fetch("https://owner.internal/session/create", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionHash: "x".repeat(64),
        githubToken: "github-test-token-000000000",
        githubTokenExpiresAt: Date.now() + 3_600_000,
        identity: {
          login: "zhuodashuai",
          id: identity.id,
          avatarUrl: "https://avatars.githubusercontent.com/u/156042078?v=4",
          installationId: identity.installationId
        }
      })
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: "invalid_internal_request" } });
  });

  it("starts OAuth with PKCE, one-time state and __Host cookie", async () => {
    const response = await api("/api/v1/auth/login", { headers: { "CF-Connecting-IP": "203.0.113.10" }, redirect: "manual" });
    expect(response.status).toBe(302);
    const location = new URL(response.headers.get("location") || "");
    expect(location.origin).toBe("https://github.com");
    expect(location.searchParams.get("code_challenge_method")).toBe("S256");
    expect(location.searchParams.get("state")).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    expect(response.headers.get("set-cookie")).toContain("__Host-zhuo_oauth=");
    expect(response.headers.get("set-cookie")).toContain("HttpOnly; Secure; SameSite=Lax");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("cleans more than 128 expired durable records in safe delete batches", async () => {
    const stub = testEnv.OWNER_CONTROL.get(testEnv.OWNER_CONTROL.idFromName("owner:zhuodashuai"));
    const expiredAt = Date.now() - 10_000;
    await runInDurableObject(stub, async (_instance, state) => {
      const oauth = Object.fromEntries(Array.from({ length: 100 }, (_, index) => [
        `oauth:expired-${String(index).padStart(3, "0")}`, { verifier: "v".repeat(43), expiresAt: expiredAt, createdAt: expiredAt }
      ]));
      const sessions = Object.fromEntries(Array.from({ length: 100 }, (_, index) => [
        `session:expired-${String(index).padStart(3, "0")}`, { absoluteExpiresAt: expiredAt, githubTokenExpiresAt: expiredAt }
      ]));
      const mutations = Object.fromEntries(Array.from({ length: 100 }, (_, index) => [
        `mutation:expired-${String(index).padStart(3, "0")}`, { semanticHash: "0".repeat(64), status: "committed", createdAt: expiredAt, updatedAt: expiredAt, expiresAt: expiredAt }
      ]));
      await state.storage.put(oauth);
      await state.storage.put(sessions);
      await state.storage.put(mutations);
    });

    const response = await api("/api/v1/auth/login", { headers: { "CF-Connecting-IP": "203.0.113.90" }, redirect: "manual" });
    expect(response.status).toBe(302);
    await runInDurableObject(stub, async (_instance, state) => {
      const remaining = [
        ...await state.storage.list({ prefix: "oauth:expired-" }),
        ...await state.storage.list({ prefix: "session:expired-" }),
        ...await state.storage.list({ prefix: "mutation:expired-" })
      ];
      expect(remaining).toHaveLength(0);
    });
  });

  it("rejects a non-owner GitHub identity even if the token is otherwise valid", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ login: "someone-else", id: 42, avatar_url: "" })));
    await expect(verifyOwnerAndRepository("token", GITHUB_CONFIG)).rejects.toMatchObject({ status: 403, code: "not_owner" });
  });

  it("distinguishes GitHub rate limits from permission failures", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(
      { message: "API rate limit exceeded" },
      { status: 403, headers: { "X-RateLimit-Remaining": "0", "Retry-After": "37" } }
    )));
    await expect(verifyOwnerAndRepository("token", GITHUB_CONFIG)).rejects.toMatchObject({
      status: 429, code: "github_rate_limited", details: { retryAfter: 37 }
    });

    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ message: "Resource not accessible by integration" }, { status: 403 })));
    await expect(verifyOwnerAndRepository("token", GITHUB_CONFIG)).rejects.toMatchObject({ status: 403, code: "github_forbidden" });

    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ message: "Bad credentials" }, { status: 401 })));
    await expect(verifyOwnerAndRepository("token", GITHUB_CONFIG)).rejects.toMatchObject({ status: 401, code: "github_session_expired" });
  });

  it("finds the pinned installation and repository on later GitHub pages", async () => {
    const mock = vi.fn(async (input: RequestInfo | URL) => {
      const url = asUrl(input);
      const page = Number(url.searchParams.get("page") || 1);
      if (url.pathname === "/user") return Response.json({ login: "zhuodashuai", id: 156042078, avatar_url: "" });
      if (url.pathname === "/user/installations") {
        if (page === 1) {
          return Response.json({ installations: Array.from({ length: 100 }, (_, index) => ({
            id: index + 1, account: { id: index + 1 }, permissions: { contents: "write" }
          })) });
        }
        return Response.json({ installations: [{ id: 999, account: { id: 156042078 }, permissions: { contents: "write" } }] });
      }
      if (url.pathname === "/user/installations/999/repositories") {
        if (page === 1) return Response.json({ repositories: Array.from({ length: 100 }, (_, index) => ({ id: index + 1 })) });
        return Response.json({ repositories: [{ id: 1309360291 }] });
      }
      if (url.pathname === "/repos/zhuodashuai/zhuodashuai.github.io") {
        return Response.json({
          id: 1309360291, full_name: "zhuodashuai/zhuodashuai.github.io", default_branch: "main", fork: false,
          archived: false, disabled: false, owner: { id: 156042078 }, permissions: { push: true }
        });
      }
      throw new Error(`Unexpected mocked URL: ${url.href}`);
    });
    vi.stubGlobal("fetch", mock);
    await expect(verifyOwnerAndRepository("token", GITHUB_CONFIG)).resolves.toMatchObject({ installationId: 999 });
    expect(mock.mock.calls.some(([input]) => asUrl(input).pathname === "/user/installations" && asUrl(input).searchParams.get("page") === "2")).toBe(true);
    expect(mock.mock.calls.some(([input]) => asUrl(input).pathname.endsWith("/repositories") && asUrl(input).searchParams.get("page") === "2")).toBe(true);
  });

  it("grants session view only for the pinned owner and rotates a CSRF token", async () => {
    const csrf = await seedSession();
    expect(csrf).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    const second = await api("/api/v1/session", { headers: { Cookie: SESSION_COOKIE } });
    expect(await second.json()).toMatchObject({ authenticated: true, user: { login: "zhuodashuai", id: 156042078 } });
  });

  it("rejects an authenticated legacy owner page before it can reach GitHub", async () => {
    const csrf = await seedSession();
    const github = vi.fn(async () => { throw new Error("legacy publish must not reach GitHub"); });
    vi.stubGlobal("fetch", github);
    const mutationId = "mutation-legacy-client";
    const response = await api("/api/v1/owner/publish", {
      method: "POST",
      headers: {
        Cookie: SESSION_COOKIE,
        Origin: "https://admin.example",
        "Content-Type": "application/json",
        "X-CSRF-Token": csrf,
        "Idempotency-Key": mutationId
      },
      body: JSON.stringify({
        baseSha: "a".repeat(40),
        mutationId,
        mutation: { type: "add", entry: entry({ id: "legacy-client", term: "legacyword", entryType: "word" }) }
      })
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: {
        code: "invalid_publish_request",
        details: expect.arrayContaining([
          expect.objectContaining({ path: ["clientProtocol"] }),
          expect.objectContaining({ path: ["queueProtocol"] })
        ])
      }
    });
    expect(github).not.toHaveBeenCalled();
  });

  it("publishes add mutations with GitHub SHA control and idempotent recovery", async () => {
    const csrf = await seedSession();
    const github = ownerGitHubMock();
    vi.stubGlobal("fetch", github.mock);
    const receive = entry({ id: "public-receive", term: "receive", normalized: "receive", standardForm: "receive", entryType: "word" });
    const mutationId = "mutation-api-add-0001";
    const body = { ...V38_PROTOCOL, baseSha: "a".repeat(40), mutationId, mutation: { type: "add", entry: receive } };
    const headers = {
      Cookie: SESSION_COOKIE, Origin: "https://admin.example", "Sec-Fetch-Site": "same-origin",
      "Content-Type": "application/json", "X-CSRF-Token": csrf, "Idempotency-Key": mutationId
    };
    const response = await api("/api/v1/owner/publish", { method: "POST", headers, body: JSON.stringify(body) });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ sha: "b".repeat(40), action: "added", recovered: false });
    expect(github.state().remoteSnapshot.entries).toHaveLength(1);
    const retry = await api("/api/v1/owner/publish", { method: "POST", headers, body: JSON.stringify(body) });
    expect(await retry.json()).toMatchObject({ action: "idempotent", recovered: true });
    const changedBody = { ...body, mutation: { type: "add", entry: { ...receive, meaning: "另一个不同的释义" } } };
    const reused = await api("/api/v1/owner/publish", { method: "POST", headers, body: JSON.stringify(changedBody) });
    expect(reused.status).toBe(409);
    expect(await reused.json()).toMatchObject({ error: { code: "idempotency_key_reused" } });
    const putCalls = github.mock.mock.calls.filter(([input, init]) => asUrl(input).pathname.includes("owner-wordbook.json") && init?.method === "PUT");
    expect(putCalls).toHaveLength(1);
  });

  it("makes a successful publish immediately visible through the unauthenticated public snapshot endpoint", async () => {
    const csrf = await seedSession();
    const github = ownerGitHubMock();
    vi.stubGlobal("fetch", github.mock);
    const receive = entry({ id: "public-fresh-receive", term: "receive", normalized: "receive", standardForm: "receive", entryType: "word" });
    const mutationId = "mutation-public-fresh-0001";
    const publishBody = { ...V38_PROTOCOL, baseSha: "a".repeat(40), mutationId, mutation: { type: "add", entry: receive } };
    const publishHeaders = {
      Cookie: SESSION_COOKIE,
      Origin: "https://admin.example",
      "Sec-Fetch-Site": "same-origin",
      "Content-Type": "application/json",
      "X-CSRF-Token": csrf,
      "Idempotency-Key": mutationId
    };
    const published = await api("/api/v1/owner/publish", { method: "POST", headers: publishHeaders, body: JSON.stringify(publishBody) });
    expect(published.status).toBe(200);

    const publicResponse = await api("/api/v1/public/wordbook", {
      headers: { Origin: "https://zhuodashuai.github.io" }
    });
    expect(publicResponse.status).toBe(200);
    expect(publicResponse.headers.get("access-control-allow-origin")).toBe("https://zhuodashuai.github.io");
    expect(publicResponse.headers.get("vary")).toContain("Origin");
    expect(publicResponse.headers.get("cache-control")).toBe("no-cache");
    expect(await publicResponse.json()).toMatchObject({
      lastMutationId: mutationId,
      entries: [expect.objectContaining({ id: "public-fresh-receive", term: "receive" })]
    });

    const idempotent = await api("/api/v1/owner/publish", { method: "POST", headers: publishHeaders, body: JSON.stringify(publishBody) });
    expect(idempotent.status).toBe(200);
    expect(await idempotent.json()).toMatchObject({ action: "idempotent", recovered: true });
    const afterRetry = await api("/api/v1/public/wordbook");
    expect(afterRetry.status).toBe(200);
    expect(await afterRetry.json()).toMatchObject({ lastMutationId: mutationId, entries: [{ term: "receive" }] });
  });

  it("allows conditional public-read preflights from the exact configured Pages origin without credentials", async () => {
    const response = await api("/api/v1/public/wordbook", {
      method: "OPTIONS",
      headers: {
        Origin: "https://zhuodashuai.github.io",
        "Access-Control-Request-Method": "GET",
        "Access-Control-Request-Headers": "if-none-match"
      }
    });
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe("https://zhuodashuai.github.io");
    expect(response.headers.get("access-control-allow-methods")).toBe("GET, OPTIONS");
    expect(response.headers.get("access-control-allow-headers")?.toLowerCase().split(/,\s*/)).toEqual(["accept", "if-none-match"]);
    expect(response.headers.get("access-control-expose-headers")?.toLowerCase().split(/,\s*/)).toEqual(["etag", "x-wordbook-source"]);
    expect(response.headers.get("access-control-allow-credentials")).toBeNull();
    expect(response.headers.get("vary")).toContain("Origin");
  });

  it("serves a newer deployed snapshot over a stale Durable Object cache and exposes its ETag on cross-origin 200 and 304 reads", async () => {
    const staleSnapshot = snapshot([]);
    const stub = testEnv.OWNER_CONTROL.get(testEnv.OWNER_CONTROL.idFromName("owner:zhuodashuai"));
    await runInDurableObject(stub, async (_instance, state) => {
      await state.storage.put("public-snapshot:latest", {
        snapshot: staleSnapshot,
        sha: "a".repeat(40),
        htmlUrl: "https://github.com/file",
        confirmedAt: Date.now()
      });
    });
    const deployedResponse = await testEnv.ASSETS.fetch(new Request("https://admin.example/data/owner-wordbook.json"));
    const deployed = await deployedResponse.json() as { revisionId: string };

    const response = await api("/api/v1/public/wordbook", { headers: { Origin: "https://zhuodashuai.github.io" } });
    expect(response.status).toBe(200);
    expect(response.headers.get("x-wordbook-source")).toBe("deployed-newer");
    expect(response.headers.get("access-control-allow-origin")).toBe("https://zhuodashuai.github.io");
    expect(response.headers.get("access-control-expose-headers")?.toLowerCase().split(/,\s*/)).toEqual(["etag", "x-wordbook-source"]);
    expect(response.headers.get("access-control-allow-credentials")).toBeNull();
    expect(await response.json()).toMatchObject({ revisionId: deployed.revisionId });

    const etag = `W/"${deployed.revisionId}"`;
    expect(response.headers.get("etag")).toBe(etag);
    const notModified = await api("/api/v1/public/wordbook", { headers: { Origin: "https://zhuodashuai.github.io", "If-None-Match": etag } });
    expect(notModified.status).toBe(304);
    expect(notModified.headers.get("etag")).toBe(etag);
    expect(notModified.headers.get("x-wordbook-source")).toBe("deployed-newer");
    expect(notModified.headers.get("access-control-allow-origin")).toBe("https://zhuodashuai.github.io");
    expect(notModified.headers.get("access-control-expose-headers")?.toLowerCase().split(/,\s*/)).toEqual(["etag", "x-wordbook-source"]);
    expect(notModified.headers.get("access-control-allow-credentials")).toBeNull();
    expect(await notModified.text()).toBe("");
  });

  it("never grants an untrusted origin cross-origin access through public reads, conditional reads or preflights", async () => {
    const response = await api("/api/v1/public/wordbook", {
      headers: { Origin: "https://evil.example" }
    });
    expect(response.status).toBe(200);
    const etag = response.headers.get("etag");
    expect(etag).toBeTruthy();
    const conditional = await api("/api/v1/public/wordbook", { headers: { Origin: "https://evil.example", "If-None-Match": etag! } });
    expect(conditional.status).toBe(304);
    const preflight = await api("/api/v1/public/wordbook", {
      method: "OPTIONS",
      headers: { Origin: "https://evil.example", "Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": "if-none-match" }
    });
    expect(preflight.status).toBe(204);
    for (const candidate of [response, conditional, preflight]) {
      expect(candidate.headers.get("access-control-allow-origin")).toBe("https://zhuodashuai.github.io");
      expect(candidate.headers.get("access-control-allow-origin")).not.toBe("https://evil.example");
      expect(candidate.headers.get("access-control-allow-origin")).not.toBe("*");
      expect(candidate.headers.get("access-control-allow-credentials")).toBeNull();
    }
  });

  it("rejects a published synonym that does not reference another published term", async () => {
    const csrf = await seedSession();
    const alleviate = entry({ id: "alleviate", term: "alleviate", entryType: "word" });
    const github = ownerGitHubMock(snapshot([alleviate]));
    vi.stubGlobal("fetch", github.mock);
    const help = entry({ id: "help", term: "help", entryType: "word", synonyms: ["unentered"] });
    const mutationId = "mutation-api-invalid-synonym";
    const response = await api("/api/v1/owner/publish", {
      method: "POST",
      headers: {
        Cookie: SESSION_COOKIE,
        Origin: "https://admin.example",
        "Sec-Fetch-Site": "same-origin",
        "Content-Type": "application/json",
        "X-CSRF-Token": csrf,
        "Idempotency-Key": mutationId
      },
      body: JSON.stringify({
        ...V38_PROTOCOL,
        baseSha: "a".repeat(40),
        mutationId,
        mutation: { type: "add", entry: help }
      })
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: "invalid_synonym_reference" } });
    const putCalls = github.mock.mock.calls.filter(([input, init]) => asUrl(input).pathname.includes("owner-wordbook.json") && init?.method === "PUT");
    expect(putCalls).toHaveLength(0);
  });

  it("rejects an unaligned local-dictionary candidate at the server boundary even if an old client posts it", async () => {
    const csrf = await seedSession();
    const mutationId = "mutation-review-block-01";
    const unreviewed = entry({
      id: "public-bank-review",
      term: "bank",
      normalized: "bank",
      standardForm: "bank",
      entryType: "word",
      meaning: "n. 银行；银行机构\nn. 河岸；堤岸",
      definition: "n. sloping land beside a body of water",
      senses: [],
      tags: ["待复核", "ECDICT 原始释义"],
      organizationMethod: "local-dictionary"
    });
    const response = await api("/api/v1/owner/publish", {
      method: "POST",
      headers: {
        Cookie: SESSION_COOKIE,
        Origin: "https://admin.example",
        "Content-Type": "application/json",
        "X-CSRF-Token": csrf,
        "Idempotency-Key": mutationId
      },
      body: JSON.stringify({
        ...V38_PROTOCOL,
        baseSha: "a".repeat(40),
        mutationId,
        mutation: { type: "add", entry: unreviewed }
      })
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: {
        code: "invalid_publish_request",
        details: expect.arrayContaining([
          expect.objectContaining({ path: ["mutation", "entry", "tags"] })
        ])
      }
    });
  });

  it("fails closed repeatedly when a remote mutation ID has no durable semantic record", async () => {
    const csrf = await seedSession();
    const mutationId = "mutation-unverifiable-01";
    const github = ownerGitHubMock({ ...snapshot([]), lastMutationId: mutationId });
    vi.stubGlobal("fetch", github.mock);
    const receive = entry({ id: "public-receive", term: "receive", entryType: "word" });
    const body = { ...V38_PROTOCOL, baseSha: "a".repeat(40), mutationId, mutation: { type: "add", entry: receive } };
    const headers = {
      Cookie: SESSION_COOKIE, Origin: "https://admin.example", "Content-Type": "application/json",
      "X-CSRF-Token": csrf, "Idempotency-Key": mutationId
    };
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await api("/api/v1/owner/publish", { method: "POST", headers, body: JSON.stringify(body) });
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ error: { code: "idempotency_unverifiable" } });
    }
  });

  it("returns a 409 snapshot instead of overwriting stale GitHub data", async () => {
    const csrf = await seedSession();
    const github = ownerGitHubMock(snapshot([entry()]), "d".repeat(40));
    vi.stubGlobal("fetch", github.mock);
    const mutationId = "mutation-stale-api-1";
    const response = await api("/api/v1/owner/publish", {
      method: "POST",
      headers: { Cookie: SESSION_COOKIE, Origin: "https://admin.example", "Content-Type": "application/json", "X-CSRF-Token": csrf, "Idempotency-Key": mutationId },
      body: JSON.stringify({ ...V38_PROTOCOL, baseSha: "a".repeat(40), mutationId, mutation: { type: "delete", id: "public-jab-at", expectedUpdatedAt: "2026-08-28T00:00:00.000Z" } })
    });
    expect(response.status).toBe(409);
    const payload = await response.json() as { error: { code: string; details: { sha: string } } };
    expect(payload.error).toMatchObject({ code: "remote_conflict", details: { sha: "d".repeat(40) } });
  });

  it("requires same-origin JSON and valid CSRF for every write", async () => {
    const csrf = await seedSession();
    const crossSite = await api("/api/v1/owner/ai/organize", {
      method: "POST", headers: { Cookie: SESSION_COOKIE, Origin: "https://evil.example", "Content-Type": "application/json", "X-CSRF-Token": csrf }, body: JSON.stringify({ input: "receive" })
    });
    expect(crossSite.status).toBe(403);
    const missingCsrf = await api("/api/v1/owner/ai/organize", {
      method: "POST", headers: { Cookie: SESSION_COOKIE, Origin: "https://admin.example", "Content-Type": "application/json" }, body: JSON.stringify({ input: "receive" })
    });
    expect(missingCsrf.status).toBe(403);
  });
});
