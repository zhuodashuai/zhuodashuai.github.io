import { env } from "cloudflare:workers";
import { reset, runInDurableObject } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { handleMemberRequest } from "../src/member-api";
import { encryptSecret, sha256Hex } from "../src/security";
import { resolveScopedDictionarySelection, scopedPublicSense, scopedDictionarySourceURL, prepareScopedPrivateSelection } from "../src/dictionary-selection";
import { QUERY_SCOPED_SENSE_BINDINGS } from "../../vocab/js/query-scoped-senses-data.js";
import type { PersonalEntry } from "../src/personal-wordbook";
import type { PublicEntry, PublicSnapshot } from "../src/schema";
import { entry, snapshot } from "./fixtures";

const testEnv = env as unknown as Env;
const origin = "https://admin.example", route = "/api/v1/owner/dictionary-collection";
const raw = "d".repeat(64), ownerCookie = `__Host-zhuo_session=${raw}`;
const id = () => crypto.randomUUID();
const binding = (term = "coach") => QUERY_SCOPED_SENSE_BINDINGS.find(row => row.term === term)!;
const selection = (term = "coach") => ({ kind: "original-query-scoped-sense" as const, id: binding(term).id, rowSha256: binding(term).rowSha256 });
const api = (path: string, init: RequestInit = {}) => worker.fetch(new Request(`${origin}${path}`, init), testEnv);
const encode = (value: unknown) => btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(value))));
const decode = (value: string) => JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(value), x => x.charCodeAt(0))));
const selectedBody = (term = "coach", mutationId = id()) => ({ term, mutationId, selection: selection(term) });
const manualCoach = () => entry({ id: "public-manual-coach", term: "coach", partOfSpeech: "noun", meaning: "① 教练；我的原有释义。",
  exampleEn: "Our coach trained the team.", exampleZh: "我们的教练训练了队伍。", usage: "自己的笔记，不能替换。",
  sourceTitle: "我的教练义来源", sourceUrl: "https://example.org/coach", tags: ["我的标签"] });

async function ownerSession() {
  const hash = await sha256Hex(raw), stub = testEnv.OWNER_CONTROL.get(testEnv.OWNER_CONTROL.idFromName("owner:zhuodashuai"));
  await runInDurableObject(stub, async (_instance, state) => {
    await state.storage.put(`session:${hash}`, { githubTokenCipher: await encryptSecret("github-scoped-selection-token", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"),
      githubTokenExpiresAt: Date.now() + 7_200_000, absoluteExpiresAt: Date.now() + 3_600_000,
      login: "zhuodashuai", userId: 156042078, installationId: 99, repositoryId: 1309360291,
      avatarUrl: "", csrfHashes: [], createdAt: Date.now(), lastSeenAt: Date.now(), encryptionKeyVersion: 1 });
  });
  const response = await api("/api/v1/session", { headers: { Cookie: ownerCookie } });
  return (await response.json() as { csrfToken: string }).csrfToken;
}

function github(initial = snapshot([]), loss: "none" | "after" | "strip-source" | "change-sense" = "none") {
  let current = structuredClone(initial), sha = "a".repeat(40), writes = 0;
  const mock = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.hostname !== "api.github.com") throw Error(`Unexpected external provider: ${url.hostname}`);
    if (url.pathname === "/user") return Response.json({ login: "zhuodashuai", id: 156042078 });
    if (url.pathname === "/user/installations") return Response.json({ installations: [{ id: 99, account: { id: 156042078 }, permissions: { contents: "write" } }] });
    if (url.pathname === "/user/installations/99/repositories") return Response.json({ repositories: [{ id: 1309360291 }] });
    if (url.pathname === "/repos/zhuodashuai/zhuodashuai.github.io") return Response.json({ id: 1309360291, full_name: "zhuodashuai/zhuodashuai.github.io", default_branch: "main", fork: false, archived: false, disabled: false, owner: { id: 156042078 }, permissions: { push: true } });
    if (url.pathname.endsWith("/contents/vocab/data/owner-wordbook.json")) {
      if (init.method === "PUT") {
        const body = JSON.parse(String(init.body));
        if (body.sha !== sha) return Response.json({ message: "Conflict" }, { status: 409 });
        current = decode(body.content); writes++; sha = String(writes + 10).padStart(40, "b");
        if (loss === "strip-source") current.entries[0].sources = [];
        if (loss === "change-sense") current.entries[0].senses.at(-1)!.meaningZh = "① 其他意思，不是所选巴士义。";
        if (loss !== "none") throw Error("Lost response after write");
        return Response.json({ content: { sha, html_url: "https://github.com/test" }, commit: { sha: "c".repeat(40) } });
      }
      return Response.json({ type: "file", sha, content: encode(current), html_url: "https://github.com/test" });
    }
    throw Error(`Unexpected GitHub path: ${url.pathname}`);
  });
  vi.stubGlobal("fetch", mock);
  return { mock, state: () => ({ current, writes, sha }), replace: (value: PublicSnapshot) => {
    current = structuredClone(value); sha = sha === "d".repeat(40) ? "e".repeat(40) : "d".repeat(40);
  } };
}
function collect(csrf: string, body = selectedBody(), headers = {}) {
  return api(route, { method: "POST", headers: { Cookie: ownerCookie, Origin: origin, "Content-Type": "application/json", "X-CSRF-Token": csrf,
    "Idempotency-Key": body.mutationId, ...headers }, body: JSON.stringify(body) });
}

type Auth = { user: { id: string }; cookie: string; csrfToken: string; authType?: string };
async function member(path: string, { method = "GET", body, auth, headers = {}, assets = testEnv.ASSETS, publicSnapshot }: {
  method?: string; body?: unknown; auth?: Auth; headers?: Record<string, string>; assets?: Fetcher; publicSnapshot?: PublicSnapshot
} = {}) {
  return (await handleMemberRequest(new Request(`${origin}/api/v1/member${path}`, { method,
    headers: { "X-Wordbook-Fields": "partOfSpeech", ...(method !== "GET" ? { Origin: origin, "Content-Type": "application/json" } : {}),
      ...(auth ? { Cookie: auth.cookie, "X-CSRF-Token": auth.csrfToken, ...(auth.authType ? { "X-Wordbook-Auth": auth.authType } : {}) } : {}), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), { ...testEnv, ASSETS: assets },
    publicSnapshot ? { readPublicSnapshot: async () => publicSnapshot } : {}))!;
}
async function register(username = "scoped_reader"): Promise<Auth> {
  const response = await member("/register", { method: "POST", body: { username, password: "private long scoped password" } });
  expect(response.status).toBe(200);
  return { ...await response.json() as Auth, cookie: response.headers.get("Set-Cookie")!.split(";", 1)[0] };
}
const select = (auth: Auth, body = selectedBody()) => member("/dictionary-selections", { method: "POST", auth, body });
const list = async (auth: Auth) => (await (await member("/entries", { auth })).json()) as { revision: number; entries: PersonalEntry[] };
const poisonedAssets = (change: (path: string, data: any) => void) => ({ fetch: async (request: Request) => {
  const response = await testEnv.ASSETS.fetch(request), text = await response.text(), data = JSON.parse(text), before = JSON.stringify(data);
  change(new URL(request.url).pathname, data);
  return new Response(JSON.stringify(data) === before ? text : JSON.stringify(data), { status: response.status });
} }) as unknown as Fetcher;

beforeEach(async () => { vi.unstubAllGlobals(); vi.restoreAllMocks(); await reset(); });

describe("finite scoped selection authority", () => {
  it("resolves all six compiled original meanings from actual canonical assets", async () => {
    for (const row of QUERY_SCOPED_SENSE_BINDINGS) {
      const resolved = await resolveScopedDictionarySelection(row.term, selection(row.term), testEnv.ASSETS);
      expect(resolved).toMatchObject({ term: row.term, canonicalId: row.canonicalId, partOfSpeech: row.row.partOfSpeech,
        meaning: row.row.meaning, exampleEn: row.row.en, exampleZh: row.row.zh, selection: selection(row.term) });
      expect(resolved.selection.kind).toBe("original-query-scoped-sense");
      expect(scopedDictionarySourceURL(resolved.selection)).toBe(`https://zhuodashuai.github.io/vocab/?dictionary-sense=${encodeURIComponent(row.id)}&row=${row.rowSha256}`);
    }
  });

  it("rejects unknown ids, altered hashes, term/POS/gloss injection and WordNet masquerading before fetching", async () => {
    const fetch = vi.fn(() => { throw Error("Invalid reference must not fetch"); }), assets = { fetch };
    const good = selection();
    for (const forged of [{ ...good, id: good.id + "-other" }, { ...good, rowSha256: "0".repeat(64) },
      { ...good, meaning: "伪造意思" }, { ...good, partOfSpeech: "verb" }, { ...good, kind: "wordnet" }]) {
      await expect(resolveScopedDictionarySelection("coach", forged, assets)).rejects.toMatchObject({ status: 422 });
    }
    await expect(resolveScopedDictionarySelection("tighten", good, assets)).rejects.toMatchObject({ status: 422 });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("never invokes a caller reference getter, toJSON, symbol or hidden field", async () => {
    let calls = 0;
    const getter = Object.defineProperty({ ...selection() }, "rowSha256", { enumerable: true, get() { calls++; return binding().rowSha256; } });
    const hidden = Object.defineProperty({ ...selection() }, "extra", { value: "hidden" });
    const json = { ...selection(), toJSON() { calls++; return selection(); } };
    for (const forged of [getter, hidden, json, { ...selection(), [Symbol("extra")]: true }]) {
      await expect(resolveScopedDictionarySelection("coach", forged, testEnv.ASSETS)).rejects.toMatchObject({ status: 422 });
    }
    expect(calls).toBe(0);
  });

  it.each(["manifest-source", "manifest-hash", "shard-pos", "shard-source"])("rejects changed real canonical bytes: %s", async attack => {
    const assets = poisonedAssets((path, data) => {
      if (attack === "manifest-source" && path.endsWith("manifest.json")) data.sources.mit.name = "Caller owned";
      if (attack === "manifest-hash" && path.endsWith("manifest.json")) data.english.shards[binding().canonicalShard.bucket].sha256 = "1".repeat(64);
      if (attack === "shard-pos" && !path.endsWith("manifest.json")) data.records.find((row: any) => row.id === binding().canonicalId).partOfSpeech = "verb";
      if (attack === "shard-source" && !path.endsWith("manifest.json")) data.records.find((row: any) => row.id === binding().canonicalId).source = "original";
    });
    await expect(resolveScopedDictionarySelection("coach", selection(), assets)).rejects.toMatchObject({ status: 503, code: "dictionary_collection_unavailable" });
  });

  it("does not authorize a caller who changes source/POS and recomputes both shard and manifest hashes", async () => {
    const row = binding(), root = "/data/expanded-dictionary/";
    const manifest = await (await testEnv.ASSETS.fetch(new Request(`https://dictionary.internal${root}manifest.json`))).json() as any;
    const shard = await (await testEnv.ASSETS.fetch(new Request(`https://dictionary.internal${root}${row.canonicalShard.file}`))).json() as any;
    const record = shard.records.find((item: any) => item.id === row.canonicalId);
    record.partOfSpeech = "verb"; record.source = "caller-owned";
    manifest.sources["caller-owned"] = { name: "Caller dictionary", license: "Original", url: "https://example.org/", sha256: "0".repeat(64) };
    const text = JSON.stringify(shard), bytes = new TextEncoder().encode(text);
    manifest.english.shards[row.canonicalShard.bucket] = { ...manifest.english.shards[row.canonicalShard.bucket], bytes: bytes.byteLength, sha256: await sha256Hex(text) };
    const rewrittenManifest = JSON.stringify(manifest), manifestHash = await sha256Hex(rewrittenManifest);
    expect(manifestHash).not.toBe(row.canonicalManifestSha256);
    let shardReads = 0;
    const assets = { fetch: async (request: Request) => {
      if (new URL(request.url).pathname.endsWith("manifest.json")) return new Response(rewrittenManifest);
      shardReads++; return new Response(text);
    } };
    await expect(resolveScopedDictionarySelection("coach", selection(), assets)).rejects.toMatchObject({ status: 503 });
    expect(shardReads).toBe(0);
  });
});

describe("owner selected dictionary collection", () => {
  it("appends the selected bus sense to one manual coach card while preserving every old field and old sense", async () => {
    const csrf = await ownerSession(), original = manualCoach(), remote = github(snapshot([original]));
    const response = await collect(csrf); expect(response.status).toBe(200);
    const result = await response.json() as { entry: PublicEntry; added: boolean; senseAdded: boolean; selection: unknown };
    expect(result).toMatchObject({ added: false, senseAdded: true, selection: selection() });
    const { senses, sources, revision, updatedAt, ...rest } = result.entry;
    const { senses: oldSenses, sources: oldSources, revision: oldRevision, updatedAt: _oldAt, ...oldRest } = original;
    expect(rest).toEqual(oldRest); expect(revision).toBe(oldRevision + 1); expect(updatedAt).not.toBe(original.updatedAt);
    expect(senses.slice(0, oldSenses.length)).toEqual(oldSenses); expect(sources.slice(0, oldSources.length)).toEqual(oldSources);
    expect(senses.at(-1)).toEqual(scopedPublicSense(await resolveScopedDictionarySelection("coach", selection(), testEnv.ASSETS)));
    expect(sources.at(-1)).toMatchObject({ title: "卓式词典·义项补充", kind: "dictionary", url: scopedDictionarySourceURL(selection()) });
    expect(remote.state().current.entries).toEqual([result.entry]); expect(remote.state().writes).toBe(1);
  });

  it("creates a selected card with the selected meaning/POS/pair, then deduplicates concurrent and replayed selections", async () => {
    const csrf = await ownerSession(), remote = github(), body = selectedBody();
    const responses = await Promise.all([collect(csrf, body), collect(csrf, selectedBody())]);
    expect(responses.map(response => response.status)).toEqual([200, 200]);
    const rows = await Promise.all(responses.map(response => response.json())) as any[];
    expect(rows.map(row => row.senseAdded).sort()).toEqual([false, true]);
    expect(rows.find(row => row.added)?.entry).toMatchObject({ term: "coach", partOfSpeech: "noun", meaning: binding().row.meaning,
      exampleEn: binding().row.en, exampleZh: binding().row.zh, sourceUrl: scopedDictionarySourceURL(selection()) });
    const state = structuredClone(remote.state().current);
    expect((await collect(csrf, body)).status).toBe(200);
    expect(remote.state().current).toEqual(state); expect(remote.state().writes).toBe(1);
  });

  it("does not confuse another head's correction alias with the selected canonical head", async () => {
    const csrf = await ownerSession(), other = entry({ term: "coaching", id: "public-coaching", correction: {
      status: "accepted", original: "coach", suggestion: "coaching", chosen: "coaching", confidence: 0.9, source: "manual" } });
    const remote = github(snapshot([other]));
    const response = await collect(csrf); expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: { code: "dictionary_head_conflict" } });
    expect(remote.state().current.entries).toEqual([other]); expect(remote.state().writes).toBe(0);
  });

  it("binds idempotency to the finite selection and refuses to resurrect a subsequently removed sense", async () => {
    const csrf = await ownerSession(), original = manualCoach(), remote = github(snapshot([original])), body = selectedBody();
    expect((await collect(csrf, body)).status).toBe(200);
    const reuse = await collect(csrf, { term: "coach", mutationId: body.mutationId } as ReturnType<typeof selectedBody>);
    expect(reuse.status).toBe(409); expect(await reuse.json()).toMatchObject({ error: { code: "idempotency_key_reused" } });
    remote.replace(snapshot([original]));
    const removed = await collect(csrf, body); expect(removed.status).toBe(409);
    expect(await removed.json()).toMatchObject({ error: { code: "collected_sense_removed" } });
    expect(remote.state().writes).toBe(1); expect(remote.state().current.entries).toEqual([original]);
    expect((await collect(csrf)).status).toBe(200); expect(remote.state().writes).toBe(2);
  });

  it("confirms lost acknowledgements only when both selected sense and finite source survived", async () => {
    const csrf = await ownerSession(), remote = github(snapshot([manualCoach()]), "after"), body = selectedBody();
    const response = await collect(csrf, body); expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ added: false, senseAdded: true, selection: selection() });
    expect((await collect(csrf, body)).status).toBe(200); expect(remote.state().writes).toBe(1);
  });

  it.each(["strip-source", "change-sense"] as const)("never acknowledges or repairs a lost write with incomplete selected proof: %s", async loss => {
    const csrf = await ownerSession(), remote = github(snapshot([manualCoach()]), loss), body = selectedBody();
    const first = await collect(csrf, body); expect(first.status).toBe(502);
    const retry = await collect(csrf, body); expect(retry.status).toBe(409);
    expect(await retry.json()).toMatchObject({ error: { code: "dictionary_selection_unconfirmed" } });
    expect(remote.state().writes).toBe(1);
  });

  it("requires owner auth/origin/CSRF and rejects browser meanings or forged references without a write", async () => {
    const remote = github(), body = selectedBody();
    expect((await api(route, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "Idempotency-Key": body.mutationId }, body: JSON.stringify(body) })).status).toBe(401);
    const csrf = await ownerSession();
    expect((await collect("invalid", body)).status).toBe(403);
    expect((await collect(csrf, body, { Origin: "https://evil.example" })).status).toBe(403);
    expect((await collect(csrf, { ...body, meaning: "伪造" } as typeof body)).status).toBe(400);
    expect((await collect(csrf, { ...body, selection: { ...selection(), rowSha256: "0".repeat(64) } })).status).toBe(422);
    expect(remote.state().writes).toBe(0);
  });

  it("retains existing sense/source limits without a partial write", async () => {
    const csrf = await ownerSession(), original = manualCoach();
    original.senses = Array.from({ length: 20 }, (_, index) => ({ ...original.senses[0], meaningZh: `① 保留原义项，第${index}项。` }));
    const remote = github(snapshot([original]));
    const response = await collect(csrf); expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({ error: { code: "dictionary_sense_limit" } });
    expect(remote.state().current.entries).toEqual([original]); expect(remote.state().writes).toBe(0);
  });

  it("a duplicate selected card still requires current GitHub permission and the original publish rate", async () => {
    const csrf = await ownerSession(), remote = github();
    expect((await collect(csrf)).status).toBe(200);
    const originalFetch = remote.mock.getMockImplementation()!;
    remote.mock.mockImplementation(async (input, init) => new URL(String(input)).pathname === "/repos/zhuodashuai/zhuodashuai.github.io"
      ? Response.json({ message: "Forbidden" }, { status: 403 }) : originalFetch(input, init));
    expect((await collect(csrf)).status).toBe(403);
    remote.mock.mockImplementation(originalFetch);
    for (let count = 0; count < 8; count++) expect((await collect(csrf)).status).toBe(200);
    expect((await collect(csrf)).status).toBe(429); expect(remote.state().writes).toBe(1);
  });
});

describe("private selected dictionary collection", () => {
  it("appends selected contexts to a manual uppercase coach without replacing primary notes, POS, learning or folders", async () => {
    const auth = await register();
    const created = await member("/entries", { method: "POST", auth, body: { term: "COACH", partOfSpeech: "noun", meaning: "我的教练义", note: "私人笔记", mutationId: id() } });
    expect(created.status).toBe(200); const original = (await created.json() as { entry: PersonalEntry }).entry;
    expect((await member(`/reviews/${original.id}`, { method: "POST", auth, body: { rating: "good", revision: 0, mutationId: id() } })).status).toBe(200);
    const folderResponse = await member("/folders", { method: "POST", auth, body: { name: "阅读", mutationId: id() } });
    expect(folderResponse.status).toBe(200); const { folder } = await folderResponse.json() as any;
    expect((await member(`/folders/${folder.id}/entries`, { method: "POST", auth, body: { entryIds: [original.id], mode: "add", revision: folder.revision, mutationId: id() } })).status).toBe(200);
    const learning = await (await member("/learning", { auth })).json(), folders = await (await member("/folders", { auth })).json();
    const response = await select(auth); expect(response.status).toBe(200);
    const result = await response.json() as any;
    expect(result).toMatchObject({ added: 0, reused: 1, contextAdded: 1, selection: selection(), entries: [{ id: original.id, term: "COACH",
      partOfSpeech: "noun", meaning: "我的教练义", note: "私人笔记", sourceContexts: [{ term: "coach", collectionId: "local-dictionary", chapterId: "all",
        meaning: binding().row.meaning, partOfSpeech: "noun", exampleEn: binding().row.en, exampleZh: binding().row.zh, sourceTitle: "卓式词典·义项补充" }] }] });
    expect(result.entries[0].sourceContexts[0].entryId).toBe(`dictionary-sense:${binding().id}:${binding().rowSha256}`);
    expect(result.entries[0].createdAt).toBe(original.createdAt);
    expect(await (await member("/learning", { auth })).json()).toEqual(learning);
    expect(await (await member("/folders", { auth })).json()).toEqual(folders);
  });

  it("imports all six exact contexts and deduplicates fresh operations and mutation replays", async () => {
    const auth = await register();
    for (const row of QUERY_SCOPED_SENSE_BINDINGS) {
      const body = selectedBody(row.term), first = await select(auth, body); expect(first.status).toBe(200);
      const imported = await first.json() as any;
      expect(imported).toMatchObject({ added: 1, contextAdded: 1, entries: [{ term: row.term, partOfSpeech: row.row.partOfSpeech, meaning: row.row.meaning,
        sourceContexts: [{ exampleEn: row.row.en, exampleZh: row.row.zh, meaning: row.row.meaning, partOfSpeech: row.row.partOfSpeech }] }] });
      const noOp = await select(auth, selectedBody(row.term)); expect(noOp.status).toBe(200);
      expect(await noOp.json()).toMatchObject({ added: 0, reused: 1, contextAdded: 0 });
      const replay = await select(auth, body); expect(replay.status).toBe(200);
      expect(await replay.json()).toMatchObject({ added: 0, reused: 0, contextAdded: 0, entries: imported.entries });
    }
    expect((await list(auth)).entries).toHaveLength(6);
  });

  it("binds private mutation IDs to the exact selected sense and refuses replay after deletion", async () => {
    const auth = await register(), body = selectedBody(), response = await select(auth, body); expect(response.status).toBe(200);
    const current = (await response.json() as { entries: PersonalEntry[] }).entries[0];
    const other = await select(auth, selectedBody("tighten", body.mutationId)); expect(other.status).toBe(409);
    expect(await other.json()).toMatchObject({ error: { code: "idempotency_key_reused" } });
    expect((await member(`/entries/${current.id}`, { method: "DELETE", auth, body: { revision: current.revision, mutationId: id() } })).status).toBe(200);
    const removed = await select(auth, body); expect(removed.status).toBe(409);
    expect(await removed.json()).toMatchObject({ error: { code: "collected_sense_removed" } });
    expect((await list(auth)).entries).toEqual([]);
    expect((await select(auth)).status).toBe(200); expect((await list(auth)).entries).toHaveLength(1);
  });

  it("preserves deliberate blank POS/meaning and legacy DTOs when attaching the selected context", async () => {
    const auth = await register();
    const first = await select(auth), current = (await first.json() as { entries: PersonalEntry[] }).entries[0];
    const update = await member(`/entries/${current.id}`, { method: "PUT", auth, body: {
      term: current.term, revision: current.revision, partOfSpeech: "", meaning: "", note: "保留空释义", mutationId: id()
    } });
    expect(update.status).toBe(200);
    const response = await member("/dictionary-selections", { method: "POST", auth, headers: { "X-Wordbook-Fields": "" }, body: selectedBody() });
    expect(response.status).toBe(200);
    const result = await response.json() as any;
    expect(result).toMatchObject({ added: 0, contextAdded: 0, entries: [{ meaning: "", note: "保留空释义", meaningEdited: true,
      sourceContexts: [{ partOfSpeech: "noun", meaning: binding().row.meaning }] }] });
    expect(result.entries[0]).not.toHaveProperty("partOfSpeech");
    expect((await list(auth)).entries[0].partOfSpeech).toBe("");
  });

  it.each(["", "我的教练释义"])("new finite route only appends contexts to an unsourced manual primary: %j", async meaning => {
    const auth = await register();
    const response = await member("/entries", { method: "POST", auth, body: { term: "COACH", partOfSpeech: "", meaning, note: "保留私人空字段", mutationId: id() } });
    expect(response.status).toBe(200); const original = (await response.json() as { entry: PersonalEntry }).entry;
    expect(original).not.toHaveProperty("sourceContexts"); expect(original).not.toHaveProperty("meaningEdited");
    const selected = await select(auth); expect(selected.status).toBe(200);
    const entry = (await selected.json() as { entries: PersonalEntry[] }).entries[0];
    const { revision, updatedAt, sourceContexts, ...kept } = entry;
    const { revision: oldRevision, updatedAt: _oldAt, ...old } = original;
    expect(kept).toEqual(old); expect(revision).toBe(oldRevision + 1);
    expect(sourceContexts).toHaveLength(1); expect(sourceContexts![0]).toMatchObject({ meaning: binding().row.meaning, partOfSpeech: "noun" });
    expect(entry).not.toHaveProperty("meaningEdited"); expect(entry.meaning).toBe(meaning); expect(entry.partOfSpeech).toBe("");
  });

  it("keeps the old public /selections blank-fill behavior and strict external request shape unchanged", async () => {
    const auth = await register(), source = manualCoach();
    expect((await member("/entries", { method: "POST", auth, body: { term: "coach", meaning: "", mutationId: id() } })).status).toBe(200);
    const body = { entryIds: [source.id], collectionId: "main", chapterId: "all", mutationId: id() };
    const response = await member("/selections", { method: "POST", auth, body, publicSnapshot: snapshot([source]) });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ added: 0, contextAdded: 1, entries: [{ meaning: source.meaning, meaningEdited: false }] });
    for (const [path, forged] of [["/selections", { ...body, mutationId: id(), preserveExistingFields: true }],
      ["/dictionary-selections", { ...selectedBody(), preserveExistingFields: true }]]) {
      expect((await member(String(path), { method: "POST", auth, body: forged, publicSnapshot: snapshot([source]) })).status).toBe(400);
    }
  });

  it("validates the internal preservation flag strictly and binds mutation identity across modes", async () => {
    const auth = await register(), value = await resolveScopedDictionarySelection("coach", selection(), testEnv.ASSETS);
    const stub = testEnv.PERSONAL_WORDBOOK.get(testEnv.PERSONAL_WORDBOOK.idFromName(`user:${auth.user.id}`));
    const sessionHash = await sha256Hex(auth.cookie.slice(auth.cookie.indexOf("=") + 1));
    const call = (prepared: unknown) => stub.fetch(new Request("https://private.internal/select", { method: "POST", body: JSON.stringify({
      userId: auth.user.id, sessionHash, csrfToken: auth.csrfToken, authType: "member", prepared
    }) }));
    for (const preserveExistingFields of [false, "true", 1, null, {}]) {
      const response = await call({ ...prepareScopedPrivateSelection(value, id()), preserveExistingFields }); expect(response.status).toBe(400);
    }
    const prepared = prepareScopedPrivateSelection(value, id());
    expect((await call(prepared)).status).toBe(200);
    const { preserveExistingFields: _mode, ...oldMode } = prepared;
    const crossMode = await call(oldMode); expect(crossMode.status).toBe(409);
    expect(await crossMode.json()).toMatchObject({ error: { code: "idempotency_key_reused" } });
    const next = { ...oldMode, request: { ...oldMode.request, mutationId: id() } };
    expect((await call(next)).status).toBe(200);
    const reverse = await call({ ...next, preserveExistingFields: true }); expect(reverse.status).toBe(409);
    expect(await reverse.json()).toMatchObject({ error: { code: "idempotency_key_reused" } });
  });

  it("rejects anonymous/cross-origin/CSRF, arbitrary glosses and canonical poisoning before personal writes", async () => {
    expect((await member("/dictionary-selections", { method: "POST", body: selectedBody() })).status).toBe(401);
    const auth = await register();
    for (const headers of [{ Origin: "https://evil.example" }, { "X-CSRF-Token": "bad" }] as Record<string, string>[]) {
      expect((await member("/dictionary-selections", { method: "POST", auth, body: selectedBody(), headers })).status).toBe(403);
    }
    for (const body of [{ ...selectedBody(), meaning: "伪造" }, { ...selectedBody(), selection: { ...selection(), partOfSpeech: "verb" } }]) {
      expect((await member("/dictionary-selections", { method: "POST", auth, body })).status).toBe(400);
    }
    const poisoned = poisonedAssets((_path, data) => { if (data.sources) data.sources.mit.name = "Fake dictionary"; });
    expect((await member("/dictionary-selections", { method: "POST", auth, body: selectedBody(), assets: poisoned })).status).toBe(503);
    expect((await list(auth)).entries).toEqual([]);
  });

  it("allows the existing GitHub owner session privately and isolates another reader's cards", async () => {
    const csrfToken = await ownerSession(), owner: Auth = { user: { id: "github-owner" }, cookie: ownerCookie, csrfToken, authType: "github-owner" };
    const response = await select(owner); expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ added: 1, contextAdded: 1, entries: [{ term: "coach" }] });
    const reader = await register(); expect((await list(reader)).entries).toEqual([]);
    expect((await list(owner)).entries).toHaveLength(1);
  });
});
