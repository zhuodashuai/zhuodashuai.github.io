/** Whole-envelope reuse authorized by a fresh complete ordinary+related replay.
 * This is compiler machinery, not a second runtime source or a cache importer. */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile, realpath, stat} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {gunzipSync} from 'node:zlib';
import {isDeepStrictEqual, types} from 'node:util';
import {compileChineseQueryBundles, renderChineseQueryCacheRelease, deterministicQueryGzip,
  collectCompleteChineseQuery, boundedLocalQueryTransport, fingerprintChineseQueryEngine, selectionSource} from './build-chinese-query-cache.mjs';
import {normalizeChineseQueryCacheQuery, chineseQueryCacheBucket} from '../../vocab/js/chinese-query-cache-format.js';

const HASH=/^[a-f0-9]{64}$/u;
const ORIGIN='941690147b97bfd319bda06acf260e0d2c68968f96d44e67d68c43926ef7e8b4';
const ARCHIVE='tooling/dictionary/query-cache-origins/'+ORIGIN+'/release.js';
const ARCHIVE_SHA='ac57572f62c413787165ba041a69e14ee517e19db854adea45cbe10ab64c80ef';
const ARCHIVE_BYTES=449739;
const NEXT_ORIGIN='4497ffbbad7fe1bf8e739fd871a77b7408540db6aded8cad58a49961197f3259';
const NEXT_ARCHIVE='tooling/dictionary/query-cache-origins/'+NEXT_ORIGIN+'/release.js';
const NEXT_ARCHIVE_SHA='092706de267239d91d87275f747c69c6994447262e4ec5bde6db92fa65d8027b';
const NEXT_ARCHIVE_BYTES=451597;
const NEXT_REGISTRY='tooling/dictionary/query-cache-origins/registry-4497.json';
const NEXT_REGISTRY_SHA='0ab38c3ed0bc9909337d38df25b9f59b6067984c63acd01b3460b0620223f24e';
const NEXT_REGISTRY_BYTES=2848;
const NEXT_KERNEL='tooling/dictionary/query-cache-origins/'+NEXT_ORIGIN+'/kernel';
const NEXT_PROVENANCE_SHA='f8dd303449a14c3c81cfcbb1f93713eea03d4282f905b75a3b2869b228658d1b';
const NEXT_PROVENANCE_BYTES=10157;
const proofs=new WeakMap(),origins=new WeakMap(),nextOrigins=new WeakMap();
const sha=value=>createHash('sha256').update(value).digest('hex');
const compare=(a,b)=>a<b?-1:a>b?1:0;
const clone=value=>JSON.parse(JSON.stringify(value));
function stable(value){
  if(Array.isArray(value))return '['+value.map(stable).join(',')+']';
  if(value&&typeof value==='object')return '{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+stable(value[key])).join(',')+'}';
  return JSON.stringify(value);
}
export const chineseQueryPacketDigest=packet=>sha(stable(packet));
const objectSHA=value=>sha(stable(value));
function exact(value,keys){assert(value&&typeof value==='object'&&!Array.isArray(value));assert.deepEqual(Object.keys(value).sort(),[...keys].sort());}
function limits(value,maximum){assert(Number.isSafeInteger(value)&&value>0&&value<=maximum);}
function descriptor(value,namespace,bucket=false){
  exact(value,bucket?['bucket','file','sha256','bytes','uncompressedBytes']:['query','file','sha256','bytes','uncompressedBytes','total']);
  assert(HASH.test(value.sha256)&&value.file===namespace+'/'+value.sha256+'.bin');
  limits(value.bytes,bucket?1024*1024:256*1024);limits(value.uncompressedBytes,bucket?8*1024*1024:4*1024*1024);
  if(bucket)assert(Number.isInteger(value.bucket)&&value.bucket>=0&&value.bucket<64);
  else assert(Number.isSafeInteger(value.total)&&value.total>=0&&value.total<=200000);
}

/** No eval/import of the archived authoring module. Its original complete raw
 * bytes are fixed; only the exact generated JSON wrapper is parsed. */
export function parseReviewedChineseQueryOrigin(bytes){
  assert(Buffer.isBuffer(bytes)&&bytes.length===ARCHIVE_BYTES&&sha(bytes)===ARCHIVE_SHA,'Unreviewed legacy release bytes');
  const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes),marker='export const CHINESE_QUERY_CACHE_RELEASE = freeze(';
  assert.equal(text.split(marker).length,2);assert(text.endsWith(');\n'));
  const release=JSON.parse(text.slice(text.indexOf(marker)+marker.length,-3));
  assert.equal(renderChineseQueryCacheRelease(release),text,'Unreviewed generated release wrapper');
  exact(release,['schemaVersion','dictionaryVersion','sourceManifestSha256','engineBinding','buildVersion','members','buckets','selectionSources']);
  assert.equal(release.schemaVersion,1);assert.equal(release.buildVersion,ORIGIN);
  const origin={buildVersion:release.buildVersion,dictionaryVersion:release.dictionaryVersion,sourceManifestSha256:release.sourceManifestSha256,
    engineBinding:release.engineBinding,releaseFileSha256:sha(bytes),selectionSources:release.selectionSources};
  return {release,origin};
}

/** Every read is bounded, hashed and rooted under the public cache directory;
 * no namespace discovery or unreviewed release fallback is allowed. */
export async function loadReviewedChineseQueryOrigin({root}={}){
  const sourceRoot=await realpath(path.join(root,'tooling/dictionary/query-cache-origins'));
  const sourceFile=path.join(root,ARCHIVE),resolved=await realpath(sourceFile);
  assert.equal(resolved,path.resolve(sourceFile));assert(path.relative(sourceRoot,resolved).startsWith(ORIGIN+path.sep));
  assert.equal((await stat(sourceFile)).size,ARCHIVE_BYTES);
  const parsed=parseReviewedChineseQueryOrigin(await readFile(sourceFile));
  const registry=JSON.parse(await readFile(path.join(sourceRoot,'registry.json'),'utf8'));
  assert.deepEqual(registry,{schemaVersion:1,file:ARCHIVE,sha256:ARCHIVE_SHA,bytes:ARCHIVE_BYTES,origin:parsed.origin},'Unreviewed legacy registry');
  const dataRoot=await realpath(path.join(root,'vocab/data/chinese-query-cache'));
  const read=async desc=>{
    const file=path.resolve(dataRoot,desc.file),actual=await realpath(file);assert.equal(actual,file);
    assert(path.relative(dataRoot,actual).startsWith(ORIGIN+path.sep));
    assert.equal((await stat(file)).size,desc.bytes);
    const bytes=await readFile(file);assert.equal(bytes.length,desc.bytes);assert.equal(sha(bytes),desc.sha256);
    const decoded=gunzipSync(bytes,{maxOutputLength:desc.uncompressedBytes});assert.equal(decoded.length,desc.uncompressedBytes);
    const payload=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(decoded));return {bytes,payload};
  };
  const members=new Set(parsed.release.members),entries=new Map(),groups=new Map();
  assert.equal(members.size,parsed.release.members.length);assert.equal(parsed.release.buckets.length,64);
  for(const [bucket,desc]of parsed.release.buckets.entries()){
    descriptor(desc,ORIGIN,true);assert.equal(desc.bucket,bucket);
    const {payload}=await read(desc);exact(payload,['schemaVersion','dictionaryVersion','engineBinding','bucket','entries']);
    assert.equal(payload.schemaVersion,1);assert.equal(payload.dictionaryVersion,parsed.origin.dictionaryVersion);assert.equal(payload.engineBinding,parsed.origin.engineBinding);assert.equal(payload.bucket,bucket);
    assert(Array.isArray(payload.entries)&&payload.entries.length<=50000);
    for(const entry of payload.entries){
      descriptor(entry,ORIGIN);assert.equal(normalizeChineseQueryCacheQuery(entry.query),entry.query);
      assert(members.has(entry.query)&&chineseQueryCacheBucket(entry.query)===bucket&&!entries.has(entry.query));entries.set(entry.query,entry);
      const group=groups.get(entry.file);if(group){assert.equal(group.bucket,bucket);assert.deepEqual({...entry,query:'',total:0},{...group.desc,query:'',total:0});group.queries.add(entry.query);}
      else groups.set(entry.file,{bucket,desc:entry,queries:new Set([entry.query])});
    }
  }
  assert.equal(entries.size,members.size);for(const member of members)assert(entries.has(member));
  const bundles=[];
  for(const group of groups.values()){
    const {bytes,payload}=await read(group.desc);exact(payload,['schemaVersion','dictionaryVersion','engineBinding','packets']);
    assert.equal(payload.schemaVersion,1);assert.equal(payload.dictionaryVersion,parsed.origin.dictionaryVersion);assert.equal(payload.engineBinding,parsed.origin.engineBinding);
    assert(Array.isArray(payload.packets)&&payload.packets.length>0&&payload.packets.length<=16);
    let previous;const siblingSet=new Set();
    for(const packet of payload.packets){
      assert(group.queries.has(packet.query)&&!siblingSet.has(packet.query)&&(!previous||previous<packet.query));
      assert.equal(packet.metadata?.total,entries.get(packet.query).total);assert.equal(packet.results?.length,packet.metadata.total);
      siblingSet.add(packet.query);previous=packet.query;
    }
    assert.deepEqual(siblingSet,group.queries);bundles.push({bucket:group.bucket,desc:clone(group.desc),packets:clone(payload.packets),bytes:Buffer.from(bytes)});
  }
  const token=Object.freeze({});origins.set(token,{origin:clone(parsed.origin),bundles});return token;
}

// Only new4497 entrypoints use this guard. Existing941 APIs and their wire
// output remain unchanged. No caller accessor, proxy or toJSON facade is read.
function nextOptions(value,keys){
  assert(value&&typeof value==='object'&&!types.isProxy(value)&&!Array.isArray(value),'Expected plain data options');
  const prototype=Object.getPrototypeOf(value);assert(prototype===Object.prototype||prototype===null,'Expected plain data options');
  const descriptors=Object.getOwnPropertyDescriptors(value);
  const ownKeys=Reflect.ownKeys(descriptors);assert(ownKeys.every(key=>typeof key==='string'),'Unknown symbol option');
  assert.deepEqual(ownKeys.sort(),[...keys].sort(),'Unexpected next-origin option');
  const result={};for(const key of keys){const entry=descriptors[key];assert(entry&&Object.hasOwn(entry,'value')&&entry.enumerable,'Only own data options are allowed');result[key]=entry.value;}
  return result;
}
const isHash=value=>typeof value==='string'&&HASH.test(value);
const typedByteLength=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype),'byteLength').get;

function snapshot4497Bytes(value){
  assert(!types.isProxy(value)&&Buffer.isBuffer(value)&&Object.getPrototypeOf(value)===Buffer.prototype,'Expected inert4497 raw Buffer');
  assert.equal(Reflect.apply(typedByteLength,value,[]),NEXT_ARCHIVE_BYTES,'Unexpected4497 raw length');
  // Typed-array indexed own properties are native data slots. Reject all other
  // own keys before reading .length or any caller conversion hook, then copy
  // native bytes so a shared/mutable input cannot change after hashing.
  assert(Reflect.ownKeys(value).every(key=>typeof key==='string'&&/^(?:0|[1-9][0-9]*)$/u.test(key)&&Number(key)<NEXT_ARCHIVE_BYTES),'Raw4497 Buffer has caller fields');
  const bytes=Buffer.allocUnsafe(NEXT_ARCHIVE_BYTES);Uint8Array.prototype.set.call(bytes,value);return bytes;
}

/** Exact source-only4497 archive. Parsing the old release never executes its
 * kernel and never issues current source-replay authority. */
export function parseReviewedChineseQueryOrigin4497(bytes){
  bytes=snapshot4497Bytes(bytes);assert.equal(sha(bytes),NEXT_ARCHIVE_SHA,'Unreviewed4497 release bytes');
  const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes),marker='export const CHINESE_QUERY_CACHE_RELEASE = freeze(';
  assert.equal(text.split(marker).length,2);assert(text.endsWith(');\n'));
  const release=JSON.parse(text.slice(text.indexOf(marker)+marker.length,-3));
  assert.equal(renderChineseQueryCacheRelease(release),text,'Unreviewed4497 generated wrapper');
  exact(release,['schemaVersion','dictionaryVersion','sourceManifestSha256','engineBinding','selectionSources','buildVersion','members','buckets','legacyOrigins','authorization']);
  assert.equal(release.schemaVersion,2);assert.equal(release.buildVersion,NEXT_ORIGIN);
  const origin={buildVersion:release.buildVersion,dictionaryVersion:release.dictionaryVersion,sourceManifestSha256:release.sourceManifestSha256,
    engineBinding:release.engineBinding,releaseFileSha256:sha(bytes),selectionSources:release.selectionSources};
  return {release,origin};
}

function nextDescriptor(value,namespaces,bucket=false){
  exact(value,bucket?['bucket','file','sha256','bytes','uncompressedBytes']:['query','file','sha256','bytes','uncompressedBytes','total','packetSha256']);
  assert(isHash(value.sha256)&&typeof value.file==='string'&&namespaces.some(namespace=>value.file===namespace+'/'+value.sha256+'.bin'));
  limits(value.bytes,bucket?1024*1024:256*1024);limits(value.uncompressedBytes,bucket?8*1024*1024:4*1024*1024);
  if(bucket)assert(Number.isInteger(value.bucket)&&value.bucket>=0&&value.bucket<64);
  else assert(isHash(value.packetSha256)&&Number.isSafeInteger(value.total)&&value.total>=0&&value.total<=200000);
}

/** Independently pinned current4497 kernel source is retained byte for byte,
 * then fingerprinted without evaluating it. It is old provenance only. */
async function verify4497Kernel(root,parsed,readPinnedSource){
  const proofBytes=await readPinnedSource(NEXT_KERNEL+'/provenance.json',NEXT_PROVENANCE_BYTES,NEXT_PROVENANCE_SHA),proof=JSON.parse(proofBytes);
  assert.equal(proof.kind,'exact-historical4497-source-kernel');assert.equal(proof.sourceCommit,'cdaf5d4727fa0595c2a1c4549e7d45b29d124f03');
  assert.equal(proof.sourceTree,'0c0fc494da4df27183f45c42b4ea02e76df4bac9');assert.equal(proof.files.length,25);
  assert.equal(proof.buildVersion,NEXT_ORIGIN);assert.equal(proof.engineBinding,parsed.origin.engineBinding);
  assert.deepEqual(proof.releaseFile,{file:'release.js',bytes:NEXT_ARCHIVE_BYTES,sha256:NEXT_ARCHIVE_SHA});
  const seen=new Set(),pairs=[];
  for(const file of proof.files){
    assert(typeof file.file==='string'&&/^vocab\/js\/[a-z0-9-]+\.js$/u.test(file.file)&&!seen.has(file.file));seen.add(file.file);
    assert(isHash(file.sha256)&&Number.isSafeInteger(file.bytes)&&file.bytes>0&&file.bytes<=4*1024*1024);
    await readPinnedSource(NEXT_KERNEL+'/'+file.file,file.bytes,file.sha256);pairs.push([file.file,file.sha256]);
  }
  assert.equal(sha(JSON.stringify(pairs)),proof.rawFilesAggregateSha256);
  const manifest=await readPinnedSource(NEXT_KERNEL+'/context/source-manifest.json',proof.sourceManifest.bytes,parsed.origin.sourceManifestSha256);
  assert.equal(sha(manifest),proof.sourceManifest.sha256);assert.deepEqual(proof.selectionSources,parsed.origin.selectionSources);
  assert.equal(proof.selectionSourceRawGitCheck.bytes,parsed.origin.selectionSources[0].bytes);
  assert.equal(proof.selectionSourceRawGitCheck.sha256,parsed.origin.selectionSources[0].sha256);
  const binding=await fingerprintChineseQueryEngine({root:path.join(root,NEXT_KERNEL),sourceManifestSha256:parsed.origin.sourceManifestSha256,selectionSources:parsed.origin.selectionSources});
  assert.equal(binding.engineBinding,parsed.origin.engineBinding);assert.equal(binding.markerValue,parsed.origin.engineBinding);
  assert.deepEqual(binding.sourceFiles,proof.sourceFiles);assert.equal(Object.keys(binding.sourceFiles).length,24);
}

/** Load ONLY the fixed reviewed4497 closure: all old941 bytes are independently
 * authenticated by their original loader;4497 may reference those complete
 * bundles or its120 own v1 bundles. No recursive origins are discovered. */
export async function loadReviewedChineseQueryOrigin4497(options){
  const {root}=nextOptions(options,['root']);assert(typeof root==='string'&&root.length>0);
  const sourceRoot=await realpath(path.join(root,'tooling/dictionary/query-cache-origins'));
  const readPinnedSource=async(relative,bytes,hash)=>{
    assert(typeof relative==='string'&&Number.isSafeInteger(bytes)&&bytes>0&&bytes<=4*1024*1024&&isHash(hash));
    const file=path.resolve(root,relative),resolved=await realpath(file);
    assert.equal(resolved,file);const below=path.relative(sourceRoot,resolved);assert(below&&!below.startsWith('..')&&!path.isAbsolute(below));
    assert.equal((await stat(file)).size,bytes);const data=await readFile(file);assert.equal(data.length,bytes);assert.equal(sha(data),hash);return data;
  };
  const parsed=parseReviewedChineseQueryOrigin4497(await readPinnedSource(NEXT_ARCHIVE,NEXT_ARCHIVE_BYTES,NEXT_ARCHIVE_SHA));
  const registry=JSON.parse(await readPinnedSource(NEXT_REGISTRY,NEXT_REGISTRY_BYTES,NEXT_REGISTRY_SHA));
  await verify4497Kernel(root,parsed,readPinnedSource);
  const originalToken=await loadReviewedChineseQueryOrigin({root}),original=origins.get(originalToken);
  assert.deepEqual(parsed.release.legacyOrigins,[original.origin],'4497 may flatten only the fixed941 origin');
  assert.deepEqual(parsed.origin.selectionSources,original.origin.selectionSources);
  const flattenedOrigins=[clone(original.origin),clone(parsed.origin)];
  assert.deepEqual(registry,{schemaVersion:1,kind:'fixed-schema2-packet-origin',file:NEXT_ARCHIVE,sha256:NEXT_ARCHIVE_SHA,bytes:NEXT_ARCHIVE_BYTES,origin:parsed.origin,
    kernelProvenance:{file:NEXT_KERNEL+'/provenance.json',bytes:NEXT_PROVENANCE_BYTES,sha256:NEXT_PROVENANCE_SHA},flattenedPacketOrigins:flattenedOrigins});
  const authorization=parsed.release.authorization;
  exact(authorization,['kind','currentSourceCompileBuildVersion','currentSourceCompileEngineBinding','currentSourceCompileReleaseSha256','fullSourceAndRelatedCheckLogSha256']);
  assert.equal(authorization.kind,'complete-source-and-related-replay');assert.equal(authorization.currentSourceCompileEngineBinding,parsed.origin.engineBinding);
  for(const key of Object.keys(authorization).filter(key=>key!=='kind'))assert(isHash(authorization[key])&&authorization[key]!=='0'.repeat(64));
  const dataRoot=await realpath(path.join(root,'vocab/data/chinese-query-cache'));
  const read=async desc=>{
    const file=path.resolve(dataRoot,desc.file),actual=await realpath(file);assert.equal(actual,file);
    assert(path.relative(dataRoot,actual).startsWith(NEXT_ORIGIN+path.sep));assert.equal((await stat(file)).size,desc.bytes);
    const bytes=await readFile(file);assert.equal(bytes.length,desc.bytes);assert.equal(sha(bytes),desc.sha256);
    const decoded=gunzipSync(bytes,{maxOutputLength:desc.uncompressedBytes});assert.equal(decoded.length,desc.uncompressedBytes);
    return {bytes,payload:JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(decoded))};
  };
  assert(Array.isArray(parsed.release.members)&&parsed.release.members.length<=50000&&parsed.release.buckets.length===64);
  const members=new Set();let last;
  for(const query of parsed.release.members){assert(typeof query==='string'&&normalizeChineseQueryCacheQuery(query)===query&&(!last||last<query));members.add(query);last=query;}
  const entries=new Map(),groups=new Map(),indexes=[];
  for(const [bucket,desc]of parsed.release.buckets.entries()){
    nextDescriptor(desc,[NEXT_ORIGIN],true);assert.equal(desc.bucket,bucket);
    const {payload}=await read(desc);exact(payload,['schemaVersion','dictionaryVersion','engineBinding','bucket','entries']);
    assert.equal(payload.schemaVersion,2);assert.equal(payload.dictionaryVersion,parsed.origin.dictionaryVersion);assert.equal(payload.engineBinding,parsed.origin.engineBinding);assert.equal(payload.bucket,bucket);
    assert(Array.isArray(payload.entries)&&payload.entries.length<=50000);let previous;
    for(const entry of payload.entries){
      nextDescriptor(entry,[ORIGIN,NEXT_ORIGIN]);assert(typeof entry.query==='string'&&normalizeChineseQueryCacheQuery(entry.query)===entry.query&&(!previous||previous<entry.query));
      assert(members.has(entry.query)&&chineseQueryCacheBucket(entry.query)===bucket&&!entries.has(entry.query));entries.set(entry.query,entry);previous=entry.query;
      const group=groups.get(entry.file);
      if(group){assert.equal(group.bucket,bucket);assert.deepEqual({...entry,query:'',total:0,packetSha256:''},{...group.desc,query:'',total:0,packetSha256:''});group.queries.add(entry.query);}
      else groups.set(entry.file,{bucket,desc:entry,queries:new Set([entry.query])});
    }
    indexes.push({bucket,desc:clone(desc),entries:clone(payload.entries)});
  }
  assert.equal(entries.size,members.size);for(const query of members)assert(entries.has(query));
  const oldByFile=new Map(original.bundles.map(bundle=>[bundle.desc.file,bundle])),activeBundles=[],packetMap=new Map();
  let ownBundles=0;
  for(const group of groups.values()){
    const namespace=group.desc.file.split('/')[0];let bundle;
    if(namespace===ORIGIN){
      const old=oldByFile.get(group.desc.file);assert(old,'4497 references an unreviewed941 file');
      assert.deepEqual({sha256:group.desc.sha256,bytes:group.desc.bytes,uncompressedBytes:group.desc.uncompressedBytes},
        {sha256:old.desc.sha256,bytes:old.desc.bytes,uncompressedBytes:old.desc.uncompressedBytes});
      assert.equal(old.bucket,group.bucket);assert.deepEqual(old.packets.map(packet=>packet.query),[...group.queries]);bundle=old;
    }else{
      const {bytes,payload}=await read(group.desc);exact(payload,['schemaVersion','dictionaryVersion','engineBinding','packets']);
      assert.equal(payload.schemaVersion,1);assert.equal(payload.dictionaryVersion,parsed.origin.dictionaryVersion);assert.equal(payload.engineBinding,parsed.origin.engineBinding);
      assert(Array.isArray(payload.packets)&&payload.packets.length>0&&payload.packets.length<=16);
      assert.deepEqual(payload.packets.map(packet=>packet.query),[...group.queries]);
      bundle={bucket:group.bucket,desc:clone(group.desc),packets:clone(payload.packets),bytes:Buffer.from(bytes)};ownBundles++;
    }
    for(const packet of bundle.packets){
      exact(packet,['query','metadata','results']);const entry=entries.get(packet.query);assert(entry);
      assert.equal(packet.metadata?.total,entry.total);assert(Array.isArray(packet.results)&&packet.results.length===entry.total);
      assert.equal(chineseQueryPacketDigest(packet),entry.packetSha256);assert(!packetMap.has(packet.query));packetMap.set(packet.query,packet);
    }
    activeBundles.push({...bundle,originBuildVersion:namespace});
  }
  assert.equal(ownBundles,120);assert.equal(activeBundles.length,1584);assert.equal(packetMap.size,members.size);
  // Preserve the already active4497 partition first. Remaining older941
  // candidates are useful only if a future source matches their whole bundle.
  const activeFiles=new Set(activeBundles.map(bundle=>bundle.desc.file));
  const candidates=[...activeBundles,...original.bundles.filter(bundle=>!activeFiles.has(bundle.desc.file)).map(bundle=>({...bundle,originBuildVersion:ORIGIN}))];
  const token=Object.freeze({});nextOrigins.set(token,{origins:flattenedOrigins,bundles:candidates,indexes,packets:packetMap});return token;
}

/** Process-local proof: load the actual root's two exports, never caller-supplied
 * result functions or prospective hashes. The complete source graph and both
 * primary/related full streams are verified before authority is issued. */
export async function replayChineseQueryInputs({root,inputs,onProgress=()=>{}}={}){
  assert(Array.isArray(inputs)&&inputs.length<=100000&&new Set(inputs).size===inputs.length);
  inputs=[...inputs];
  for(const input of inputs)assert(normalizeChineseQueryCacheQuery(input)!==null);
  const manifestFile=path.join(root,'vocab/data/expanded-dictionary/manifest.json'),manifestBytes=await readFile(manifestFile),manifest=JSON.parse(manifestBytes);
  const selected=await selectionSource(root),sourceManifestSha256=sha(manifestBytes);
  assert.equal(selected.payload.source.sha256,manifest.sources.mit.sha256);
  const before=await fingerprintChineseQueryEngine({root,sourceManifestSha256,selectionSources:selected.selectionSources});
  assert.equal(before.markerValue,before.engineBinding,'Replay requires the frozen current engine marker');
  const module=await import(pathToFileURL(path.join(root,'vocab/js/expanded-dictionary.js')).href+'?queryCacheReplay='+before.engineBinding);
  assert.equal(typeof module.searchExpandedDictionary,'function');assert.equal(typeof module.searchRelatedChineseDictionary,'function');
  const transport=await boundedLocalQueryTransport(root),packets=new Map(),proofHash=createHash('sha256');
  let completed=0;
  for(const query of inputs){
    const packet=await collectCompleteChineseQuery(query,{search:module.searchExpandedDictionary,fetchImpl:transport.fetchImpl});
    const related=await collectCompleteChineseQuery(query,{search:module.searchRelatedChineseDictionary,fetchImpl:transport.fetchImpl});
    assert.deepEqual(related,{query:packet.query,metadata:{...packet.metadata,total:packet.results.filter(row=>row.matchType==='related').length},results:packet.results.filter(row=>row.matchType==='related')},'Original related API disagrees: '+query);
    // This digest is generated only AFTER actual ordinary and related responses
    // passed complete pagination and equality. It does not hash stdout or a
    // caller's declared expected projection in lieu of executing that API.
    proofHash.update(stable({input:query,ordinary:packet,related})+'\n');
    const previous=packets.get(packet.query);if(previous)assert.deepEqual(previous,packet);else packets.set(packet.query,clone(packet));
    if(++completed%250===0)onProgress({completed,inputs:inputs.length,queries:packets.size});
  }
  const after=await fingerprintChineseQueryEngine({root,sourceManifestSha256,selectionSources:selected.selectionSources});
  assert.deepEqual(after,before,'Engine changed during actual source replay');assert((await readFile(manifestFile)).equals(manifestBytes));
  assert.equal(sha(await readFile(path.join(root,'vocab/data/ecdict-core.json'))),selected.selectionSources[0].sha256);
  const context={dictionaryVersion:manifest.version,sourceManifestSha256,engineBinding:before.engineBinding,selectionSources:selected.selectionSources};
  const sourceCompiled=compileChineseQueryBundles({...context,packets:[...packets.values()]});
  const authorization={kind:'complete-source-and-related-replay',currentSourceCompileBuildVersion:sourceCompiled.release.buildVersion,
    currentSourceCompileEngineBinding:before.engineBinding,currentSourceCompileReleaseSha256:sha(renderChineseQueryCacheRelease(sourceCompiled.release)),
    fullSourceAndRelatedCheckLogSha256:proofHash.digest('hex')};
  // The v1 namespace/release is compilation evidence only. Do not retain or
  // publish its otherwise unused complete gzip generation for schema2.
  const token=Object.freeze({});proofs.set(token,{context,packets,sourceCompiled:{release:sourceCompiled.release,excluded:sourceCompiled.excluded},authorization});return token;
}

/** Only whole old bundles whose EVERY sibling equals the newly replayed packet
 * may survive. Changed siblings force all unchanged neighbours into the delta. */
export function compileChineseQueryReuse({proof,origin}={}){
  const verified=proofs.get(proof),legacy=origins.get(origin);
  assert(verified&&legacy,'Actual source replay and reviewed legacy provenance are required');
  return compileWholeBundleReuse(verified,{origins:[legacy.origin],bundles:legacy.bundles.map(bundle=>({...bundle,originBuildVersion:legacy.origin.buildVersion}))});
}

/** New origin capability is distinct from941's existing one. All current
 * semantic authority still comes from the original actual-source proof. */
export function compileChineseQueryReuse4497(options){
  const {proof,origin}=nextOptions(options,['proof','origin']),verified=proofs.get(proof),legacy=nextOrigins.get(origin);
  assert(verified&&legacy,'Actual source replay and reviewed4497 provenance are required');
  return compileWholeBundleReuse(verified,legacy);
}

function selectDisjointWholeBundles(bundles,members,packets){
  const reused=new Map(),groups=[];
  for(const bundle of bundles){
    if(!bundle.packets.every(packet=>members.has(packet.query)&&isDeepStrictEqual(packets.get(packet.query),packet)))continue;
    // A later old origin may overlap only part of an already selected bundle.
    // Taking only its unclaimed siblings would violate actual reader checks.
    if(bundle.packets.some(packet=>reused.has(packet.query)))continue;
    groups.push(bundle);for(const packet of bundle.packets){assert(!reused.has(packet.query));reused.set(packet.query,bundle);}
  }
  return {groups,reused};
}

function compileWholeBundleReuse(verified,legacy){
  const {context,packets,sourceCompiled,authorization}=verified,members=new Set(sourceCompiled.release.members);
  const {groups,reused}=selectDisjointWholeBundles(legacy.bundles,members,packets);
  const delta=compileChineseQueryBundles({...context,packets:[...packets.values()].filter(packet=>members.has(packet.query)&&!reused.has(packet.query))});
  assert.equal(delta.excluded.length,0,'Repacking a source-admitted singleton must not lose coverage');
  const catalogue=[];
  for(const group of groups)for(const packet of group.packets)catalogue.push({query:packet.query,origin:group.originBuildVersion,sha256:group.desc.sha256,
    bytes:group.desc.bytes,uncompressedBytes:group.desc.uncompressedBytes,total:packet.results.length,packetSha256:chineseQueryPacketDigest(packet)});
  const deltaBundles=new Map();
  for(const [file,bytes]of delta.files){
    const payload=JSON.parse(gunzipSync(bytes));if(!payload.packets)continue;
    const sha256=sha(bytes),uncompressedBytes=gunzipSync(bytes).length;
    deltaBundles.set(sha256,bytes);
    for(const packet of payload.packets)catalogue.push({query:packet.query,origin:'current',sha256,bytes:bytes.length,uncompressedBytes,total:packet.results.length,packetSha256:chineseQueryPacketDigest(packet)});
  }
  catalogue.sort((a,b)=>compare(a.query,b.query));assert.deepEqual(catalogue.map(row=>row.query),sourceCompiled.release.members);
  const legacyOrigins=clone(legacy.origins);
  const buildVersion=objectSHA({schemaVersion:2,...context,legacyOrigins,authorization,catalogue});
  const files=new Map(),entries=Array.from({length:64},()=>[]);
  for(const [sha256,bytes]of deltaBundles)files.set(buildVersion+'/'+sha256+'.bin',bytes);
  for(const row of catalogue){const {origin:namespace,...desc}=row;entries[chineseQueryCacheBucket(row.query)].push({...desc,file:(namespace==='current'?buildVersion:namespace)+'/'+desc.sha256+'.bin'});}
  const buckets=entries.map((items,bucket)=>{
    const compressed=deterministicQueryGzip({schemaVersion:2,dictionaryVersion:context.dictionaryVersion,engineBinding:context.engineBinding,bucket,entries:items});
    assert(compressed.bytes.length<=1024*1024&&compressed.uncompressedBytes<=8*1024*1024);
    const file=buildVersion+'/'+compressed.sha256+'.bin';files.set(file,compressed.bytes);
    return {bucket,file,sha256:compressed.sha256,bytes:compressed.bytes.length,uncompressedBytes:compressed.uncompressedBytes};
  });
  // Never expose the private replay context/proof through a mutable build DTO.
  const release=clone({schemaVersion:2,...context,buildVersion,members:sourceCompiled.release.members,buckets,legacyOrigins,authorization});
  return {release,files,excluded:clone(sourceCompiled.excluded),bundles:groups.length+deltaBundles.size,
    reuse:{legacyBundles:groups.length,legacyQueries:reused.size,deltaBundles:deltaBundles.size,deltaQueries:delta.release.members.length}};
}

/** Diagnostic only: no schema3 descriptor, source hash or index authority is
 * issued. A future reviewed implementation must also preserve this exact old
 * file partition if it wants to retain the old compressed bucket bytes. */
export function inspectReviewedChineseQuery4497Buckets(options){
  const {proof,origin}=nextOptions(options,['proof','origin']),verified=proofs.get(proof),legacy=nextOrigins.get(origin);
  assert(verified&&legacy,'Actual source replay and reviewed4497 provenance are required');
  const {packets,sourceCompiled,authorization}=verified,members=sourceCompiled.release.members;
  const buckets=legacy.indexes.map(index=>{
    const currentMembers=members.filter(query=>chineseQueryCacheBucket(query)===index.bucket),oldMembers=index.entries.map(entry=>entry.query);
    const membershipEqual=isDeepStrictEqual(currentMembers,oldMembers);
    const completePacketsEqual=membershipEqual&&oldMembers.every(query=>isDeepStrictEqual(packets.get(query),legacy.packets.get(query)));
    // The descriptor's origin/file/size/hash fields remain the authenticated old
    // catalogue, never guessed from a current ordinal or copied current label.
    const catalogueEqual=completePacketsEqual&&isDeepStrictEqual(index.entries,index.entries.map(entry=>({...entry,
      total:packets.get(entry.query).results.length,packetSha256:chineseQueryPacketDigest(packets.get(entry.query))})));
    return {bucket:index.bucket,oldIndex:clone(index.desc),oldMembers:oldMembers.length,currentMembers:currentMembers.length,
      membershipEqual,completePacketsEqual,catalogueEqual,eligibleForPotentialWholeIndexReuse:catalogueEqual,
      reason:!membershipEqual?'current-membership-differs':!completePacketsEqual?'complete-source-packet-differs':!catalogueEqual?'catalogue-differs':'complete-old-bucket-candidate-only'};
  });
  return {schemaVersion:1,kind:'diagnostic-only-whole4497-bucket-candidates',engineBinding:verified.context.engineBinding,
    currentSourceProof:clone(authorization),admittedQueries:members.length,eligibleBuckets:buckets.filter(bucket=>bucket.eligibleForPotentialWholeIndexReuse).length,
    canAuthorizeRuntimeIndexReuse:false,canWriteRelease:false,schema3ReviewedOrImplemented:false,buckets};
}

function currentLogicalCatalogue(verified,bucket){
  const {context,packets,sourceCompiled}=verified;
  const entries=sourceCompiled.release.members.filter(query=>chineseQueryCacheBucket(query)===bucket).map(query=>{
    const packet=packets.get(query);assert(packet&&packet.query===query&&packet.metadata.total===packet.results.length);
    return [query,packet.metadata.total,chineseQueryPacketDigest(packet)];
  });
  const value={kind:'complete-current-bucket-v1',dictionaryVersion:context.dictionaryVersion,sourceManifestSha256:context.sourceManifestSha256,
    engineBinding:context.engineBinding,selectionSources:context.selectionSources,bucket,entries};
  return {entries,sha256:sha(stable(value))};
}

/** Explicit schema3 is a separate output contract. Its current logical grant
 * comes only from fresh private actual-source proof, while retained wire2
 * indexes and wire1 packets keep their authenticated historical headers. */
export function compileChineseQueryBucketReuse4497(options){
  const {proof,origin}=nextOptions(options,['proof','origin']),verified=proofs.get(proof),legacy=nextOrigins.get(origin);
  assert(verified&&legacy,'Actual source replay and reviewed4497 provenance are required');
  const {context,packets,sourceCompiled,authorization}=verified,members=new Set(sourceCompiled.release.members);
  const logical=Array.from({length:64},(_,bucket)=>currentLogicalCatalogue(verified,bucket));
  const byFile=new Map(legacy.bundles.map(bundle=>[bundle.desc.file,bundle]));
  const oldIndexes=new Map(),lockedFiles=new Set(),lockedGroups=[],lockedQueries=new Map();
  for(const index of legacy.indexes){
    const current=logical[index.bucket],oldRows=index.entries.map(entry=>[entry.query,entry.total,entry.packetSha256]);
    // Physical file names are not compared with a hypothetical new partition.
    // Every logical row and complete packet must still equal fresh source.
    if(!isDeepStrictEqual(current.entries,oldRows)||!index.entries.every(entry=>isDeepStrictEqual(packets.get(entry.query),legacy.packets.get(entry.query))))continue;
    oldIndexes.set(index.bucket,index);
    for(const entry of index.entries){
      if(lockedFiles.has(entry.file))continue;
      const group=byFile.get(entry.file);assert(group&&group.bucket===index.bucket);
      assert(group.packets.every(packet=>members.has(packet.query)&&isDeepStrictEqual(packet,packets.get(packet.query))));
      lockedFiles.add(entry.file);lockedGroups.push(group);
      for(const packet of group.packets){assert(!lockedQueries.has(packet.query));lockedQueries.set(packet.query,group);}
    }
  }
  // An authenticated bundle belongs to exactly one bucket. Locking an old
  // bucket therefore cannot be undone by candidate choice in changed buckets.
  const changedCandidates=legacy.bundles.filter(bundle=>!oldIndexes.has(bundle.bucket));
  const changed=selectDisjointWholeBundles(changedCandidates,members,packets),groups=[...lockedGroups,...changed.groups],reused=new Map(lockedQueries);
  for(const [query,group]of changed.reused){assert(!reused.has(query));reused.set(query,group);}
  const remaining=sourceCompiled.release.members.filter(query=>!reused.has(query)).map(query=>packets.get(query));
  const delta=compileChineseQueryBundles({...context,packets:remaining});assert.equal(delta.excluded.length,0,'Repacking current admitted packets cannot lose coverage');
  const catalogue=[];
  for(const group of groups)for(const packet of group.packets)catalogue.push({query:packet.query,origin:group.originBuildVersion,sha256:group.desc.sha256,
    bytes:group.desc.bytes,uncompressedBytes:group.desc.uncompressedBytes,total:packet.metadata.total,packetSha256:chineseQueryPacketDigest(packet)});
  const deltaBundles=new Map();
  for(const bytes of delta.files.values()){
    const decoded=gunzipSync(bytes),payload=JSON.parse(decoded);if(!payload.packets)continue;
    assert.equal(payload.schemaVersion,1);assert.equal(payload.dictionaryVersion,context.dictionaryVersion);assert.equal(payload.engineBinding,context.engineBinding);
    const hash=sha(bytes);deltaBundles.set(hash,bytes);
    for(const packet of payload.packets)catalogue.push({query:packet.query,origin:'current',sha256:hash,bytes:bytes.length,uncompressedBytes:decoded.length,
      total:packet.metadata.total,packetSha256:chineseQueryPacketDigest(packet)});
  }
  catalogue.sort((a,b)=>compare(a.query,b.query));assert.deepEqual(catalogue.map(row=>row.query),sourceCompiled.release.members);
  const indexPlan=Array.from({length:64},(_,bucket)=>{
    const old=oldIndexes.get(bucket);return old?{...clone(old.desc),indexOrigin:NEXT_ORIGIN,packetCatalogueSha256:logical[bucket].sha256}
      :{bucket,indexOrigin:'current',packetCatalogueSha256:logical[bucket].sha256};
  });
  const legacyOrigins=clone(legacy.origins),buildVersion=objectSHA({schemaVersion:3,...context,legacyOrigins,authorization,catalogue,indexPlan});
  const files=new Map(),entries=Array.from({length:64},()=>[]);
  for(const [hash,bytes]of deltaBundles)files.set(buildVersion+'/'+hash+'.bin',bytes);
  for(const row of catalogue){const {origin:namespace,...entry}=row;entries[chineseQueryCacheBucket(row.query)].push({...entry,file:(namespace==='current'?buildVersion:namespace)+'/'+entry.sha256+'.bin'});}
  const buckets=entries.map((items,bucket)=>{
    assert.deepEqual(items.map(entry=>[entry.query,entry.total,entry.packetSha256]),logical[bucket].entries);
    const old=oldIndexes.get(bucket);
    if(old){assert.deepEqual(items,old.entries,'Locked old bucket retains its complete authenticated physical catalogue');return clone(indexPlan[bucket]);}
    const compressed=deterministicQueryGzip({schemaVersion:2,dictionaryVersion:context.dictionaryVersion,engineBinding:context.engineBinding,bucket,entries:items});
    assert(compressed.bytes.length<=1024*1024&&compressed.uncompressedBytes<=8*1024*1024);
    const file=buildVersion+'/'+compressed.sha256+'.bin';files.set(file,compressed.bytes);
    return {bucket,file,sha256:compressed.sha256,bytes:compressed.bytes.length,uncompressedBytes:compressed.uncompressedBytes,
      indexOrigin:'current',packetCatalogueSha256:logical[bucket].sha256};
  });
  const release=clone({schemaVersion:3,...context,buildVersion,members:sourceCompiled.release.members,buckets,legacyOrigins,authorization});
  return {release,files,excluded:clone(sourceCompiled.excluded),bundles:groups.length+deltaBundles.size,
    reuse:{legacyBundles:groups.length,legacyQueries:reused.size,deltaBundles:deltaBundles.size,deltaQueries:delta.release.members.length,
      reusedIndexBuckets:oldIndexes.size,freshIndexBuckets:64-oldIndexes.size}};
}
