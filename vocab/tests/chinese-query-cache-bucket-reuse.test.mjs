import test,{afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {chineseQueryCacheBucket} from '../js/chinese-query-cache-format.js';

// Injected wire fixtures, not a claim about the modified reader's production
// fingerprint, old immutable bytes, actual source admission or package size.
const source=await readFile(new URL('../js/chinese-query-cache.js',import.meta.url),'utf8');
const root=new URL('../data/chinese-query-cache/',import.meta.url),sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const stable=value=>Array.isArray(value)?'['+value.map(stable).join(',')+']':value&&typeof value==='object'?'{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+stable(value[key])).join(',')+'}':JSON.stringify(value);
const dictionaryVersion='1'.repeat(64),engineBinding='3'.repeat(64),sourceManifestSha256='2'.repeat(64),buildVersion='4'.repeat(64);
const manifest={version:dictionaryVersion,integritySha256:sourceManifestSha256};
const selectionSources=[{file:'vocab/data/ecdict-core.json',sha256:'9'.repeat(64),bytes:1963099,entries:7502,license:'MIT'}];
const archived=new URL('../../tooling/dictionary/query-cache-origins/',import.meta.url);
async function oldOrigin(buildVersion){const bytes=await readFile(new URL(buildVersion+'/release.js',archived));const text=bytes.toString(),marker='export const CHINESE_QUERY_CACHE_RELEASE = freeze(';
  const value=JSON.parse(text.slice(text.indexOf(marker)+marker.length,-3));return {buildVersion,dictionaryVersion:value.dictionaryVersion,sourceManifestSha256:value.sourceManifestSha256,engineBinding:value.engineBinding,releaseFileSha256:sha(bytes),selectionSources:value.selectionSources};}
const origins=await Promise.all(['941690147b97bfd319bda06acf260e0d2c68968f96d44e67d68c43926ef7e8b4','4497ffbbad7fe1bf8e739fd871a77b7408540db6aded8cad58a49961197f3259'].map(oldOrigin));
const deferred=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};},live=[];
afterEach(()=>live.splice(0).forEach(mod=>mod.resetChineseQueryPacketCacheForTests()));
function dto(index){return {term:'happy'+index,partOfSpeech:'adjective',meaning:'开心的；愉快的',source:'原创学习释义',license:'Original composition',url:'https://zhuodashuai.github.io/vocab/',
  alternatives:[{partOfSpeech:'adjective',meaning:'高兴的',source:'ECDICT',license:'MIT',url:'https://github.com/skywind3000/ECDICT'}],
  matchType:'related',matchedChinese:'快乐',matchedPartOfSpeech:'adjective',matchedSense:'开心／愉快',matchedExampleSenseIds:['sense:'+index],
  matchedExampleSenseEvidence:[{id:'sense:'+index,partOfSpeech:'adjective',meaningZh:'开心的',examples:[{en:'The team was happy with the result.',zh:'团队对结果很满意。'}]}],
  matchedSourceEvidence:{kind:'reviewed-canonical-primary',groupId:'common',sourceId:'reviewed:happy',canonicalId:42,canonicalSourceSha256:'a'.repeat(64),selectedSourceSha256:'b'.repeat(64),selectedRowSha256:'c'.repeat(64)}};}
function fixture(change={}){
  const oldMembers=['开心'];let freshQuery;
  for(let i=0;oldMembers.length<3||!freshQuery;i++){const query='测试'+String.fromCodePoint(0x4e00+i);if(chineseQueryCacheBucket(query)===chineseQueryCacheBucket('开心')){if(oldMembers.length<3)oldMembers.push(query);}else freshQuery??=query;}
  oldMembers.sort();const members=[...oldMembers,freshQuery].sort(),assets=new Map(),expected=new Map(),entries=Array.from({length:64},()=>[]),bundleFiles=[];
  const zip=value=>{const decoded=Buffer.from(JSON.stringify(value)),bytes=gzipSync(decoded);return {decoded,bytes,sha256:sha(bytes)};};
  const groups=[{queries:oldMembers.slice(0,2),owner:origins[1]},{queries:oldMembers.slice(2),owner:origins[0]},{queries:[freshQuery],owner:{dictionaryVersion,engineBinding,buildVersion}}];
  for(const [index,{queries,owner}]of groups.entries()){
    const packets=queries.map((query,i)=>({query,metadata:{query,total:2,ranking:'global',relatedIntegrated:true},results:[dto(index*10+i),dto(index*10+i+100)]}));
    for(const packet of packets)expected.set(packet.query,structuredClone(packet));
    const hashes=new Map(packets.map(packet=>[packet.query,sha(stable(packet))]));
    packets.forEach((packet,i)=>change.packet?.(packet,i,index));const payload={schemaVersion:1,dictionaryVersion:owner.dictionaryVersion,engineBinding:owner.engineBinding,packets};change.bundle?.(payload,index);
    const compressed=zip(payload),file=owner.buildVersion+'/'+compressed.sha256+'.bin';assets.set(new URL(file,root).href,compressed.bytes);bundleFiles.push(new URL(file,root).href);
    for(const query of queries){const entry={query,file,sha256:compressed.sha256,bytes:compressed.bytes.length,uncompressedBytes:compressed.decoded.length,total:2,packetSha256:hashes.get(query)};change.entry?.(entry,index);entries[chineseQueryCacheBucket(query)].push(entry);}
  }
  const oldBucket=chineseQueryCacheBucket(oldMembers[0]);
  const buckets=entries.map((items,bucket)=>{
    items.sort((a,b)=>a.query<b.query?-1:1);
    const packetCatalogueSha256=sha(stable({kind:'complete-current-bucket-v1',dictionaryVersion,sourceManifestSha256,engineBinding,selectionSources,bucket,entries:items.map(entry=>[entry.query,entry.total,entry.packetSha256])}));
    const owner=bucket===oldBucket?origins[1]:{dictionaryVersion,engineBinding,buildVersion};
    const payload={schemaVersion:2,dictionaryVersion:owner.dictionaryVersion,engineBinding:owner.engineBinding,bucket,entries:items};change.index?.(payload,bucket);
    const compressed=zip(payload),file=owner.buildVersion+'/'+compressed.sha256+'.bin';assets.set(new URL(file,root).href,compressed.bytes);
    const desc={bucket,file,sha256:compressed.sha256,bytes:compressed.bytes.length,uncompressedBytes:compressed.decoded.length,indexOrigin:bucket===oldBucket?origins[1].buildVersion:'current',packetCatalogueSha256};change.descriptor?.(desc,bucket);return desc;
  });
  const release={schemaVersion:3,dictionaryVersion,engineBinding,sourceManifestSha256,selectionSources,buildVersion,members,buckets,legacyOrigins:structuredClone(origins),
    authorization:{kind:'complete-source-and-related-replay',currentSourceCompileBuildVersion:'5'.repeat(64),currentSourceCompileEngineBinding:engineBinding,currentSourceCompileReleaseSha256:'6'.repeat(64),fullSourceAndRelatedCheckLogSha256:'7'.repeat(64)}};change.release?.(release);
  return {release,assets,expected,bundleFiles,members,oldMembers,freshQuery,oldBucket};
}
async function reader(fx){let actual=source;for(const [before,after]of [
  ["import { CHINESE_QUERY_CACHE_RELEASE } from './chinese-query-cache-release.js?v=125';",'const CHINESE_QUERY_CACHE_RELEASE = '+JSON.stringify(fx.release)+';'],
  ["'./chinese-query-cache-format.js?v=118'",JSON.stringify(new URL('../js/chinese-query-cache-format.js?v=118',import.meta.url).href)],
  ["new URL('../data/chinese-query-cache/', import.meta.url)",'new URL('+JSON.stringify(root.href)+')']]){assert.equal(actual.split(before).length,2);actual=actual.replace(before,after);}
  const mod=await import('data:text/javascript;base64,'+Buffer.from(actual).toString('base64')+'#'+Math.random());live.push(mod);return mod;}
function transport(fx,override){const requests=[];return {requests,fetchImpl:async(input,options)=>{const url=new URL(input);assert(url.href.startsWith(root.href));assert.match(url.href.slice(root.href.length),/^[a-f0-9]{64}\/[a-f0-9]{64}\.bin$/u);assert.equal(options.credentials,'omit');assert(!options.body&&!options.method);requests.push(url.href);
  const response=await override?.(url,options);if(response!==undefined)return response;assert(fx.assets.has(url.href));return new Response(fx.assets.get(url.href));}};}
const options=data=>({manifest,engineBinding,...data}),invalid=error=>error?.code==='invalid_dictionary_data';

test('schema3 actual new reader accepts old4497 wire2 index, old941/4497 wire1 packets, current wire2 index and current wire1 packet with complete DTOs',async()=>{
  const fx=fixture(),mod=await reader(fx),data=transport(fx);
  for(const query of fx.members){const expected=fx.expected.get(query);assert.deepEqual(await mod.readChineseQueryPacket(query,options(data)),{metadata:expected.metadata,results:expected.results});}
  assert.equal(data.requests.length,5);for(const namespace of[...origins.map(origin=>origin.buildVersion),buildVersion])assert(data.requests.some(url=>url.includes(namespace)));
  const actual=await mod.readChineseQueryPacket(fx.oldMembers[0],options(data));actual.results[0].matchedExampleSenseEvidence[0].examples[0].zh='mutated';
  assert.deepEqual((await mod.readChineseQueryPacket(fx.oldMembers[0],options(data))).results,fx.expected.get(fx.oldMembers[0]).results);
});
for(const [name,change]of [
  ['941 index origin',{descriptor:value=>{value.indexOrigin=origins[0].buildVersion;}}],['unknown index origin',{descriptor:value=>{value.indexOrigin='f'.repeat(64);}}],
  ['array current catalogue hash',{descriptor:value=>{value.packetCatalogueSha256=[value.packetCatalogueSha256];}}],['missing current catalogue hash',{descriptor:value=>{delete value.packetCatalogueSha256;}}],
  ['legacy origin engine',{release:value=>{value.legacyOrigins[1].engineBinding='a'.repeat(64);}}],['legacy origin raw SHA',{release:value=>{value.legacyOrigins[1].releaseFileSha256='a'.repeat(64);}}],
  ['legacy origin source',{release:value=>{value.legacyOrigins[1].sourceManifestSha256='a'.repeat(64);}}],['legacy origin core',{release:value=>{value.legacyOrigins[1].selectionSources[0].sha256='a'.repeat(64);}}],
  ['origin order',{release:value=>value.legacyOrigins.reverse()}],['authorization engine',{release:value=>{value.authorization.currentSourceCompileEngineBinding='a'.repeat(64);}}],
  ['extra descriptor field',{descriptor:value=>{value.ordinal=0;}}],['old namespace retagged current',{descriptor:value=>{if(value.indexOrigin!=='current')value.indexOrigin='current';}}],
])test('schema3 rejects '+name+' before transport',async()=>{const fx=fixture(change),mod=await reader(fx),data=transport(fx);await assert.rejects(mod.readChineseQueryPacket(fx.oldMembers[0],options(data)),invalid);assert.equal(data.requests.length,0);});

for(const [name,mutate]of [
  ['wrong historical header',value=>{value.engineBinding=engineBinding;}],['wrong old dictionary',value=>{value.dictionaryVersion=dictionaryVersion;}],
  ['wrong index wire',value=>{value.schemaVersion=3;}],['cross bucket',value=>{value.bucket=(value.bucket+1)%64;}],
  ['drop membership',value=>value.entries.pop()],['duplicate membership',value=>value.entries.push(value.entries[0])],['reordered membership',value=>value.entries.reverse()],
  ['wrong total',value=>{value.entries[0].total++;}],['wrong logical packet hash',value=>{value.entries[0].packetSha256='a'.repeat(64);}],
  ['wrong packet namespace',value=>{value.entries[0].file='a'.repeat(64)+'/'+value.entries[0].sha256+'.bin';}],
])test('schema3 rehashed old index rejects '+name+' before a packet request',async()=>{
  const fx=fixture({index:(value,bucket)=>{if(value.entries.length===3)mutate(value);}}),mod=await reader(fx),data=transport(fx);
  await assert.rejects(mod.readChineseQueryPacket(fx.oldMembers[0],options(data)),invalid);assert.equal(data.requests.length,1);
});
test('schema3 current logical catalogue grants bind current context and complete entries rather than old raw physical bytes',async()=>{
  for(const field of ['packetCatalogueSha256','sourceManifestSha256','engineBinding']){
    const fx=fixture({release:value=>{if(field==='packetCatalogueSha256')value.buckets[value.buckets.findIndex(row=>row.indexOrigin!=='current')][field]='a'.repeat(64);else{value[field]='a'.repeat(64);if(field==='engineBinding')value.authorization.currentSourceCompileEngineBinding=value[field];}}});
    const mod=await reader(fx),data=transport(fx),currentOptions={...options(data),engineBinding:fx.release.engineBinding,manifest:{version:fx.release.dictionaryVersion,integritySha256:fx.release.sourceManifestSha256}};
    await assert.rejects(mod.readChineseQueryPacket(fx.oldMembers[0],currentOptions),invalid);assert.equal(data.requests.length,1);
  }
});
test('schema3 whole bundle continues to reject changed sibling DTO, metadata, ordinal/order, header and membership',async()=>{
  for(const change of [
    {packet:(value,i,group)=>{if(group===0&&i===1)value.results[0].partOfSpeech='noun';}},
    {packet:(value,i,group)=>{if(group===0&&i===1)value.results[0].matchedExampleSenseEvidence[0].examples[0].zh='不同例句';}},
    {packet:(value,i,group)=>{if(group===0&&i===1)value.metadata.extra='unadmitted';}},
    {bundle:(value,group)=>{if(group===0)value.packets.reverse();}},
    {bundle:(value,group)=>{if(group===0)value.packets.pop();}},
    {bundle:(value,group)=>{if(group===0)value.engineBinding=engineBinding;}},
  ]){const fx=fixture(change),mod=await reader(fx),data=transport(fx);await assert.rejects(mod.readChineseQueryPacket(fx.oldMembers[0],options(data)),invalid);}
});
test('schema3 mismatch and unknown query fall back without network, including after warming',async()=>{
  const fx=fixture(),mod=await reader(fx),data=transport(fx);for(const query of ['happy','未知输入'])assert.equal(await mod.readChineseQueryPacket(query,options(data)),null);assert.equal(data.requests.length,0);
  await mod.readChineseQueryPacket(fx.oldMembers[0],options(data));const count=data.requests.length;
  for(const extra of[{engineBinding:'f'.repeat(64)},{manifest:{...manifest,integritySha256:'f'.repeat(64)}}])assert.equal(await mod.readChineseQueryPacket(fx.oldMembers[0],options({...data,...extra})),null);assert.equal(data.requests.length,count);
});
test('schema3 abort/reset during asynchronous current catalogue SHA never delivers a stale grant',async context=>{
  for(const reset of[false,true]){const fx=fixture(),mod=await reader(fx),entered=deferred(),gate=deferred(),controller=new AbortController();let hashes=0;const native=crypto.subtle.digest.bind(crypto.subtle);
    const mock=context.mock.method(crypto.subtle,'digest',async(...args)=>{if(++hashes===2){entered.resolve();await gate.promise;}return native(...args);});
    try{const data=transport(fx),first=mod.readChineseQueryPacket(fx.oldMembers[0],options({...data,signal:controller.signal})),rejected=assert.rejects(first,{name:'AbortError'});
      const second=mod.readChineseQueryPacket(fx.oldMembers[1],options(data)),healthy=reset?assert.rejects(second,{name:'AbortError'}):second;
      await entered.promise;if(reset)mod.resetChineseQueryPacketCacheForTests();else controller.abort();gate.resolve();await rejected;
      if(reset)await healthy;else assert.deepEqual((await healthy).results,fx.expected.get(fx.oldMembers[1]).results);
    }finally{gate.resolve();mock.mock.restore();}}
});
test('schema3 source-only fullcompile witness is never a packet or index namespace',async()=>{
  const fx=fixture({entry:value=>{value.file='5'.repeat(64)+'/'+value.sha256+'.bin';}}),mod=await reader(fx),data=transport(fx);
  await assert.rejects(mod.readChineseQueryPacket(fx.oldMembers[0],options(data)),invalid);assert.equal(data.requests.length,1);
});
