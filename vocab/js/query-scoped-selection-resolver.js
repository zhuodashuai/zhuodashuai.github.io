import { canonicalSnapshot, createCanonicalSourceClient } from './canonical-example-repair-source.js';
import { queryScopedBindingById } from './query-scoped-senses.js';

const invalid = () => new Error('Invalid query-scoped dictionary selection');
const keys = (value, expected) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === expected.length && expected.every(key => Object.hasOwn(value, key));

/** Local, read-only resolver prototype. No API route, account grant, collection
 * mutation or idempotency contract is added here. A finite selected reference
 * resolves only after the complete current canonical assets authenticate. */
export async function resolveQueryScopedDictionarySelection(request, { fetchImpl = globalThis.fetch, signal } = {}) {
  let input;
  try { input = canonicalSnapshot(request); } catch { throw invalid(); }
  if (!keys(input, ['term', 'selection']) || !keys(input.selection, ['kind', 'id', 'rowSha256'])
    || input.selection.kind !== 'original-query-scoped-sense'
    || typeof input.term !== 'string' || typeof input.selection.id !== 'string'
    || typeof input.selection.rowSha256 !== 'string') throw invalid();
  const binding = queryScopedBindingById(input.selection.id);
  if (!binding || binding.term !== input.term || binding.rowSha256 !== input.selection.rowSha256) throw invalid();
  const client = createCanonicalSourceClient({ version: binding.canonicalManifestVersion,
    manifestSha256: binding.canonicalManifestSha256 }, { fetchImpl });
  try {
    await client.authenticate({ term: binding.term, canonicalId: binding.canonicalId,
      canonicalSourceSha256: binding.canonicalSourceSha256,
      exactCanonicalRecord: JSON.parse(binding.canonicalRecordJSON),
      canonicalSourceDescriptor: JSON.parse(binding.canonicalSourceDescriptorJSON) }, { signal });
    return { term: binding.term, canonicalId: binding.canonicalId, senseId: binding.id,
      partOfSpeech: binding.row.partOfSpeech, meaning: binding.row.meaning,
      exampleEn: binding.row.en, exampleZh: binding.row.zh,
      source: binding.row.dictionarySource, license: 'Original composition', url: 'https://zhuodashuai.github.io/vocab/' };
  } finally { client.close(); }
}
