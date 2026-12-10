import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {QUERY_SCOPED_DOCUMENT_PINS,validateQueryScopedDocuments,validateQueryScopedCapturedContexts,
  loadQueryScopedSenseBuild,renderQueryScopedSenseModule} from '../scripts/build-query-scoped-senses.mjs';
import {QUERY_SCOPED_SENSE_BINDINGS} from '../../vocab/js/query-scoped-senses-data.js';
import {EVERYDAY_LOOKUP_ENTRIES} from '../../vocab/js/everyday-lookup-data.js';
import {REVIEWED_SENSE_ENTRIES} from '../../vocab/js/reviewed-senses-data.js';

const source=new URL('../dictionary/query-scoped-senses/',import.meta.url);
const hash=value=>createHash('sha256').update(typeof value==='string'||Buffer.isBuffer(value)?value:JSON.stringify(value)).digest('hex');
const bytes={};for(const name of Object.keys(QUERY_SCOPED_DOCUMENT_PINS))bytes[name]=await fs.readFile(new URL(name,source));
const docs=validateQueryScopedDocuments(bytes),draft=docs['positive-senses-draft.json'];
const context=docs['current-six-source-and-contexts.json'];
const manifest=JSON.parse(await fs.readFile(new URL('../../vocab/data/expanded-dictionary/manifest.json',import.meta.url),'utf8'));
const clone=()=>Object.fromEntries(Object.entries(bytes).map(([name,value])=>[name,Buffer.from(value)]));
const read=(files,name)=>JSON.parse(files[name]);
const put=(files,name,value)=>{files[name]=Buffer.from(JSON.stringify(value,null,2)+'\n');};
// Model an attacker who consistently recomputes all document-declared hashes.
// Those hashes are checked for consistency, but cannot replace fixed reviewed
// evidence bytes. This deliberately does not mutate any source file on disk.
function freshCallerClaims(files){
  const proposed=read(files,'positive-senses-draft.json'),language=read(files,'independent-language-review.json');
  language.sourceDraft.sha256=hash(files['positive-senses-draft.json']);language.sourceDraft.bytes=files['positive-senses-draft.json'].length;
  language.sourceDraft.objectSha256=hash(proposed);
  for(const row of proposed.entries){const approved=language.approvedPositiveRows.find(item=>item.term===row.term);
    approved.positiveRowSha256=hash(row.proposedPositiveRow);approved.partOfSpeech=row.proposedPositiveRow.partOfSpeech;
    approved.chineseAliases=structuredClone(row.proposedPositiveRow.chineseAliases);approved.canonicalSourceSha256=row.canonicalSourceSha256;
    approved.englishExampleSha256=hash(row.proposedPositiveRow.en);approved.chineseExampleSha256=hash(row.proposedPositiveRow.zh);
  }
  put(files,'independent-language-review.json',language);
  const audit=read(files,'all-example-collision-audit.json');audit.draft.sha256=hash(files['positive-senses-draft.json']);audit.draft.bytes=files['positive-senses-draft.json'].length;
  put(files,'all-example-collision-audit.json',audit);
  assert.equal(read(files,'independent-language-review.json').sourceDraft.sha256,hash(files['positive-senses-draft.json']));
}

test('six new senses are separate from both global head registries and preserve old canonical identities',async()=>{
  assert.deepEqual(QUERY_SCOPED_SENSE_BINDINGS.map(row=>[row.term,row.canonicalId]),[
    ['leftover',903578],['tighten',489080],['get lost',9533579],['stand in for',10317029],['break even',10866148],['coach',132049],
  ]);
  assert.equal(EVERYDAY_LOOKUP_ENTRIES.length,1292);assert.equal(REVIEWED_SENSE_ENTRIES.length,215);
  for(const row of QUERY_SCOPED_SENSE_BINDINGS){
    assert(!EVERYDAY_LOOKUP_ENTRIES.some(entry=>entry.term===row.term));assert(!REVIEWED_SENSE_ENTRIES.some(entry=>entry.term===row.term));
    assert.equal(row.id,row.exampleProof.id);assert.match(row.id,/^original-query-sense:20261121:/u);
    assert.deepEqual(row.row.englishForms,[]);assert.equal(row.row.dictionarySource,'卓式词典·义项补充');assert.equal(row.row.exampleSource,'原创学习例句');
    assert.equal(row.row.exampleReviewer,docs['independent-language-review.json'].reviewer);assert.equal(row.rowSha256,hash(row.row));
    assert.equal(row.exampleProof.partOfSpeech,row.row.partOfSpeech);assert.equal(row.exampleProof.meaningZh,row.row.meaning);
    assert.deepEqual(row.exampleProof.examples,[{en:row.row.en,zh:row.row.zh}]);
    assert.equal(row.canonicalSourceSha256,hash(JSON.parse(row.canonicalRecordJSON)));
    assert.equal(row.canonicalManifestSha256,context.sourceManifest.sha256);
    assert(!Object.hasOwn(row,'reviewedCanonicalSense'));assert(!Object.hasOwn(row,'matchedSourceEvidence'));
    assert(Object.isFrozen(row));assert(Object.isFrozen(row.row.chineseAliases));
  }
  assert.equal(new Set(QUERY_SCOPED_SENSE_BINDINGS.flatMap(row=>row.row.chineseAliases)).size,13);
});

test('actual own-checkout build authenticates all frozen sources, complete example corpus and original contexts',async()=>{
  const build=await loadQueryScopedSenseBuild();assert.deepEqual(build.rows,QUERY_SCOPED_SENSE_BINDINGS);
  assert.equal(build.source,await fs.readFile(new URL('../../vocab/js/query-scoped-senses-data.js',import.meta.url),'utf8'));
  assert.deepEqual(build.report,{heads:6,aliases:13,newCanonicalIds:0,newEnglishForms:0,packagedRows:1292,
    immutableHeads:102609,immutablePairs:103998,baseShards:256,compressedDeltas:35,sourceFilesPinned:435,distinctPublicContexts:106105,
    canonicalSourceTuples:11,sourceContextOccurrences:22,uniqueSavedContexts:18,emptyLegacyPOSContexts:6,
    projectionReviewStatus:'ROOT_INDEPENDENT_COMPILER_SCHEMA_REVIEW_PENDING',
    runtimeRetentionStatus:'Future wrapper behavior is separately verified by runtime tests; compiler only derives exact old contexts and compares immutable original DTOs.'});
  assert.equal(renderQueryScopedSenseModule(build.rows),build.source);
});

for(const [name,mutate]of[
  ['wrong POS',draft=>{draft.entries[0].proposedPositiveRow.partOfSpeech='verb';}],
  ['cross-sense alias',draft=>{draft.entries[0].proposedPositiveRow.chineseAliases.push('长途汽车');}],
  ['unapproved example',draft=>{draft.entries[5].proposedPositiveRow.en='The coach explained the training plan.';}],
  ['canonical identity swap',draft=>{draft.entries[0].canonicalId=132049;draft.entries[0].canonicalSourceSha256=draft.entries[5].canonicalSourceSha256;}],
])test(`fresh caller hashes cannot approve ${name}`,()=>{
  const forged=clone(),proposed=read(forged,'positive-senses-draft.json');mutate(proposed);put(forged,'positive-senses-draft.json',proposed);freshCallerClaims(forged);
  assert.throws(()=>validateQueryScopedDocuments(forged),/exact independently pinned document/u);
});

test('rehashed altered raw source and omitted old context cannot replace independent evidence',()=>{
  for(const mutate of[
    captured=>{captured.rows[0].record.source='core';captured.rows[0].canonicalSourceSha256=hash(captured.rows[0].record);},
    captured=>{captured.rows[2].contexts.pop();},
  ]){
    const forged=clone(),captured=read(forged,'current-six-source-and-contexts.json');mutate(captured);put(forged,'current-six-source-and-contexts.json',captured);
    const language=read(forged,'independent-language-review.json'),pin=language.supportingArtifactPins.find(row=>row.file==='current-six-source-and-contexts.json');
    pin.sha256=hash(forged['current-six-source-and-contexts.json']);pin.bytes=forged['current-six-source-and-contexts.json'].length;
    put(forged,'independent-language-review.json',language);
    assert.throws(()=>validateQueryScopedDocuments(forged),/exact independently pinned document/u);
  }
});

test('the complete source-derived context set rejects independently rehashed omissions, POS upgrades and source swaps',()=>{
  for(const captured of context.rows){
    assert.doesNotThrow(()=>validateQueryScopedCapturedContexts(captured.record,captured,captured.defaultExample,manifest));
    for(const mutate of[
      row=>{row.contexts.pop();},
      row=>{row.contexts[0].context.partOfSpeech='adjective';row.contexts[0].contextSha256=hash(row.contexts[0].context);},
      row=>{row.sourceTuples[0].tuple.source='another-source';row.sourceTuples[0].tupleSha256=hash(row.sourceTuples[0].tuple);},
      row=>{row.contexts[0].expectedExample.senses[0].examples[0].zh+=' altered';row.contexts[0].expectedExampleSha256=hash(row.contexts[0].expectedExample);},
    ]){
      const forged=structuredClone(captured);mutate(forged);
      assert.throws(()=>validateQueryScopedCapturedContexts(captured.record,forged,captured.defaultExample,manifest));
    }
    for(const[index,item]of captured.contexts.entries())if(item.emptyLegacyPOS){
      const upgraded=structuredClone(captured);upgraded.contexts[index].context.partOfSpeech='verb';upgraded.contexts[index].contextSha256=hash(upgraded.contexts[index].context);
      assert.throws(()=>validateQueryScopedCapturedContexts(captured.record,upgraded,captured.defaultExample,manifest));
    }
  }
});

test('document and context accessors, prototype and toJSON facades cannot execute',()=>{
  let calls=0;
  const access=clone();Object.defineProperty(access,'positive-senses-draft.json',{enumerable:true,get(){calls++;return bytes['positive-senses-draft.json'];}});
  assert.throws(()=>validateQueryScopedDocuments(access));
  const prototype=Object.assign(Object.create({claimedReviewer:'other'}),clone());assert.throws(()=>validateQueryScopedDocuments(prototype));
  const extra={...clone(),toJSON(){calls++;return clone();}};assert.throws(()=>validateQueryScopedDocuments(extra));
  const baseline=context.rows[0],getter=structuredClone(baseline);
  Object.defineProperty(getter.contexts[0].context,'meaning',{enumerable:true,get(){calls++;return baseline.contexts[0].context.meaning;}});
  assert.throws(()=>validateQueryScopedCapturedContexts(baseline.record,getter,baseline.defaultExample,manifest));
  assert.equal(calls,0);
});

for(const property of ['valueOf','length'])test(`approved document Buffer rejects own ${property} accessor without executing it`,()=>{
  const supplied=clone(),target=supplied['positive-senses-draft.json'],length=target.length;
  let calls=0;
  Object.defineProperty(target,property,{enumerable:false,get(){calls++;return property==='length'?length:undefined;}});
  assert.throws(()=>validateQueryScopedDocuments(supplied),/exact independently pinned document/u);
  assert.equal(calls,0);
  // The same real fs.readFile Buffers remain valid; only the added facade was rejected.
  assert.doesNotThrow(()=>validateQueryScopedDocuments(bytes));
});

test('caller paths, root facades and supplied digest/maps cannot grant own-checkout authority',async()=>{
  let calls=0;
  await assert.rejects(loadQueryScopedSenseBuild({root:{toString(){calls++;return '/tmp';}}}),/root must be a literal path/u);
  await assert.rejects(loadQueryScopedSenseBuild({root:'..'}),/only the builder own checkout/u);
  await assert.rejects(loadQueryScopedSenseBuild({root:process.cwd(),canonicalRecords:new Map()}),/builder options/u);
  await assert.rejects(loadQueryScopedSenseBuild({proofHash:'0'.repeat(64)}),/builder options/u);
  assert.equal(calls,0);
  const forged=clone(),pins=read(forged,'all-example-input-pins.json');pins.files[0].file='../../outside.json';put(forged,'all-example-input-pins.json',pins);
  assert.throws(()=>validateQueryScopedDocuments(forged),/exact independently pinned document/u);
});
