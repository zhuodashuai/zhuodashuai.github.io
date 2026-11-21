import { normalizeEnglish } from './wordbook-schema.js?v=82';
import { queryScopedBindingById, queryScopedCollectionPlan } from './query-scoped-senses.js?v=126';

const SOURCE = '卓式词典·义项补充', ROOT = 'https://zhuodashuai.github.io/vocab/';
const own = (value, key) => {
  const descriptor = value && typeof value === 'object' ? Object.getOwnPropertyDescriptor(value, key) : null;
  return descriptor?.enumerable && Object.hasOwn(descriptor, 'value') ? descriptor.value : undefined;
};
const plain = value => value && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
function equalData(value, expected) {
  if (expected === null || typeof expected !== 'object') return Object.is(value, expected);
  if (!value || typeof value !== 'object' || (Array.isArray(expected) ? !Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype : !plain(value))) return false;
  const keys = Reflect.ownKeys(expected), descriptors = Object.getOwnPropertyDescriptors(value);
  return Reflect.ownKeys(descriptors).length === keys.length && keys.every(key => {
    const supplied = descriptors[key], trusted = Object.getOwnPropertyDescriptor(expected, key);
    return supplied && Object.hasOwn(supplied, 'value') && supplied.enumerable === trusted.enumerable && equalData(supplied.value, trusted.value);
  });
}
function values(value, maximum) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) return [];
  const length = Object.getOwnPropertyDescriptor(value, 'length')?.value;
  if (!Number.isSafeInteger(length) || length > maximum) return [];
  const result = [];
  for (let index = 0; index < length; index++) { const item = own(value, String(index)); if (item !== undefined) result.push(item); }
  return result;
}
const reference = binding => ({ kind: 'original-query-scoped-sense', id: binding.id, rowSha256: binding.rowSha256 });
function bindingFor(selection) {
  const binding = queryScopedBindingById(own(selection, 'id'));
  return binding && equalData(selection, reference(binding)) ? binding : null;
}
const sourceURL = binding => `${ROOT}?dictionary-sense=${encodeURIComponent(binding.id)}&row=${binding.rowSha256}`;
const sense = binding => ({ partOfSpeech: binding.row.partOfSpeech, meaningZh: binding.row.meaning, definitionEn: '', usageNotes: '', register: '',
  collocations: [], confusables: [], examples: [{ en: binding.row.en, zh: binding.row.zh }] });
function contextFor(binding) {
  const entryId = `dictionary-sense:${binding.id}:${binding.rowSha256}`;
  return { key: `${entryId}:local-dictionary:all`, entryId, term: binding.term, collectionId: 'local-dictionary', chapterId: 'all',
    bookTitle: '本地词典', chapterTitle: '', sourceTitle: SOURCE, page: '', originalInput: binding.term, meaning: binding.row.meaning,
    definition: '', exampleEn: binding.row.en, exampleZh: binding.row.zh, partOfSpeech: binding.row.partOfSpeech, phonetic: '', usage: '' };
}
const sameHead = (entry, binding) => typeof own(entry, 'term') === 'string' && normalizeEnglish(own(entry, 'term')) === normalizeEnglish(binding.term);
const view = binding => ({ selection: reference(binding), term: binding.term, partOfSpeech: binding.row.partOfSpeech,
  meaning: binding.row.meaning, exampleEn: binding.row.en, exampleZh: binding.row.zh, source: SOURCE });

export const scopedSelectionForResult = result => queryScopedCollectionPlan(result);
export function dictionaryCollectionIdentity(term, selection) {
  const key = normalizeEnglish(term);
  if (selection === undefined) return key;
  const binding = bindingFor(selection);
  if (!binding || key !== normalizeEnglish(binding.term)) throw new Error('所选义项尚未核对，请重新查词。');
  return `${key}:scope:${binding.id}:${binding.rowSha256}`;
}
export function checkedDictionarySelection(term, selection) {
  if (selection === undefined) return undefined;
  dictionaryCollectionIdentity(term, selection);
  return reference(bindingFor(selection));
}
function publicSensePresent(entry, binding, maximum = 20) {
  return Boolean(binding && sameHead(entry, binding) && own(entry, 'normalized') === normalizeEnglish(binding.term)
    && values(own(entry, 'senses'), maximum).some(value => equalData(value, sense(binding)))
    && values(own(entry, 'sources'), 20).some(value => plain(value) && Reflect.ownKeys(value).length === 4
      && own(value, 'title') === SOURCE && own(value, 'kind') === 'dictionary' && own(value, 'url') === sourceURL(binding)
      && typeof own(value, 'retrievedAt') === 'string' && Number.isFinite(Date.parse(own(value, 'retrievedAt')))));
}
export function confirmedScopedPublicSense(entry, selection) {
  return publicSensePresent(entry, bindingFor(selection));
}
export function confirmedScopedPrivateSelection(payload, selection) {
  const binding = bindingFor(selection);
  return Boolean(binding && equalData(own(payload, 'selection'), reference(binding))
    && ['revision', 'added', 'reused', 'contextAdded'].every(field => Number.isSafeInteger(own(payload, field)) && own(payload, field) >= 0)
    && values(own(payload, 'entries'), 1000).some(entry => sameHead(entry, binding) && own(entry, 'normalized') === normalizeEnglish(binding.term)
      && /^member-[a-f0-9-]{36}$/u.test(own(entry, 'id') || '')
      && values(own(entry, 'sourceContexts'), 50).some(context => equalData(context, contextFor(binding)))));
}
export function scopedPublicMeaningViews(entry) {
  const result = [], seen = new Set();
  for (const source of values(own(entry, 'sources'), 20)) {
    const url = own(source, 'url'); if (typeof url !== 'string' || url.length > 2048) continue;
    let binding; try { binding = queryScopedBindingById(new URL(url).searchParams.get('dictionary-sense')); } catch { continue; }
    if (binding && !seen.has(binding.id) && publicSensePresent(entry, binding, 40)) { seen.add(binding.id); result.push(view(binding)); }
  }
  return result;
}
/** Reading projection has its own chapter senses. Retain only authenticated
 * finite additions in this temporary view, never in a published snapshot. */
export function retainScopedPublicSenses(entry, contextualized) {
  const additions = scopedPublicMeaningViews(entry);
  if (!additions.length || contextualized === entry) return contextualized;
  const current = values(own(contextualized, 'senses'), 40);
  const extra = additions.map(row => sense(queryScopedBindingById(row.selection.id)))
    .filter(row => !current.some(value => equalData(value, row)));
  return extra.length ? { ...contextualized, senses: [...current, ...extra] } : contextualized;
}
export function scopedPrivateMeaningViews(entry) {
  const result = [], seen = new Set();
  for (const context of values(own(entry, 'sourceContexts'), 50)) {
    const id = own(context, 'entryId');
    const match = typeof id === 'string' && id.match(/^dictionary-sense:(.+):([a-f0-9]{64})$/u);
    const binding = match && queryScopedBindingById(match[1]);
    if (binding && !seen.has(binding.id) && match[2] === binding.rowSha256 && sameHead(entry, binding)
      && equalData(context, contextFor(binding))) { seen.add(binding.id); result.push(view(binding)); }
  }
  return result;
}
export function isScopedPrivateContext(context) {
  return scopedPrivateMeaningViews({ term: own(context, 'term'), sourceContexts: [context] }).length === 1;
}
const withoutNumber = text => String(text || '').replace(/^(?:[①-⑳]|\d{1,2}[.)、])\s*/u, '').trim();
function meaningText(entry, fallback, additions) {
  if (!additions.length) return fallback;
  const primary = typeof fallback === 'string' ? fallback : '';
  const extra = additions.filter(row => withoutNumber(row.meaning) !== withoutNumber(primary) || row.partOfSpeech !== own(entry, 'partOfSpeech'));
  if (!extra.length) return primary;
  const rows = [...(primary.trim() ? [{ partOfSpeech: own(entry, 'partOfSpeech') || '', meaning: primary }] : []), ...extra];
  return rows.map((row, index) => `${String.fromCodePoint(0x2460 + index)} ${row.partOfSpeech ? row.partOfSpeech + ' · ' : ''}${withoutNumber(row.meaning)}`).join('\n');
}
export const scopedPublicMeaningText = (entry, fallback = own(entry, 'meaning') || '') => meaningText(entry, fallback, scopedPublicMeaningViews(entry));
export const scopedPrivateMeaningText = (entry, fallback = own(entry, 'meaning') || '') => meaningText(entry, fallback, scopedPrivateMeaningViews(entry));

/** Reuse existing sense classes; approved pairs are visible to every account.
 * This presentation never modifies primary/draft/learning records. */
function renderScopedSenses(container, rows, { meaningsAlreadyShown = false } = {}) {
  const document = container.ownerDocument;
  container.replaceChildren(); container.hidden = rows.length === 0;
  rows.forEach((row, index) => {
    const article = document.createElement('article'); article.className = 'detail-sense';
    const heading = document.createElement('h4'); heading.className = 'sense-heading'; heading.textContent = `${meaningsAlreadyShown ? '补充义项例句' : `收录义项 ${index + 1}`} · ${row.partOfSpeech}`;
    const meaning = document.createElement('p'); meaning.className = 'sense-meaning-zh'; meaning.textContent = row.meaning;
    const en = document.createElement('p'); en.className = 'sense-example-en'; en.lang = 'en'; en.textContent = row.exampleEn;
    const zh = document.createElement('p'); zh.className = 'sense-example-zh'; zh.textContent = row.exampleZh;
    article.append(heading); if (!meaningsAlreadyShown) article.append(meaning); article.append(en, zh); container.append(article);
  });
}
export function renderScopedPrivateSenses(container, entry, options) {
  renderScopedSenses(container, scopedPrivateMeaningViews(entry), options);
}
export function renderScopedPublicSenses(container, entry) {
  renderScopedSenses(container, scopedPublicMeaningViews(entry).filter(row => row.exampleEn !== own(entry, 'exampleEn') || row.exampleZh !== own(entry, 'exampleZh')),
    { meaningsAlreadyShown: true });
}
