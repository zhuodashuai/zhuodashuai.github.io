import { QUERY_SCOPED_SENSE_BINDINGS } from './query-scoped-senses-data.js?v=126';

// A finite authored selection belongs to an exact Chinese query. It never
// changes an English head's canonical/default definition or existing forms.
const byQuery = new Map(), byHead = new Map(), byId = new Map();
for (const binding of QUERY_SCOPED_SENSE_BINDINGS) {
  if (byHead.has(binding.term) || byId.has(binding.id)) throw new Error('Ambiguous query-scoped sense');
  byHead.set(binding.term, binding); byId.set(binding.id, binding);
  for (const query of binding.row.chineseAliases) {
    if (byQuery.has(query)) throw new Error('Ambiguous query-scoped alias');
    byQuery.set(query, binding);
  }
}
const own = (value, key) => {
  const descriptor = value && typeof value === 'object' ? Object.getOwnPropertyDescriptor(value, key) : null;
  return descriptor?.enumerable && Object.hasOwn(descriptor, 'value') ? descriptor.value : undefined;
};
const plain = value => value && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const projectSource = '卓式词典·义项补充', projectURL = 'https://zhuodashuai.github.io/vocab/';

// Proofs are a fixed trusted shape, not a serialization protocol. Inspect only
// own data descriptors so caller array/object accessors and toJSON never run.
function exactProofData(value, expected) {
  if (expected === null || typeof expected !== 'object') return Object.is(value, expected);
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(expected)) {
    if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) return false;
  } else if (!plain(value)) return false;
  const descriptors = Object.getOwnPropertyDescriptors(value), keys = Reflect.ownKeys(expected);
  if (Reflect.ownKeys(descriptors).length !== keys.length) return false;
  return keys.every(key => {
    const supplied = descriptors[key], trusted = Object.getOwnPropertyDescriptor(expected, key);
    return supplied && Object.hasOwn(supplied, 'value') && supplied.enumerable === trusted.enumerable
      && exactProofData(supplied.value, trusted.value);
  });
}

function declaresAuthoredScope(entry) {
  for (const field of ['matchedExampleSenseIds', 'matchedExampleSenseEvidence']) {
    const values = own(entry, field);
    if (!Array.isArray(values) || values.length > 64) continue;
    for (let index = 0; index < values.length; index++) {
      const value = own(values, String(index)), id = field === 'matchedExampleSenseIds' ? value : own(value, 'id');
      if (typeof id === 'string' && byId.has(id)) return true;
    }
  }
  return false;
}

function exactQuery(value) {
  if (typeof value !== 'string' || /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(value)) return null;
  return value.normalize('NFKC').replace(/^[\p{P}\p{Z}]+|[\p{P}\p{Z}]+$/gu, '').trim();
}
export function queryScopedBindingForQuery(query) { return byQuery.get(exactQuery(query)) || null; }
export function hasQueryScopedSensePlan(query) { return Boolean(queryScopedBindingForQuery(query)); }
export function queryScopedBindingById(id) { return typeof id === 'string' ? byId.get(id) || null : null; }
export function isQueryScopedCanonicalCandidate(id, term) {
  const binding = byHead.get(term); return Boolean(binding && binding.canonicalId === id);
}

// This projects only a module-owned row. The dictionary caller must first
// authenticate its private parsed canonical origin; caller data cannot add rows.
export function queryScopedSenseResult(binding, query) {
  if (!QUERY_SCOPED_SENSE_BINDINGS.includes(binding)
    || queryScopedBindingForQuery(query) !== binding) return null;
  return {
    term: binding.term, partOfSpeech: binding.row.partOfSpeech, meaning: binding.row.meaning,
    source: binding.row.dictionarySource, license: 'Original composition', url: projectURL,
    matchedChinese: exactQuery(query), matchedPartOfSpeech: binding.row.partOfSpeech,
    matchedSense: binding.row.meaning,
    matchedExampleSenseIds: [binding.exampleProof.id],
    matchedExampleSenseEvidence: [structuredClone(binding.exampleProof)],
  };
}

function selectedContext(term, entry) {
  const binding = byHead.get(term);
  if (!binding || entry === undefined) return { recognized: false };
  if (!plain(entry)) return { recognized: true, binding, contextJSON: 'invalid-context', valid: false };
  const meaningValue = own(entry, 'meaning');
  const meaning = typeof meaningValue === 'string' ? meaningValue : plain(meaningValue) ? own(meaningValue, 'zh') : undefined;
  if (typeof meaning !== 'string') return { recognized: true, binding, contextJSON: 'invalid-meaning', valid: false };
  // An unrelated legacy card, including an empty-POS source variant, must
  // continue through the original example dispatcher without a new head gate.
  if (meaning !== binding.row.meaning) return declaresAuthoredScope(entry)
    ? { recognized: true, binding, contextJSON: 'mismatched-scoped-meaning', valid: false } : { recognized: false };
  // Only primitive data enters the comparison snapshot: a malformed source,
  // term or POS object must never run a caller's toJSON/getter as a side effect.
  const entryTerm = own(entry, 'term'), pos = own(entry, 'partOfSpeech');
  const context = { term: typeof entryTerm === 'string' ? entryTerm : null,
    partOfSpeech: typeof pos === 'string' ? pos : null, meaning };
  let valid = context.term === term && context.partOfSpeech === binding.row.partOfSpeech;
  for (const [field, expected] of [['source', projectSource], ['sourceTitle', projectSource],
    ['license', 'Original composition'], ['url', projectURL]]) {
    if (Object.hasOwn(entry, field)) {
      const value = own(entry, field); context[field] = typeof value === 'string' ? value : null;
      if (value !== expected) valid = false;
    }
  }
  return { recognized: true, binding, contextJSON: JSON.stringify(context), valid };
}

/** Read-only authored example for this exact positive context, never a head
 * default. Explicitly wrong POS/source is a miss, not a fallback to another
 * sense. Missing source fields on private cards do not rewrite their metadata. */
export function queryScopedExamples(term, savedEntry) {
  const selected = selectedContext(term, savedEntry);
  if (!selected.recognized) return selected;
  return { recognized: true, contextJSON: selected.contextJSON, entry: selected.valid ? {
    term, senses: [{ ...structuredClone(selected.binding.exampleProof),
      reviewer: selected.binding.row.exampleReviewer, source: selected.binding.row.exampleSource }],
  } : null };
}

/** A future collection protocol may transmit this finite reference, never a
 * browser definition. Current term-only collection must stop rather than save
 * the English default under a newly selected Chinese sense. */
export function queryScopedCollectionPlan(result) {
  const term = own(result, 'term'), selected = selectedContext(term, result);
  if (!selected.recognized) return null;
  const binding = selected.binding;
  const valid = selected.valid && own(result, 'source') === projectSource
    && own(result, 'license') === 'Original composition' && own(result, 'url') === projectURL
    && exactProofData(own(result, 'matchedExampleSenseIds'), [binding.exampleProof.id])
    && exactProofData(own(result, 'matchedExampleSenseEvidence'), [binding.exampleProof]);
  return { requiresScopedCollection: true, selection: valid
    ? { kind: 'original-query-scoped-sense', id: binding.id, rowSha256: binding.rowSha256 } : null };
}
