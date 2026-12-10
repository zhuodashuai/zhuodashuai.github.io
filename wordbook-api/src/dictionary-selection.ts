import { QUERY_SCOPED_SENSE_BINDINGS } from "../../vocab/js/query-scoped-senses-data.js";
import { dictionaryAssetBytes } from "./dictionary-collection";
import { DictionarySenseSelectionSchema, type DictionarySenseSelection } from "./dictionary-selection-schema";
import { ApiError } from "./security";
import { PublicEntrySchema, classifyInput, normalizeEnglish, validateEnglishInput, type PublicEntry } from "./schema";
import { validateSourceContext, type PreparedSelection } from "./personal-selection";

type Assets = Pick<Fetcher, "fetch">;
const ROOT = "/data/expanded-dictionary/";
const SOURCE = "卓式词典·义项补充", URL = "https://zhuodashuai.github.io/vocab/";
export interface ResolvedDictionarySense {
  term: string; canonicalId: number; selection: DictionarySenseSelection;
  partOfSpeech: string; meaning: string; exampleEn: string; exampleZh: string;
  source: string; url: string;
}
const unavailable = () => new ApiError(503, "dictionary_collection_unavailable", "本站词典暂时无法核对；没有保存为其他释义，请稍后重试。");
const invalid = () => new ApiError(422, "invalid_dictionary_selection", "所选义项无法核对，请重新查词并点选。");
const digest = async (bytes: Uint8Array<ArrayBuffer>) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))]
  .map(value => value.toString(16).padStart(2, "0")).join("");

/** References are data only. Never inspect a caller getter/toJSON before lookup. */
function reference(value: unknown): DictionarySenseSelection {
  if (!value || typeof value !== "object" || Array.isArray(value)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw invalid();
  const keys = Reflect.ownKeys(value), fields = ["kind", "id", "rowSha256"];
  if (keys.length !== fields.length || keys.some(key => typeof key !== "string" || !fields.includes(key))) throw invalid();
  const data: Record<string, unknown> = {};
  for (const field of fields) {
    const descriptor = Object.getOwnPropertyDescriptor(value, field);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value") || typeof descriptor.value !== "string") throw invalid();
    data[field] = descriptor.value;
  }
  const parsed = DictionarySenseSelectionSchema.safeParse(data);
  if (!parsed.success) throw invalid();
  return parsed.data;
}

/** Only compiled finite references plus actual pinned first-party canonical
 * bytes can produce a selected meaning. Browser glosses never enter storage. */
export async function resolveScopedDictionarySelection(term: string, input: unknown, assets: Assets): Promise<ResolvedDictionarySense> {
  if (typeof term !== "string") throw invalid();
  validateEnglishInput(term);
  const selection = reference(input);
  const binding = QUERY_SCOPED_SENSE_BINDINGS.find(row => row.id === selection.id);
  if (!binding || binding.term !== term || binding.rowSha256 !== selection.rowSha256) throw invalid();
  try {
    const manifestBytes = await dictionaryAssetBytes(assets, ROOT + "manifest.json", 300_000);
    if (await digest(manifestBytes) !== binding.canonicalManifestSha256) throw unavailable();
    const manifest = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(manifestBytes));
    const descriptor = manifest.english?.shards?.[binding.canonicalShard.bucket];
    if (manifest.schemaVersion !== 2 || manifest.version !== binding.canonicalManifestVersion
      || manifest.english?.buckets !== 128 || !Array.isArray(manifest.english.shards) || manifest.english.shards.length !== 128
      || !descriptor || !Number.isSafeInteger(descriptor.count) || descriptor.count < 1
      || JSON.stringify({ bucket: descriptor.bucket, file: descriptor.file, sha256: descriptor.sha256, bytes: descriptor.bytes }) !== JSON.stringify(binding.canonicalShard)) throw unavailable();
    const bytes = await dictionaryAssetBytes(assets, ROOT + binding.canonicalShard.file, 8 * 1024 * 1024);
    if (bytes.byteLength !== binding.canonicalShard.bytes || await digest(bytes) !== binding.canonicalShard.sha256) throw unavailable();
    const shard = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (shard.schemaVersion !== 2 || shard.kind !== "en" || shard.bucket !== binding.canonicalShard.bucket
      || !Array.isArray(shard.records) || !Array.isArray(shard.keys) || shard.keys.length !== descriptor.count) throw unavailable();
    const rows = shard.records.filter((row: { id?: unknown }) => row?.id === binding.canonicalId);
    const owners = shard.records.filter((row: { term?: unknown }) => typeof row?.term === "string" && normalizeEnglish(row.term) === normalizeEnglish(term));
    const keys = shard.keys.filter((row: unknown) => Array.isArray(row) && row[0] === normalizeEnglish(term));
    if (rows.length !== 1 || JSON.stringify(rows[0]) !== binding.canonicalRecordJSON
      || owners.length !== 1 || owners[0] !== rows[0] || rows[0].term !== term || rows[0].id % 128 !== binding.canonicalShard.bucket
      || keys.length !== 1 || keys[0].length !== 2 || !Array.isArray(keys[0][1]) || keys[0][1].length !== 1
      || Object.keys(keys[0][1][0] || {}).length !== 2 || keys[0][1][0].kind !== "canonical" || keys[0][1][0].id !== rows[0].id
      || await digest(new TextEncoder().encode(JSON.stringify(rows[0]))) !== binding.canonicalSourceSha256
      || JSON.stringify(manifest.sources?.[rows[0].source]) !== binding.canonicalSourceDescriptorJSON) throw unavailable();
    return { term: binding.term, canonicalId: binding.canonicalId, selection,
      partOfSpeech: binding.row.partOfSpeech, meaning: binding.row.meaning,
      exampleEn: binding.row.en, exampleZh: binding.row.zh, source: SOURCE, url: URL };
  } catch (error) { if (error instanceof ApiError) throw error; throw unavailable(); }
}

export function scopedPublicSense(value: ResolvedDictionarySense): PublicEntry["senses"][number] {
  return { partOfSpeech: value.partOfSpeech, meaningZh: value.meaning, definitionEn: "", usageNotes: "", register: "",
    collocations: [], confusables: [], examples: [{ en: value.exampleEn, zh: value.exampleZh }] };
}
function sameScopedPublicSense(sense: PublicEntry["senses"][number], value: ResolvedDictionarySense): boolean {
  // Snapshot schemas reorder object fields. Compare all typed semantic fields,
  // rather than treating JSON property order as part of a saved meaning.
  return sense.partOfSpeech === value.partOfSpeech && sense.meaningZh === value.meaning
    && sense.definitionEn === "" && sense.usageNotes === "" && sense.register === ""
    && sense.collocations.length === 0 && sense.confusables.length === 0 && sense.examples.length === 1
    && sense.examples[0].en === value.exampleEn && sense.examples[0].zh === value.exampleZh;
}
/** An ordinary approved HTTPS source record also retains the finite authored
 * identity/version, without adding private schema fields or technical glosses. */
export function scopedDictionarySourceURL(selection: DictionarySenseSelection): string {
  return `${URL}?dictionary-sense=${encodeURIComponent(selection.id)}&row=${selection.rowSha256}`;
}
export function hasScopedPublicSense(entry: PublicEntry, value: ResolvedDictionarySense): boolean {
  return entry.normalized === normalizeEnglish(value.term)
    && entry.senses.some(sense => sameScopedPublicSense(sense, value))
    && entry.sources.some(source => source.kind === "dictionary" && source.title === SOURCE && source.url === scopedDictionarySourceURL(value.selection));
}
export function appendScopedPublicSense(previous: PublicEntry | undefined, value: ResolvedDictionarySense): PublicEntry {
  const now = new Date().toISOString(), sense = scopedPublicSense(value);
  if (previous) {
    if (hasScopedPublicSense(previous, value)) return previous;
    const senses = previous.senses.some(row => sameScopedPublicSense(row, value)) ? previous.senses : [...previous.senses, sense];
    const sources = previous.sources.some(row => row.kind === "dictionary" && row.title === SOURCE && row.url === scopedDictionarySourceURL(value.selection))
      ? previous.sources : [...previous.sources, { title: SOURCE, url: scopedDictionarySourceURL(value.selection), kind: "dictionary" as const, retrievedAt: now }];
    if (senses.length > 20 || sources.length > 20) throw new ApiError(413, "dictionary_sense_limit", "这张词卡的义项或来源数量已达上限，原内容没有改变。");
    return PublicEntrySchema.parse({ ...previous, senses, sources, revision: previous.revision + 1, updatedAt: now });
  }
  return PublicEntrySchema.parse({ id: `public-${crypto.randomUUID()}`, revision: 1,
    originalInput: value.term, term: value.term, normalized: normalizeEnglish(value.term), standardForm: value.term,
    entryType: classifyInput(value.term), correction: { status: "exact", original: value.term, suggestion: "", chosen: value.term, confidence: 1, source: "original-query-scoped-sense" },
    phonetic: "", partOfSpeech: value.partOfSpeech, meaning: value.meaning, definition: "", senses: [sense], synonyms: [],
    collocations: [], exampleEn: value.exampleEn, exampleZh: value.exampleZh, usage: "", register: "", confusedWith: [], forms: [], tags: [], author: "",
    sourceTitle: SOURCE, sourceWork: "", sourceDate: "", sourceUrl: scopedDictionarySourceURL(value.selection), attributionStatus: "unverified", attributionNote: "",
    sources: [{ title: SOURCE, url: scopedDictionarySourceURL(value.selection), kind: "dictionary", retrievedAt: now }], readingContexts: [], organizationMethod: "local-dictionary", createdAt: now, updatedAt: now });
}

export function prepareScopedPrivateSelection(value: ResolvedDictionarySense, mutationId: string): PreparedSelection {
  const entryId = `dictionary-sense:${value.selection.id}:${value.selection.rowSha256}`;
  const collectionId = "local-dictionary", chapterId = "all";
  const context = validateSourceContext({ key: `${entryId}:${collectionId}:${chapterId}`, entryId, term: value.term,
    collectionId, chapterId, bookTitle: "本地词典", chapterTitle: "", sourceTitle: SOURCE, page: "", originalInput: value.term,
    meaning: value.meaning, definition: "", exampleEn: value.exampleEn, exampleZh: value.exampleZh,
    partOfSpeech: value.partOfSpeech, phonetic: "", usage: "" });
  return { request: { entryIds: [entryId], collectionId, chapterId, mutationId }, cards: [{ term: value.term, contexts: [context] }], preserveExistingFields: true };
}
