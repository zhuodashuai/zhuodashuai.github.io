import test from 'node:test';
import assert from 'node:assert/strict';
import { createBlankEntry, contextualizeReadingEntry } from '../js/wordbook-schema.js?v=77';
import { createDictionaryCollectionQueue } from '../js/dictionary-collection.js';
import { QUERY_SCOPED_SENSE_BINDINGS } from '../js/query-scoped-senses-data.js?v=126';
import { queryScopedSenseResult } from '../js/query-scoped-senses.js?v=126';
import { contextualizePersonalEntry } from '../js/personal-selection.js';
import { eligiblePersonalWords, personalStudyQueue } from '../js/personal-study.js';
import {
  scopedSelectionForResult, dictionaryCollectionIdentity, confirmedScopedPublicSense,
  confirmedScopedPrivateSelection, scopedPublicMeaningViews, scopedPrivateMeaningViews,
  scopedPublicMeaningText, scopedPrivateMeaningText, retainScopedPublicSenses
} from '../js/query-scoped-collection.js';

const SOURCE = '卓式词典·义项补充';
const coach = QUERY_SCOPED_SENSE_BINDINGS.find(row => row.term === 'coach');
const ref = (binding = coach) => ({ kind: 'original-query-scoped-sense', id: binding.id, rowSha256: binding.rowSha256 });
const sourceURL = binding => `https://zhuodashuai.github.io/vocab/?dictionary-sense=${encodeURIComponent(binding.id)}&row=${binding.rowSha256}`;
const sense = binding => ({ partOfSpeech: binding.row.partOfSpeech, meaningZh: binding.row.meaning, definitionEn: '', usageNotes: '', register: '',
  collocations: [], examples: [{ en: binding.row.en, zh: binding.row.zh }], confusables: [] });
const originalMeaning = '① 教练；原先自己的释义。';
const options = { userId: 'owner', csrfToken: 'private-csrf-token', isCurrent: () => true };
const ids = () => { let count = 0; return () => `finite-collection-operation-${++count}`; };
const tick = () => new Promise(resolve => setImmediate(resolve));
const meaningContent = text => text.replace(/^(?:[①-⑳]|\d{1,2}[.)、])\s*/u, '');

function publicCard(binding = coach, { selectedPrimary = false, appended = true } = {}) {
  const entry = createBlankEntry(binding.term);
  Object.assign(entry, { id: `public-finite-${binding.term.replaceAll(' ', '-')}`, revision: 2,
    partOfSpeech: selectedPrimary ? binding.row.partOfSpeech : 'noun',
    meaning: selectedPrimary ? binding.row.meaning : originalMeaning,
    exampleEn: selectedPrimary ? binding.row.en : 'Our coach trained the team.',
    exampleZh: selectedPrimary ? binding.row.zh : '我们的教练训练了队伍。',
    usage: '保留原先笔记。', organizationMethod: 'manual',
    senses: appended ? [sense(binding)] : [],
    sources: appended ? [{ title: SOURCE, kind: 'dictionary', url: sourceURL(binding), retrievedAt: '2026-11-21T00:00:00.000Z' }] : [] });
  return entry;
}

function savedContext(binding = coach) {
  const entryId = `dictionary-sense:${binding.id}:${binding.rowSha256}`;
  return { key: `${entryId}:local-dictionary:all`, entryId, term: binding.term,
    collectionId: 'local-dictionary', chapterId: 'all', bookTitle: '本地词典', chapterTitle: '', sourceTitle: SOURCE, page: '', originalInput: binding.term,
    meaning: binding.row.meaning, definition: '', exampleEn: binding.row.en, exampleZh: binding.row.zh,
    partOfSpeech: binding.row.partOfSpeech, phonetic: '', usage: '' };
}

function privateCard(binding = coach, { meaning = originalMeaning, contexts = [savedContext(binding)] } = {}) {
  return { id: 'member-12345678-1234-4234-8234-123456789012', revision: 2, term: binding.term, normalized: binding.term,
    partOfSpeech: 'noun', meaning, note: '自己的笔记不能覆盖。',
    createdAt: '2026-10-18T00:00:00.000Z', updatedAt: '2026-11-21T00:00:00.000Z', sourceContexts: contexts };
}

const privatePayload = (binding = coach) => ({ revision: 7, added: 0, reused: 1, contextAdded: 1, entries: [privateCard(binding)], selection: ref(binding) });
const publicPayload = (binding = coach) => ({ entry: publicCard(binding), added: false, senseAdded: true, selection: ref(binding), sha: 'a'.repeat(40) });

test('ordinary selection identity and public/private text remain exactly unchanged', () => {
  const ordinary = publicCard(coach, { appended: false });
  const saved = JSON.stringify(ordinary);
  assert.equal(scopedSelectionForResult({ term: 'coach', meaning: originalMeaning, partOfSpeech: 'noun', source: 'ECDICT' }), null);
  assert.equal(dictionaryCollectionIdentity(' COACH! '), 'coach');
  assert.equal(dictionaryCollectionIdentity('“hip”'), 'hip');
  assert.deepEqual(scopedPublicMeaningViews(ordinary), []);
  assert.equal(scopedPublicMeaningText(ordinary, originalMeaning), originalMeaning);
  assert.equal(JSON.stringify(ordinary), saved);
  const privateEntry = privateCard(coach, { contexts: [] });
  assert.deepEqual(scopedPrivateMeaningViews(privateEntry), []);
  assert.equal(scopedPrivateMeaningText(privateEntry, originalMeaning), originalMeaning);
  assert.equal(scopedPrivateMeaningText(privateEntry, ''), '');
});

test('all six compiled positive selections survive JSON copying and keep separate collection identities', () => {
  for (const binding of QUERY_SCOPED_SENSE_BINDINGS) {
    const result = queryScopedSenseResult(binding, binding.row.chineseAliases[0]);
    const plan = scopedSelectionForResult(JSON.parse(JSON.stringify(result)));
    assert.deepEqual(plan, { requiresScopedCollection: true, selection: ref(binding) });
    const identity = dictionaryCollectionIdentity(binding.term, plan.selection);
    assert.notEqual(identity, dictionaryCollectionIdentity(binding.term));
    assert(identity.includes(binding.id)); assert(identity.includes(binding.rowSha256));
    assert.equal(confirmedScopedPublicSense(publicCard(binding), plan.selection), true);
    assert.equal(confirmedScopedPrivateSelection(privatePayload(binding), plan.selection), true);
  }
});

test('recognized invalid selected proof never silently becomes an ordinary collection plan', () => {
  const result = queryScopedSenseResult(coach, coach.row.chineseAliases[0]);
  for (const changed of [
    { ...result, source: 'ECDICT' }, { ...result, partOfSpeech: 'verb' },
    { ...result, matchedExampleSenseEvidence: [] }, { ...result, matchedExampleSenseIds: [] },
    { ...result, matchedExampleSenseEvidence: [{ ...result.matchedExampleSenseEvidence[0], examples: [] }] }
  ]) {
    const plan = scopedSelectionForResult(changed);
    assert.deepEqual(plan, { requiresScopedCollection: true, selection: null });
  }
});

test('finite references reject wrong head, ID, kind, row digest and caller extra fields', () => {
  const card = publicCard(), payload = privatePayload();
  for (const forged of [
    { ...ref(), id: coach.id + ':other' }, { ...ref(), kind: 'wordnet' }, { ...ref(), rowSha256: '0'.repeat(64) },
    { ...ref(), meaning: coach.row.meaning }, { ...ref(), partOfSpeech: 'noun' }
  ]) {
    assert.equal(confirmedScopedPublicSense(card, forged), false);
    assert.equal(confirmedScopedPrivateSelection(payload, forged), false);
    assert.throws(() => dictionaryCollectionIdentity('coach', forged));
  }
  assert.throws(() => dictionaryCollectionIdentity('tighten', ref()));
});

test('caller reference/proof getters and toJSON hooks are never executed', () => {
  let calls = 0;
  const accessor = Object.defineProperty({ ...ref() }, 'rowSha256', { enumerable: true, get() { calls++; return coach.rowSha256; } });
  const withJSON = { ...ref(), toJSON() { calls++; return ref(); } };
  const hidden = Object.defineProperty({ ...ref() }, 'hidden', { value: 'extra' });
  for (const forged of [accessor, withJSON, hidden, { ...ref(), [Symbol('extra')]: true }]) {
    assert.equal(confirmedScopedPublicSense(publicCard(), forged), false);
    assert.equal(confirmedScopedPrivateSelection(privatePayload(), forged), false);
    assert.throws(() => dictionaryCollectionIdentity('coach', forged));
  }
  const result = queryScopedSenseResult(coach, coach.row.chineseAliases[0]);
  const proof = { ...result.matchedExampleSenseEvidence[0], toJSON() { calls++; return result.matchedExampleSenseEvidence[0]; } };
  assert.deepEqual(scopedSelectionForResult({ ...result, matchedExampleSenseEvidence: [proof] }), { requiresScopedCollection: true, selection: null });
  const publicEntry = publicCard();
  Object.defineProperty(publicEntry.sources[0], 'url', { enumerable: true, get() { calls++; return sourceURL(coach); } });
  assert.equal(confirmedScopedPublicSense(publicEntry, ref()), false);
  assert.deepEqual(scopedPublicMeaningViews(publicEntry), []);
  const payload = privatePayload();
  Object.defineProperty(payload.entries[0].sourceContexts[0], 'meaning', { enumerable: true, get() { calls++; return coach.row.meaning; } });
  assert.equal(confirmedScopedPrivateSelection(payload, ref()), false);
  assert.deepEqual(scopedPrivateMeaningViews(payload.entries[0]), []);
  assert.equal(calls, 0);
});

test('saved public proof requires the exact selected sense and ordinary query source tuple', () => {
  const accepted = publicCard();
  for (const mutate of [
    entry => { entry.senses = []; }, entry => { entry.sources = []; },
    entry => { entry.term = 'tighten'; entry.normalized = 'tighten'; },
    entry => { entry.senses[0].partOfSpeech = 'verb'; },
    entry => { entry.senses[0].meaningZh = '① 教练。'; },
    entry => { entry.senses[0].examples[0].en = 'Our coach trained the team.'; },
    entry => { entry.senses[0].examples[0].zh = '教练训练队伍。'; },
    entry => { entry.senses[0].usageNotes = 'arbitrary extra content'; },
    entry => { entry.sources[0].url = 'https://zhuodashuai.github.io/vocab/'; },
    entry => { entry.sources[0].url = sourceURL(coach).replace('?dictionary-sense=', '#dictionary-sense='); },
    entry => { entry.sources[0].url = sourceURL(coach).replace(coach.rowSha256, '0'.repeat(64)); },
    entry => { entry.sources[0].title = 'ECDICT'; },
    entry => { entry.sources[0].kind = 'ai'; }
  ]) {
    const forged = structuredClone(accepted); mutate(forged);
    assert.equal(confirmedScopedPublicSense(forged, ref()), false);
    assert.deepEqual(scopedPublicMeaningViews(forged), []);
  }
  const later = structuredClone(accepted); later.sources[0].retrievedAt = '2026-12-01T00:00:00.000Z';
  assert.equal(confirmedScopedPublicSense(later, ref()), true, 'retrievedAt is not the finite sense identity');
});

test('private acknowledgement requires echoed finite ref, valid counts and every actual selected context field', () => {
  for (const mutate of [
    payload => { delete payload.selection; }, payload => { payload.selection.rowSha256 = '0'.repeat(64); },
    payload => { payload.revision = -1; }, payload => { payload.contextAdded = -1; },
    payload => { payload.entries = []; }, payload => { payload.entries[0].sourceContexts = []; },
    payload => { payload.entries[0].sourceContexts[0].entryId += '-other'; },
    payload => { payload.entries[0].sourceContexts[0].key += '-other'; },
    payload => { payload.entries[0].sourceContexts[0].collectionId = 'main'; },
    payload => { payload.entries[0].sourceContexts[0].partOfSpeech = 'verb'; },
    payload => { payload.entries[0].sourceContexts[0].meaning = '其他释义'; },
    payload => { payload.entries[0].sourceContexts[0].exampleEn = 'Wrong example.'; },
    payload => { payload.entries[0].sourceContexts[0].sourceTitle = 'Untrusted source'; },
    payload => { payload.entries[0].sourceContexts[0].usage = 'Caller content'; }
  ]) {
    const payload = privatePayload(); mutate(payload);
    assert.equal(confirmedScopedPrivateSelection(payload, ref()), false);
  }
  const changedPrimary = privatePayload();
  changedPrimary.entries[0].term = 'COACH'; changedPrimary.entries[0].meaning = '';
  changedPrimary.entries[0].partOfSpeech = ''; changedPrimary.entries[0].meaningEdited = true;
  assert.equal(confirmedScopedPrivateSelection(changedPrimary, ref()), true, 'preserved manual primary is independent of selected context proof');
});

test('public and private presentation show teacher plus approved bus once, with exact POS/pair and no stored changes', () => {
  for (const [entry, views, text] of [
    [publicCard(), scopedPublicMeaningViews, scopedPublicMeaningText],
    [privateCard(), scopedPrivateMeaningViews, scopedPrivateMeaningText]
  ]) {
    const before = JSON.stringify(entry), rows = views(entry);
    assert.equal(rows.length, 1);
    assert.deepEqual(rows[0], { selection: ref(), term: 'coach', partOfSpeech: coach.row.partOfSpeech, meaning: coach.row.meaning,
      exampleEn: coach.row.en, exampleZh: coach.row.zh, source: SOURCE });
    const visible = text(entry, originalMeaning);
    assert(visible.includes(meaningContent(originalMeaning))); assert(visible.includes(meaningContent(coach.row.meaning)));
    assert.match(visible, /noun/u); assert.match(visible, /(?:[①-⑳]|\d+[.)、])/u);
    assert.equal(visible.split(meaningContent(coach.row.meaning)).length - 1, 1);
    assert.doesNotMatch(visible, /original-query-sense|dictionary-sense|row=|[a-f0-9]{64}/u);
    assert.equal(JSON.stringify(entry), before);
  }
});

test('new selected primary and duplicate saved records do not repeat the same learning meaning', () => {
  const selected = publicCard(coach, { selectedPrimary: true });
  selected.senses.push(structuredClone(selected.senses[0])); selected.sources.push(structuredClone(selected.sources[0]));
  assert.equal(scopedPublicMeaningViews(selected).length, 1);
  assert.equal(scopedPublicMeaningText(selected, coach.row.meaning).split(coach.row.meaning).length - 1, 1);
  const privateEntry = privateCard(coach, { meaning: coach.row.meaning, contexts: [savedContext(), savedContext()] });
  assert.equal(scopedPrivateMeaningViews(privateEntry).length, 1);
  assert.equal(scopedPrivateMeaningText(privateEntry, coach.row.meaning).split(coach.row.meaning).length - 1, 1);
});

test('actual reading projection keeps chapter primary and metadata while retaining only authenticated finite additions', () => {
  const entry = publicCard(), chapterMeaning = '本章语境：指导球队训练的教练。';
  entry.tags = ['collection:finite-reader:chapter-1'];
  entry.readingContexts = [{ membership: entry.tags[0], order: 1, page: '1', originalInput: 'coach', entryType: 'word',
    partOfSpeech: 'noun', meaning: chapterMeaning, definition: 'A trainer in this chapter.', usage: 'Chapter-specific note.', register: 'neutral',
    collocations: [], confusedWith: [], forms: [], exampleEn: 'The coach explained the drill.', exampleZh: '教练讲解了训练动作。',
    sourceTitle: 'Finite Reader — Chapter 1', sourceWork: 'Finite Reader', sourceDate: '', attributionNote: '' }];
  const original = JSON.stringify(entry), projected = contextualizeReadingEntry(entry, 'finite-reader', 'chapter-1');
  assert.equal(projected.meaning, chapterMeaning); assert.equal(projected.sourceWork, 'Finite Reader');
  assert.equal(confirmedScopedPublicSense(projected, ref()), false, 'the unchanged chapter projector replaces base senses');
  const projectedBefore = JSON.stringify(projected), retained = retainScopedPublicSenses(entry, projected);
  const { senses, ...fields } = retained, { senses: chapterSenses, ...chapterFields } = projected;
  assert.deepEqual(fields, chapterFields); assert.deepEqual(senses.slice(0, chapterSenses.length), chapterSenses);
  assert.equal(confirmedScopedPublicSense(retained, ref()), true); assert.equal(scopedPublicMeaningViews(retained).length, 1);
  const text = scopedPublicMeaningText(retained, projected.meaning);
  assert(text.includes(chapterMeaning)); assert(text.includes(meaningContent(coach.row.meaning)));
  assert.equal(JSON.stringify(entry), original); assert.equal(JSON.stringify(projected), projectedBefore);
  const ordinary = { ...entry, sources: [], senses: [], readingContexts: structuredClone(entry.readingContexts) };
  const ordinaryProjection = contextualizeReadingEntry(ordinary, 'finite-reader', 'chapter-1');
  assert.equal(retainScopedPublicSenses(ordinary, ordinaryProjection), ordinaryProjection);
  assert.deepEqual(scopedPublicMeaningViews(ordinaryProjection), []);
});

test('blank preserved private primary still exposes an approved learnable meaning and ignores unrelated first contexts', () => {
  const old = { ...savedContext(), key: 'public-old:book:chapter-1', entryId: 'public-old', collectionId: 'book', chapterId: 'chapter-1',
    sourceTitle: 'Old chapter', bookTitle: 'Old book', chapterTitle: 'Chapter 1', meaning: '旧章节的教练义', partOfSpeech: '' };
  const entry = privateCard(coach, { meaning: '', contexts: [old, savedContext()] });
  entry.partOfSpeech = ''; entry.meaningEdited = true;
  const before = JSON.stringify(entry), views = scopedPrivateMeaningViews(entry);
  assert.equal(views.length, 1); assert.equal(views[0].meaning, coach.row.meaning);
  const shown = scopedPrivateMeaningText(entry, '');
  assert(shown.includes(meaningContent(coach.row.meaning))); assert.match(shown, /noun/u);
  assert.equal(JSON.stringify(entry), before); assert.equal(entry.meaning, ''); assert.equal(entry.partOfSpeech, '');
  assert.deepEqual(scopedPrivateMeaningViews(privateCard(coach, { contexts: [old] })), []);
});

test('actual private contextualization and study queue preserve primary blanks and notes while including the approved added meaning', () => {
  for (const meaning of ['', originalMeaning]) {
    const entry = privateCard(coach, { meaning }); entry.partOfSpeech = '';
    assert(!Object.hasOwn(entry, 'meaningEdited'));
    const before = JSON.stringify(entry), contextual = contextualizePersonalEntry(entry, 'local-dictionary', 'all');
    assert.equal(contextual.meaning, meaning); assert.equal(contextual.partOfSpeech, '');
    assert.equal(contextual.note, entry.note); assert.deepEqual(contextual.selectedSourceContext, savedContext());
    assert.deepEqual(eligiblePersonalWords([entry]), [entry]);
    const queue = personalStudyQueue([contextual], [], { random: () => 0 });
    assert.equal(queue.length, 1); assert.equal(queue[0].id, entry.id); assert.equal(queue[0].meaning, meaning);
    assert.equal(queue[0].partOfSpeech, ''); assert.equal(queue[0].note, entry.note);
    assert(scopedPrivateMeaningText(queue[0], meaning).includes(meaningContent(coach.row.meaning)));
    assert.equal(JSON.stringify(entry), before);
  }
  const missing = privateCard(coach, { meaning: '', contexts: [] });
  const forged = privateCard(coach, { meaning: '', contexts: [{ ...savedContext(), sourceTitle: 'Untrusted' }] });
  assert.deepEqual(eligiblePersonalWords([missing, forged]), []);
  assert.deepEqual(personalStudyQueue([missing, forged], []), []);
});

test('same UID/head ordinary and selected queue items remain distinct while an identical unfinished finite reference coalesces', async () => {
  const calls = [], releases = [], events = [];
  const queue = createDictionaryCollectionQueue({ newId: ids(), onChange: value => events.push(value), collect: (body, request) => {
    calls.push({ body, request }); return new Promise(resolve => releases.push(resolve));
  } });
  const ordinary = queue.enqueue('coach', options), input = ref();
  const selected = queue.enqueue('coach', { ...options, selection: input });
  const duplicate = queue.enqueue('coach', { ...options, selection: ref() });
  assert.notEqual(ordinary, selected); assert.equal(duplicate, selected);
  assert.equal(queue.snapshot().pendingCount, 2); assert.equal(calls.length, 1);
  input.rowSha256 = '0'.repeat(64);
  releases[0]({ entry: publicCard(coach, { appended: false }), added: false, sha: 'a'.repeat(40) });
  assert.equal(await ordinary, true); await tick();
  assert.equal(calls.length, 2); assert.deepEqual(Object.keys(calls[0].body).sort(), ['mutationId', 'term']);
  assert.deepEqual(calls[1].body.selection, ref()); assert.notEqual(calls[0].body.mutationId, calls[1].body.mutationId);
  releases[1](publicPayload()); assert.equal(await selected, true);
  const saved = events.filter(value => value.phase === 'saved');
  assert.equal(saved.length, 2); assert(!Object.hasOwn(saved[0], 'selection')); assert(!Object.hasOwn(saved[0], 'senseAdded'));
  assert.deepEqual(saved[1].selection, ref()); assert.equal(saved[1].senseAdded, true);
  assert.doesNotMatch(JSON.stringify(queue.snapshot()), /private-csrf-token|mutationId|isCurrent|controller/u);
});

test('selected queue retries retain original finite reference/mutation and never acknowledge a head-only success', async () => {
  const calls = [], events = []; let full = false;
  const queue = createDictionaryCollectionQueue({ newId: ids(), onChange: value => events.push(value), collect: async body => {
    calls.push(structuredClone(body));
    return full ? publicPayload() : { entry: publicCard(coach, { appended: false }), added: false, senseAdded: false, selection: ref(), sha: 'a'.repeat(40) };
  } });
  assert.equal(await queue.enqueue('coach', { ...options, selection: ref() }), false);
  assert.equal(queue.snapshot().failedCount, 1); assert(!events.some(value => value.phase === 'saved'));
  full = true; assert.equal(await queue.retry({ ...options, csrfToken: 'fresh-private-csrf' }), true);
  assert.equal(calls.length, 2); assert.deepEqual(calls[0], calls[1]);
  assert.deepEqual(calls[1].selection, ref()); assert.equal(events.at(-1).senseAdded, true);
});

test('invalid selected queue references never dispatch or degrade into an ordinary request', async () => {
  let calls = 0;
  const queue = createDictionaryCollectionQueue({ newId: ids(), collect: async () => { calls++; return publicPayload(); } });
  for (const selection of [null, { ...ref(), rowSha256: '0'.repeat(64) }, { ...ref(), kind: 'wordnet' }, { ...ref(), meaning: coach.row.meaning }]) {
    assert.equal(await queue.enqueue('coach', { ...options, selection }), false);
  }
  assert.equal(calls, 0); assert.equal(queue.snapshot().pendingCount, 0);
});

test('clearing a selected queue on logout suppresses a late selected acknowledgement', async () => {
  let release; const events = [];
  const queue = createDictionaryCollectionQueue({ newId: ids(), onChange: value => events.push(value), collect: () => new Promise(resolve => { release = resolve; }) });
  const saved = queue.enqueue('coach', { ...options, selection: ref() });
  queue.clear(); assert.equal(await saved, false);
  release(publicPayload()); await tick();
  assert(!events.some(value => value.phase === 'saved'));
  assert.deepEqual(queue.snapshot(), { userId: null, items: [], pendingCount: 0, failedCount: 0 });
});
