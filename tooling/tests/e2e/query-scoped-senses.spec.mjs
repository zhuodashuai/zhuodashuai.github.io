import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';

const ORIGIN='http://127.0.0.1:4187',API=ORIGIN+'/api/v1/member';
const before=JSON.parse(await readFile(new URL('../fixtures/query-scoped-senses-before.json',import.meta.url),'utf8'));
const captured=JSON.parse(await readFile(new URL('../../dictionary/query-scoped-senses/current-six-source-and-contexts.json',import.meta.url),'utf8'));
const draft=JSON.parse(await readFile(new URL('../../dictionary/query-scoped-senses/positive-senses-draft.json',import.meta.url),'utf8'));
const positive=term=>draft.entries.find(row=>row.term===term).proposedPositiveRow;
const coachDefault=before.english.find(row=>row.term==='coach').result;
const coachPair=captured.rows.find(row=>row.term==='coach').defaultExample.senses[0].examples[0];
const sourceObservations=new WeakMap();

// These are local fixture account writes using the finite backend resolver.
// New advisory cache generation and production account behavior are not claimed.
test.use({serviceWorkers:'block'});
test.setTimeout(60_000);
test.beforeEach(async({context,page},info)=>{
  const observed={rankingRequests:[],cacheUnavailable:[],externalRequests:[]};sourceObservations.set(page,observed);
  await context.addCookies([{name:'e2e_run',value:'scoped-senses-'+randomUUID(),url:ORIGIN}]);
  await context.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin!==ORIGIN){observed.externalRequests.push(url.href);throw Error('Query-scoped browser QA forbids external requests: '+url.origin);}
    return route.continue();
  });
  // This isolated WIP retains the old marker/release by design. Disable only
  // advisory packets through a local 503 fixture: all returned dictionary rows
  // still come from actual authenticated canonical/ranking assets. This proves
  // the uncached fallback, not a new cache generation or production parity.
  await context.route('**/data/chinese-query-cache/**',async route=>{
    const url=new URL(route.request().url());expect(url.origin).toBe(ORIGIN);observed.cacheUnavailable.push(url.pathname);
    await route.fulfill({status:503,body:'Synthetic local advisory-cache unavailability; use authentic complete source.'});
  });
  page.on('request',request=>{const url=new URL(request.url());if(url.pathname.startsWith('/data/chinese-search-ranking/'))observed.rankingRequests.push(url.pathname);});
  page.on('pageerror',error=>{throw error;});
});
test.afterEach(async({context,page},info)=>{
  await info.attach('actual-uncached-source-transport',{body:JSON.stringify(sourceObservations.get(page),null,2),contentType:'application/json'});
  await context.unrouteAll({behavior:'wait'});
});

async function api(context,method,path,data,session,mode='member'){
  const response=await context.request.fetch(`${API}/${path}`,{method,
    headers:{'X-Wordbook-Auth':mode,'X-Wordbook-Fields':'partOfSpeech',
      ...(method==='GET'?{}:{Origin:ORIGIN,'Content-Type':'application/json'}),
      ...(session?{'X-CSRF-Token':session.csrfToken}:{})},...(data===undefined?{}:{data})});
  expect(response.status()).toBe(200);return response.json();
}
async function ready(page){
  await expect(page.locator('#member-workspace')).toBeVisible();
  await expect(page.locator('#member-entry-list')).toHaveAttribute('aria-busy','false');
  await expect(page.locator('#member-learning-summary')).not.toContainText('正在读取');
}
async function register(page,width){
  await page.goto('/personal.html?auth=member');
  await page.locator('[data-auth-view="register"]').click();
  await page.locator('#register-username').fill('scopedsense'+width);
  await page.locator('#register-password').fill('Only synthetic local scoped sense password 21');
  await page.locator('#member-register-form button[type=submit]').click();
  await expect(page.locator('#member-recovery')).toBeVisible();
  await page.locator('#member-recovery-ack').check();await page.locator('#member-recovery-continue').click();
  await ready(page);
}
async function lookup(page,query,term){
  await page.locator('#member-dictionary-term').fill(query);
  await page.locator('#member-dictionary-term').press('Enter');
  await expect(page.locator('#member-dictionary-word')).toHaveText(term,{timeout:20_000});
  await expect(page.locator('#member-dictionary-save')).toBeEnabled();
  const choice=page.locator(`#member-dictionary-choices button[data-dictionary-term="${term}"]`);
  if(await choice.isVisible())await choice.click();
}
async function expectPositive(page,term){
  const expected=positive(term);
  await expect(page.locator('#member-dictionary-pos')).toHaveText(expected.partOfSpeech);
  await expect(page.locator('#member-dictionary-meaning')).toHaveText(expected.meaning);
  await expect(page.locator('#member-dictionary-status')).toContainText('来自卓式词典·义项补充');
}
async function expectCardPair(page,term,pair){
  await expect(page.locator('#member-detail-dialog')).toBeVisible();
  await expect(page.locator('#member-detail-term')).toHaveText(term);
  const authored=positive(term);
  if(authored.en===pair.en&&authored.zh===pair.zh){
    const selected=page.locator('#member-detail-scoped-senses');await expect(selected).toBeVisible();
    await expect(selected.locator('.sense-example-en')).toHaveText([pair.en]);await expect(selected.locator('.sense-example-zh')).toHaveText([pair.zh]);
  }else{
    const examples=page.locator('#member-detail-dialog .dictionary-learning-examples');
    await expect(examples).toBeVisible();await expect(examples).toHaveAttribute('aria-busy','false');
    await expect(examples.locator('p[lang="en"]')).toHaveText([pair.en]);await expect(examples.locator('p[lang="zh-CN"]')).toHaveText([pair.zh]);
  }
}
function browserWrites(page){
  const writes=[];page.on('request',request=>{
    if(!['GET','HEAD'].includes(request.method()))writes.push({method:request.method(),path:new URL(request.url()).pathname,
      fields:Object.keys(request.postDataJSON()||{}).sort()});
  });return writes;
}

for(const width of[390,1280])test(`member keeps another coach sense and saves a new leftover sense at ${width}px`,async({context,page},info)=>{
  await page.setViewportSize({width,height:900});await register(page,width);
  await page.locator('#member-new').click();await page.locator('#member-term').fill('coach');
  await page.locator('#member-partOfSpeech').fill('noun');await page.locator('#member-meaning').fill('教练');
  await page.locator('#member-note').fill('My existing racket lesson note must remain.');
  await page.locator('#member-save').click();await expect(page.getByRole('button',{name:'查看 coach',exact:true})).toBeVisible();
  const session=await api(context,'GET','session');
  const oldEntries=await api(context,'GET','entries');const original=oldEntries.entries.find(row=>row.term==='coach');
  expect(original.partOfSpeech).toBe('noun');expect(original.meaning).toBe('教练');
  await api(context,'POST','reviews/'+original.id,{rating:'good',revision:0,mutationId:randomUUID()},session);
  await page.locator('#member-folder-new').click();await page.locator('#member-folder-name').fill('阅读');
  await page.locator('#member-folder-save').click();await expect(page.locator('#member-folder-dialog')).toBeHidden();
  const beforeFolders=await api(context,'GET','folders');const reading=beforeFolders.folders.find(row=>row.name==='阅读');expect(reading).toBeTruthy();
  const beforeStudy=await api(context,'GET','learning');expect(beforeStudy.reviews).toHaveLength(1);
  const writes=browserWrites(page);
  // Unlike the two missing old aliases below, 迷路 belongs to cache941. Its
  // first lookup must encounter the explicit503 fixture before real-source
  // fallback; later warm queries may legitimately reuse the complete corpus.
  await lookup(page,'迷路','get lost');await expectPositive(page,'get lost');
  expect(sourceObservations.get(page).cacheUnavailable.length).toBeGreaterThan(0);
  await lookup(page,'长途汽车','coach');await expectPositive(page,'coach');
  expect(sourceObservations.get(page).rankingRequests.length).toBeGreaterThan(0);
  expect(sourceObservations.get(page).externalRequests).toEqual([]);
  await page.locator('#member-dictionary-folder').selectOption(reading.id);await page.locator('#member-dictionary-save').click();
  await expect(page.locator('#member-dictionary-private-status')).toContainText('已存入“阅读”');
  const coachAfter=(await api(context,'GET','entries')).entries.find(row=>row.id===original.id);
  expect(coachAfter).toMatchObject({id:original.id,term:original.term,meaning:original.meaning,partOfSpeech:original.partOfSpeech,note:original.note,createdAt:original.createdAt});
  expect(coachAfter.sourceContexts).toHaveLength(1);expect(coachAfter.sourceContexts[0].meaning).toBe(positive('coach').meaning);
  expect((await api(context,'GET','learning')).reviews).toEqual(beforeStudy.reviews);
  await page.locator('#member-folder-filter').selectOption('all');await page.getByRole('button',{name:'查看 coach',exact:true}).click();
  await expect(page.locator('#member-detail-note')).toHaveText(original.note);await expectCardPair(page,'coach',coachPair);
  await page.locator('#member-detail-close').click();
  await lookup(page,'剩菜','leftover');await expectPositive(page,'leftover');
  await page.locator('#member-dictionary-folder').selectOption(reading.id);await page.locator('#member-dictionary-save').click();
  await expect(page.locator('#member-dictionary-private-status')).toContainText('已存入“阅读”');
  const after=await api(context,'GET','entries'),stored=after.entries.find(row=>row.term==='leftover');expect(stored).toBeTruthy();
  expect(stored.partOfSpeech).toBe(positive('leftover').partOfSpeech);expect(stored.meaning).toBe(positive('leftover').meaning);
  expect(after.entries.find(row=>row.id===original.id)).toEqual(coachAfter);expect(after.entries).toHaveLength(2);
  // Account revision advances for the legitimate new entry; the existing
  // review objects themselves must remain byte-for-byte equal.
  expect((await api(context,'GET','learning')).reviews).toEqual(beforeStudy.reviews);
  const afterFolders=await api(context,'GET','folders');expect(afterFolders.folders.find(row=>row.id===reading.id).entryIds.slice().sort()).toEqual([original.id,stored.id].sort());
  await page.locator('#member-dictionary-private-open').click();
  await expectCardPair(page,'leftover',{en:positive('leftover').en,zh:positive('leftover').zh});
  await page.screenshot({path:info.outputPath('private-leftover.png')});await page.locator('#member-detail-close').click();
  expect(writes.map(row=>[row.method,row.path])).toEqual([['POST','/api/v1/member/dictionary-selections'],['POST',`/api/v1/member/folders/${reading.id}/entries`],['POST','/api/v1/member/dictionary-selections'],['POST',`/api/v1/member/folders/${reading.id}/entries`]]);
  const writeCount=writes.length;await lookup(page,'coach','coach');
  const old=coachDefault.results[0];await expect(page.locator('#member-dictionary-pos')).toHaveText(old.partOfSpeech);
  await expect(page.locator('#member-dictionary-meaning')).toHaveText(old.meaning);
  // Existing UI abbreviates this compound source descriptor to ECDICT. The
  // complete source field is compared in the actual-browser DTO check below.
  await expect(page.locator('#member-dictionary-status')).toContainText('来自ECDICT');
  await page.goto('/dictionary.html#q=coach');await expect(page.locator('#dictionary-term')).toHaveText('coach');
  await expect(page.locator('#dictionary-pos')).toHaveText(old.partOfSpeech);await expect(page.locator('#dictionary-meaning')).toHaveText(old.meaning,{useInnerText:true});
  await expect(page.locator('#dictionary-example-content p[lang="en"]')).toHaveText([coachPair.en]);
  await expect(page.locator('#dictionary-example-content p[lang="zh-CN"]')).toHaveText([coachPair.zh]);
  const actual=await page.evaluate(async()=>{const m=await import('/js/expanded-dictionary.js?v=126');return m.searchExpandedDictionary('coach',{useChineseQueryCache:false});});
  expect(actual).toEqual(coachDefault);expect(writes).toHaveLength(writeCount);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  await info.attach('query-scoped-member-evidence',{body:JSON.stringify({width,selectedContextsConfirmed:true,oldEntry:original,oldStudy:beforeStudy.reviews,
    newEntry:stored,writes,englishDefaultDTO:actual,transport:sourceObservations.get(page),scope:'Local synthetic member; actual immutable source assets and explicit advisory-cache503 fallback. New packet generation is not tested.'},null,2),contentType:'application/json'});
});

for(const width of[390,1280])test(`owner publishes the selected coach bus sense through its finite reference at ${width}px`,async({context,page},info)=>{
  await page.setViewportSize({width,height:900});await context.addCookies([{name:'e2e_auth',value:'owner',url:ORIGIN}]);
  // Public GET remains actual fixture data; its only transport adjustment is
  // retaining this test's namespace, since public browser reads omit cookies.
  await context.route('**/api/v1/public/wordbook*',async route=>{
    if(route.request().method()!=='GET')return route.continue();
    const response=await context.request.get(ORIGIN+'/api/v1/public/wordbook');await route.fulfill({response});
  });
  await page.goto('/personal.html?auth=owner');await ready(page);
  await expect(page.locator('#member-auth-type')).toHaveText('GitHub 身份');
  const initial=(await (await context.request.get(ORIGIN+'/api/v1/public/wordbook')).json()).entries;
  const beforePrivate=await api(context,'GET','entries',undefined,undefined,'github-owner');
  const beforeStudy=await api(context,'GET','learning',undefined,undefined,'github-owner');const writes=browserWrites(page);
  await lookup(page,'长途汽车','coach');await expectPositive(page,'coach');
  expect(sourceObservations.get(page).rankingRequests.length).toBeGreaterThan(0);
  expect(sourceObservations.get(page).externalRequests).toEqual([]);
  await expect(page.locator('#member-dictionary-collection-status')).toContainText('已添加义项');
  await expect(page.locator('#member-dictionary-public-link')).toBeVisible();
  expect(writes.map(row=>[row.method,row.path])).toEqual([['POST','/api/v1/owner/dictionary-collection']]);
  const finalEntries=(await (await context.request.get(ORIGIN+'/api/v1/public/wordbook')).json()).entries;
  const collected=finalEntries.find(row=>row.term==='coach');expect(collected.meaning).toBe(positive('coach').meaning);
  expect(collected.senses.some(row=>row.meaningZh===positive('coach').meaning)).toBe(true);
  expect(finalEntries.filter(row=>row.term!=='coach')).toEqual(initial.filter(row=>row.term!=='coach'));
  expect(await api(context,'GET','entries',undefined,undefined,'github-owner')).toEqual(beforePrivate);
  expect(await api(context,'GET','learning',undefined,undefined,'github-owner')).toEqual(beforeStudy);
  await page.goto('/?entry='+encodeURIComponent(collected.id));
  await expect(page.locator('#entry-dialog')).toBeVisible();
  await expect(page.locator('#dialog-meaning')).toContainText(positive('coach').meaning.replace(/^[①-⑳]\s*/u,''));
  await expect(page.locator('#entry-dialog').getByText(positive('coach').en,{exact:true})).toHaveCount(1);
  await expect(page.locator('#entry-dialog').getByText(positive('coach').zh,{exact:true})).toHaveCount(1);
  await page.screenshot({path:info.outputPath('owner-scoped-confirmed.png')});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  await info.attach('query-scoped-owner-evidence',{body:JSON.stringify({width,publicEntries:initial.length,attemptedTerm:'coach',
    selectedPOS:positive('coach').partOfSpeech,selectedMeaning:positive('coach').meaning,writes,
    scope:'Finite selected reference and real backend resolver under local owner transport; no production account or new cache generation.'},null,2),contentType:'application/json'});
});
