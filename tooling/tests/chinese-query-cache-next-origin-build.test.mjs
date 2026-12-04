import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,cp,symlink,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {parseReviewedChineseQueryOrigin,loadReviewedChineseQueryOrigin,replayChineseQueryInputs,compileChineseQueryReuse,
  parseReviewedChineseQueryOrigin4497,loadReviewedChineseQueryOrigin4497,compileChineseQueryReuse4497,inspectReviewedChineseQuery4497Buckets,chineseQueryPacketDigest} from '../scripts/build-chinese-query-cache-reuse.mjs';
import {fingerprintChineseQueryEngine,ZERO_ENGINE_BINDING,buildChineseQueryCache} from '../scripts/build-chinese-query-cache.mjs';
import {chineseQueryCacheBucket} from '../../vocab/js/chinese-query-cache-format.js';

const root=path.resolve(import.meta.dirname,'../..'),base='tooling/dictionary/query-cache-origins/',sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const origin941='941690147b97bfd319bda06acf260e0d2c68968f96d44e67d68c43926ef7e8b4',origin4497='4497ffbbad7fe1bf8e739fd871a77b7408540db6aded8cad58a49961197f3259';
const oldBytes=await readFile(path.join(root,base,origin941,'release.js')),currentBytes=await readFile(path.join(root,base,origin4497,'release.js'));
const old=parseReviewedChineseQueryOrigin(oldBytes),current=parseReviewedChineseQueryOrigin4497(currentBytes),dataRoot=path.join(root,'vocab/data/chinese-query-cache');
const token941=await loadReviewedChineseQueryOrigin({root}),token4497=await loadReviewedChineseQueryOrigin4497({root});
const temporary=await mkdtemp(path.join(tmpdir(),'query-next4497-'));
after(async()=>{const resolved=await realpath(temporary),parent=await realpath(tmpdir());assert.equal(path.dirname(resolved),parent);assert(path.basename(resolved).startsWith('query-next4497-'));await rm(resolved,{recursive:true,force:true});});
const indexPayloads=[];for(const desc of current.release.buckets)indexPayloads.push(JSON.parse(gunzipSync(await readFile(path.join(dataRoot,desc.file)))));
const groupEntries=new Map();for(const bucket of indexPayloads)for(const entry of bucket.entries){if(!groupEntries.has(entry.file))groupEntries.set(entry.file,{bucket:bucket.bucket,desc:entry,queries:[]});groupEntries.get(entry.file).queries.push(entry.query);}
let ownGroup,reusedGroup,relatedQuery;
for(const group of [...groupEntries.values()].sort((a,b)=>a.desc.bytes-b.desc.bytes)){
  if(group.desc.bytes>20_000||group.queries.length!==16)continue;
  const payload=JSON.parse(gunzipSync(await readFile(path.join(dataRoot,group.desc.file))));
  if(!payload.packets.every(packet=>packet.results.length>0))continue;
  if(!ownGroup&&group.desc.file.startsWith(origin4497+'/')&&payload.packets.some(packet=>packet.results.some(row=>row.matchType==='related'))){ownGroup={...group,packets:payload.packets};relatedQuery=payload.packets.find(packet=>packet.results.some(row=>row.matchType==='related')).query;}
  if(ownGroup&&!reusedGroup&&group.bucket!==ownGroup.bucket&&group.desc.file.startsWith(origin941+'/'))reusedGroup={...group,packets:payload.packets};
  if(ownGroup&&reusedGroup)break;
}
assert(ownGroup&&reusedGroup&&relatedQuery,'Actual current4497 and reused941 complete16-packet groups required');
const inputs=[...ownGroup.queries,...reusedGroup.queries],changedQuery=ownGroup.queries[0];
let fixtureRoot,latestBinding;
async function fixture(mode='unchanged'){
  if(!fixtureRoot){fixtureRoot=path.join(temporary,'actual-source');await mkdir(path.join(fixtureRoot,'vocab'),{recursive:true});
    await cp(path.join(root,'vocab/js'),path.join(fixtureRoot,'vocab/js'),{recursive:true});await writeFile(path.join(fixtureRoot,'package.json'),'{"type":"module"}\n');
    await symlink(path.join(root,'vocab/data'),path.join(fixtureRoot,'vocab/data'),'junction');await cp(path.join(fixtureRoot,'vocab/js/expanded-dictionary.js'),path.join(fixtureRoot,'vocab/js/original-expanded.js'));
  }
  const source=`import {searchExpandedDictionary as ordinary,searchRelatedChineseDictionary as related} from './original-expanded.js';
export const CHINESE_QUERY_ENGINE_BINDING = '${ZERO_ENGINE_BINDING}';
export const calls=[];
const mode=${JSON.stringify(mode)},changed=${JSON.stringify(changedQuery)};
const modify=(query,page)=>mode==='changed'&&query===changed?{...page,results:page.results.map(row=>({...row,meaning:row.meaning+'（当前测试源义项）'}))}:page;
export async function searchExpandedDictionary(query,options){calls.push({kind:'ordinary',query,cache:options.useChineseQueryCache});return modify(query,await ordinary(query,options));}
export async function searchRelatedChineseDictionary(query,options){calls.push({kind:'related',query,cache:options.useChineseQueryCache});const page=modify(query,await related(query,options));return mode==='wrong-related'&&query===${JSON.stringify(relatedQuery)}?{...page,results:page.results.map(row=>({...row,meaning:row.meaning+'（错误related）'}))}:page;}
`;
  const file=path.join(fixtureRoot,'vocab/js/expanded-dictionary.js');await writeFile(file,source);
  const binding=await fingerprintChineseQueryEngine({root:fixtureRoot,sourceManifestSha256:current.release.sourceManifestSha256,selectionSources:current.release.selectionSources});
  await writeFile(file,source.replace(ZERO_ENGINE_BINDING,binding.engineBinding));latestBinding=binding.engineBinding;return fixtureRoot;
}

async function actualReader(compiled){
  let source=await readFile(path.join(root,'vocab/js/chinese-query-cache.js'),'utf8');const assetRoot=pathToFileURL(dataRoot+path.sep);
  for(const [before,after]of[
    ["import { CHINESE_QUERY_CACHE_RELEASE } from './chinese-query-cache-release.js?v=126';",'const CHINESE_QUERY_CACHE_RELEASE = '+JSON.stringify(compiled.release)+';'],
    ["'./chinese-query-cache-format.js?v=118'",JSON.stringify(pathToFileURL(path.join(root,'vocab/js/chinese-query-cache-format.js')).href)],
    ["new URL('../data/chinese-query-cache/', import.meta.url)",'new URL('+JSON.stringify(assetRoot.href)+')']]){assert.equal(source.split(before).length,2);source=source.replace(before,after);}
  const reader=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64')+'#'+Math.random()),requests=[];
  const fetchImpl=async(input,options)=>{const url=new URL(input);assert.equal(url.protocol,'file:');assert(url.href.startsWith(assetRoot.href));assert.equal(options.credentials,'omit');
    const file=url.href.slice(assetRoot.href.length);assert.match(file,/^[a-f0-9]{64}\/[a-f0-9]{64}\.bin$/u);requests.push(file);
    return new Response(compiled.files.get(file)??await readFile(path.join(dataRoot,file)));};
  return {reader,fetchImpl,requests};
}

function absoluteCompilerImports(source){
  for(const [from,to]of[["'./build-chinese-query-cache.mjs'",pathToFileURL(path.join(root,'tooling/scripts/build-chinese-query-cache.mjs')).href],
    ["'../../vocab/js/chinese-query-cache-format.js'",pathToFileURL(path.join(root,'vocab/js/chinese-query-cache-format.js')).href]]){
    assert.equal(source.split(from).length,2);source=source.replace(from,JSON.stringify(to));
  }return source;
}

test('4497 parser authenticates exact schema2 bytes and cannot replace the original941 parser',()=>{
  assert.equal(currentBytes.length,451597);assert.equal(sha(currentBytes),'092706de267239d91d87275f747c69c6994447262e4ec5bde6db92fa65d8027b');
  assert.equal(current.release.schemaVersion,2);assert.deepEqual(current.release.legacyOrigins,[old.origin]);
  assert.throws(()=>parseReviewedChineseQueryOrigin(currentBytes));assert.throws(()=>parseReviewedChineseQueryOrigin4497(oldBytes));
  for(const bytes of[Buffer.concat([currentBytes,Buffer.from('\n')]),Buffer.from(currentBytes.toString().replace('schemaVersion','wrongVersion')),Buffer.from('throw Error("must never execute")')])assert.throws(()=>parseReviewedChineseQueryOrigin4497(bytes));
});

test('new4497 data options and capabilities reject getters, proxy/toJSON/path facades without executing them',async()=>{
  let calls=0;
  const accessor={get root(){calls++;return root;}},facade={root:{toString(){calls++;return root;},toJSON(){calls++;return root;}}};
  const proxy=new Proxy({root},{getPrototypeOf(){calls++;return Object.prototype;},get(target,key){calls++;return target[key];}});
  const symbolic={root};Object.defineProperty(symbolic,Symbol('unknown'),{get(){calls++;return root;}});
  for(const options of[accessor,facade,proxy,symbolic,{root,unknown:true},Object.create({root})])await assert.rejects(loadReviewedChineseQueryOrigin4497(options));
  const lengthFacade=Buffer.from(currentBytes);Object.defineProperty(lengthFacade,'length',{get(){calls++;return currentBytes.length;}});
  const jsonFacade=Buffer.from(currentBytes);Object.defineProperty(jsonFacade,'toJSON',{get(){calls++;return ()=>currentBytes.toJSON();}});
  for(const bytes of[lengthFacade,jsonFacade,new Proxy(currentBytes,{get(){calls++;return undefined;}})])assert.throws(()=>parseReviewedChineseQueryOrigin4497(bytes));
  for(const invoke of[compileChineseQueryReuse4497,inspectReviewedChineseQuery4497Buckets]){
    assert.throws(()=>invoke({get proof(){calls++;return {};},origin:token4497}));
    assert.throws(()=>invoke({proof:{toJSON(){calls++;return {};},get authorization(){calls++;return {};}},origin:token4497}));
    assert.throws(()=>invoke({proof:token4497,origin:{...token4497}}));assert.throws(()=>invoke(new Proxy({proof:{},origin:token4497},{ownKeys(){calls++;return [];}})));
  }
  assert.equal(calls,0);
  assert.throws(()=>compileChineseQueryReuse({proof:{},origin:token4497}));assert.throws(()=>compileChineseQueryReuse4497({proof:{},origin:token941}));
});

test('actual current source and related exports authorize two explicit old packet origins with unchanged reader/fullDTO contracts',async()=>{
  const fixturePath=await fixture(),proof=await replayChineseQueryInputs({root:fixturePath,inputs}),compiled=compileChineseQueryReuse4497({proof,origin:token4497});
  assert.equal(compiled.release.schemaVersion,2);assert.deepEqual(compiled.release.legacyOrigins,[old.origin,current.origin]);
  assert.deepEqual(compiled.reuse,{legacyBundles:2,legacyQueries:32,deltaBundles:0,deltaQueries:0});assert.equal(compiled.files.size,64);
  const source=await import(pathToFileURL(path.join(fixturePath,'vocab/js/expanded-dictionary.js')).href+'?queryCacheReplay='+latestBinding);
  for(const input of inputs){assert(source.calls.some(call=>call.kind==='ordinary'&&call.query===input&&call.cache===false));assert(source.calls.some(call=>call.kind==='related'&&call.query===input&&call.cache===false));}
  const {reader,fetchImpl,requests}=await actualReader(compiled);
  try{for(const expected of[...ownGroup.packets,...reusedGroup.packets]){
    const result=await reader.readChineseQueryPacket(expected.query,{manifest:{version:compiled.release.dictionaryVersion,integritySha256:compiled.release.sourceManifestSha256},engineBinding:latestBinding,fetchImpl});
    assert.deepEqual(result,{metadata:expected.metadata,results:expected.results});
  }}finally{reader.resetChineseQueryPacketCacheForTests();}
  assert.equal(requests.filter(file=>file.startsWith(origin4497+'/')).length,1);assert.equal(requests.filter(file=>file.startsWith(origin941+'/')).length,1);
  assert.throws(()=>compileChineseQueryReuse4497({proof:{...proof},origin:token4497}));assert.throws(()=>compileChineseQueryReuse4497({proof,origin:{...token4497}}));
  assert.throws(()=>compileChineseQueryReuse({proof,origin:token4497}));assert.throws(()=>compileChineseQueryReuse4497({proof,origin:token941}));
  const expected=structuredClone(compiled.release);compiled.release.legacyOrigins[1].selectionSources[0].sha256='f'.repeat(64);compiled.release.members.length=0;compiled.release.authorization.kind='invented';
  const again=compileChineseQueryReuse4497({proof,origin:token4497});assert.deepEqual(again.release,expected);assert.deepEqual(again.files,compiled.files);
});

test('one changed current source sibling evicts the whole4497 bundle without suppressing unchanged941 results',async()=>{
  const fixturePath=await fixture('changed'),proof=await replayChineseQueryInputs({root:fixturePath,inputs}),compiled=compileChineseQueryReuse4497({proof,origin:token4497});
  assert.deepEqual(compiled.reuse,{legacyBundles:1,legacyQueries:16,deltaBundles:1,deltaQueries:16});
  const entries=[];for(const desc of compiled.release.buckets)entries.push(...JSON.parse(gunzipSync(compiled.files.get(desc.file))).entries);
  for(const oldPacket of ownGroup.packets){const desc=entries.find(row=>row.query===oldPacket.query);assert(desc.file.startsWith(compiled.release.buildVersion+'/'));
    assert.equal(desc.packetSha256===chineseQueryPacketDigest(oldPacket),oldPacket.query!==changedQuery);}
  for(const packet of reusedGroup.packets)assert(entries.find(row=>row.query===packet.query).file.startsWith(origin941+'/'));
  const {reader,fetchImpl}=await actualReader(compiled);
  try{const result=await reader.readChineseQueryPacket(changedQuery,{manifest:{version:compiled.release.dictionaryVersion,integritySha256:compiled.release.sourceManifestSha256},engineBinding:latestBinding,fetchImpl});
    assert.deepEqual(result.results,ownGroup.packets[0].results.map(row=>({...row,meaning:row.meaning+'（当前测试源义项）'})));
  }finally{reader.resetChineseQueryPacketCacheForTests();}
});

test('related-only DTO drift cannot issue a current source proof for either reuse mode',async()=>{
  const fixturePath=await fixture('wrong-related');await assert.rejects(replayChineseQueryInputs({root:fixturePath,inputs:[relatedQuery]}),/Original related API disagrees/u);
});

test('the unchanged941 mode exactly matches the archived real compiler on fresh actual source proofs, including every output byte',async()=>{
  const baselineBytes=await readFile(path.join(root,base,origin4497,'compiler/build-chinese-query-cache-reuse.mjs'));
  assert.equal(baselineBytes.length,15290);assert.equal(sha(baselineBytes),'e31ede4299325786a38f4649f183970aaa161f4c9e4e11e20520fc671dbb1bfa');
  const baseline=await import('data:text/javascript;base64,'+Buffer.from(absoluteCompilerImports(baselineBytes.toString('utf8'))).toString('base64'));
  const fixturePath=await fixture(),baselineOrigin=await baseline.loadReviewedChineseQueryOrigin({root});
  const beforeProof=await baseline.replayChineseQueryInputs({root:fixturePath,inputs}),afterProof=await replayChineseQueryInputs({root:fixturePath,inputs});
  const before=baseline.compileChineseQueryReuse({proof:beforeProof,origin:baselineOrigin}),after=compileChineseQueryReuse({proof:afterProof,origin:token941});
  assert.deepEqual(after,before,'All release metadata, file names and compressed output bytes remain exact under the original941 path');
});

test('partially overlapping complete bundle partitions never split siblings or claim the same query twice',async()=>{
  // Test-only exposure of this exact private pure selector, not a replay/origin
  // capability or a production export. The packet objects are genuine current
  // dictionary snapshots; only a counterfactual physical grouping is varied.
  const source=await readFile(path.join(root,'tooling/scripts/build-chinese-query-cache-reuse.mjs'),'utf8');
  const fixtureModule=await import('data:text/javascript;base64,'+Buffer.from(absoluteCompilerImports(source)+'\nexport {selectDisjointWholeBundles as testOnlySelector};\n').toString('base64'));
  const otherGroup=[...groupEntries.values()].find(group=>group.bucket===ownGroup.bucket&&group.desc.file!==ownGroup.desc.file&&group.queries.length===16);assert(otherGroup);
  const other=JSON.parse(gunzipSync(await readFile(path.join(dataRoot,otherGroup.desc.file)))).packets;
  const originalA=structuredClone(ownGroup.packets),originalC=structuredClone(other),a={id:'whole-A',packets:ownGroup.packets},c={id:'whole-C',packets:other};
  const b={id:'overlapping-whole-B',packets:[...a.packets.slice(0,8),...c.packets.slice(0,8)].sort((x,y)=>x.query<y.query?-1:1)};
  const packets=new Map([...a.packets,...c.packets].map(packet=>[packet.query,packet])),members=new Set(packets.keys());assert.equal(members.size,32);
  const selected=fixtureModule.testOnlySelector([a,b,c],members,packets);
  assert.deepEqual(selected.groups.map(group=>group.id),['whole-A','whole-C']);assert.equal(selected.reused.size,32);
  for(const group of selected.groups)for(const packet of group.packets)assert.equal(selected.reused.get(packet.query),group);
  assert.deepEqual(a.packets,originalA);assert.deepEqual(c.packets,originalC);
});

test('whole-bucket diagnostic requires fresh complete packet and catalogue equality and never issues runtime index authority',async()=>{
  const fixturePath=await fixture(),bucket=indexPayloads[ownGroup.bucket],bucketInputs=bucket.entries.map(entry=>entry.query);
  const proof=await replayChineseQueryInputs({root:fixturePath,inputs:bucketInputs}),diagnostic=inspectReviewedChineseQuery4497Buckets({proof,origin:token4497});
  assert.deepEqual(diagnostic.buckets.filter(row=>row.eligibleForPotentialWholeIndexReuse).map(row=>row.bucket),[ownGroup.bucket]);
  const accepted=diagnostic.buckets[ownGroup.bucket];assert(accepted.membershipEqual&&accepted.completePacketsEqual&&accepted.catalogueEqual);
  assert.deepEqual(accepted.oldIndex,current.release.buckets[ownGroup.bucket]);
  assert.equal(diagnostic.canAuthorizeRuntimeIndexReuse,false);assert.equal(diagnostic.canWriteRelease,false);assert.equal(diagnostic.schema3ReviewedOrImplemented,false);
  assert.throws(()=>compileChineseQueryReuse4497({proof:diagnostic.currentSourceProof,origin:token4497}));assert.throws(()=>compileChineseQueryReuse4497({proof,origin:diagnostic}));
  const original=structuredClone(diagnostic);diagnostic.buckets[ownGroup.bucket].oldIndex.sha256='0'.repeat(64);diagnostic.canWriteRelease=true;
  assert.deepEqual(inspectReviewedChineseQuery4497Buckets({proof,origin:token4497}),original,'Diagnostic mutation does not alter private evidence');
  let extra;for(let i=0;i<10000;i++){const query='独立额外测试词'+String.fromCodePoint(0x4e00+i);if(chineseQueryCacheBucket(query)===ownGroup.bucket&&!current.release.members.includes(query)){extra=query;break;}}assert(extra);
  const addedProof=await replayChineseQueryInputs({root:fixturePath,inputs:[...bucketInputs,extra]}),added=inspectReviewedChineseQuery4497Buckets({proof:addedProof,origin:token4497});
  assert.equal(added.eligibleBuckets,0);assert.equal(added.buckets[ownGroup.bucket].reason,'current-membership-differs');
  const changedPath=await fixture('changed'),changedProof=await replayChineseQueryInputs({root:changedPath,inputs:bucketInputs}),changed=inspectReviewedChineseQuery4497Buckets({proof:changedProof,origin:token4497});
  assert.equal(changed.eligibleBuckets,0);assert.equal(changed.buckets[ownGroup.bucket].reason,'complete-source-packet-differs');
});

test('fresh4497 origin acquisition rejects corrupted real kernel, index, new payload and old941 payload bytes',async()=>{
  const isolated=path.join(temporary,'corrupt-origin');await mkdir(path.join(isolated,'tooling/dictionary'),{recursive:true});await mkdir(path.join(isolated,'vocab/data/chinese-query-cache'),{recursive:true});
  await Promise.all([
    cp(path.join(root,base),path.join(isolated,base),{recursive:true}),
    cp(path.join(dataRoot,origin941),path.join(isolated,'vocab/data/chinese-query-cache',origin941),{recursive:true}),
    cp(path.join(dataRoot,origin4497),path.join(isolated,'vocab/data/chinese-query-cache',origin4497),{recursive:true})]);
  for(const relative of[
    base+origin4497+'/kernel/vocab/js/wordbook-schema.js',
    'vocab/data/chinese-query-cache/'+current.release.buckets[0].file,
    'vocab/data/chinese-query-cache/'+ownGroup.desc.file,
    'vocab/data/chinese-query-cache/'+reusedGroup.desc.file]){
    const file=path.join(isolated,relative),original=await readFile(file),corrupt=Buffer.from(original);corrupt[0]^=1;
    await writeFile(file,corrupt);try{await assert.rejects(loadReviewedChineseQueryOrigin4497({root:isolated}),undefined,relative);}finally{await writeFile(file,original);}
  }
});

test('reuse modes and bootstrap are mutually exclusive before any current artifact can be touched',async()=>{
  await assert.rejects(buildChineseQueryCache({root:'not-read',reuse941:true,reuse4497:true}),/Choose one/u);
  await assert.rejects(buildChineseQueryCache({root:'not-read',bootstrap:true,reuse4497:true}),/Bootstrap cannot/u);
  await assert.rejects(buildChineseQueryCache({root:'not-read',reuse4497:'yes'}),/explicit boolean/u);
});
