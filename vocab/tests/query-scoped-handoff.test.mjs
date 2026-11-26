import test from 'node:test';
import assert from 'node:assert/strict';
import {QUERY_SCOPED_SENSE_BINDINGS} from '../js/query-scoped-senses-data.js';
import {queryScopedBindingForQuery,queryScopedSenseResult} from '../js/query-scoped-senses.js?v=126';
import * as canonical from '../js/dictionary-app.js';
import * as standalone from '../js/dictionary-app-v109.js';

const deployed={href:'https://zhuodashuai.github.io/vocab/dictionary.html'};
const local={href:'http://127.0.0.1:4187/dictionary.html'};
const apps=[['canonical',canonical],['standalone',standalone]];
const positive=query=>queryScopedSenseResult(queryScopedBindingForQuery(query),query);
const aliases=QUERY_SCOPED_SENSE_BINDINGS.flatMap(row=>row.row.chineseAliases);

for(const query of aliases)test('the selected Chinese sense survives the personal handoff: '+query,()=>{
 const result=positive(query);assert(result);assert.equal(aliases.length,13);
 for(const[name,app]of apps){
  const target=new URL(app.personalDictionaryLink(result.term,deployed,result));
  assert.equal(target.origin,'https://zhuo-wordbook-api.zhuo-wordbook-api.workers.dev',name);
  assert.equal(target.pathname,'/personal.html');assert.equal(target.search,'');
  assert.equal(target.hash,'#lookup='+encodeURIComponent(query));
  assert.equal(app.personalDictionaryLink(result.term,deployed,JSON.parse(JSON.stringify(result))),target.href,'A serialized genuine result retains the same scope');
  const owner=new URL(app.ownerDictionaryLink(result.term,deployed,result));
  assert.equal(owner.search,'?auth=owner');assert.equal(owner.hash,target.hash);
  const loopback=new URL(app.personalDictionaryLink(result.term,local,result));
  assert.equal(loopback.origin,'http://127.0.0.1:4187');assert.equal(loopback.hash,target.hash);
  assert.deepEqual(JSON.parse(JSON.stringify(result)),positive(query),'The result and its proof stay unchanged');
 }
});

test('ordinary English results and existing two-argument callers keep the canonical term fragment',()=>{
 const result={term:'coach',partOfSpeech:'noun · verb',meaning:'教练；训练',source:'ECDICT',
  matchedChinese:'教练',matchedSense:'教练；训练',matchedPartOfSpeech:'noun',matchedExampleSenseIds:['legacy-coach-sense']};
 for(const[,app]of apps){
  for(const selected of[undefined,result]){
   const target=new URL(app.personalDictionaryLink('coach',deployed,selected));
   assert.equal(target.hash,'#lookup=coach');assert.equal(target.search,'');
  }
  assert.equal(new URL(app.personalDictionaryLink('jab at',local)).hash,'#lookup=jab%20at');
  assert.equal(new URL(app.personalDictionaryLink('24/7',deployed)).hash,'#lookup=24%2F7');
 }
});

test('recognized bad proof, alias, source, POS and head never fall back to an English default',()=>{
 const original=positive('长途汽车');
 const invalid=[
  {...original,matchedChinese:'剩菜'},
  {...original,matchedChinese:'coach'},
  {...original,matchedChinese:' 长途汽车 '},
  {...original,matchedChinese:undefined},
  {...original,source:'ECDICT'},
  {...original,partOfSpeech:'verb'},
  {...original,matchedExampleSenseIds:['unapproved']},
  {...original,matchedExampleSenseEvidence:[{...original.matchedExampleSenseEvidence[0],meaningZh:'教练'}]},
 ];
 for(const[,app]of apps){
  for(const selected of invalid){
   assert.equal(app.personalDictionaryLink('coach',deployed,selected),null);
   assert.equal(app.ownerDictionaryLink('coach',deployed,selected),null);
  }
  assert.equal(app.personalDictionaryLink('leftover',deployed,original),null);
  assert.equal(app.personalDictionaryLink('unknown',deployed,{...original,term:'unknown'}),null,'Changing the authored head cannot create an English fallback');
 }
});

test('data-only handoff validation never evaluates result accessors or toJSON hooks',()=>{
 let hooks=0;const original=positive('长途汽车');
 for(const field of['term','matchedChinese','source','partOfSpeech','matchedExampleSenseIds','matchedExampleSenseEvidence']){
  const selected={...original};Object.defineProperty(selected,field,{enumerable:true,get(){hooks++;return original[field];}});
  for(const[,app]of apps)assert.equal(app.personalDictionaryLink('coach',deployed,selected),null);
 }
 const withHook={...original,toJSON(){hooks++;throw Error('Untrusted serialization');}};
 for(const[,app]of apps)assert.equal(new URL(app.personalDictionaryLink('coach',deployed,withHook)).hash,'#lookup='+encodeURIComponent('长途汽车'));
 assert.equal(hooks,0);
});
