import { canonicalizeLookupInput } from "./wordbook-schema.js?v=82";
import { personalDictionaryResult } from "./personal-dictionary.js?v=97";
import { chineseSearchPlan, chineseSearchHeads, chineseSearchSense, matchesChineseSearchEntry, matchesChineseSearchMeaning, requiresWholeChineseSourceAtom, matchesWholeChineseSourceAtom } from "./chinese-search.js?v=118";
import { searchEverydayDictionary, isSupersededChineseSenseHead, guardLegacySupplementaryResult,
  isRetainedCanonicalSenseHead, matchesRetainedCanonicalAlternative, sanitizeRetainedCanonicalResult,
  literalDictionarySpelling, everydayChineseEntries, everydayChineseQuery,
  isRejectedReviewedCanonicalVariant } from "./everyday-lookup.js?v=125";
import { chineseVariantRank, chineseVariantEvidence, parseChineseRanking, normalizeChineseRankingQuery,
  createChineseRankingContext } from "./chinese-ranking.js?v=118";
import { CHINESE_RANKING_RELEASE } from "./chinese-ranking-release.js?v=111";
import { hasSelectedCommonSensePlan, selectedCommonSenseCandidate, isSelectedCommonSenseCanonicalCandidate } from './selected-common-sense.js?v=125';
import { queryScopedBindingForQuery, isQueryScopedCanonicalCandidate, queryScopedSenseResult } from './query-scoped-senses.js?v=126';
import { rejectedReviewedDictionaryForms } from './dictionary-form-evidence.js?v=118';
import { reviewedEnglishSurfaceTarget, isReviewedEnglishSurfaceCandidate, authenticatedEnglishSurface } from './english-surface-variants.js?v=118';
import { readChineseQueryPacket, resetChineseQueryPacketCacheForTests } from './chinese-query-cache.js?v=126';
import { reviewedCanonicalFormTarget, isReviewedCanonicalFormCandidate,
  authenticatedReviewedCanonicalForm, reviewedCanonicalFormContent } from './reviewed-canonical-forms.js?v=125';
import { isLaundryHangSourceCandidate, authenticatedLaundryHangSource,
  rejectsLaundryPhraseRecovery, authenticatedLaundryPhraseTarget } from './english-laundry-phrase-evidence.js?v=125';

// Generated from this engine's complete source/import closure and catalogue
// inputs. The builder zeroes only this exact marker while computing its hash.
export const CHINESE_QUERY_ENGINE_BINDING = "ede1780e7a60df6e16e274c551b0c23997d31523310e523a2fea598c66bab6b0";

// Only versioned, public first-party files are read. No query, cookies, private
// cards or learning records are written to this cache or sent to a provider.
const MANIFEST_URL = new URL("../data/expanded-dictionary/manifest.json", import.meta.url);
const RANKING_ROOT = new URL("../data/chinese-search-ranking/", import.meta.url);
const BUCKETS = 128;
const CONTROL = /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u;
const BODY_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u;
const HAN = /\p{Script=Han}/u;
const HASH = /^[a-f0-9]{64}$/u;
const MAX_SHARD_BYTES = 8 * 1024 * 1024;
const MAX_MEMORY_BYTES = 32 * 1024 * 1024;
const MANIFEST_TTL_MS = 60_000;
let generation = 0;
let clients = new WeakMap();
const activeControllers = new Set();
// Only parseEnglish can create a provenance entry, after getJSON has verified
// the complete immutable English shard bytes. Display records expose no token.
const canonicalRecordOrigins = new WeakMap();
const queryScopedRecordOrigins = new WeakMap();
const manifestSourceOrigins = new WeakMap();
const rejectedFormRecords = new WeakMap();
const reviewedSurfaceRecords = new WeakMap();
const reviewedCanonicalFormRecords = new WeakMap();
const reviewedCanonicalFormResults = new WeakSet();
const laundryHangRecords = new WeakMap();
// Only this module's exact packaged lookups can authorize a formatting-only
// recovery. Caller-provided DTO fields cannot grant the same permission.
const packagedEnglishResults = new WeakSet();

function invalid(message = "本站扩展词典格式不正确，请刷新后重试。") {
  const error = new Error(message); error.code = "invalid_dictionary_data"; return error;
}
function stopped() { const error = new Error("查词已停止。"); error.name = "AbortError"; return error; }
function timedOut() { const error = new Error("本站扩展词典读取超时，请重试。"); error.code = "dictionary_timeout"; return error; }
function keys(value, required, optional = []) {
  if (!value || typeof value !== "object" || Array.isArray(value)
    || required.some(key => !Object.hasOwn(value, key))
    || Object.keys(value).some(key => !required.includes(key) && !optional.includes(key))) throw invalid();
}
function text(value, maximum, { empty = false, chinese = false, multiline = false } = {}) {
  if (typeof value !== "string" || value.length > maximum || (multiline ? BODY_CONTROL : CONTROL).test(value)
    || (!empty && !value.trim()) || (chinese && !HAN.test(value))) throw invalid();
  return value;
}
function array(value, maximum) { if (!Array.isArray(value) || value.length > maximum) throw invalid(); return value; }
function integer(value, maximum = 30_000_000) { if (!Number.isSafeInteger(value) || value < 0 || value > maximum) throw invalid(); return value; }
function lexical(value) {
  text(value, 200);
  if (!/[\p{Script=Latin}\d]/u.test(value) || HAN.test(value) || /[<>]|javascript\s*:/iu.test(value)) throw invalid();
  return value;
}
function spelling(value) {
  return value.normalize("NFKC").replace(/[‘’]/gu, "'").replace(/[“”]/gu, '"')
    .replace(/\s+/gu, " ").trim();
}
const fold = value => spelling(value).toLocaleLowerCase("en-US");
function bucketFor(value) {
  let hash = 2166136261;
  for (const char of value) { hash ^= char.codePointAt(0); hash = Math.imul(hash, 16777619) >>> 0; }
  return hash % BUCKETS;
}
function chineseTokens(query) {
  const tokens = new Set();
  for (const run of query.match(/\p{Script=Han}+/gu) || []) {
    const chars = [...run];
    if (chars.length === 1) tokens.add(chars[0]);
    else for (let index = 1; index < chars.length; index++) tokens.add(chars[index - 1] + chars[index]);
  }
  return [...tokens];
}
function sourceTable(value) {
  keys(value, [], Object.keys(value));
  if (!Object.keys(value).length || Object.keys(value).length > 16) throw invalid();
  const sources = new Map();
  for (const [key, source] of Object.entries(value)) {
    if (!/^[a-z][a-z0-9-]{0,31}$/u.test(key)) throw invalid();
    keys(source, ["name", "license", "url"], ["commit", "sha256"]);
    text(source.name, 100); text(source.license, 200);
    const url = text(source.url, 500);
    if (!/^https:\/\//u.test(url)) throw invalid();
    try { const parsed = new URL(url); if (parsed.username || parsed.password) throw invalid(); } catch { throw invalid(); }
    if (source.commit !== undefined && !/^[a-f0-9]{7,64}$/u.test(source.commit)) throw invalid();
    if (source.sha256 !== undefined && !HASH.test(source.sha256)) throw invalid();
    sources.set(key, Object.freeze({ name: source.name, license: source.license, url }));
  }
  return sources;
}
function parseManifest(payload, integritySha256) {
  keys(payload, ["schemaVersion", "version", "counts", "sources", "english", "chinese"]);
  if (payload.schemaVersion !== 2 || !HASH.test(payload.version)) throw invalid();
  keys(payload.counts, ["records", "englishKeys", "chineseTokens"]);
  integer(payload.counts.records, 200_000); integer(payload.counts.englishKeys, 1_000_000); integer(payload.counts.chineseTokens, 200_000);
  const sources = sourceTable(payload.sources);
  for (const [kind, data] of [["en", payload.english], ["zh", payload.chinese]]) {
    keys(data, ["buckets", "shards"]);
    if (data.buckets !== BUCKETS || array(data.shards, BUCKETS).length !== BUCKETS) throw invalid();
    let count = 0;
    data.shards.forEach((shard, index) => {
      keys(shard, ["bucket", "file", "sha256", "bytes", "count"]);
      if (shard.bucket !== index || shard.file !== `${payload.version}/${kind}-${String(index).padStart(3, "0")}.json`
        || !HASH.test(shard.sha256)) throw invalid();
      integer(shard.bytes, MAX_SHARD_BYTES); integer(shard.count, 200_000); count += shard.count;
    });
    if (count !== payload.counts[kind === "en" ? "englishKeys" : "chineseTokens"]) throw invalid();
  }
  const parsed = Object.freeze({ ...payload, sources, integritySha256 });
  // Display descriptors intentionally omit compiler provenance. Preserve the
  // complete verified source descriptor privately for exact scoped bindings.
  manifestSourceOrigins.set(parsed, new Map(Object.entries(payload.sources)
    .map(([key, source]) => [key, JSON.stringify(source)])));
  return parsed;
}
function variant(value, sources) {
  keys(value, ["partOfSpeech", "meaning", "source"]);
  text(value.partOfSpeech, 200, { empty: true }); text(value.meaning, 2000, { chinese: true, multiline: true });
  if (!sources.has(value.source)) throw invalid();
  return Object.freeze({ ...value });
}
function parseEnglish(payload, manifest, descriptor) {
  keys(payload, ["schemaVersion", "kind", "bucket", "records", "keys"]);
  if (payload.schemaVersion !== 2 || payload.kind !== "en" || payload.bucket !== descriptor.bucket) throw invalid();
  const records = new Map();
  for (const row of array(payload.records, 30_000)) {
    keys(row, ["id", "term", "partOfSpeech", "meaning", "forms", "source"], ["variants", "workbook", "seed"]);
    integer(row.id); lexical(row.term);
    if (row.id % BUCKETS !== bucketFor(fold(row.term)) || records.has(row.id)) throw invalid();
    text(row.partOfSpeech, 200, { empty: true }); text(row.meaning, 2000, { chinese: true, multiline: true });
    if (!manifest.sources.has(row.source)) throw invalid();
    array(row.forms, 64).forEach(lexical);
    const variants = (row.variants === undefined ? [] : array(row.variants, 8)).map(item => variant(item, manifest.sources));
    if (row.workbook !== undefined && typeof row.workbook !== "boolean") throw invalid();
    if (row.seed !== undefined) {
      keys(row.seed, ["rank", "forms", "workbook"]); integer(row.seed.rank, 200_000);
      array(row.seed.forms, 64).forEach(lexical);
      if (typeof row.seed.workbook !== "boolean") throw invalid();
    }
    const parsed = Object.freeze({ id: row.id, term: row.term, partOfSpeech: row.partOfSpeech,
      meaning: row.meaning, forms: Object.freeze([...row.forms]), source: row.source, variants: Object.freeze(variants) });
    const rejectedForms = rejectedReviewedDictionaryForms(row,manifest.version);
    if (rejectedForms.length) rejectedFormRecords.set(parsed,new Set(rejectedForms));
    if (isLaundryHangSourceCandidate(row.id,row.term)
      && authenticatedLaundryHangSource(JSON.stringify(row),manifest.version,manifest.integritySha256,
        JSON.stringify(descriptor),JSON.stringify(manifest.sources.get(row.source)))) {
      laundryHangRecords.set(parsed,manifest.integritySha256);
    }
    if (isReviewedEnglishSurfaceCandidate(row.id, row.term)) {
      const surface = authenticatedEnglishSurface(JSON.stringify(row), manifest.version, manifest.integritySha256,
        JSON.stringify(descriptor), JSON.stringify(manifest.sources.get(row.source)));
      if (surface) reviewedSurfaceRecords.set(parsed, Object.freeze({ surface, manifestSha256: manifest.integritySha256 }));
    }
    if (isReviewedCanonicalFormCandidate(row.id, row.term)) {
      const surface = authenticatedReviewedCanonicalForm(JSON.stringify(row), manifest.version, manifest.integritySha256,
        JSON.stringify(descriptor), JSON.stringify(manifest.sources.get(row.source)));
      if (surface) reviewedCanonicalFormRecords.set(parsed, Object.freeze({surface,manifestSha256:manifest.integritySha256}));
    }
    if (isSelectedCommonSenseCanonicalCandidate(row.id, row.term)) canonicalRecordOrigins.set(parsed, Object.freeze({ manifestVersion: manifest.version,
      bucket: descriptor.bucket, file: descriptor.file, sha256: descriptor.sha256, bytes: descriptor.bytes,
      rawRecordJSON: JSON.stringify(row) }));
    if (isQueryScopedCanonicalCandidate(row.id, row.term)) queryScopedRecordOrigins.set(parsed, Object.freeze({
      manifestVersion: manifest.version, manifestSha256: manifest.integritySha256,
      descriptorJSON: JSON.stringify(descriptor), sourceDescriptorJSON: manifestSourceOrigins.get(manifest)?.get(row.source),
      rawRecordJSON: JSON.stringify(row),
    }));
    records.set(row.id, parsed);
  }
  const lookup = new Map();
  for (const item of array(payload.keys, 40_000)) {
    if (!Array.isArray(item) || item.length !== 2) throw invalid();
    const [key, refs] = item; lexical(key);
    if (fold(key) !== key || bucketFor(key) !== descriptor.bucket || lookup.has(key) || !array(refs, 100).length) throw invalid();
    const parsed = refs.map(ref => {
      keys(ref, ["id", "kind"], ["term", "partOfSpeech", "meaning"]);
      if (!records.has(ref.id) || !["canonical", "form", "context"].includes(ref.kind)) throw invalid();
      const target = records.get(ref.id);
      if (ref.kind === "canonical" && fold(target.term) !== key) throw invalid();
      if (ref.kind === "form" && !target.forms.some(form => fold(form) === key)) throw invalid();
      if (ref.term !== undefined && fold(lexical(ref.term)) !== key) throw invalid();
      if (ref.kind === "context") {
        text(ref.partOfSpeech, 200, { empty: true }); text(ref.meaning, 2000, { chinese: true, multiline: true });
        if (!manifest.sources.has("public")) throw invalid();
      } else if (ref.partOfSpeech !== undefined || ref.meaning !== undefined) throw invalid();
      return Object.freeze({ ...ref });
    });
    lookup.set(key, Object.freeze(parsed));
  }
  if (lookup.size !== descriptor.count) throw invalid();
  return { records, lookup };
}
function parseChinese(payload, manifest, descriptor) {
  keys(payload, ["schemaVersion", "kind", "bucket", "postings"]);
  if (payload.schemaVersion !== 2 || payload.kind !== "zh" || payload.bucket !== descriptor.bucket) throw invalid();
  const postings = new Map();
  for (const item of array(payload.postings, 100_000)) {
    if (!Array.isArray(item) || item.length !== 2) throw invalid();
    const [token, ids] = item;
    if (typeof token !== "string" || !/^\p{Script=Han}{1,2}$/u.test(token) || bucketFor(token) !== descriptor.bucket || postings.has(token)) throw invalid();
    let previous = -1;
    for (const id of array(ids, manifest.counts.records)) { integer(id); if (id <= previous) throw invalid(); previous = id; }
    postings.set(token, ids);
  }
  if (postings.size !== descriptor.count) throw invalid();
  return postings;
}
function clientFor(fetchImpl) {
  if (typeof fetchImpl !== "function") throw new Error("当前环境无法读取本站词典。");
  let client = clients.get(fetchImpl);
  if (!client) { client = { manifest: null, manifestAt: 0, manifestLoad: null, shards: new Map(), pending: new Map(), failed: new Set(), bytes: 0 }; clients.set(fetchImpl, client); }
  return client;
}
function deadline(operation, timeoutMs, controller) {
  let timer;
  const limit = new Promise((_, reject) => { timer = setTimeout(() => { controller?.abort(); reject(timedOut()); }, timeoutMs); });
  return Promise.race([operation, limit]).finally(() => clearTimeout(timer));
}
async function readBytes(response, maximum) {
  // Fetch exposes a decoded body while Content-Length may describe its outer
  // HTTP gzip/br representation. Bound that header only for identity bodies;
  // the streamed decoded bytes and exact asset digest are always checked.
  const encoding = response.headers?.get?.("content-encoding")?.trim().toLowerCase();
  if ((!encoding || encoding === "identity") && Number(response.headers?.get?.("content-length")) > maximum) throw invalid();
  if (response.body?.getReader) {
    const reader = response.body.getReader(); const chunks = []; let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read(); if (done) break;
        total += value.byteLength; if (total > maximum) { await reader.cancel(); throw invalid(); }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    const result = new Uint8Array(total); let offset = 0;
    for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.byteLength; }
    return result;
  }
  const result = new TextEncoder().encode(await response.text());
  if (result.byteLength > maximum) throw invalid();
  return result;
}
async function getJSON(url, { fetchImpl, timeoutMs, descriptor, reload = false, onIntegrity }) {
  const controller = new AbortController(); activeControllers.add(controller);
  const operation = (async () => {
    const response = await fetchImpl(url, { cache: descriptor ? (reload ? "reload" : "force-cache") : "no-cache", credentials: "omit", signal: controller.signal });
    if (!response?.ok) { const error = new Error(`本站扩展词典暂时读取失败（${response?.status || "network"}），请重试。`); error.code = "dictionary_network"; throw error; }
    const bytes = await readBytes(response, descriptor ? descriptor.bytes : 256 * 1024);
    if (descriptor || onIntegrity) {
      if (descriptor && bytes.byteLength !== descriptor.bytes || !globalThis.crypto?.subtle) throw invalid();
      const digest = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map(byte => byte.toString(16).padStart(2, "0")).join("");
      if (descriptor && digest !== descriptor.sha256) throw invalid("本站扩展词典校验失败，请刷新后重试。");
      onIntegrity?.(digest);
    }
    try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); } catch { throw invalid(); }
  })();
  try { return await deadline(operation, timeoutMs, controller); }
  finally { activeControllers.delete(controller); }
}
async function manifestFor(client, fetchImpl, timeoutMs) {
  if (client.manifest && Date.now() - client.manifestAt < MANIFEST_TTL_MS) return client.manifest;
  if (client.manifestLoad) return client.manifestLoad;
  const startGeneration = generation;
  const loading = (async () => {
    try {
      let integritySha256;
      const payload = await getJSON(MANIFEST_URL, { fetchImpl, timeoutMs: Math.min(timeoutMs, 2500), onIntegrity: digest => { integritySha256 = digest; } });
      const parsed = parseManifest(payload, integritySha256);
      if (generation === startGeneration) { client.manifest = parsed; client.manifestAt = Date.now(); }
      return parsed;
    } catch (error) {
      // A malformed new manifest must fail closed, not silently hide corruption.
      if (error.code !== "invalid_dictionary_data" && client.manifest) return client.manifest;
      throw error;
    } finally { if (client.manifestLoad === loading) client.manifestLoad = null; }
  })();
  client.manifestLoad = loading; return loading;
}
async function shardFor(kind, bucket, manifest, client, fetchImpl, timeoutMs) {
  const descriptor = manifest[kind === "en" ? "english" : "chinese"].shards[bucket];
  const cacheKey = `${manifest.version}:${kind}:${descriptor.sha256}`;
  if (client.shards.has(cacheKey)) {
    const cached = client.shards.get(cacheKey); client.shards.delete(cacheKey); client.shards.set(cacheKey, cached); return cached.value;
  }
  if (client.pending.has(cacheKey)) return client.pending.get(cacheKey);
  const startGeneration = generation;
  const loading = (async () => {
    const payload = await getJSON(new URL(descriptor.file, MANIFEST_URL), { fetchImpl, timeoutMs, descriptor, reload: client.failed.has(cacheKey) });
    const value = kind === "en" ? parseEnglish(payload, manifest, descriptor) : parseChinese(payload, manifest, descriptor);
    if (generation === startGeneration) {
      while (client.bytes + descriptor.bytes > MAX_MEMORY_BYTES && client.shards.size) {
        const key = client.shards.keys().next().value; client.bytes -= client.shards.get(key).bytes; client.shards.delete(key);
      }
      client.shards.set(cacheKey, { value, bytes: descriptor.bytes }); client.bytes += descriptor.bytes;
      client.failed.delete(cacheKey);
    }
    return value;
  })().catch(error => {
    if (generation === startGeneration) {
      client.failed.add(cacheKey);
      if (client.failed.size > 256) client.failed.delete(client.failed.values().next().value);
    }
    throw error;
  }).finally(() => { if (client.pending.get(cacheKey) === loading) client.pending.delete(cacheKey); });
  client.pending.set(cacheKey, loading); return loading;
}
function waitFor(promise, signal, timeoutMs) {
  if (signal?.aborted) return Promise.reject(stopped());
  let rejectStop;
  const cancelled = new Promise((_, reject) => { rejectStop = reject; });
  const stop = () => rejectStop(stopped()); signal?.addEventListener("abort", stop, { once: true });
  return deadline(Promise.race([promise, cancelled]), timeoutMs).then(value => {
    if (signal?.aborted) throw stopped(); return value;
  }).finally(() => signal?.removeEventListener("abort", stop));
}
function readable(record, selected) {
  // MIT definitions use compact POS-labelled lines. Reuse the existing display
  // formatter, but never relabel provenance or number an already numbered card.
  if (!["mit", "core", "pos-reviewed", "grammar-reviewed", "pos-notation-reviewed"].includes(selected.source) || /^\s*(?:[①-⑳]|\d+[.、])/u.test(selected.meaning)) return selected;
  const formatted = personalDictionaryResult({ word: record.term, partOfSpeech: selected.partOfSpeech, meaning: selected.meaning });
  return formatted ? { ...selected, partOfSpeech: formatted.partOfSpeech || selected.partOfSpeech,
    meaning: formatted.meaning.length <= 2000 ? formatted.meaning : selected.meaning } : selected;
}
function display(record, selected, manifest, matchedForm) {
  const source = manifest.sources.get(selected.source);
  const formatted = readable(record, selected);
  const result = { term: record.term, partOfSpeech: formatted.partOfSpeech, meaning: formatted.meaning,
    source: source.name, license: source.license, url: source.url };
  if (matchedForm) result.matchedForm = matchedForm;
  const alternatives = [record, ...record.variants].filter(item =>
    (item.source !== selected.source || item.meaning !== selected.meaning || item.partOfSpeech !== selected.partOfSpeech)
    // The immutable source row remains in the data for attribution/rebuilds.
    // Repeating its identical gloss with an empty label is not another sense.
    && !((selected.source === "pos-reviewed" || selected.source === "grammar-reviewed" && item.source === "mit")
      && item.meaning === selected.meaning && !item.partOfSpeech.trim()))
    .map(item => { const provenance = manifest.sources.get(item.source), formatted = readable(record, item); return { partOfSpeech: formatted.partOfSpeech, meaning: formatted.meaning,
      source: provenance.name, license: provenance.license, url: provenance.url }; });
  if (alternatives.length) result.alternatives = alternatives;
  // An unapproved primary can still be rejected by the English-form guard.
  // Chinese candidates are restricted before matching below. Never expose an
  // unapproved side alternative alongside an approved retained primary.
  return sanitizeRetainedCanonicalResult(result) || result;
}
function ambiguous() {
  const error = new Error("这个形式对应多个词或语境，请输入英文原形；本次没有自动选取。");
  error.code = "ambiguous_dictionary_match"; return error;
}
async function englishSearch(query, context) {
  const { manifest, client, fetchImpl, timeoutMs, exactQuery } = context;
  // Preserve literal dotted abbreviations before trying pasted sentence-edge
  // punctuation. The schema's editor normalizer intentionally treats phrases
  // more narrowly; dictionary search can ignore a final comma without changing
  // the saved headword, internal apostrophes, hyphens, plus signs or slashes.
  const literal = fold(query);
  let decorated = exactQuery;
  // Keep an abbreviation's lexical period when removing sentence decoration.
  for (let pass = 0; pass < 2; pass++) {
    decorated = decorated.replace(/^["']+|["']+$/gu, "").trim()
      .replace(/[!,?;:，。！？；：]+$/gu, "").trim();
  }
  const unwrapped = exactQuery.replace(/^["']+|["',.!?;:，。！？；：]+$/gu, "").trim();
  const canonical = canonicalizeLookupInput(unwrapped || exactQuery);
  const candidates = [{ key: literal, exact: exactQuery }];
  if (!context.literalOnly) {
    candidates.push({ key: fold(decorated), exact: decorated }, { key: fold(canonical), exact: canonical });
    for (const value of [decorated, canonical]) {
      const ordinary = value.replace(/[\u2010\u2011]/gu, "-").replace(/[\u201b\u02bc]/gu, "'")
        .replace(/[\u00ad\u200b\u2060\ufeff]/gu, "");
      candidates.push({ key: fold(ordinary), exact: ordinary, typographyFallback: ordinary !== value });
    }
  }
  const seen = new Set(), wanted = candidates.filter(candidate => {
    if (!candidate.key || seen.has(candidate.key)) return false;
    seen.add(candidate.key); return true;
  });
  const rows = [];
  for (let index = 0; index < wanted.length; index++) {
    // A true literal head needs no normalized alternative. Loading that shard
    // first would let an unrelated failure or timeout hide a healthy exact hit.
    // Keep a literal form/context pending until the normalized canonical check.
    const { key, exact: exactSpelling, typographyFallback } = wanted[index];
    const packaged = typographyFallback && searchEverydayDictionary(exactSpelling);
    if (packaged) { packagedEnglishResults.add(packaged); return packaged; }
    const shard = await shardFor("en", bucketFor(key), manifest, client, fetchImpl, timeoutMs);
    const refs = (shard.lookup.get(key) || []).filter(ref => ref.kind !== 'form'
      || !rejectedFormRecords.get(shard.records.get(ref.id))?.has(key));
    const row = { refs, shard, key }; rows.push(row);
    const canonicalRefs = row.refs.filter(ref => ref.kind === "canonical");
    if (canonicalRefs.length) {
      const precise = canonicalRefs.filter(ref => spelling(row.shard.records.get(ref.id).term) === exactSpelling);
      const options = precise.length ? precise : canonicalRefs;
      if (new Set(options.map(ref => ref.id)).size > 1) throw ambiguous();
      const record = row.shard.records.get(options[0].id);
      if (context.reviewedSurface) {
        const origin = reviewedSurfaceRecords.get(record);
        if (origin?.surface !== context.reviewedSurface || origin.manifestSha256 !== manifest.integritySha256) {
          return { query, results: [], hasMore: false };
        }
      }
      return { query, results: [display(record, record, manifest)], hasMore: false };
    }
  }
  if (context.literalOnly) return { query, results: [], hasMore: false };
  const row = rows.find(item => item.refs.length);
  if (!row) {
    if (context.disableRecovery) return { query, results: [], hasMore: false };
    const ordinary = decorated.replace(/[\u2010\u2011]/gu, "-").replace(/[\u201b\u02bc]/gu, "'")
      .replace(/[\u00ad\u200b\u2060\ufeff]/gu, "");
    const wrapped = await wrappedEnglishWord(query, ordinary, context);
    return wrapped || await reviewedEnglishSurface(query, ordinary, context) || inflectedEnglishPhrase(query, ordinary, context);
  }
  if (new Set(row.refs.map(ref => ref.id)).size > 1) throw ambiguous();
  const contexts = row.refs.filter(ref => ref.kind === "context");
  if (new Set(contexts.map(ref => `${ref.partOfSpeech}\n${ref.meaning}`)).size > 1) throw ambiguous();
  const ref = contexts[0] || row.refs[0], record = row.shard.records.get(ref.id);
  if (ref.kind === 'form' && reviewedCanonicalFormTarget(row.key) === record.term) {
    const origin = reviewedCanonicalFormRecords.get(record);
    const content = reviewedCanonicalFormContent(row.key);
    if (!content || origin?.surface !== row.key || origin.manifestSha256 !== manifest.integritySha256) {
      const error = new Error('该词形的完整来源尚未核对，请输入英文原形查询。');
      error.code = 'unreviewed_dictionary_form'; throw error;
    }
    const result = {query,results:[{...content,matchedForm:context.originalInput}],hasMore:false};
    reviewedCanonicalFormResults.add(result); return result;
  }
  const selected = ref.kind === "context" ? { partOfSpeech: ref.partOfSpeech, meaning: ref.meaning, source: "public" } : record;
  return { query, results: [display(record, selected, manifest, ref.term || query)], hasMore: false };
}
function guardedEnglishResult(result) {
  return packagedEnglishResults.has(result) || reviewedCanonicalFormResults.has(result) ? result : guardLegacySupplementaryResult(result);
}
async function reviewedEnglishSurface(query, value, context) {
  const surface = fold(value), target = reviewedEnglishSurfaceTarget(surface);
  if (!target) return null;
  if (context.signal?.aborted) throw stopped();
  // Never borrow a packaged/form/context answer or an approximately matching
  // target. The nested lookup accepts only this source-branded literal record.
  const found = await englishSearch(fold(target), { ...context, exactQuery: target,
    literalOnly: true, disableRecovery: true, reviewedSurface: surface });
  if (!found.results.length) return null;
  return { query, results: found.results.map(row => ({ ...row, matchedForm: context.originalInput })), hasMore: false };
}
async function exactEnglishTarget(value, context, { allowForms = false } = {}) {
  const packaged = searchEverydayDictionary(value);
  if (packaged) { packagedEnglishResults.add(packaged); return packaged; }
  return englishSearch(fold(value), { ...context, exactQuery: value, literalOnly: !allowForms, disableRecovery: true });
}
async function wrappedEnglishWord(query, value, context) {
  // Only a hyphen followed by layout whitespace inside one token is eligible.
  // Test both spellings against real entries; never join arbitrary word spaces.
  const match = value.match(/^([\p{Script=Latin}\p{Mark}]+(?:['-][\p{Script=Latin}\p{Mark}]+)*)-\s+([\p{Script=Latin}\p{Mark}]+(?:['-][\p{Script=Latin}\p{Mark}]+)*)$/u);
  if (!match) return null;
  const matches = new Map();
  for (const target of [`${match[1]}-${match[2]}`, `${match[1]}${match[2]}`]) {
    if (context.signal?.aborted) throw stopped();
    const found = await exactEnglishTarget(target, context, { allowForms: true });
    if (found.results.length) matches.set(JSON.stringify(found.results), found);
  }
  if (matches.size > 1) throw ambiguous();
  const found = matches.values().next().value;
  if (!found) return null;
  const result = { query, results: found.results, hasMore: false };
  if (packagedEnglishResults.has(found)) packagedEnglishResults.add(result);
  return result;
}
const verbRole = value => typeof value === "string" && (/\bverb\b/iu.test(value)
  || /(?:^|[\s·/,;])v(?:t|i)?\.(?:$|[\s·/,;])/iu.test(value));
async function inflectedEnglishPhrase(query, value, context) {
  // Both proofs are required: an authenticated verb-form index for the first
  // token, then a complete verb phrase with the unchanged remainder.
  const parts = value.match(/^([\p{Script=Latin}\p{Mark}]+(?:['-][\p{Script=Latin}\p{Mark}]+)*)\s+(.+)$/u);
  if (!parts || value.split(/\s+/u).length > 8) return { query, results: [], hasMore: false };
  const first = fold(parts[1]), { manifest, client, fetchImpl, timeoutMs } = context;
  const shard = await shardFor("en", bucketFor(first), manifest, client, fetchImpl, timeoutMs);
  const sourceRecords = (shard.lookup.get(first) || []).filter(ref => ref.kind === "form"
      && !rejectedFormRecords.get(shard.records.get(ref.id))?.has(first))
    .map(ref => shard.records.get(ref.id)).filter(record => verbRole(record.partOfSpeech) && fold(record.term) !== first);
  const lemmas = new Set(sourceRecords.map(record=>record.term));
  const matches = new Map();
  for (const lemma of lemmas) {
    if (context.signal?.aborted) throw stopped();
    const found = await exactEnglishTarget(`${lemma} ${parts[2]}`, context);
    if (!found.results.length || !found.results.every(row => verbRole(row.partOfSpeech))) continue;
    // A genuine execution-sense hanged relation cannot authorize laundry
    // drying. This private source proof applies only to the exact new phrase;
    // complete literal/form matches and every other hang context run unchanged.
    if (packagedEnglishResults.has(found) && rejectsLaundryPhraseRecovery(first,fold(`${lemma} ${parts[2]}`))) {
      if (!authenticatedLaundryPhraseTarget() || !sourceRecords.filter(record=>record.term===lemma)
        .every(record=>laundryHangRecords.get(record)===manifest.integritySha256)) {
        const error=new Error('该短语词形的完整语境尚未核对，请输入英文原形查询。');
        error.code='unreviewed_dictionary_form';throw error;
      }
      continue;
    }
    // A new derivation cannot borrow a closed, newly selected reviewed sense.
    // Its old-source identity must pass the existing form guard as well.
    const allowed = guardLegacySupplementaryResult(found);
    matches.set(JSON.stringify(allowed.results), allowed);
  }
  if (matches.size > 1) throw ambiguous();
  const found = matches.values().next().value;
  return found ? { query, results: found.results.map(row => ({ ...row, matchedForm: value })), hasMore: false }
    : { query, results: [], hasMore: false };
}
async function parallel(items, concurrency, callback) {
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) { const item = items[cursor++]; await callback(item); }
  }));
}
async function rankingFor(manifest, client, fetchImpl, timeoutMs) {
  if (manifest.version !== CHINESE_RANKING_RELEASE.dictionaryVersion) return null;
  if (manifest.integritySha256 !== CHINESE_RANKING_RELEASE.sourceManifestSha256
    || manifest.counts.records !== CHINESE_RANKING_RELEASE.records) throw invalid("中文检索索引与当前词典不一致，请更新后重试。");
  if (client.ranking) return client.ranking;
  if (client.rankingLoad) return client.rankingLoad;
  const startGeneration = generation;
  const controller = new AbortController(); activeControllers.add(controller);
  const operation = (async () => {
    const descriptor = CHINESE_RANKING_RELEASE;
    const response = await fetchImpl(new URL(descriptor.file, RANKING_ROOT), {
      cache: client.rankingFailed ? "reload" : "force-cache", credentials: "omit", signal: controller.signal,
    });
    if (!response?.ok) { const error = new Error("中文完整检索索引暂时读取失败，请重试。"); error.code = "dictionary_network"; throw error; }
    const bytes = await readBytes(response, descriptor.bytes);
    if (bytes.byteLength !== descriptor.bytes || !globalThis.crypto?.subtle) throw invalid();
    const digest = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map(byte => byte.toString(16).padStart(2, "0")).join("");
    if (digest !== descriptor.sha256) throw invalid("中文检索索引校验失败，请刷新后重试。");
    if (typeof DecompressionStream !== "function") throw new Error("当前浏览器不支持完整中文检索，请更新浏览器后重试。");
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    const unpacked = await readBytes(new Response(stream), descriptor.uncompressedBytes);
    if (unpacked.byteLength !== descriptor.uncompressedBytes) throw invalid();
    let payload;
    try { payload = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(unpacked)); } catch { throw invalid(); }
    const value = { records: parseChineseRanking(payload, manifest) };
    if (generation === startGeneration) { client.ranking = value; client.rankingFailed = false; }
    return value;
  })();
  const loading = deadline(operation, timeoutMs, controller).catch(error => { if (generation === startGeneration) client.rankingFailed = true; throw error; })
    .finally(() => { activeControllers.delete(controller); if (client.rankingLoad === loading) client.rankingLoad = null; });
  client.rankingLoad = loading;
  return client.rankingLoad;
}

// This complete corpus is the candidate universe. Editorial query families
// add supported one-hop associations; they never restrict its heads or POS.
function integratedCorpus(ranking, manifest) {
  if (ranking.integratedCorpus) return ranking.integratedCorpus;
  const corpus = new Map(), sourceRows = [], byTerm = new Map();
  for (const record of ranking.records.values()) {
    byTerm.set(spelling(record.term), record);
    if (isSupersededChineseSenseHead(record.term)) continue;
    const variants = [record, ...record.variants].filter(item => !isRejectedReviewedCanonicalVariant(record,item,manifest)
      && (!isRetainedCanonicalSenseHead(record.term)
      || matchesRetainedCanonicalAlternative(record.term, display(record, item, manifest))));
    if (!variants.length) continue;
    const [primary, ...alternatives] = variants;
    corpus.set(record.id, { id: record.id, term: record.term, ...primary, variants: alternatives });
    sourceRows.push({ record, variants });
  }
  const everyday = everydayChineseEntries();
  everyday.forEach((entry, index) => {
    const dto = entry.result;
    corpus.set(`everyday:${index}`, { term: dto.term, partOfSpeech: dto.partOfSpeech,
      meaning: dto.meaning, source: "approved-everyday", variants: [] });
  });
  const textByMeaning = new Map();
  const searchText = meaning => {
    if (!textByMeaning.has(meaning)) textByMeaning.set(meaning, meaning.normalize("NFKC").toLowerCase());
    return textByMeaning.get(meaning);
  };
  const searchRows = [...corpus].map(([key, record]) => ({ key, record,
    text: [record, ...(record.variants || [])].map(item => searchText(item.meaning)).join("\u0000") }));
  const value = { corpus, sourceRows, byTerm, everyday, searchRows, textByMeaning };
  ranking.integratedCorpus = value;
  return value;
}

async function authenticatedCommonProjections(terms, prepared, context) {
  const wanted = terms.filter(term => hasSelectedCommonSensePlan(term));
  const projections = new Map();
  if (!wanted.length) return projections;
  const { manifest, client, fetchImpl, timeoutMs, signal } = context;
  const candidates = prepared.everyday.map(entry => prepared.byTerm.get(spelling(entry.result.term)))
    .filter(record => record && isSelectedCommonSenseCanonicalCandidate(record.id, record.term));
  const shards = new Map();
  await parallel([...new Set(candidates.map(record => record.id % BUCKETS))], 6, async bucket => {
    if (signal?.aborted) throw stopped();
    shards.set(bucket, await shardFor("en", bucket, manifest, client, fetchImpl, timeoutMs));
  });
  if (signal?.aborted) throw stopped();
  for (const candidate of candidates) {
    const record = shards.get(candidate.id % BUCKETS).records.get(candidate.id);
    for (const term of wanted) {
      const projection = selectedCommonSenseCandidate(record, canonicalRecordOrigins.get(record), term);
      if (projection?.directTerms.includes(term)) projections.set(`${term}\u0000${spelling(record.term)}`, projection.result);
    }
  }
  return projections;
}

function sourceMatchEvidence(record, selected, term) {
  const plan = chineseSearchPlan(term), sense = plan?.term === term ? chineseSearchSense(term) : null;
  if (!sense || !matchesChineseSearchEntry(record.term, selected.meaning, term, selected.partOfSpeech, selected.source)) return {};
  return { matchedPartOfSpeech: sense.pos, matchedSense: sense.sense,
    matchedExampleSenseIds: (sense.exampleSenses?.[fold(record.term)] || []).map(item => item.id),
    matchedExampleSenseEvidence: structuredClone(sense.exampleSenses?.[fold(record.term)] || []) };
}

// Only an exact admitted Chinese query can select these authored senses. The
// complete canonical record must come from this module's SHA-checked parser;
// a ranking DTO, copied origin or browser-supplied gloss grants no authority.
async function authenticatedQueryScopedProjection(query, context) {
  const binding = queryScopedBindingForQuery(query);
  if (!binding) return null;
  const { manifest, client, fetchImpl, timeoutMs, signal } = context;
  if (manifest.version !== binding.canonicalManifestVersion
    || manifest.integritySha256 !== binding.canonicalManifestSha256) return null;
  const descriptor = manifest.english.shards[binding.canonicalShard.bucket];
  if (!descriptor || JSON.stringify({ bucket: descriptor.bucket, file: descriptor.file,
    sha256: descriptor.sha256, bytes: descriptor.bytes }) !== JSON.stringify(binding.canonicalShard)) throw invalid();
  const shard = await shardFor('en', descriptor.bucket, manifest, client, fetchImpl, timeoutMs);
  if (signal?.aborted) throw stopped();
  const record = shard.records.get(binding.canonicalId), origin = queryScopedRecordOrigins.get(record);
  if (!record || record.term !== binding.term || !origin
    || origin.manifestVersion !== binding.canonicalManifestVersion
    || origin.manifestSha256 !== binding.canonicalManifestSha256
    || origin.descriptorJSON !== JSON.stringify(descriptor)
    || origin.sourceDescriptorJSON !== binding.canonicalSourceDescriptorJSON
    || origin.rawRecordJSON !== binding.canonicalRecordJSON) throw invalid();
  const dto = queryScopedSenseResult(binding, query);
  if (!dto) throw invalid();
  return { record, dto, aliases: binding.row.chineseAliases };
}

async function integratedChineseMatches(query, ranking, context) {
  if (ranking.lastChineseQuery?.query === query) return ranking.lastChineseQuery;
  const prepared = integratedCorpus(ranking, context.manifest);
  const relevantCorpus = needles => {
    const folded = (Array.isArray(needles) ? needles : [needles]).map(needle => needle.normalize("NFKC").toLowerCase());
    return new Map(prepared.searchRows.filter(row => folded.some(needle => row.text.includes(needle))).map(row => [row.key, row.record]));
  };
  const requested = everydayChineseQuery(query) || query;
  // Normalisation needs every possible complete/base atom, not unrelated rows.
  // This exact text prefilter has no head, POS, window or candidate-count cap.
  let evidence = prepared.corpus;
  if (/[的地]$/u.test(requested) && [...requested].length > 1) {
    const base = requested.slice(0, -1), proposedBase = chineseSearchPlan(base);
    const grammaticalAliases = proposedBase?.term === base ? proposedBase.aliases : [];
    evidence = relevantCorpus([base, ...grammaticalAliases]);
  }
  const normalized = normalizeChineseRankingQuery(requested, evidence);
  const term = normalized.term;
  const proposed = chineseSearchPlan(term), plan = proposed?.term === term ? proposed : null;
  const aliases = [...new Set(plan?.aliases || [])].filter(alias => alias !== term);
  const rankContext = createChineseRankingContext(term, relevantCorpus(term), { partOfSpeechHint: normalized.partOfSpeechHint });
  const needles = [...new Set([term, ...aliases])]
    .map(value => value.normalize("NFKC").toLowerCase());
  const common = await authenticatedCommonProjections([term, ...aliases], prepared, context);
  const scoped = await authenticatedQueryScopedProjection(query, context);
  if (context.signal?.aborted) throw stopped();
  const best = new Map();
  const keep = candidate => {
    if (!Number.isFinite(candidate.score)) return;
    const key = spelling(candidate.term), old = best.get(key);
    if (!old || candidate.score < old.score || candidate.score === old.score && candidate.sourcePriority < old.sourcePriority) best.set(key, candidate);
  };
  const score = (record, selected, dto, declaredAliases, sourcePriority, order) => {
    // This is a complete lexical prefilter, not a head or download budget:
    // every literal and independently approved complete alias remains
    // eligible. Most of the 102k rows need no definition-atom parsing at all.
    const searchable = prepared.textByMeaning.get(selected.meaning) || selected.meaning.normalize("NFKC").toLowerCase();
    if (!needles.some(needle => searchable.includes(needle))
      && !declaredAliases?.some(alias => alias === term || aliases.includes(alias))) return;
    const matches = [];
    const direct = chineseVariantEvidence(selected.meaning, term, selected.partOfSpeech,
      { context: rankContext, partOfSpeechHint: normalized.partOfSpeechHint });
    if (direct !== null && (!requiresWholeChineseSourceAtom(term, { literal: true })
      || matchesWholeChineseSourceAtom(selected.meaning, term, selected.partOfSpeech))) {
      matches.push({ score: direct.rank, matchKind: direct.kind, matchedChinese: term, related: false });
    }
    if (declaredAliases?.includes(term)) matches.push({ score: 0.25, matchedChinese: term, related: true });
    for (const alias of aliases) {
      // Associations require complete source atoms (or an explicitly approved
      // complete alias). A compound or negated mention cannot grant a synonym.
      if (requiresWholeChineseSourceAtom(alias)
        ? matchesWholeChineseSourceAtom(selected.meaning, alias, selected.partOfSpeech)
        : matchesChineseSearchMeaning(selected.meaning, alias)) {
        const evidence = chineseVariantEvidence(selected.meaning, alias, selected.partOfSpeech,
          { partOfSpeechHint: normalized.partOfSpeechHint });
        if (evidence !== null) matches.push({ score: evidence.rank + 0.25, matchKind: evidence.kind, matchedChinese: alias, related: true });
      }
      if (declaredAliases?.includes(alias)) matches.push({ score: 0.25, matchedChinese: alias, related: true });
    }
    // Complete, explicitly approved intentions break equal strong-match ties;
    // an explanatory mention never grants an intention or changes source choice.
    const intentPriority = sourcePriority === 0 && declaredAliases?.some(alias => alias === term || aliases.includes(alias)) ? 0 : 1;
    for (const match of matches) keep({ term: record.term, record, selected, dto, sourcePriority, intentPriority, order, ...match });
  };
  for (const { record, variants } of prepared.sourceRows) {
    if (scoped && record.id === scoped.record.id && record.term === scoped.record.term) continue;
    for (const selected of variants) score(record, selected, null, null, 1, record.id);
  }
  prepared.everyday.forEach((entry, index) => {
    const dto = entry.result, canonical = prepared.byTerm.get(spelling(dto.term));
    const record = canonical || { term: dto.term, id: 30_000_001 + index };
    score(record, dto, dto, entry.aliases, 0, record.id);
  });
  if (scoped) score(scoped.record, scoped.dto, scoped.dto, scoped.aliases, 0, scoped.record.id);
  const matches = [...best.values()].sort((a, b) => a.score - b.score || Number(a.related) - Number(b.related)
    || (a.score < 1 ? a.intentPriority - b.intentPriority : 0) || a.order - b.order || a.term.localeCompare(b.term, "en"));
  const value = { query, normalized, matches, common };
  ranking.lastChineseQuery = value;
  return value;
}

async function integratedChinesePage(query, limit, offset, ranking, context, relatedOnly) {
  const found = await integratedChineseMatches(query, ranking, context);
  if (context.signal?.aborted) throw stopped();
  const all = relatedOnly ? found.matches.filter(item => item.related) : found.matches;
  const page = all.slice(offset, offset + limit), nextOffset = offset + page.length;
  const results = page.map(item => {
    let result;
    if (item.dto) {
      const projection = found.common.get(`${item.matchedChinese}\u0000${spelling(item.term)}`);
      result = projection && projection.meaning === item.dto.meaning && projection.partOfSpeech === item.dto.partOfSpeech
        ? { ...structuredClone(item.dto), ...structuredClone(projection) } : structuredClone(item.dto);
    } else result = { ...display(item.record, item.selected, context.manifest),
      ...sourceMatchEvidence(item.record, item.selected, item.matchedChinese) };
    return { ...result, ...(item.related ? { matchType: "related", matchedChinese: item.matchedChinese }
      : ["mention", "compound"].includes(item.matchKind) ? { matchType: item.matchKind, matchedChinese: item.matchedChinese } : {}) };
  });
  return { query, results, hasMore: nextOffset < all.length, nextOffset, offset, total: all.length,
    ranking: "global", relatedIntegrated: true,
    ...(found.normalized.term !== query ? { normalizedQuery: found.normalized.term } : {}) };
}

function globallyRankedChinese(query, ids, ranking, manifest, plan, sense, limit, offset) {
  const matches = [];
  for (const id of ids) {
    const record = ranking.records.get(id);
    if (!record) throw invalid("中文候选与词典记录不一致，请刷新后重试。");
    // Finite reviewed heads arrive from the private SHA-verified English
    // parser. Broad-query ranking rows have no such raw-record provenance and
    // cannot activate this separately reviewed canonical-sense group route.
    const curated = plan ? selectedCommonSenseCandidate(record, canonicalRecordOrigins.get(record), plan.term) : null;
    if (curated) {
      if (curated.directTerms.includes(plan.term)) matches.push({ record, curated: curated.result, score: 0 });
      continue;
    }
    if (isSupersededChineseSenseHead(record.term)) continue;
    const variants = [record, ...record.variants].filter(item => !isRejectedReviewedCanonicalVariant(record,item,manifest)
      && (!isRetainedCanonicalSenseHead(record.term)
      || matchesRetainedCanonicalAlternative(record.term, display(record, item, manifest))));
    let selected = null, score = Infinity;
    for (const item of variants) {
      const rank = plan ? matchesChineseSearchEntry(record.term, item.meaning, plan.term, item.partOfSpeech, item.source) ? 0 : null
        : chineseVariantRank(item.meaning, query);
      if (rank !== null && rank < score) { selected = item; score = rank; }
    }
    if (selected) matches.push({ record, selected, score });
  }
  matches.sort((a, b) => a.score - b.score || a.record.id - b.record.id);
  const page = matches.slice(offset, offset + limit), nextOffset = offset + page.length;
  return { query, results: page.map(({ record, selected, curated }) => curated ? { ...curated } : ({ ...display(record, selected, manifest),
    ...(sense ? { matchedPartOfSpeech: sense.pos, matchedSense: sense.sense,
      matchedExampleSenseIds: (sense.exampleSenses?.[fold(record.term)] || []).map(item => item.id),
      matchedExampleSenseEvidence: sense.exampleSenses?.[fold(record.term)] || [] } : {}) })),
    hasMore: nextOffset < matches.length, nextOffset, offset, total: matches.length, ranking: "global" };
}

async function chineseSearch(query, limit, context, relatedPlan = null, offset = 0) {
  const { manifest, client, fetchImpl, timeoutMs, signal } = context;
  // A complete, source-bound query packet is an optional acceleration of this
  // same global result stream. Validate the complete packet before selecting
  // its related view. Unknown queries retain the original corpus path; once
  // that corpus is ready, reuse it directly without another packet read.
  let packetFailure;
  if (context.useChineseQueryCache !== false && !client.ranking) {
    try {
      const packet = await readChineseQueryPacket(query, {
        manifest, engineBinding: CHINESE_QUERY_ENGINE_BINDING, fetchImpl, signal, timeoutMs,
      });
      if (signal?.aborted) throw stopped();
      if (packet) {
        if (packet.metadata.query !== query || packet.metadata.total !== packet.results.length) throw invalid();
        const all = relatedPlan || context.relatedOnly ? packet.results.filter(row => row.matchType === 'related') : packet.results;
        const page = all.slice(offset, offset + limit), nextOffset = offset + page.length;
        return { ...packet.metadata, total: all.length, results: page, hasMore: nextOffset < all.length, nextOffset, offset };
      }
    } catch (error) {
      if (signal?.aborted || error?.name === "AbortError") throw stopped();
      packetFailure = error;
    }
  }
  let completeRanking;
  try { completeRanking = await rankingFor(manifest, client, fetchImpl, timeoutMs); }
  catch (error) {
    // A corrupt advisory packet can be discarded in favour of an authenticated
    // complete corpus. If that also fails, keep the integrity failure visible;
    // it must not turn into an apparently complete packaged-alias answer.
    if (error?.name !== "AbortError" && packetFailure?.code === "invalid_dictionary_data") throw packetFailure;
    throw error;
  }
  if (signal?.aborted) throw stopped();
  if (completeRanking) return integratedChinesePage(query, limit, offset, completeRanking, context, Boolean(relatedPlan || context.relatedOnly));
  if (context.relatedOnly && !relatedPlan) return { query, results: [], hasMore: false };
  // Unbound older fixtures/catalogues retain their old bounded parser path.
  // Its answers are explicitly limited; production above never uses its head,
  // POS, download-window or candidate-count restrictions.
  const plan = relatedPlan || chineseSearchPlan(query);
  const sense = plan ? chineseSearchSense(plan.term) : null;
  const terms = relatedPlan ? plan.aliases : [plan?.term || query];
  const candidates = new Map(), loaded = new Map(), heads = chineseSearchHeads(plan?.term || query);
  if (signal?.aborted) throw stopped();
  if (signal?.aborted) throw stopped();
  if (heads) {
    // A reviewed lexical shortlist avoids spending the bounded reverse scan on
    // hundreds of compounds such as "外科医生" before reaching "医师". Resolve
    // canonical heads through the same hash-checked English index; neither the
    // shortlist nor a source label substitutes for actual meaning evidence.
    await parallel([...new Set(heads.map(head => bucketFor(fold(head))))], 6, async bucket => {
      if (signal?.aborted) throw stopped();
      loaded.set(bucket, await shardFor("en", bucket, manifest, client, fetchImpl, timeoutMs));
    });
    if (signal?.aborted) throw stopped();
    for (const head of heads) {
      const shard = loaded.get(bucketFor(fold(head)));
      for (const ref of shard.lookup.get(fold(head)) || []) if (ref.kind === "canonical") candidates.set(ref.id, 0);
    }
  } else {
    const tokenPlans = terms.map(chineseTokens);
    const tokens = [...new Set(tokenPlans.flat())], tokenShards = new Map();
    await parallel([...new Set(tokens.map(bucketFor))], 6, async bucket => {
      if (signal?.aborted) throw stopped();
      tokenShards.set(bucket, await shardFor("zh", bucket, manifest, client, fetchImpl, timeoutMs));
    });
    if (signal?.aborted) throw stopped();
    for (const [priority, wanted] of tokenPlans.entries()) {
      const lists = wanted.map(token => tokenShards.get(bucketFor(token)).get(token) || []).sort((a, b) => a.length - b.length);
      if (!lists.length || !lists[0].length) continue;
      const other = lists.slice(1).map(list => new Set(list));
      for (const id of lists[0]) if (!candidates.has(id) && other.every(set => set.has(id))) candidates.set(id, priority);
    }
  }
  // All aliases share one bounded scan and download budget, not one per alias.
  const ids = [...candidates.keys()].sort((a, b) => candidates.get(a) - candidates.get(b) || a - b);
  if (!relatedPlan && heads) {
    const records = new Map(ids.map(id => [id, loaded.get(id % BUCKETS)?.records.get(id)]));
    if ([...records.values()].some(record => !record)) throw invalid();
    return { ...globallyRankedChinese(query, ids, { records }, manifest, plan, sense, limit, offset),
      coverage: "limited", ranking: "limited" };
  }
  const results = [], resultIds = new Map(), wholeMeaningResults = new Set(); let examined = 0;
  const windowLimit = relatedPlan ? limit : offset + limit;
  const relatedOrder = (a, b) => terms.indexOf(a.matchedChinese) - terms.indexOf(b.matchedChinese)
    || resultIds.get(a) - resultIds.get(b);
  const freeOrder = (a, b) => Number(wholeMeaningResults.has(b)) - Number(wholeMeaningResults.has(a))
    || resultIds.get(a) - resultIds.get(b);
  // A posting's priority is only a lower bound: its earlier alias can be a
  // compound/mention while a later alias is the actual definition atom. Keep
  // looking until later candidates cannot improve the retained top results.
  const cannotImprove = id => relatedPlan && results.length > limit
    && candidates.get(id) > terms.indexOf(results.at(-1).matchedChinese);
  while (examined < ids.length && examined < 512 && (relatedPlan || results.length <= windowLimit)) {
    if (signal?.aborted) throw stopped();
    if (cannotImprove(ids[examined])) break;
    const next = [], prospective = new Set(loaded.keys());
    for (const id of ids.slice(examined, Math.min(examined + 24, 512))) {
      if (cannotImprove(id)) break;
      prospective.add(id % BUCKETS);
      if (prospective.size > 32) break;
      next.push(id);
    }
    if (!next.length) break;
    const buckets = [...new Set(next.map(id => id % BUCKETS))];
    await parallel(buckets, 6, async bucket => {
      if (signal?.aborted) throw stopped();
      if (!loaded.has(bucket)) loaded.set(bucket, await shardFor("en", bucket, manifest, client, fetchImpl, timeoutMs));
    });
    if (signal?.aborted) throw stopped();
    for (const id of next) {
      if (cannotImprove(id)) break;
      examined++;
      const record = loaded.get(id % BUCKETS).records.get(id);
      if (!record || id % BUCKETS !== bucketFor(fold(record.term))) throw invalid();
      const curated = plan ? selectedCommonSenseCandidate(record, canonicalRecordOrigins.get(record), plan.term) : null;
      if (curated) {
        // Preserve the established direct/related partition, not just membership.
        if (relatedPlan && curated.directTerms.includes(plan.term)) continue;
        const matched = terms.find(term => curated.directTerms.includes(term));
        if (matched) {
          const result = { ...curated.result, ...(relatedPlan ? { matchType: 'related', matchedChinese: matched } : {}) };
          results.push(result);
          if (relatedPlan) {
            resultIds.set(result, id); results.sort(relatedOrder);
            if (results.length > limit + 1) resultIds.delete(results.pop());
          }
        }
        if (plan && !relatedPlan && results.length > limit) break;
        continue;
      }
      // Reviewed replacement senses use their explicit local Chinese aliases.
      // Their stale legacy reverse postings must not keep teaching the old error.
      if (isSupersededChineseSenseHead(record.term)) continue;
      const variants = [record, ...record.variants].filter(item => !isRejectedReviewedCanonicalVariant(record,item,manifest)
        && (!isRetainedCanonicalSenseHead(record.term)
        || matchesRetainedCanonicalAlternative(record.term, display(record, item, manifest))));
      // A related result must not repeat a direct sense, even when that direct
      // head falls beyond the visible direct-results limit.
      if (relatedPlan && variants.some(item => matchesChineseSearchEntry(record.term, item.meaning, plan.term, item.partOfSpeech, item.source))) continue;
      let selected, matched, wholeMeaning = false;
      for (const term of terms) {
        const whole = !plan ? variants.find(item => matchesChineseSearchMeaning(item.meaning, term)) : null;
        selected = whole || variants.find(item => plan ? matchesChineseSearchEntry(record.term, item.meaning, term, item.partOfSpeech, item.source) : fold(item.meaning).includes(term));
        if (selected) { matched = term; wholeMeaning = Boolean(whole); break; }
      }
      if (selected) {
        const result = { ...display(record, selected, manifest),
          ...(sense ? { matchedPartOfSpeech: sense.pos, matchedSense: sense.sense,
            matchedExampleSenseIds: (sense.exampleSenses?.[fold(record.term)] || []).map(item => item.id),
            matchedExampleSenseEvidence: sense.exampleSenses?.[fold(record.term)] || [] } : {}),
          ...(relatedPlan ? { matchType: "related", matchedChinese: matched } : {}) };
        results.push(result);
        if (relatedPlan) {
          resultIds.set(result, id); results.sort(relatedOrder);
          if (results.length > limit + 1) resultIds.delete(results.pop());
        } else if (!plan) {
          resultIds.set(result, id);
          if (wholeMeaning) wholeMeaningResults.add(result);
        }
      }
      if (plan && !relatedPlan && results.length > windowLimit) break;
    }
    // Free substring queries may already have downloaded a whole-meaning hit
    // later in this window. Rank all its candidates before truncating, without
    // fetching another window for a better global rank or changing reviewed plans.
    if (!plan) results.sort(freeOrder);
  }
  const page = results.slice(offset, offset + limit), nextOffset = offset + page.length;
  return { query, results: page, hasMore: (relatedPlan || page.length > 0) && (results.length > nextOffset || examined < ids.length),
    ...(relatedPlan ? {} : { nextOffset, offset, coverage: "limited", ranking: "limited" }) };
}

/** Optional, non-transitive Chinese meaning associations; never writes cards. */
export async function searchRelatedChineseDictionary(input, { signal, fetchImpl = globalThis.fetch, timeoutMs = 5000, limit = 8, offset = 0, useChineseQueryCache = true } = {}) {
  if (typeof input !== "string" || input.length > 200 || CONTROL.test(input)) return { results: [], hasMore: false };
  const query = fold(input).replace(/^[\p{P}\p{Z}]+|[\p{P}\p{Z}]+$/gu, "").trim();
  if (!HAN.test(query) || /[<>]|javascript\s*:/iu.test(query)
    || (!/^[\p{Script=Han}\s]+$/u.test(query) && !everydayChineseQuery(query))
    || [...query].length > 50) return { query, results: [], hasMore: false };
  const plan = chineseSearchPlan(query);
  if (signal?.aborted) throw stopped();
  const duration = Number.isFinite(timeoutMs) && timeoutMs > 0 ? Math.min(timeoutMs, 15_000) : 5000;
  const count = Math.max(1, Math.min(50, Number.isSafeInteger(limit) ? limit : 8));
  const start = Number.isSafeInteger(offset) && offset >= 0 ? Math.min(offset, 200_000) : 0;
  const client = clientFor(fetchImpl);
  const controller = new AbortController();
  const stop = () => controller.abort(); signal?.addEventListener("abort", stop, { once: true });
  const work = (async () => {
    const manifest = await manifestFor(client, fetchImpl, duration);
    if (controller.signal.aborted) throw stopped();
    return chineseSearch(query, count, { manifest, client, fetchImpl, timeoutMs: duration, signal: controller.signal, relatedOnly: true, useChineseQueryCache }, plan, start);
  })();
  try { return await waitFor(work, signal, duration); }
  finally { controller.abort(); signal?.removeEventListener("abort", stop); }
}

/** Warm just the small public manifest; no full dictionary is loaded at login. */
export async function preloadExpandedDictionary({ signal, fetchImpl = globalThis.fetch, timeoutMs = 15_000 } = {}) {
  if (signal?.aborted) throw stopped();
  const duration = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 15_000;
  const client = clientFor(fetchImpl);
  const manifest = await waitFor(manifestFor(client, fetchImpl, duration), signal, duration);
  // Do not expose mutable manifest descriptors or cache internals to UI callers.
  return Object.freeze({ schemaVersion: manifest.schemaVersion, version: manifest.version, counts: Object.freeze({ ...manifest.counts }) });
}

/** Exact English/form lookup or ranked Chinese substring search, with no AI. */
export async function searchExpandedDictionary(input, { signal, fetchImpl = globalThis.fetch, timeoutMs = 15_000, limit = 20, offset, useChineseQueryCache = true } = {}) {
  if (typeof input !== "string" || input.length > 200 || CONTROL.test(input.replace(/[\t\r\n]/gu, ""))) throw new Error("请输入不超过 200 个字符的英文或中文释义。");
  const normalizedInput = spelling(input);
  if (/[<>]|javascript\s*:/iu.test(normalizedInput) || /javascript\s*:/iu.test(input.replace(/[\t\r\n]/gu, ""))) throw new Error("请输入要查询的英文或中文释义。");
  const layoutInput = /[\t\r\n]/u.test(input) ? normalizedInput : input;
  const everyday = searchEverydayDictionary(layoutInput, { limit, ...(offset === undefined ? {} : { offset }) });
  const literalFallback = everyday ? null : searchEverydayDictionary(layoutInput,
    { limit, ...(offset === undefined ? {} : { offset }), allowDottedFallback: true });
  // Only indexed collisions need the extra decoration pass. Ordinary literal
  // heads may themselves end in '?' or other punctuation and keep priority.
  const exactQuery = literalFallback ? literalDictionarySpelling(normalizedInput)
    : normalizedInput.replace(/^["'“”‘’]+|["'“”‘’]+$/gu, "").trim();
  let query = fold(exactQuery);
  if (HAN.test(query)) query = query.replace(/^[\p{P}\p{Z}]+|[\p{P}\p{Z}]+$/gu, "").trim();
  if (!query || /[<>]|javascript\s*:/iu.test(query) || !/[\p{Script=Latin}\p{Script=Han}\d]/u.test(query)) throw new Error("请输入要查询的英文或中文释义。");
  if (signal?.aborted) throw stopped();
  const chinese = HAN.test(query);
  // English exact/form/period collisions retain their existing fast path.
  // Chinese aliases enter the same complete candidate/ranking universe.
  if (everyday && !chinese) return everyday;
  if (chinese && ((!/^[\p{Script=Han}\s]+$/u.test(query) && !everydayChineseQuery(query)) || [...query].length > 50)) throw new Error("中文查询请只输入不超过 50 个字的中文释义。");
  if (!chinese && !/[\p{Script=Latin}]/u.test(query) && query !== "24/7") throw new Error("请输入英文词或短语。");
  if (signal?.aborted) throw stopped();
  const duration = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 15_000;
  const count = Math.max(1, Math.min(50, Number.isSafeInteger(limit) ? limit : 20));
  const start = Number.isSafeInteger(offset) && offset >= 0 ? Math.min(offset, 200_000) : 0;
  const client = clientFor(fetchImpl);
  const work = (async () => {
    const manifest = await manifestFor(client, fetchImpl, duration);
    if (signal?.aborted) throw stopped();
    const context = { manifest, client, fetchImpl, timeoutMs: duration, signal, exactQuery, originalInput: input,
      useChineseQueryCache: useChineseQueryCache !== false };
    if (literalFallback) {
      const literal = await englishSearch(query, { ...context, literalOnly: true });
      return literal.results.length ? guardLegacySupplementaryResult(literal) : literalFallback;
    }
    return chinese ? chineseSearch(query, count, context, null, start) : guardedEnglishResult(await englishSearch(query, context));
  })();
  try { return await waitFor(work, signal, duration); }
  catch (error) {
    if (!chinese || !everyday || start !== 0 || error?.name === "AbortError"
      || ["invalid_dictionary_data", "ambiguous_dictionary_match", "unreviewed_dictionary_form"].includes(error?.code)) throw error;
    // A validated packaged alias is useful offline, but its few rows are
    // explicitly partial; it never masquerades as a complete reverse search.
    return { query, results: everyday.results, hasMore: false, offset: 0, nextOffset: null,
      coverage: "basic", relatedIntegrated: true };
  }
}

export function resetExpandedDictionaryCacheForTests() {
  generation++; for (const controller of activeControllers) controller.abort(); activeControllers.clear(); clients = new WeakMap();
  resetChineseQueryPacketCacheForTests();
}
