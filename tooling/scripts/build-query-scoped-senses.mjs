/** Six exact Chinese query selections. Never registers a global head replacement. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {gunzipSync} from 'node:zlib';
import {validateReviewedSensePack,reviewedSensePackHash} from './build-reviewed-dictionary-senses.mjs';
import {canonicalDisplayContexts,canonicalSnapshot} from '../../vocab/js/canonical-example-repair-source.js';
import {createAdditiveExamplesLoader} from '../../vocab/js/dictionary-examples-additive.js';
import {dictionaryExamplesRelease as release} from '../../vocab/js/dictionary-examples-release-v4.js';
import {applyExampleCorrections} from '../../vocab/js/dictionary-example-corrections.js';
import {parseDictionaryExamplesManifest,parseDictionaryExamplesShard} from '../../vocab/js/dictionary-examples.js';
import {parseAdditiveCatalogue,parseAdditiveDelta} from '../../vocab/js/dictionary-examples-additive-codec.js';
import {createSearchContentExampleCheck} from './search-content-admission.mjs';

const ROOT=path.resolve(import.meta.dirname,'../..');
const SOURCE='tooling/dictionary/query-scoped-senses';
const OUTPUT='vocab/js/query-scoped-senses-data.js';
const sha=value=>createHash('sha256').update(typeof value==='string'||Buffer.isBuffer(value)?value:JSON.stringify(value)).digest('hex');
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const freeze=value=>{if(value&&typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value);}return value;};
const fail=message=>{throw Error('Invalid query-scoped source approval: '+message);};

// These independent report/draft bytes, rather than a caller's fresh digest,
// delimit the linguistic approval. Changing scope requires a new reviewed
// source cohort and explicit compiler-policy review. This policy itself is
// awaiting root code/schema review; the copied report approves language only.
export const QUERY_SCOPED_DOCUMENT_PINS=freeze({
  'positive-senses-draft.json':{bytes:17562,sha256:'625a81fca9c0950b31f841382343be6fcfd0cff16fb9a5c802a053e9658de515'},
  'independent-language-review.json':{bytes:15635,sha256:'52dd1aed876185ada1748d59cd6d3e3c1c20be270cb306b88f97c4922d291b77'},
  'independent-language-evidence-check.json':{bytes:7233,sha256:'4070ec5d1b7fbff9742c18426eda6052ad9e74f43d341f0b39463e96e72f0b2f'},
  'current-six-source-and-contexts.json':{bytes:50677,sha256:'805c2c7cb54995493713461545ce05f98066afd8e152f3f3d37f7c5ab4a2e490'},
  'primary-reference-ledger.json':{bytes:5943,sha256:'18ff6044681d0087b6a05bda28203f4aeb5c979fd96ad774899e9a4ea8c0928a'},
  'admission-risks.json':{bytes:4596,sha256:'72768484920e0da41ec1c37396b8b4bb002543d6bef36d8f32bb9a0113876f30'},
  'all-example-collision-audit.json':{bytes:6811,sha256:'a58a13247aa187dedbaa577da092bb6e6673b11c037676d90bda013478a69526'},
  'all-example-input-pins.json':{bytes:106593,sha256:'a4cd2b7b686b9903aa28931cbef463e9d99edee3eaa539f029aebe64eecbc1b6'},
});
const IDS=freeze([
  ['leftover',903578,'leftover-food'],['tighten',489080,'tighten-fastening'],
  ['get lost',9533579,'get-lost-navigation'],['stand in for',10317029,'stand-in-for-work'],
  ['break even',10866148,'break-even-financial'],['coach',132049,'coach-bus'],
]);
function ownObject(value,keys){
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.getPrototypeOf(value)!==Object.prototype)return false;
  const descriptors=Object.getOwnPropertyDescriptors(value),actual=Reflect.ownKeys(value);
  return actual.length===keys.length&&actual.every(key=>typeof key==='string'&&keys.includes(key)
    &&descriptors[key]?.enumerable&&Object.hasOwn(descriptors[key],'value'));
}

const typedArrayLength=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype),'length').get;
function strictBufferSnapshot(value){
  // Read the native internal length, never supplied.length/valueOf/constructor
  // or an iterator. Real fs Buffers have only integer-indexed own byte data.
  let length;
  try{length=Reflect.apply(typedArrayLength,value,[]);}catch{return null;}
  if(!Buffer.isBuffer(value)||Object.getPrototypeOf(value)!==Buffer.prototype)return null;
  const keys=Reflect.ownKeys(value);
  if(keys.length!==length)return null;
  const bytes=Buffer.allocUnsafe(length);
  for(let index=0;index<length;index++){
    if(keys[index]!==String(index))return null;
    const descriptor=Object.getOwnPropertyDescriptor(value,keys[index]);
    if(!descriptor?.enumerable||!Object.hasOwn(descriptor,'value')
      ||!Number.isInteger(descriptor.value)||descriptor.value<0||descriptor.value>255)return null;
    bytes[index]=descriptor.value;
  }
  return bytes;
}

/** A public validator may inspect approved bytes, but cannot supply new authority
 * by hashing a different draft/review. No caller path or canonical map enters. */
export function validateQueryScopedDocuments(files){
  const names=Object.keys(QUERY_SCOPED_DOCUMENT_PINS);
  if(!ownObject(files,names))fail('document object shape');
  const docs={};
  for(const name of names){
    const supplied=files[name],pin=QUERY_SCOPED_DOCUMENT_PINS[name];
    const bytes=strictBufferSnapshot(supplied);
    if(!bytes)fail('exact independently pinned document '+name);
    if(bytes.length!==pin.bytes||sha(bytes)!==pin.sha256)fail('exact independently pinned document '+name);
    docs[name]=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  }
  const draft=docs['positive-senses-draft.json'],language=docs['independent-language-review.json'];
  const captured=docs['current-six-source-and-contexts.json'],audit=docs['all-example-collision-audit.json'];
  assert.equal(language.independentOfAuthor,true);assert.notEqual(language.reviewer,draft.author);assert.equal(language.sourceAuthor,draft.author);
  assert.equal(language.sourceDraft.sha256,QUERY_SCOPED_DOCUMENT_PINS['positive-senses-draft.json'].sha256);
  assert.equal(language.sourceDraft.objectSha256,sha(draft));
  assert.deepEqual(language.approvedTerms,IDS.map(row=>row[0]));assert.deepEqual(language.blockingLanguageIssues,[]);
  assert.deepEqual(draft.entries.map(row=>[row.term,row.canonicalId]),IDS.map(row=>row.slice(0,2)));
  assert.deepEqual(captured.rows.map(row=>[row.term,row.canonicalId]),IDS.map(row=>row.slice(0,2)));
  assert.equal(language.compilerPolicyApproval,false);assert.equal(language.runtimeAdmissionApproval,false);
  for(const row of draft.entries){
    const approved=language.approvedPositiveRows.find(item=>item.term===row.term);
    assert(approved);assert.equal(approved.canonicalId,row.canonicalId);assert.equal(approved.canonicalSourceSha256,row.canonicalSourceSha256);
    assert.equal(approved.positiveRowSha256,sha(row.proposedPositiveRow));assert.equal(approved.partOfSpeech,row.proposedPositiveRow.partOfSpeech);
    assert.deepEqual(approved.chineseAliases,row.proposedPositiveRow.chineseAliases);
    assert.equal(approved.englishExampleSha256,sha(row.proposedPositiveRow.en));assert.equal(approved.chineseExampleSha256,sha(row.proposedPositiveRow.zh));
    assert.equal(row.proposedPositiveRow.exampleReviewer,null);assert.deepEqual(row.proposedPositiveRow.englishForms,[]);
  }
  assert.equal(audit.draft.sha256,language.sourceDraft.sha256);assert.equal(audit.completeImmutableHeads,102609);
  assert.equal(audit.completeImmutablePairs,103998);assert.equal(audit.collisions,0);assert.equal(audit.negativeControlsPassed,4);
  assert.deepEqual(audit.negativeControls.map(row=>[row.kind,row.language,row.rejected]),[
    ['actual-base-shard','en',true],['actual-base-shard','zh',true],['actual-compressed-delta','en',true],['actual-compressed-delta','zh',true],
  ]);
  assert.equal(audit.inputPins.sha256,QUERY_SCOPED_DOCUMENT_PINS['all-example-input-pins.json'].sha256);
  return freeze(docs);
}

/** Full captured contexts must derive from every unchanged raw tuple. Empty
 * legacy POS is retained as raw evidence, never upgraded to the new POS. */
export function validateQueryScopedCapturedContexts(record,input,original,manifest){
  record=canonicalSnapshot(record);const captured=canonicalSnapshot(input);original=canonicalSnapshot(original);manifest=canonicalSnapshot(manifest);
  assert.equal(captured.term,record.term);assert.equal(captured.canonicalId,record.id);
  assert.deepEqual(captured.record,record);assert.equal(captured.canonicalSourceSha256,sha(record));
  const tuples=[record,...record.variants||[]].map(tuple=>({partOfSpeech:tuple.partOfSpeech,meaning:tuple.meaning,source:tuple.source}));
  assert.equal(captured.sourceTuples.length,tuples.length);
  for(const[index,tuple]of tuples.entries()){
    const supplied=captured.sourceTuples[index],descriptor=manifest.sources[tuple.source];
    assert.deepEqual(supplied.tuple,tuple);assert.equal(supplied.index,index);assert.equal(supplied.role,index===0?'primary':'variant');
    assert.equal(supplied.tupleSha256,sha(tuple));assert.deepEqual(supplied.sourceDescriptor,descriptor);assert.equal(supplied.sourceDescriptorSha256,sha(descriptor));
  }
  const derived=tuples.flatMap((tuple,index)=>canonicalDisplayContexts({...tuple,term:record.term}).map(context=>({tupleIndex:index,context})));
  assert.equal(captured.contexts.length,derived.length);assert.deepEqual(captured.defaultExample,original);assert.equal(captured.defaultExampleSha256,sha(original));
  for(const[index,expected]of derived.entries()){
    const before=captured.contexts[index];assert.equal(before.tupleIndex,expected.tupleIndex);assert.deepEqual(before.context,expected.context);
    assert.equal(before.contextSha256,sha(expected.context));assert.deepEqual(before.expectedExample,original);assert.equal(before.expectedExampleSha256,sha(original));
    assert.equal(before.emptyLegacyPOS,expected.context.partOfSpeech==='');assert.equal(before.privateFieldsUnchanged,true);
  }
  return {tuples:tuples.length,occurrences:derived.length,unique:new Set(derived.map(row=>JSON.stringify(row.context))).size,
    empty:derived.filter(row=>row.context.partOfSpeech==='').length};
}

async function rootedBytes(root,file){
  assert.equal(typeof file,'string');assert(file&&!file.includes('\\')&&!file.includes(':'));
  const target=path.resolve(root,file),relative=path.relative(root,target);
  assert(relative&&!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep),'Source path leaves the actual checkout');
  assert.equal(await fs.realpath(target),target,'Source paths must not be symlink facades');
  return fs.readFile(target);
}
async function ownRoot(options){
  if(options===undefined)return ROOT;
  if(!ownObject(options,Object.hasOwn(options,'root')?['root']:[]))fail('builder options');
  if(Object.hasOwn(options,'root')&&typeof options.root!=='string')fail('root must be a literal path');
  const candidate=path.resolve(options.root??ROOT);
  if(candidate!==ROOT||await fs.realpath(candidate)!==await fs.realpath(ROOT))fail('only the builder own checkout may supply authority');
  return candidate;
}

export function renderQueryScopedSenseModule(rows){
  return '// Generated query-scoped original senses only; English defaults and immutable old contexts remain unchanged.\n'
    +'const freeze=value=>{if(value&&typeof value==="object"){Object.values(value).forEach(freeze);Object.freeze(value);}return value;};\n'
    +'export const QUERY_SCOPED_SENSE_BINDINGS=freeze('+JSON.stringify(rows,null,2)+');\n';
}

export async function loadQueryScopedSenseBuild(options){
  const root=await ownRoot(options),files={};
  for(const name of Object.keys(QUERY_SCOPED_DOCUMENT_PINS))files[name]=await rootedBytes(root,SOURCE+'/'+name);
  const docs=validateQueryScopedDocuments(files),draft=docs['positive-senses-draft.json'],language=docs['independent-language-review.json'];
  const captured=docs['current-six-source-and-contexts.json'],expectedAudit=docs['all-example-collision-audit.json'];
  const inputPins=docs['all-example-input-pins.json'];assert.equal(inputPins.files.length,435);
  for(const pin of inputPins.files){const bytes=await rootedBytes(root,pin.file);assert.equal(bytes.length,pin.bytes,pin.file);assert.equal(sha(bytes),pin.sha256,pin.file);}
  const manifestBytes=await rootedBytes(root,'vocab/data/expanded-dictionary/manifest.json'),manifest=JSON.parse(manifestBytes);
  assert.equal(sha(manifestBytes),captured.sourceManifest.sha256);assert.equal(manifest.version,captured.sourceManifest.version);
  assert.deepEqual(captured.sourcePins,release.source);assert.equal(sha(manifestBytes),release.source.manifestSha256);
  const records=new Map(),locations=new Map();
  for(const target of draft.entries){
    const descriptor=manifest.english.shards[target.canonicalId%128],raw=await rootedBytes(root,'vocab/data/expanded-dictionary/'+descriptor.file);
    assert.equal(raw.length,descriptor.bytes);assert.equal(sha(raw),descriptor.sha256);
    const shard=JSON.parse(raw);assert.equal(shard.bucket,descriptor.bucket);assert.equal(shard.kind,'en');assert.equal(shard.schemaVersion,2);
    const found=shard.records.filter(row=>row.term===target.term&&row.id===target.canonicalId);assert.equal(found.length,1);
    const references=shard.keys.filter(row=>row[0]===target.term);assert.equal(references.length,1);assert.deepEqual(references[0][1],[{id:target.canonicalId,kind:'canonical'}]);
    assert.equal(sha(found[0]),target.canonicalSourceSha256);records.set(target.term,found[0]);locations.set(target.term,descriptor);
  }
  // This is a mechanically constrained view of the pinned linguistic approval,
  // not a claim that its reviewer approved this compiler's schema or behavior.
  const pack={schemaVersion:1,author:draft.author,exampleSource:'原创学习例句',entries:draft.entries.map(item=>({...item.proposedPositiveRow,canonicalId:item.canonicalId,canonicalSourceSha256:item.canonicalSourceSha256}))};
  const view={schemaVersion:1,sourceSha256:reviewedSensePackHash(pack),reviewer:language.reviewer,independentOfAuthor:true,approvedTerms:language.approvedTerms,issues:[]};
  const selected=validateReviewedSensePack(pack,view,records);assert.equal(selected.length,6);
  const imported=file=>import(pathToFileURL(path.join(root,'vocab/js',file)).href);
  const {EVERYDAY_LOOKUP_ENTRIES}=await imported('everyday-lookup-data.js');assert.equal(EVERYDAY_LOOKUP_ENTRIES.length,1292);
  const checker=createSearchContentExampleCheck(selected);checker.visit(EVERYDAY_LOOKUP_ENTRIES);
  for(const name of ['chinese-related-common.js','dictionary-example-corrections-data.js','canonical-example-components-data.js','canonical-example-repairs-data.js','selected-common-sense-data.js','selected-legacy-examples-data.js'])checker.visit(await imported(name));
  const bytesFor=async descriptor=>{const bytes=await rootedBytes(root,'vocab/data/dictionary-examples/'+descriptor.file);assert.equal(bytes.length,descriptor.bytes);assert.equal(sha(bytes),descriptor.sha256);return bytes;};
  const base=parseDictionaryExamplesManifest(JSON.parse(await bytesFor(release.base)));assert.equal(base.shards.length,256);assert.equal(base.version,release.base.version);
  let baseHeads=0,basePairs=0,deltaHeads=0,deltaPairs=0;
  for(const descriptor of base.shards)for(const entry of parseDictionaryExamplesShard(JSON.parse(await bytesFor(descriptor)),base,descriptor).values()){
    checker.visit(entry);baseHeads++;basePairs+=entry.senses.reduce((sum,sense)=>sum+sense.examples.length,0);
  }
  assert.equal(baseHeads,release.base.counts.heads);assert.equal(basePairs,release.base.counts.examples);
  const compressed=async descriptor=>{const raw=await bytesFor(descriptor),bytes=gunzipSync(raw,{maxOutputLength:descriptor.decodedBytes});assert.equal(bytes.length,descriptor.decodedBytes);assert.equal(sha(bytes),descriptor.decodedSha256);return JSON.parse(bytes);};
  const catalogue=await parseAdditiveCatalogue(await compressed(release.catalogue));assert.equal(catalogue.deltas.length,35);assert.deepEqual(catalogue.base,release.base);assert.deepEqual(catalogue.source,release.source);
  for(const[index,descriptor]of catalogue.deltas.entries()){
    const payload=await compressed(descriptor),parsed=parseAdditiveDelta(payload,catalogue,index);
    for(const row of payload.entries){
      assert.deepEqual(parsed.get(row.term),row);checker.visit(row.example);deltaHeads++;
      deltaPairs+=row.example.senses.reduce((sum,sense)=>sum+sense.examples.length,0);
    }
  }
  assert.equal(baseHeads+deltaHeads,102609);assert.equal(basePairs+deltaPairs,103998);assert.equal(baseHeads+deltaHeads,catalogue.counts.heads);assert.equal(basePairs+deltaPairs,catalogue.counts.examples);
  assert.equal(checker.pairs,expectedAudit.distinctPublicContextsChecked);
  const loader=createAdditiveExamplesLoader(release,{fetchImpl:async input=>{
    const url=new URL(input);assert.equal(url.protocol,'file:');const file=fileURLToPath(url),relative=path.relative(root,file);
    assert(relative.startsWith('vocab'+path.sep));return new Response(await rootedBytes(root,relative.split(path.sep).join('/')));
  }});
  let tuples=0,occurrences=0,unique=0,empty=0;
  try{for(const entry of draft.entries){
    const original=await applyExampleCorrections(entry.term,await loader.load(entry.term,{lookupQuery:entry.term}));
    const proof=captured.rows.find(row=>row.term===entry.term),counts=validateQueryScopedCapturedContexts(records.get(entry.term),proof,original,manifest);
    tuples+=counts.tuples;occurrences+=counts.occurrences;unique+=counts.unique;empty+=counts.empty;
  }}finally{loader.close();}
  assert.equal(tuples,11);assert.equal(occurrences,22);assert.equal(unique,18);assert.equal(empty,6);
  const rowKeys=['term','partOfSpeech','meaning','chineseAliases','englishForms','en','zh','references','dictionarySource','exampleSource','exampleReviewer'];
  const rows=selected.map(item=>{
    const descriptor=locations.get(item.term),record=records.get(item.term),row=Object.fromEntries(rowKeys.map(key=>[key,item[key]]));
    const id='original-query-sense:20261121:'+IDS.find(entry=>entry[0]===item.term)[2];
    return {id,term:item.term,canonicalId:record.id,canonicalSourceSha256:sha(record),canonicalManifestVersion:manifest.version,canonicalManifestSha256:sha(manifestBytes),
      canonicalShard:{bucket:descriptor.bucket,file:descriptor.file,sha256:descriptor.sha256,bytes:descriptor.bytes},canonicalRecordJSON:JSON.stringify(record),
      canonicalSourceDescriptorJSON:JSON.stringify(manifest.sources[record.source]),row,rowSha256:sha(row),exampleProof:{id,partOfSpeech:row.partOfSpeech,meaningZh:row.meaning,examples:[{en:row.en,zh:row.zh}]}};
  });
  const aliases=rows.flatMap(binding=>binding.row.chineseAliases);assert.equal(aliases.length,13);assert.equal(new Set(aliases).size,13);
  const report={heads:6,aliases:13,newCanonicalIds:0,newEnglishForms:0,packagedRows:1292,immutableHeads:baseHeads+deltaHeads,immutablePairs:basePairs+deltaPairs,baseShards:256,compressedDeltas:35,
    sourceFilesPinned:435,distinctPublicContexts:checker.pairs,canonicalSourceTuples:tuples,sourceContextOccurrences:occurrences,uniqueSavedContexts:unique,emptyLegacyPOSContexts:empty,
    projectionReviewStatus:'ROOT_INDEPENDENT_COMPILER_SCHEMA_REVIEW_PENDING',runtimeRetentionStatus:'Future wrapper behavior is separately verified by runtime tests; compiler only derives exact old contexts and compares immutable original DTOs.'};
  return freeze({rows,source:renderQueryScopedSenseModule(rows),report});
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const args=process.argv.slice(2);assert(args.length<=1&&args.every(arg=>arg==='--check'),'Use --check or no arguments');
  const result=await loadQueryScopedSenseBuild(),file=path.join(ROOT,OUTPUT);
  if(args.includes('--check'))assert.equal(await fs.readFile(file,'utf8'),result.source,'Stale query-scoped original sense data');else await fs.writeFile(file,result.source);
  console.log(JSON.stringify({...result.report,checked:args.includes('--check'),engineMarkerWritten:false,queryCacheArtifactsWritten:false,uiHeadersWritten:false,globalRegistryWritten:false}));
}
