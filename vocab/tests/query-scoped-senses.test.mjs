import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { searchExpandedDictionary, searchRelatedChineseDictionary } from '../js/expanded-dictionary.js';
import { loadDictionaryExamples, createDictionaryExamplesController } from '../js/dictionary-examples-current-v4.js';
import { lookupPersonalDictionaryFast } from '../js/personal-lookup-flow.js';
import { dictionaryExampleSensePlan } from '../js/dictionary-app-v109.js';
import { hasQueryScopedSensePlan, queryScopedBindingForQuery, queryScopedSenseResult,
  queryScopedExamples, queryScopedCollectionPlan } from '../js/query-scoped-senses.js';
import { resolveQueryScopedDictionarySelection } from '../js/query-scoped-selection-resolver.js';
import { createLibraryLookupController } from '../js/library-lookup-controller.js';
import { createBlankEntry } from '../js/wordbook-schema.js?v=77';

const before = JSON.parse(await fs.readFile(new URL('../../tooling/tests/fixtures/query-scoped-senses-before.json', import.meta.url), 'utf8'));
const languageReview = JSON.parse(await fs.readFile(new URL('../../tooling/dictionary/query-scoped-senses/independent-language-review.json', import.meta.url), 'utf8'));
const rows = before.proposedPositiveRows;
const root = fileURLToPath(new URL('../data/', import.meta.url));
const sha = value => createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex');
const ids = { leftover: 'leftover-food', tighten: 'tighten-fastening', 'get lost': 'get-lost-navigation',
  'stand in for': 'stand-in-for-work', 'break even': 'break-even-financial', coach: 'coach-bus' };
const fullId = term => `original-query-sense:20261121:${ids[term]}`;
const forbidden = () => { throw Error('No provider, account or unnecessary example transport'); };
const local = async (input, options) => {
  const url = new URL(input); assert.equal(url.protocol, 'file:'); assert.equal(options.credentials, 'omit');
  const file = fileURLToPath(url), relative = path.relative(root, file);
  assert(!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep));
  return new Response(await fs.readFile(file));
};

async function all(query, search = searchExpandedDictionary) {
  const results = []; let offset = 0, total;
  for (;;) {
    const page = await search(query, { fetchImpl: local, useChineseQueryCache: false, limit: 3, offset });
    total ??= page.total; assert.equal(page.total, total); assert.equal(page.ranking, 'global');
    assert.equal(page.relatedIntegrated, true); results.push(...page.results);
    if (!page.hasMore) break;
    assert(page.nextOffset > offset); offset = page.nextOffset;
  }
  assert.equal(results.length, total); return results;
}

for (const old of before.chinese) test(`exact Chinese ${old.query} selects only the authored ${old.target} sense and preserves every other full result`, async () => {
  const row = rows.find(value => value.term === old.target), found = await all(old.query);
  const chosen = found.filter(value => value.term === old.target); assert.equal(chosen.length, 1);
  const dto = chosen[0], proof = { id: fullId(row.term), partOfSpeech: row.partOfSpeech,
    meaningZh: row.meaning, examples: [{ en: row.en, zh: row.zh }] };
  assert.equal(dto.partOfSpeech, row.partOfSpeech); assert.equal(dto.meaning, row.meaning);
  assert.equal(dto.source, '卓式词典·义项补充'); assert.equal(dto.license, 'Original composition');
  assert.equal(dto.url, 'https://zhuodashuai.github.io/vocab/');
  assert.equal(dto.matchedPartOfSpeech, row.partOfSpeech); assert.equal(dto.matchedSense, row.meaning);
  assert.deepEqual(dto.matchedExampleSenseIds, [proof.id]); assert.deepEqual(dto.matchedExampleSenseEvidence, [proof]);
  assert(!Object.hasOwn(dto, 'matchedSourceEvidence'), 'Do not invent a WordNet source identity');
  assert.deepEqual(found.filter(value => value.term !== old.target), old.results.filter(value => value.term !== old.target));
  assert.deepEqual(await all(old.query, searchRelatedChineseDictionary), found.filter(value => value.matchType === 'related'));
  const example = await loadDictionaryExamples(row.term, { savedEntry: dto, fetchImpl: forbidden });
  assert.deepEqual(example, { term: row.term, senses: [{ ...proof,
    reviewer: languageReview.reviewer, source: '原创学习例句' }] });
  const plan = dictionaryExampleSensePlan(example, dto); assert.equal(plan.hasMatch, true);
  assert.equal(plan.items[0].matched, true); assert.equal(plan.items[0].open, true);
});

test('all six complete English default DTOs and default example meanings are byte-equivalent to the actual before capture', async () => {
  for (const old of before.english) {
    assert.deepEqual(await searchExpandedDictionary(old.term, { fetchImpl: local, useChineseQueryCache: false }), old.result);
    const contexts = before.oldSavedContexts.filter(row => row.term === old.term);
    const example = await loadDictionaryExamples(old.term, { fetchImpl: local });
    assert.deepEqual(example, contexts[0].result);
  }
});

test('all18 exact historic card contexts including six empty-POS contexts keep their original complete example and private fields', async () => {
  assert.equal(before.oldSavedContexts.length, 18);
  assert.equal(before.oldSavedContexts.filter(row => row.context.partOfSpeech === '').length, 6);
  for (const old of before.oldSavedContexts) {
    const saved = { ...old.context, note: 'Keep my book note.', folderIds: ['reading'], study: { correct: 8, wrong: 2 },
      example: 'Keep my existing English.', exampleTranslation: '保留我已有的原文译文。' };
    const snapshot = JSON.stringify(saved);
    assert.deepEqual(await loadDictionaryExamples(old.term, { savedEntry: saved, fetchImpl: local }), old.result);
    assert.equal(JSON.stringify(saved), snapshot);
    assert.equal(queryScopedExamples(old.term, saved).recognized, false);
  }
});

test('the actual card controller retains new term and provenance, preserves all historic contexts, and invalidates a changed selected identity', async () => {
  const controller = createDictionaryExamplesController({ load: (term, options) => loadDictionaryExamples(term, { ...options, fetchImpl: local }) });
  try {
    for (const row of rows) {
      const dto = queryScopedSenseResult(queryScopedBindingForQuery(row.chineseAliases[0]), row.chineseAliases[0]);
      for (const savedEntry of [dto, { term: row.term, partOfSpeech: row.partOfSpeech, meaning: row.meaning,
        note: 'My existing private note', study: { correct: 4 } }]) {
        const snapshot = JSON.stringify(savedEntry);
        assert.equal(await controller.show(row.term, { savedEntry }), true);
        assert.equal(controller.getState().phase, 'ready');
        assert.deepEqual(controller.getState().entry.senses[0].examples, [{ en: row.en, zh: row.zh }]);
        assert.equal(JSON.stringify(savedEntry), snapshot);
      }
      const savedEntry = { ...dto }, pending = controller.show(row.term, { savedEntry });
      savedEntry.meaning += ' user edit'; await pending;
      assert.equal(controller.getState().phase, 'missing'); assert.equal(controller.getState().entry, null);
      await controller.show(row.term, { savedEntry: { ...dto, source: 'ECDICT' } });
      assert.equal(controller.getState().phase, 'missing'); assert.equal(controller.getState().entry, null);
    }
    for (const old of before.oldSavedContexts) {
      assert.equal(await controller.show(old.term, { savedEntry: { ...old.context, note: 'Keep this note.' } }), true);
      assert.deepEqual(controller.getState().entry, old.result);
    }
  } finally { controller.clear(); }
});

test('only the13 exact normalized Chinese aliases force complete personal lookup; an old hot answer cannot substitute another sense', async () => {
  for (const row of rows) for (const alias of row.chineseAliases) {
    let hotCalls = 0, fullCalls = 0;
    const result = await lookupPersonalDictionaryFast(alias, {
      hotLookup: forbidden, hotReverse: async () => { hotCalls++; return before.english.find(old => old.term === row.term).result; },
      fullSearch: async () => { fullCalls++; return searchExpandedDictionary(alias, { fetchImpl: local, useChineseQueryCache: false }); },
    });
    assert.equal(fullCalls, 1); assert.equal(hotCalls, 0);
    assert.equal(result.results.find(value => value.term === row.term).meaning, row.meaning);
  }
  for (const query of ['剩菜的', '查询剩菜', '拧紧预算', '长途汽车站', 'coach', '滚开', '国际收支平衡表']) {
    assert.equal(hasQueryScopedSensePlan(query), false, query);
  }
  assert.equal(hasQueryScopedSensePlan('“剩菜”'), true);
});

test('a copied binding or unrelated query cannot activate a module-owned positive result', () => {
  const binding = queryScopedBindingForQuery('剩菜'); assert(binding);
  assert.equal(queryScopedSenseResult(structuredClone(binding), '剩菜'), null);
  assert.equal(queryScopedSenseResult(binding, '残余的'), null);
  assert.equal(queryScopedSenseResult(binding, '长途汽车'), null);
});

test('wrong POS/source/meaning and cross-head proofs cannot lend a new positive example to another context', async () => {
  for (const row of rows) {
    const binding = queryScopedBindingForQuery(row.chineseAliases[0]);
    const dto = queryScopedSenseResult(binding, row.chineseAliases[0]);
    for (const wrong of [{ ...dto, partOfSpeech: row.partOfSpeech === 'noun' ? 'verb' : 'noun' },
      { ...dto, source: 'ECDICT' }, { ...dto, license: 'MIT' }, { ...dto, url: 'https://github.com/skywind3000/ECDICT' },
      { ...dto, meaning: row.meaning + ' changed context' },
      { ...dto, term: row.term === 'coach' ? 'leftover' : 'coach' }]) {
      assert.equal(await loadDictionaryExamples(row.term, { savedEntry: wrong, fetchImpl: local }), null);
      assert.equal(queryScopedCollectionPlan(wrong)?.selection ?? null, null);
    }
    const other = rows.find(value => value.term !== row.term);
    const forged = { ...dto, matchedExampleSenseIds: [fullId(other.term)],
      matchedExampleSenseEvidence: [{ id: fullId(other.term), partOfSpeech: other.partOfSpeech,
        meaningZh: other.meaning, examples: [{ en: other.en, zh: other.zh }] }] };
    assert.equal(queryScopedCollectionPlan(forged).selection, null);
    const example = await loadDictionaryExamples(row.term, { savedEntry: dto, fetchImpl: forbidden });
    assert.equal(dictionaryExampleSensePlan(example, forged).hasMatch, false);
    const saved = { ...dto }, pending = loadDictionaryExamples(row.term, { savedEntry: saved, fetchImpl: forbidden });
    saved.meaning += ' user edit'; assert.equal(await pending, null);
  }
});

test('new exact aliases do not globally attach these meanings to unrelated compound, object-loss, finance-noun or teacher queries', async () => {
  for (const query of ['查询剩菜', '剩菜的', '勒紧预算', '丢失行李', '滚开', '替身演员', '盈亏平衡点', '体育教练']) {
    const result = await all(query);
    assert(!result.some(value => rows.some(row => row.term === value.term && row.meaning === value.meaning
      && value.source === '卓式词典·义项补充')), query);
  }
});

test('malformed selected context fields cannot execute getters or toJSON or fall back to an unrelated old pair', async () => {
  const dto = queryScopedSenseResult(queryScopedBindingForQuery('长途汽车'), '长途汽车');
  let calls = 0;
  const source = { ...dto, source: { toJSON() { calls++; return '卓式词典·义项补充'; } } };
  const term = { ...dto, term: { toJSON() { calls++; return 'coach'; } } };
  const pos = { ...dto, partOfSpeech: { toJSON() { calls++; return 'noun'; } } };
  const meaning = { ...dto }; Object.defineProperty(meaning, 'meaning', { enumerable: true,
    get() { calls++; return dto.meaning; } });
  const nested = { ...dto, meaning: {} }; Object.defineProperty(nested.meaning, 'zh', { enumerable: true,
    get() { calls++; return dto.meaning; } });
  for (const saved of [source, term, pos, meaning, nested]) {
    assert.equal(await loadDictionaryExamples('coach', { savedEntry: saved, fetchImpl: forbidden }), null);
  }
  assert.equal(calls, 0);
});

for (const field of ['matchedExampleSenseIds', 'matchedExampleSenseEvidence']) test(`collection proof ${field} rejects an own nonenumerable toJSON without executing it`, () => {
  const dto = queryScopedSenseResult(queryScopedBindingForQuery('长途汽车'), '长途汽车');
  const expected = dto[field], facade = [...expected];
  let calls = 0;
  Object.defineProperty(facade, 'toJSON', { value() { calls++; return expected; }, enumerable: false });
  const plan = queryScopedCollectionPlan({ ...dto, [field]: facade });
  assert.equal(plan.requiresScopedCollection, true);
  assert.equal(plan.selection, null);
  assert.equal(calls, 0);
});

test('collection proof evidence rejects an indexed accessor without executing it or falling through to term-only collection', () => {
  const dto = queryScopedSenseResult(queryScopedBindingForQuery('长途汽车'), '长途汽车');
  const facade = []; let calls = 0;
  Object.defineProperty(facade, '0', { enumerable: true, get() { calls++; return dto.matchedExampleSenseEvidence[0]; } });
  const plan = queryScopedCollectionPlan({ ...dto, matchedExampleSenseEvidence: facade });
  assert.equal(plan.requiresScopedCollection, true);
  assert.equal(plan.selection, null);
  assert.equal(calls, 0);
});

test('finite collection references resolve the precise authored sense after real canonical assets authenticate without any write API', async () => {
  for (const row of rows) {
    const dto = queryScopedSenseResult(queryScopedBindingForQuery(row.chineseAliases[0]), row.chineseAliases[0]);
    const plan = queryScopedCollectionPlan(dto); assert(plan.selection);
    const result = await resolveQueryScopedDictionarySelection({ term: row.term, selection: plan.selection }, { fetchImpl: local });
    assert.equal(result.term, row.term); assert.equal(result.senseId, fullId(row.term));
    assert.equal(result.partOfSpeech, row.partOfSpeech); assert.equal(result.meaning, row.meaning);
    assert.equal(result.exampleEn, row.en); assert.equal(result.exampleZh, row.zh);
    assert.equal(result.source, '卓式词典·义项补充'); assert.equal(result.license, 'Original composition');
  }
});

test('rehashing a caller gloss/source, cross-head reference, array hash or accessor never authorizes a finite collection selection', async () => {
  const dto = queryScopedSenseResult(queryScopedBindingForQuery('长途汽车'), '长途汽车');
  const valid = { term: 'coach', selection: queryScopedCollectionPlan(dto).selection };
  let calls = 0, getters = 0; const transport = () => { calls++; throw Error('Must reject before any source read'); };
  const forgedRows = [
    { ...valid, meaning: 'Browser supplied definition' },
    { ...valid, selection: { ...valid.selection, rowSha256: sha({ ...queryScopedBindingForQuery('长途汽车').row, partOfSpeech: 'verb' }) } },
    { ...valid, selection: { ...valid.selection, source: 'mit' } },
    { ...valid, term: 'leftover' },
    { ...valid, selection: { ...valid.selection, rowSha256: [valid.selection.rowSha256] } },
  ];
  const accessor = structuredClone(valid); Object.defineProperty(accessor.selection, 'rowSha256',
    { enumerable: true, get() { getters++; return valid.selection.rowSha256; } }); forgedRows.push(accessor);
  for (const request of forgedRows) await assert.rejects(resolveQueryScopedDictionarySelection(request, { fetchImpl: transport }));
  assert.equal(calls, 0); assert.equal(getters, 0);
  const corrupt = async (input, options) => {
    const response = await local(input, options), payload = JSON.parse(await response.text());
    if (new URL(input).pathname.endsWith('manifest.json')) payload.sources.core.name = 'A different source';
    return new Response(JSON.stringify(payload));
  };
  await assert.rejects(resolveQueryScopedDictionarySelection(valid, { fetchImpl: corrupt }));
});

test('real canonical source or POS swaps cannot activate a new alias, even when a caller recomputes shard and manifest descriptors', async () => {
  const binding = queryScopedBindingForQuery('长途汽车');
  const sourceFile = new URL('../data/expanded-dictionary/' + binding.canonicalShard.file, import.meta.url);
  const actual = JSON.parse(await fs.readFile(sourceFile, 'utf8'));
  for (const field of ['source', 'partOfSpeech']) {
    const changed = structuredClone(actual), row = changed.records.find(value => value.id === binding.canonicalId);
    row[field] = field === 'source' ? 'mit' : 'adjective';
    const changedBytes = Buffer.from(JSON.stringify(changed));
    for (const rehashed of [false, true]) {
      const transport = async (input, options) => {
        const url = new URL(input);
        if (url.pathname.endsWith('/' + binding.canonicalShard.file)) return new Response(changedBytes);
        if (rehashed && url.pathname.endsWith('/expanded-dictionary/manifest.json')) {
          const manifest = JSON.parse(await (await local(input, options)).text());
          manifest.english.shards[binding.canonicalShard.bucket].bytes = changedBytes.length;
          manifest.english.shards[binding.canonicalShard.bucket].sha256 = sha(changedBytes.toString('utf8'));
          return new Response(JSON.stringify(manifest));
        }
        return local(input, options);
      };
      await assert.rejects(searchExpandedDictionary('长途汽车', { fetchImpl: transport, useChineseQueryCache: false }),
        error => error.code === 'invalid_dictionary_data', field + ': rehashed=' + rehashed);
    }
  }
});

test('invalid authored selection fails closed before the collection queue; ordinary owner collection remains usable', async t => {
  const dto = { ...queryScopedSenseResult(queryScopedBindingForQuery('长途汽车'), '长途汽车'), matchedExampleSenseEvidence: [] };
  const posts = [], states = [];
  const controller = createLibraryLookupController({ ownerRequested: true, ownerOrigin: true,
    now: () => 1000, expiryTimer: { schedule() {}, clear() {} },
    readSession: async () => ({ authenticated: true, authType: 'github-owner',
      user: { id: '15604207-8000-4000-8000-000000000001', username: 'zhuodashuai' },
      csrfToken: 'private_owner_csrf_' + 'x'.repeat(32), expiresAt: 10000 }),
    search: async query => ({ results: [query === 'apple' ? { term: 'apple', partOfSpeech: 'noun', meaning: '苹果' } : dto], hasMore: false }),
    suggest: async () => [], relatedSearch: async () => ({ results: [], hasMore: false }),
    collect: async body => { posts.push(body); const entry = createBlankEntry(body.term); entry.meaning = '苹果';
      return { entry, added: true, sha: 'a'.repeat(40) }; }, onChange: state => states.push(structuredClone(state)),
  });
  t.after(() => controller.dispose()); await controller.verifyOwner(); assert.equal(controller.getState().owner, true);
  await controller.submit('长途汽车'); assert.equal(controller.select(0), true); await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(posts, []); assert.equal(controller.getState().collection.phase, 'error');
  assert.match(controller.getState().collection.message, /没有保存为其他释义/u);
  assert.equal(controller.getState().pendingCount, 0); assert.equal(controller.getState().receipts.length, 0);
  await controller.submit('apple'); await new Promise(resolve => setImmediate(resolve));
  assert.equal(posts.length, 1); assert.equal(posts[0].term, 'apple'); assert.equal(controller.getState().collection.phase, 'saved');
  assert(!JSON.stringify(states).includes('private_owner_csrf_'));
});
