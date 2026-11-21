import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createBlankEntry } from '../../../vocab/js/wordbook-schema.js';
import { QUERY_SCOPED_SENSE_BINDINGS } from '../../../vocab/js/query-scoped-senses-data.js';

const ORIGIN = 'http://127.0.0.1:4187', MEMBER = '/api/v1/member', OWNER = '/api/v1/owner/dictionary-collection';
const binding = QUERY_SCOPED_SENSE_BINDINGS.find(row => row.term === 'coach');
const selection = { kind: 'original-query-scoped-sense', id: binding.id, rowSha256: binding.rowSha256 };
const before = JSON.parse(await readFile(new URL('../fixtures/query-scoped-senses-before.json', import.meta.url), 'utf8'));
const oldCoach = before.english.find(row => row.term === 'coach').result;
const primary = '教练；我的原有释义。', note = 'Keep my existing lesson note and review record.';
const chapterMeaning = '本章语境：指导球队训练的教练。';
const chapterPair = { en: 'The coach explained the drill.', zh: '教练讲解了训练动作。' };
const content = value => value.replace(/^(?:[①-⑳]|\d{1,2}[.)、])\s*/u, '');
const observations = new WeakMap();
test.use({ serviceWorkers: 'block' });
test.setTimeout(60_000);

test.beforeEach(async ({ context, page }) => {
  const evidence = { ranking: [], advisoryCacheUnavailable: [], foreign: [], errors: [], writes: [] };
  observations.set(page, evidence);
  await context.addCookies([{ name: 'e2e_run', value: `finite-collection-${randomUUID()}`, url: ORIGIN },
    { name: 'e2e_empty', value: '1', url: ORIGIN }]);
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== ORIGIN) { evidence.foreign.push(url.href); return route.abort('blockedbyclient'); }
    return route.continue();
  });
  // This isolated component deliberately retains its prior advisory cache.
  // Disable packets only; ranking and canonical source responses remain actual
  // local assets, and selected writes run the bundled backend resolver.
  await context.route('**/data/chinese-query-cache/**', async route => {
    evidence.advisoryCacheUnavailable.push(new URL(route.request().url()).pathname);
    return route.fulfill({ status: 503, body: 'Local advisory cache unavailable; authenticate the actual source.' });
  });
  // Public production reads omit cookies. This existing fixture alone uses
  // e2e_run to isolate snapshots, so obtain that GET through the local context.
  await context.route('**/api/v1/public/wordbook*', async route => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await context.request.get(ORIGIN + '/api/v1/public/wordbook');
    return route.fulfill({ response });
  });
  page.on('pageerror', error => evidence.errors.push(error.message));
  page.on('dialog', dialog => dialog.accept());
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith('/data/chinese-search-ranking/')) evidence.ranking.push(path);
    if (path.startsWith('/api/') && !['GET', 'HEAD'].includes(request.method())) {
      const body = request.postDataJSON() || {};
      evidence.writes.push({ method: request.method(), path, fields: Object.keys(body).sort(),
        term: body.term, selection: body.selection, mutationId: body.mutationId });
    }
  });
});

test.afterEach(async ({ context, page }, info) => {
  const evidence = observations.get(page);
  expect(evidence.foreign).toEqual([]); expect(evidence.errors).toEqual([]);
  await info.attach('finite-collection-local-transport', { body: JSON.stringify({ ...evidence,
    scope: 'Synthetic local accounts and actual canonical/ranking assets; actual backend finite resolver in fixture. Explicit advisory-cache503 only. No production account or new cache generation.' }, null, 2), contentType: 'application/json' });
  await context.unrouteAll({ behavior: 'wait' });
});

async function memberAPI(context, method, path, data, session, authType = 'member') {
  const response = await context.request.fetch(ORIGIN + MEMBER + '/' + path, { method,
    headers: { 'X-Wordbook-Auth': authType, 'X-Wordbook-Fields': 'partOfSpeech',
      ...(method === 'GET' ? {} : { Origin: ORIGIN, 'Content-Type': 'application/json' }),
      ...(session ? { 'X-CSRF-Token': session.csrfToken } : {}) }, ...(data === undefined ? {} : { data }) });
  expect(response.status()).toBe(200); return response.json();
}

async function ownerSnapshot(context) {
  const response = await context.request.get(ORIGIN + '/api/v1/owner/wordbook');
  expect(response.status()).toBe(200); return response.json();
}

async function publicSnapshot(context) {
  const response = await context.request.get(ORIGIN + '/api/v1/public/wordbook');
  expect(response.status()).toBe(200); return response.json();
}

async function seedOwnerCoach(context) {
  await context.addCookies([{ name: 'e2e_auth', value: 'owner', url: ORIGIN }]);
  const prior = await ownerSnapshot(context), mutationId = randomUUID();
  // Intentional pre-existing manual content is created through the same local
  // owner publish API. No dictionary response or browser runtime is replaced.
  const entry = createBlankEntry('coach');
  Object.assign(entry, { id: 'public-finite-manual-coach', partOfSpeech: 'noun', meaning: primary,
    usage: note, exampleEn: 'Our coach trained the team.', exampleZh: '我们的教练训练了队伍。',
    senses: [{ partOfSpeech: 'noun', meaningZh: primary, definitionEn: '', usageNotes: note, register: '',
      collocations: [], confusables: [], examples: [{ en: 'Our coach trained the team.', zh: '我们的教练训练了队伍。' }] }],
    tags: ['collection:finite-reader:chapter-1'], readingContexts: [{ membership: 'collection:finite-reader:chapter-1', order: 1, page: '1',
      originalInput: 'coach', entryType: 'word', partOfSpeech: 'noun', meaning: chapterMeaning, definition: 'A trainer in this chapter.',
      usage: 'Chapter-specific note.', register: 'neutral', collocations: [], confusedWith: [], forms: [], exampleEn: chapterPair.en, exampleZh: chapterPair.zh,
      sourceTitle: 'Finite Reader — Chapter 1', sourceWork: 'Finite Reader', sourceDate: '', attributionNote: '' }] });
  const response = await context.request.post(ORIGIN + '/api/v1/owner/publish', {
    headers: { Origin: ORIGIN, 'Content-Type': 'application/json', 'X-CSRF-Token': 'e2e-csrf-token-000000000000000000000000', 'Idempotency-Key': mutationId },
    data: { baseSha: prior.sha, mutationId, clientProtocol: 'v38', queueProtocol: 'v38', mutation: { type: 'add', entry } }
  });
  expect(response.status()).toBe(200);
  return (await response.json()).entry;
}

async function ready(page) {
  await expect(page.locator('#member-workspace')).toBeVisible();
  await expect(page.locator('#member-entry-list')).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('#member-learning-summary')).not.toContainText('正在读取');
}

async function privateLookup(page, query, { choose = true } = {}) {
  await page.locator('#member-dictionary-term').fill(query);
  await page.locator('#member-dictionary-term').press('Enter');
  await expect(page.locator('#member-dictionary-result')).toBeVisible();
  const candidate = page.locator('#member-dictionary-choices button[data-dictionary-term="coach"]');
  if (choose && await candidate.isVisible()) await candidate.click();
  await expect(page.locator('#member-dictionary-word')).toHaveText('coach', { timeout: 20_000 });
  if (query !== 'coach') {
    await expect(page.locator('#member-dictionary-pos')).toHaveText(binding.row.partOfSpeech);
    await expect(page.locator('#member-dictionary-meaning')).toHaveText(binding.row.meaning);
  }
}

async function privateDetails(page, meaning, originalNote = note) {
  await expect(page.locator('#member-detail-dialog')).toBeVisible();
  await expect(page.locator('#member-detail-term')).toHaveText('coach');
  if (meaning) await expect(page.locator('#member-detail-meaning')).toContainText(meaning);
  await expect(page.locator('#member-detail-meaning')).toContainText(content(binding.row.meaning));
  await expect(page.locator('#member-detail-meaning')).toContainText(meaning ? '② noun' : '① noun');
  await expect(page.locator('#member-detail-note')).toHaveText(originalNote);
  const section = page.locator('#member-detail-scoped-senses');
  await expect(section).toBeVisible();
  await expect(section.locator('.sense-example-en')).toHaveText([binding.row.en]);
  await expect(section.locator('.sense-example-zh')).toHaveText([binding.row.zh]);
  await expect(section.locator('.sense-example-en')).toBeInViewport();
  await expect(section.locator('.sense-example-zh')).toBeInViewport();
  await expect(section.locator('.sense-heading')).toContainText('noun');
  await expect(page.locator('#member-detail-meaning')).not.toContainText(binding.rowSha256);
  if (!meaning) {
    await expect(page.locator('#member-detail-dialog .dictionary-learning-examples')).toBeHidden();
    await expect(page.locator('#member-detail-meaning')).not.toContainText('教练');
    await expect(page.locator('#member-detail-dialog').getByText(binding.row.en, { exact: true })).toHaveCount(1);
  }
}

for (const width of [390, 1280]) test(`owner inline selection appends a visible bus sense to one manual coach card at ${width}px`, async ({ context, page }, info) => {
  await page.setViewportSize({ width, height: 900 }); const original = await seedOwnerCoach(context);
  await page.goto('/?auth=owner&book=finite-reader&chapter=chapter-1#library-lookup');
  await page.locator('#entry-grid .word-card').click();
  await expect(page.locator('#entry-dialog')).toBeVisible();
  await expect(page.locator('#dialog-definition-section h3')).toHaveText('英文释义');
  await expect(page.locator('#dialog-scoped-senses')).toBeHidden();
  await page.getByRole('button', { name: '关闭词条详情', exact: true }).click();
  await expect(page.locator('#lookup-auth')).toHaveText(/卓.*自动公开收录/u);
  await page.locator('#lookup-input').fill('长途客车'); await page.locator('#lookup-input').press('Enter');
  await expect(page.locator('#lookup-term')).toHaveText('coach', { timeout: 20_000 });
  await expect(page.locator('#lookup-meaning')).toContainText(content(binding.row.meaning));
  await expect(page.locator('#lookup-collect')).toBeVisible(); await page.locator('#lookup-collect').click();
  await expect(page.locator('#lookup-receipts button[data-lookup-entry]')).toHaveCount(1);
  await expect(page.locator('#lookup-status')).toContainText(/义项/u);
  const added = (await publicSnapshot(context)).entries;
  expect(added).toHaveLength(1); expect(added[0].id).toBe(original.id);
  const { senses, sources, revision, updatedAt, ...retained } = added[0];
  const { senses: oldSenses, sources: oldSources, revision: oldRevision, updatedAt: _oldTime, ...old } = original;
  expect(retained).toEqual(old); expect(revision).toBe(oldRevision + 1);
  expect(senses.slice(0, oldSenses.length)).toEqual(oldSenses); expect(sources.slice(0, oldSources.length)).toEqual(oldSources);
  expect(senses.at(-1)).toMatchObject({ partOfSpeech: 'noun', meaningZh: binding.row.meaning, examples: [{ en: binding.row.en, zh: binding.row.zh }] });
  expect(sources.at(-1)).toMatchObject({ title: '卓式词典·义项补充', kind: 'dictionary',
    url: `https://zhuodashuai.github.io/vocab/?dictionary-sense=${encodeURIComponent(binding.id)}&row=${binding.rowSha256}` });
  const selectedWrites = observations.get(page).writes.filter(row => row.path === OWNER);
  expect(selectedWrites).toHaveLength(1); expect(selectedWrites[0].fields).toEqual(['mutationId', 'selection', 'term']);
  expect(selectedWrites[0].selection).toEqual(selection);
  await page.locator('#lookup-receipts button[data-lookup-entry]').click();
  await expect(page.locator('#entry-dialog')).toBeVisible(); await expect(page.locator('#dialog-term')).toHaveText('coach');
  await expect(page.locator('#dialog-meaning')).toContainText(chapterMeaning);
  await expect(page.locator('#dialog-meaning')).toContainText(content(binding.row.meaning));
  await expect(page.locator('#dialog-meaning')).toContainText('noun');
  await expect(page.locator('#dialog-meaning')).toContainText('① noun');
  await expect(page.locator('#dialog-meaning')).toContainText('② noun');
  await expect(page.locator('#dialog-definition-section h3')).toHaveText('原有英文释义');
  await expect(page.locator('#dialog-scoped-senses .sense-heading')).toHaveText(['补充义项例句 · noun']);
  await expect(page.locator('#dialog-example-en')).toHaveText(chapterPair.en);
  await expect(page.locator('#dialog-example-zh')).toHaveText(chapterPair.zh);
  await expect(page.locator('#dialog-scoped-senses .sense-example-en')).toHaveText([binding.row.en]);
  await expect(page.locator('#dialog-scoped-senses .sense-example-zh')).toHaveText([binding.row.zh]);
  await expect(page.locator('#dialog-scoped-senses .sense-example-en')).toBeInViewport();
  await expect(page.locator('#dialog-scoped-senses .sense-example-zh')).toBeInViewport();
  await expect(page.locator('#entry-dialog').getByText(binding.row.en, { exact: true })).toHaveCount(1);
  await expect(page.locator('#entry-dialog').getByText(binding.row.zh, { exact: true })).toHaveCount(1);
  await page.screenshot({ path: info.outputPath('owner-one-card-two-meanings.png') });
  await page.getByRole('button', { name: '关闭词条详情', exact: true }).click();
  await page.locator('#library-search').fill('长途客车'); await expect(page.locator('#entry-grid .word-card')).toHaveCount(1);
  await page.locator('#study-button').click();
  await expect(page.locator('#entry-dialog')).toBeVisible();
  await expect(page.locator('#dialog-meaning')).toBeHidden();
  await expect(page.locator('#dialog-scoped-senses')).toBeHidden();
  await page.locator('#recall-reveal').click();
  await expect(page.locator('#dialog-meaning')).toContainText(chapterMeaning);
  await expect(page.locator('#dialog-scoped-senses .sense-example-en')).toHaveText([binding.row.en]);
  await expect(page.locator('#dialog-scoped-senses .sense-example-en')).toBeVisible();
  await page.getByRole('button', { name: '关闭词条详情', exact: true }).click();
  await page.locator('#lookup-input').fill('coach'); await page.locator('#lookup-input').press('Enter');
  await expect(page.locator('#lookup-pos')).toHaveText(oldCoach.results[0].partOfSpeech);
  const actualDefault = await page.evaluate(async () => (await import('/js/expanded-dictionary.js?v=125')).searchExpandedDictionary('coach', { useChineseQueryCache: false }));
  expect(actualDefault).toEqual(oldCoach);
  expect((await publicSnapshot(context)).entries).toEqual(added);
  await page.reload(); await expect(page.locator('#entry-grid .word-card')).toHaveCount(1);
  await page.locator('#library-search').fill('长途客车'); await expect(page.locator('#entry-grid .word-card')).toHaveCount(1);
  expect(observations.get(page).ranking.length).toBeGreaterThan(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});

for (const width of [390, 1280]) for (const variant of ['teacher', 'blank']) test(`ordinary member preserves ${variant} primary and sees the appended bus in card and study at ${width}px`, async ({ context, page }, info) => {
  await page.setViewportSize({ width, height: 900 });
  const session = await memberAPI(context, 'POST', 'register', { username: `finite_${variant}_${width}`, password: 'Only synthetic local finite password 21' });
  const original = (await memberAPI(context, 'POST', 'entries', { term: 'coach', partOfSpeech: variant === 'blank' ? '' : 'noun',
    meaning: variant === 'blank' ? '' : primary, note, mutationId: randomUUID() }, session)).entry;
  await memberAPI(context, 'POST', 'reviews/' + original.id, { rating: 'good', revision: 0, mutationId: randomUUID() }, session);
  const folder = (await memberAPI(context, 'POST', 'folders', { name: '阅读', mutationId: randomUUID() }, session)).folder;
  await memberAPI(context, 'POST', `folders/${folder.id}/entries`, { entryIds: [original.id], mode: 'add', revision: folder.revision, mutationId: randomUUID() }, session);
  const beforeLearning = await memberAPI(context, 'GET', 'learning'), beforeFolders = await memberAPI(context, 'GET', 'folders');
  await page.goto('/personal.html?auth=member'); await ready(page);
  await privateLookup(page, '长途客车');
  await page.locator('#member-dictionary-folder').selectOption('unfiled'); await page.locator('#member-dictionary-save').click();
  await expect(page.locator('#member-dictionary-private-open')).toBeVisible();
  const saved = (await memberAPI(context, 'GET', 'entries')).entries;
  expect(saved).toHaveLength(1); expect(saved[0].id).toBe(original.id);
  const { sourceContexts, revision, updatedAt, ...retained } = saved[0];
  const { revision: oldRevision, updatedAt: _oldTime, ...old } = original;
  expect(retained).toEqual(old); expect(revision).toBe(oldRevision + 1); expect(sourceContexts).toHaveLength(1);
  expect(sourceContexts[0]).toMatchObject({ entryId: `dictionary-sense:${binding.id}:${binding.rowSha256}`, collectionId: 'local-dictionary', chapterId: 'all',
    meaning: binding.row.meaning, partOfSpeech: 'noun', exampleEn: binding.row.en, exampleZh: binding.row.zh, sourceTitle: '卓式词典·义项补充' });
  expect((await memberAPI(context, 'GET', 'learning')).reviews).toEqual(beforeLearning.reviews);
  expect(await memberAPI(context, 'GET', 'folders')).toEqual(beforeFolders);
  const browserWrites = observations.get(page).writes;
  expect(browserWrites.map(row => row.path)).toEqual([MEMBER + '/dictionary-selections']);
  expect(browserWrites[0].fields).toEqual(['mutationId', 'selection', 'term']); expect(browserWrites[0].selection).toEqual(selection);
  await page.locator('#member-dictionary-private-open').click(); await privateDetails(page, original.meaning);
  await expect(page.locator('#member-detail-folders')).toContainText('阅读');
  await page.screenshot({ path: info.outputPath(`member-${variant}-visible-selected-context.png`) });
  await page.locator('#member-detail-close').click();
  await page.locator('#member-search').fill('长途客车'); await expect(page.locator('.personal-entry')).toHaveCount(1);
  await page.locator('#member-study-all').click(); await expect(page.locator('#member-study-dialog')).toBeVisible();
  await expect(page.locator('#member-study-term')).toHaveText('coach'); await page.locator('#member-study-reveal').click();
  await expect(page.locator('#member-study-meaning')).toContainText(content(binding.row.meaning));
  if (original.meaning) await expect(page.locator('#member-study-meaning')).toContainText(original.meaning);
  await expect(page.locator('#member-study-scoped-senses .sense-example-en')).toHaveText([binding.row.en]);
  await expect(page.locator('#member-study-scoped-senses .sense-example-zh')).toHaveText([binding.row.zh]);
  await expect(page.locator('#member-study-note')).toHaveText(note);
  await page.locator('#member-study-close').click();
  await page.reload(); await ready(page); await page.locator('#member-search').fill('长途客车');
  await expect(page.locator('.personal-entry')).toHaveCount(1);
  await page.getByRole('button', { name: '查看 coach', exact: true }).click(); await privateDetails(page, original.meaning);
  await page.locator('#member-detail-close').click();
  expect((await memberAPI(context, 'GET', 'entries')).entries).toEqual(saved);
  expect((await memberAPI(context, 'GET', 'learning')).reviews).toEqual(beforeLearning.reviews);
  expect(await memberAPI(context, 'GET', 'folders')).toEqual(beforeFolders);
  expect(observations.get(page).ranking.length).toBeGreaterThan(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});

for (const width of [390, 1280]) test(`owner selected retry retains the finite request and logout suppresses a late acknowledgement at ${width}px`, async ({ context, page }) => {
  await page.setViewportSize({ width, height: 900 }); const original = await seedOwnerCoach(context);
  let first = true;
  await page.route('**' + OWNER, async route => {
    if (first) { first = false; return route.fulfill({ status: 503, json: { error: { code: 'temporary', message: 'Local retry fixture.' } } }); }
    return route.continue();
  });
  await page.goto('/personal.html?auth=owner'); await ready(page);
  await privateLookup(page, '长途客车', { choose: false }); await page.locator('#member-dictionary-use').click();
  await expect(page.locator('#member-collection-queue-retry')).toBeVisible();
  await expect(page.locator('#member-dictionary-public-link')).toBeHidden();
  expect((await publicSnapshot(context)).entries).toEqual([original]);
  await page.locator('#member-collection-queue-retry').click();
  await expect(page.locator('#member-dictionary-public-link')).toBeVisible();
  const attempts = observations.get(page).writes.filter(row => row.path === OWNER);
  expect(attempts).toHaveLength(2); expect(attempts[1].mutationId).toBe(attempts[0].mutationId);
  expect(attempts[0].selection).toEqual(selection); expect(attempts[1].selection).toEqual(selection);
  const confirmed = (await publicSnapshot(context)).entries;
  expect(confirmed).toHaveLength(1); expect(confirmed[0].id).toBe(original.id); expect(confirmed[0].meaning).toBe(primary);
  await page.unroute('**' + OWNER);
  await page.reload(); await ready(page);
  let release, reached;
  const gate = new Promise(resolve => { release = resolve; }), seen = new Promise(resolve => { reached = resolve; });
  await page.route('**' + OWNER, async route => {
    const response = await route.fetch(); reached(); await gate;
    try { await route.fulfill({ response }); } catch { /* A logout may abort an already acknowledged local request. */ }
  });
  try {
    await privateLookup(page, '长途客车', { choose: false }); await page.locator('#member-dictionary-use').click(); await seen;
    const session = await memberAPI(context, 'GET', 'session', undefined, undefined, 'github-owner');
    await memberAPI(context, 'POST', 'logout', {}, session, 'github-owner');
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(page.locator('#member-workspace')).toBeHidden();
    release();
    await expect(page.locator('#member-dictionary-public-link')).toBeHidden();
    await expect(page.locator('#member-owner-public-recent')).toBeHidden();
    expect((await publicSnapshot(context)).entries).toEqual(confirmed);
  } finally { release(); }
});
