import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,cp,symlink,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {parseReviewedChineseQueryOrigin4497,loadReviewedChineseQueryOrigin4497,loadReviewedChineseQueryOrigin,replayChineseQueryInputs,
  compileChineseQueryBucketReuse4497,compileChineseQueryReuse4497,chineseQueryPacketDigest,inspectReviewedChineseQuery4497Buckets} from '../scripts/build-chinese-query-cache-reuse.mjs';
import {fingerprintChineseQueryEngine,ZERO_ENGINE_BINDING,buildChineseQueryCache} from '../scripts/build-chinese-query-cache.mjs';
import {chineseQueryCacheBucket} from '../../vocab/js/chinese-query-cache-format.js';

const root=path.resolve(import.meta.dirname,'../..'),origin4497='4497ffbbad7fe1bf8e739fd871a77b7408540db6aded8cad58a49961197f3259';
const dataRoot=path.join(root,'vocab/data/chinese-query-cache'),sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const stable=value=>Array.isArray(value)?'['+value.map(stable).join(',')+']':value&&typeof value==='object'?'{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+stable(value[key])).join(',')+'}':JSON.stringify(value);
const actual=parseReviewedChineseQueryOrigin4497(await readFile(path.join(root,'tooling/dictionary/query-cache-origins',origin4497,'release.js')));
const token=await loadReviewedChineseQueryOrigin4497({root}),token941=await loadReviewedChineseQueryOrigin({root});
const indexes=await Promise.all(actual.release.buckets.map(async desc=>JSON.parse(gunzipSync(await readFile(path.join(dataRoot,desc.file))))));
const index=[...indexes].sort((a,b)=>a.entries.length-b.entries.length).find(value=>value.entries.some(row=>row.file.startsWith(origin4497+'/'))&&value.entries.some(row=>!row.file.startsWith(origin4497+'/')));
assert(index);const bucket=index.bucket,inputs=index.entries.map(entry=>entry.query),oldPackets=new Map();
for(const file of new Set(index.entries.map(entry=>entry.file)))for(const packet of JSON.parse(gunzipSync(await readFile(path.join(dataRoot,file)))).packets)oldPackets.set(packet.query,packet);
const relatedQuery=inputs.find(query=>oldPackets.get(query).results.some(row=>row.matchType==='related'));assert(relatedQuery);
const changedQuery=relatedQuery,changedFile=index.entries.find(entry=>entry.query===changedQuery).file;
let sameBucketExtra,otherBucketExtra;for(let i=0;!sameBucketExtra||!otherBucketExtra;i++){const query='独立增量索引测试'+String.fromCodePoint(0x4e00+i);if(actual.release.members.includes(query))continue;
  if(chineseQueryCacheBucket(query)===bucket)sameBucketExtra??=query;else otherBucketExtra??=query;}
const temporary=await mkdtemp(path.join(tmpdir(),'query-bucket4497-'));
after(async()=>{const resolved=await realpath(temporary),parent=await realpath(tmpdir());assert.equal(path.dirname(resolved),parent);assert(path.basename(resolved).startsWith('query-bucket4497-'));await rm(resolved,{recursive:true,force:true});});
let fixtureRoot,binding,baseProof,baseCompiled;
async function fixture(mode='unchanged'){
  if(!fixtureRoot){fixtureRoot=path.join(temporary,'actual-source');await mkdir(path.join(fixtureRoot,'vocab'),{recursive:true});await cp(path.join(root,'vocab/js'),path.join(fixtureRoot,'vocab/js'),{recursive:true});
    await writeFile(path.join(fixtureRoot,'package.json'),'{}\n');await writeFile(path.join(fixtureRoot,'package.json'),'{"type":"module"}\n');await symlink(path.join(root,'vocab/data'),path.join(fixtureRoot,'vocab/data'),'junction');
    await cp(path.join(fixtureRoot,'vocab/js/expanded-dictionary.js'),path.join(fixtureRoot,'vocab/js/original-expanded.js'));}
  const source=`import {searchExpandedDictionary as ordinary,searchRelatedChineseDictionary as related} from './original-expanded.js';
export const CHINESE_QUERY_ENGINE_BINDING = '${ZERO_ENGINE_BINDING}';
export const calls=[];
const mode=${JSON.stringify(mode)},changed=${JSON.stringify(changedQuery)};
const modify=(query,page)=>mode==='changed'&&query===changed?{...page,results:page.results.map(row=>({...row,meaning:row.meaning+'（当前测试源义项）'}))}:page;
export async function searchExpandedDictionary(query,options){calls.push({kind:'ordinary',query,cache:options.useChineseQueryCache});return modify(query,await ordinary(query,options));}
export async function searchRelatedChineseDictionary(query,options){calls.push({kind:'related',query,cache:options.useChineseQueryCache});const page=modify(query,await related(query,options));return mode==='wrong-related'&&query===changed?{...page,results:page.results.map(row=>({...row,meaning:row.meaning+'（错误related）'}))}:page;}
`;
  const file=path.join(fixtureRoot,'vocab/js/expanded-dictionary.js');await writeFile(file,source);binding=await fingerprintChineseQueryEngine({root:fixtureRoot,sourceManifestSha256:actual.release.sourceManifestSha256,selectionSources:actual.release.selectionSources});
  await writeFile(file,source.replace(ZERO_ENGINE_BINDING,binding.engineBinding));const verified=await fingerprintChineseQueryEngine({root:fixtureRoot,sourceManifestSha256:actual.release.sourceManifestSha256,selectionSources:actual.release.selectionSources});
  assert.equal(verified.engineBinding,verified.markerValue);assert.notEqual(verified.engineBinding,actual.origin.engineBinding);return fixtureRoot;
}
async function base(){if(!baseProof){await fixture();baseProof=await replayChineseQueryInputs({root:fixtureRoot,inputs:[...inputs,otherBucketExtra]});baseCompiled=compileChineseQueryBucketReuse4497({proof:baseProof,origin:token});}return baseCompiled;}
async function actualReader(compiled){let source=await readFile(path.join(root,'vocab/js/chinese-query-cache.js'),'utf8');const assetRoot=pathToFileURL(dataRoot+path.sep);
  for(const [before,after]of[["import { CHINESE_QUERY_CACHE_RELEASE } from './chinese-query-cache-release.js?v=126';",'const CHINESE_QUERY_CACHE_RELEASE = '+JSON.stringify(compiled.release)+';'],
    ["'./chinese-query-cache-format.js?v=118'",JSON.stringify(pathToFileURL(path.join(root,'vocab/js/chinese-query-cache-format.js')).href)],
    ["new URL('../data/chinese-query-cache/', import.meta.url)",'new URL('+JSON.stringify(assetRoot.href)+')']]){assert.equal(source.split(before).length,2);source=source.replace(before,after);}
  const reader=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64')+'#'+Math.random()),requests=[];
  const fetchImpl=async(input,options)=>{const url=new URL(input);assert(url.href.startsWith(assetRoot.href));assert.equal(options.credentials,'omit');const file=url.href.slice(assetRoot.href.length);assert.match(file,/^[a-f0-9]{64}\/[a-f0-9]{64}\.bin$/u);requests.push(file);return new Response(compiled.files.get(file)??await readFile(path.join(dataRoot,file)));};
  return {reader,fetchImpl,requests};}
function logicalDigest(release,desc,entries){return sha(stable({kind:'complete-current-bucket-v1',dictionaryVersion:release.dictionaryVersion,sourceManifestSha256:release.sourceManifestSha256,
  engineBinding:release.engineBinding,selectionSources:release.selectionSources,bucket:desc.bucket,entries:entries.map(entry=>[entry.query,entry.total,entry.packetSha256])}));}
async function outputEntries(compiled){const result=[];for(const desc of compiled.release.buckets){const bytes=compiled.files.get(desc.file)??await readFile(path.join(dataRoot,desc.file));const payload=JSON.parse(gunzipSync(bytes));assert.equal(payload.schemaVersion,2);
  assert.equal(logicalDigest(compiled.release,desc,payload.entries),desc.packetCatalogueSha256);result.push(...payload.entries);}return result;}

test('schema3 real-source proof retains exactly one complete old4497 index and locks every authenticated old sibling assignment before changed buckets',async()=>{
  const compiled=await base(),desc=compiled.release.buckets[bucket];assert.equal(compiled.release.schemaVersion,3);assert.equal(compiled.reuse.reusedIndexBuckets,1);assert.equal(compiled.reuse.freshIndexBuckets,63);
  assert.deepEqual(desc,{...actual.release.buckets[bucket],indexOrigin:origin4497,packetCatalogueSha256:logicalDigest(compiled.release,actual.release.buckets[bucket],index.entries)});
  assert(!compiled.files.has(desc.file));assert.equal(compiled.files.size,63+compiled.reuse.deltaBundles);
  const entries=await outputEntries(compiled);assert.equal(new Set(entries.map(entry=>entry.query)).size,inputs.length+1);assert.deepEqual(entries.filter(entry=>chineseQueryCacheBucket(entry.query)===bucket),index.entries);
  const schema2=compileChineseQueryReuse4497({proof:baseProof,origin:token});assert.notEqual(schema2.release.buckets[bucket].file,desc.file,'Current physical repacking does not define logical whole-index eligibility');
  for(const [file,bytes]of compiled.files){assert(file.startsWith(compiled.release.buildVersion+'/'));assert(!file.startsWith(compiled.release.authorization.currentSourceCompileBuildVersion+'/'));
    const payload=JSON.parse(gunzipSync(bytes));assert(!Object.hasOwn(payload,'buildVersion'));assert.equal(payload.engineBinding,binding.engineBinding);assert.equal(payload.schemaVersion,payload.packets?1:2);}
  const module=await import(pathToFileURL(path.join(fixtureRoot,'vocab/js/expanded-dictionary.js')).href+'?queryCacheReplay='+binding.engineBinding);
  for(const query of inputs)for(const kind of['ordinary','related'])assert(module.calls.some(call=>call.query===query&&call.kind===kind&&call.cache===false));
  const {reader,fetchImpl,requests}=await actualReader(compiled);try{for(const query of[inputs[0],relatedQuery,otherBucketExtra]){const result=await reader.readChineseQueryPacket(query,{manifest:{version:compiled.release.dictionaryVersion,integritySha256:compiled.release.sourceManifestSha256},engineBinding:binding.engineBinding,fetchImpl});
      if(oldPackets.has(query))assert.deepEqual(result,{metadata:oldPackets.get(query).metadata,results:oldPackets.get(query).results});else assert.equal(result.results.length,0);}}
  finally{reader.resetChineseQueryPacketCacheForTests();}assert(requests.includes(desc.file));assert(requests.some(file=>file.startsWith(compiled.release.buildVersion+'/')));
});
test('schema3 current authority cannot be forged by metadata, old941 capability, diagnostics, copied tokens, proxies or getters',async()=>{
  await base();let calls=0;const diagnostic=inspectReviewedChineseQuery4497Buckets({proof:baseProof,origin:token});
  for(const options of[{proof:{...baseProof},origin:token},{proof:baseProof,origin:{...token}},{proof:baseProof,origin:token941},{proof:diagnostic.currentSourceProof,origin:token},{proof:baseProof,origin:diagnostic},
    {get proof(){calls++;return baseProof;},origin:token},new Proxy({proof:baseProof,origin:token},{ownKeys(){calls++;return [];}})])assert.throws(()=>compileChineseQueryBucketReuse4497(options));assert.equal(calls,0);
  const expected=structuredClone(baseCompiled.release);baseCompiled.release.buckets[bucket].packetCatalogueSha256='a'.repeat(64);baseCompiled.release.authorization.kind='forged';
  assert.deepEqual(compileChineseQueryBucketReuse4497({proof:baseProof,origin:token}).release,expected);baseCompiled=compileChineseQueryBucketReuse4497({proof:baseProof,origin:token});
});
test('schema3 complete current membership addition and removal independently refuse reuse of an otherwise byte-equal old index',async()=>{
  await base();for(const queries of[[...inputs,sameBucketExtra],inputs.slice(1)]){const proof=await replayChineseQueryInputs({root:fixtureRoot,inputs:queries}),compiled=compileChineseQueryBucketReuse4497({proof,origin:token});
    assert.equal(compiled.reuse.reusedIndexBuckets,0);assert.equal(compiled.release.buckets[bucket].indexOrigin,'current');assert(compiled.files.has(compiled.release.buckets[bucket].file));
    const entries=await outputEntries(compiled);assert.deepEqual(entries.map(entry=>entry.query).sort(),[...queries].sort());}
});
test('schema3 changed full related DTO makes the old bucket fresh and evicts its whole physical sibling group without cherrypicking',async()=>{
  await base();await fixture('changed');const proof=await replayChineseQueryInputs({root:fixtureRoot,inputs}),compiled=compileChineseQueryBucketReuse4497({proof,origin:token});assert.equal(compiled.reuse.reusedIndexBuckets,0);
  const entries=await outputEntries(compiled),oldSiblings=index.entries.filter(entry=>entry.file===changedFile);assert(oldSiblings.length>1);
  for(const old of oldSiblings){const entry=entries.find(row=>row.query===old.query);assert(entry.file.startsWith(compiled.release.buildVersion+'/'));assert.equal(entry.packetSha256===chineseQueryPacketDigest(oldPackets.get(old.query)),old.query!==changedQuery);}
  const files=new Map();for(const entry of entries){const group=files.get(entry.file)??[];group.push(entry);files.set(entry.file,group);}
  for(const [file,group]of files){const payload=JSON.parse(gunzipSync(compiled.files.get(file)??await readFile(path.join(dataRoot,file))));assert.deepEqual(payload.packets.map(packet=>packet.query),group.map(entry=>entry.query));}
  const {reader,fetchImpl}=await actualReader(compiled);try{const result=await reader.readChineseQueryPacket(changedQuery,{manifest:{version:compiled.release.dictionaryVersion,integritySha256:compiled.release.sourceManifestSha256},engineBinding:binding.engineBinding,fetchImpl});
    assert.deepEqual(result.results,oldPackets.get(changedQuery).results.map(row=>({...row,meaning:row.meaning+'（当前测试源义项）'})));}finally{reader.resetChineseQueryPacketCacheForTests();}
});
test('schema3 related-only drift and actual modified reader with stale frozen production marker cannot issue current source proof',async()=>{
  await fixture('wrong-related');await assert.rejects(replayChineseQueryInputs({root:fixtureRoot,inputs:[relatedQuery]}),/Original related API disagrees/u);
  const readerFile=path.join(fixtureRoot,'vocab/js/chinese-query-cache.js'),originalReader=await readFile(readerFile);
  try{
    // Exercise a genuinely changed reader without depending on the production
    // checkout permanently retaining an obsolete marker after a valid build.
    await writeFile(readerFile,Buffer.concat([originalReader,Buffer.from('\nexport const QUERY_CACHE_STALE_MARKER_PROBE = true;\n')]));
    const currentBinding=await fingerprintChineseQueryEngine({root:fixtureRoot,sourceManifestSha256:actual.release.sourceManifestSha256,selectionSources:actual.release.selectionSources});assert.notEqual(currentBinding.engineBinding,currentBinding.markerValue);
    await assert.rejects(replayChineseQueryInputs({root:fixtureRoot,inputs:[relatedQuery]}),/Replay requires the frozen current engine marker/u);
  }finally{await writeFile(readerFile,originalReader);}
});
test('explicit new bucket-reuse flag cannot combine existing modes, bootstrap or nonboolean options, before source I/O',async()=>{
  for(const options of[{reuse4497Buckets:true,reuse941:true},{reuse4497Buckets:true,reuse4497:true},{reuse4497Buckets:true,bootstrap:true},{reuse4497Buckets:'true'}])await assert.rejects(buildChineseQueryCache({root:path.join(temporary,'does-not-exist'),...options}),error=>error.code!=='ENOENT');
});
