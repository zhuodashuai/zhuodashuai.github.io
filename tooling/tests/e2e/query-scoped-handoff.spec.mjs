import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';

const ORIGIN='http://127.0.0.1:4187';
const draft=JSON.parse(await readFile(new URL('../../dictionary/query-scoped-senses/positive-senses-draft.json',import.meta.url),'utf8'));
const before=JSON.parse(await readFile(new URL('../fixtures/query-scoped-senses-before.json',import.meta.url),'utf8'));
const positive=term=>draft.entries.find(row=>row.term===term).proposedPositiveRow;
const coachDefault=before.english.find(row=>row.term==='coach').result.results[0];
test.use({serviceWorkers:'block'});
test.setTimeout(60_000);

async function register(page,username){
 await page.goto('/personal.html?auth=member');
 await page.locator('[data-auth-view="register"]').click();
 await page.locator('#register-username').fill(username);
 await page.locator('#register-password').fill('Local handoff test password 26');
 await page.locator('#member-register-form button[type=submit]').click();
 await expect(page.locator('#member-recovery')).toBeVisible();
 await page.locator('#member-recovery-ack').check();await page.locator('#member-recovery-continue').click();
 await expect(page.locator('#member-workspace')).toBeVisible();
 await expect(page.locator('#member-entry-list')).toHaveAttribute('aria-busy','false');
}
async function publicLookup(page,query,term){
 await page.locator('#dictionary-query').fill(query);await page.locator('#dictionary-query').press('Enter');
 await expect(page.locator('#dictionary-term')).toHaveText(term,{timeout:20_000});
 await expect(page.locator('#dictionary-status')).toHaveAttribute('data-phase','ready');
}

for(const width of[390,1280])for(const item of[{query:'长途汽车',term:'coach'},{query:'剩菜',term:'leftover'}]){
 test(`public selected ${item.query} reaches and saves its same private sense at ${width}px`,async({context,page},info)=>{
  const run='handoff-'+randomUUID(),requests=[],writes=[],errors=[];
  await context.addCookies([{name:'e2e_run',value:run,url:ORIGIN},{name:'e2e_empty',value:'1',url:ORIGIN}]);
  await page.setViewportSize({width,height:900});
  await context.route('**/*',async route=>{
   const request=route.request(),url=new URL(request.url());
   requests.push({method:request.method(),path:url.pathname});
   if(url.origin!==ORIGIN)throw Error('Handoff browser test forbids nonlocal requests');
   await route.continue();
  });
  page.on('pageerror',error=>errors.push(error.message));
  await register(page,'handoff'+width+item.term);
  const initial=await context.request.get(ORIGIN+'/api/v1/member/entries',{headers:{'X-Wordbook-Auth':'member','X-Wordbook-Fields':'partOfSpeech'}});
  expect(initial.status()).toBe(200);expect((await initial.json()).entries).toEqual([]);
  const expected=positive(item.term);
  page.on('request',request=>{if(!['GET','HEAD'].includes(request.method()))writes.push({method:request.method(),path:new URL(request.url()).pathname});});
  await page.goto('/dictionary.html');
  const initialTime=await page.evaluate(()=>performance.timeOrigin);
  await publicLookup(page,item.query,item.term);
  await expect(page.locator('#dictionary-pos')).toHaveText(expected.partOfSpeech);
  await expect(page.locator('#dictionary-meaning')).toHaveText(expected.meaning,{useInnerText:true});
  const link=page.locator('#dictionary-add');
  await expect(link).toHaveAttribute('href',ORIGIN+'/personal.html#lookup='+encodeURIComponent(item.query));
  await expect(link).not.toHaveAttribute('aria-disabled','true');
  expect(await page.evaluate(()=>performance.timeOrigin)).toBe(initialTime);
  // Editing text keeps a previous result readable but never makes it writable.
  await page.locator('#dictionary-query').fill('new unsent input');
  await expect(link).toHaveAttribute('aria-disabled','true');await expect(link).not.toHaveAttribute('href',/.+/);
  await publicLookup(page,item.query,item.term);
  await link.click();
  await expect(page).toHaveURL(ORIGIN+'/personal.html#lookup='+encodeURIComponent(item.query));
  await expect(page.locator('#member-workspace')).toBeVisible();
  await expect(page.locator('#member-dictionary-term')).toHaveValue(item.query);
  await page.locator('#member-dictionary-term').press('Enter');
  await expect(page.locator('#member-dictionary-word')).toHaveText(item.term,{timeout:20_000});
  await expect(page.locator('#member-dictionary-pos')).toHaveText(expected.partOfSpeech);
  await expect(page.locator('#member-dictionary-meaning')).toHaveText(expected.meaning);
  await expect(page.locator('#member-dictionary-save')).toBeEnabled();
  await page.locator('#member-dictionary-save').click();
  await expect(page.getByRole('button',{name:'查看 '+item.term,exact:true})).toBeVisible();
  await expect(page.locator('#member-dictionary-private-status')).toHaveText('“'+item.term+'”已在私人词本中；未更改其他分类。');
  const response=await context.request.get(ORIGIN+'/api/v1/member/entries',{headers:{'X-Wordbook-Auth':'member','X-Wordbook-Fields':'partOfSpeech'}});
  expect(response.status()).toBe(200);const saved=await response.json();
  expect(saved.entries).toHaveLength(1);const entry=saved.entries[0];
  expect(entry).toMatchObject({term:item.term,partOfSpeech:expected.partOfSpeech,meaning:expected.meaning});
  expect(entry.sourceContexts).toHaveLength(1);expect(entry.sourceContexts[0].meaning).toBe(expected.meaning);
  await page.getByRole('button',{name:'查看 '+item.term,exact:true}).click();
  await expect(page.locator('#member-detail-scoped-senses .sense-example-en')).toHaveText([expected.en]);
  await expect(page.locator('#member-detail-scoped-senses .sense-example-zh')).toHaveText([expected.zh]);
  await expect(page.locator('#member-detail-scoped-senses')).toBeVisible();
  expect(writes).toEqual([{method:'POST',path:'/api/v1/member/dictionary-selections'}]);
  expect(errors).toEqual([]);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  await page.screenshot({path:info.outputPath('selected-sense-saved.png')});
  // Returning to the literal English head still opens its original default.
  await page.goto('/dictionary.html');await publicLookup(page,'coach','coach');
  await expect(page.locator('#dictionary-pos')).toHaveText(coachDefault.partOfSpeech);
  await expect(page.locator('#dictionary-meaning')).toHaveText(coachDefault.meaning,{useInnerText:true});
  await expect(page.locator('#dictionary-add')).toHaveAttribute('href',ORIGIN+'/personal.html#lookup=coach');
  expect(writes).toHaveLength(1);
  await info.attach('public-to-private-selected-sense',{body:JSON.stringify({width,query:item.query,term:item.term,saved:entry,writes,requests,errors,
   scope:'Real Enter and rendered handoff to a local synthetic member. Actual source/resolver data; no production account or provider request. This is not a complete cache-generation parity test.'},null,2),contentType:'application/json'});
 });
}
