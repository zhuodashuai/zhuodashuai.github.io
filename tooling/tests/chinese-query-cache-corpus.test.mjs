import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,realpath,rm,unlink,cp,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {queryCorpus,loadQueryScopedChineseAliases,selectionSource,fingerprintChineseQueryEngine,buildChineseQueryCache,ZERO_ENGINE_BINDING} from '../scripts/build-chinese-query-cache.mjs';
import {replayChineseQueryInputs} from '../scripts/build-chinese-query-cache-reuse.mjs';
import {EVERYDAY_LOOKUP_ENTRIES,EVERYDAY_CHINESE_ALIASES} from '../../vocab/js/everyday-lookup-data.js';
import {registeredChineseQueryCatalogue} from '../../vocab/js/chinese-search.js';
import {normalizeChineseQueryCacheQuery} from '../../vocab/js/chinese-query-cache-format.js';

const root=path.resolve(import.meta.dirname,'../..'),file='vocab/js/query-scoped-senses-data.js',sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const manifestBytes=await readFile(path.join(root,'vocab/data/expanded-dictionary/manifest.json')),manifest=JSON.parse(manifestBytes),sourceManifestSha256=sha(manifestBytes);
const source=await readFile(path.join(root,file),'utf8'),prefix=source.slice(0,source.indexOf('[\n'));
const bindings=JSON.parse(source.slice(prefix.length,-3)),selected=await selectionSource(root);
const seeds={everydayEntries:EVERYDAY_LOOKUP_ENTRIES,everydayAliases:EVERYDAY_CHINESE_ALIASES,registeredQueries:registeredChineseQueryCatalogue(),coreAtoms:selected.atoms};
const actualEngine=await fingerprintChineseQueryEngine({root,sourceManifestSha256,selectionSources:selected.selectionSources});
const temporary=await mkdtemp(path.join(tmpdir(),'query-corpus-scoped-'));
after(async()=>{const resolved=await realpath(temporary),parent=await realpath(tmpdir());assert.equal(path.dirname(resolved),parent);assert(path.basename(resolved).startsWith('query-corpus-scoped-'));await rm(resolved,{recursive:true,force:true});});
async function fixture(rows=bindings,{include=true,linked=true,raw}={}){
  const directory=await mkdtemp(path.join(temporary,'case-'));await mkdir(path.join(directory,'vocab/js'),{recursive:true});
  await writeFile(path.join(directory,'vocab/js/expanded-dictionary.js'),(linked?"import './query-scoped-senses-data.js';\n":'')+"export const CHINESE_QUERY_ENGINE_BINDING = '"+ZERO_ENGINE_BINDING+"';\n");
  await writeFile(path.join(directory,'vocab/js/core-dictionary.js'),'export const fixtureCore=1;\n');
  if(include)await writeFile(path.join(directory,file),raw??prefix+JSON.stringify(rows,null,2)+');\n');
  const engine=await fingerprintChineseQueryEngine({root:directory,sourceManifestSha256,selectionSources:selected.selectionSources});
  return {root:directory,engine,manifest,sourceManifestSha256};
}
async function productionFixture(){
  const directory=await mkdtemp(path.join(temporary,'main-entry-'));
  await mkdir(path.join(directory,'vocab'));
  await cp(path.join(root,'vocab/js'),path.join(directory,'vocab/js'),{recursive:true});
  await symlink(path.join(root,'vocab/data'),path.join(directory,'vocab/data'),process.platform==='win32'?'junction':'dir');
  await writeFile(path.join(directory,'package.json'),'{"type":"module"}\n');
  return directory;
}

test('production corpus preserves every actual historical seed and includes all13 exact aliases from the real6 engine-bound generated rows',async()=>{
  const before=[...new Set([...EVERYDAY_LOOKUP_ENTRIES.flatMap(row=>row.chineseAliases),...EVERYDAY_CHINESE_ALIASES.flatMap(row=>row.aliases),
    ...registeredChineseQueryCatalogue(),...selected.atoms].filter(value=>normalizeChineseQueryCacheQuery(value)!==null))].sort();
  const aliases=await loadQueryScopedChineseAliases({root,engine:actualEngine,manifest,sourceManifestSha256});
  assert.equal(bindings.length,6);assert.equal(aliases.length,13);assert.deepEqual(aliases,bindings.flatMap(binding=>binding.row.chineseAliases).sort());
  assert.deepEqual(queryCorpus(seeds),before);const after=queryCorpus({...seeds,scopedAliases:aliases});
  assert.deepEqual(after,[...new Set([...before,...aliases])].sort());for(const query of before)assert(after.includes(query));for(const query of aliases)assert(after.includes(query));
  assert.deepEqual(selected.selectionSources,[{file:'vocab/data/ecdict-core.json',sha256:sha(await readFile(path.join(root,'vocab/data/ecdict-core.json'))),bytes:1963099,entries:7502,license:'MIT'}]);
});
test('cross-source aliases deduplicate deterministically without normalizing away or dropping old candidate spellings',()=>{
  const input={everydayEntries:[{chineseAliases:['开心','迷路']}],everydayAliases:[{aliases:['迷路',' 快乐 ']}],registeredQueries:['开心','英语','happy'],coreAtoms:['剩菜'],scopedAliases:['迷路','剩菜','长途客车','长途客车']};
  const before=JSON.stringify(input);assert.deepEqual(queryCorpus(input),[' 快乐 ','剩菜','开心','英语','迷路','长途客车'].sort());
  assert.deepEqual(queryCorpus({...input,scopedAliases:[...input.scopedAliases].reverse()}),queryCorpus(input));assert.equal(JSON.stringify(input),before);
});
test('historical roots with absent component and absent graph entry preserve their complete old corpus; an expected but missing component fails',async()=>{
  const old=await fixture([],{include:false,linked:false}),aliases=await loadQueryScopedChineseAliases(old);assert.deepEqual(aliases,[]);assert.deepEqual(queryCorpus({...seeds,scopedAliases:aliases}),queryCorpus(seeds));
  const current=await fixture();await unlink(path.join(current.root,file));await assert.rejects(loadQueryScopedChineseAliases(current),error=>error.code==='ENOENT');
});
test('present but unbound, raw changed bytes and code-bearing wrappers never contribute inputs',async()=>{
  const unbound=await fixture(bindings,{linked:false});await assert.rejects(loadQueryScopedChineseAliases(unbound),/not bound/u);
  const changed=await fixture();await writeFile(path.join(changed.root,file),source+'\n');await assert.rejects(loadQueryScopedChineseAliases(changed),/bytes changed/u);
  const injected=await fixture(bindings,{raw:source+'globalThis.__queryCorpusMustNotExecute=true;\n'});await assert.rejects(loadQueryScopedChineseAliases(injected),/wrapper/u);assert.equal(globalThis.__queryCorpusMustNotExecute,undefined);
});

test('the actual builder rejects graph-bound code-bearing scoped data before importing the engine',async()=>{
  const directory=await productionFixture();
  const flag='__queryCorpusBuilderMustNotExecute';assert.equal(globalThis[flag],undefined);
  await writeFile(path.join(directory,file),source+'globalThis.'+flag+'=true;\n');
  const measured=await fingerprintChineseQueryEngine({root:directory,sourceManifestSha256,selectionSources:selected.selectionSources});
  const engineFile=path.join(directory,'vocab/js/expanded-dictionary.js'),before=await readFile(engineFile,'utf8');
  const prepared=before.replace(measured.markerValue,measured.engineBinding);await writeFile(engineFile,prepared);
  try{
    await assert.rejects(buildChineseQueryCache({root:directory,check:true}),/inert generated scoped-query wrapper/u);
    assert.equal(globalThis[flag],undefined,'Generated data executed before inert validation');
    assert.equal(await readFile(engineFile,'utf8'),prepared,'Check mode changed the prepared fixture marker');
  }finally{delete globalThis[flag];}
});
test('self-consistent engine fingerprints cannot turn malformed finite row, example, canonical or duplicate-alias references into query inputs',async()=>{
  for(const mutate of[
    rows=>{rows[0].rowSha256='0'.repeat(64);},rows=>{rows[0].canonicalSourceSha256='0'.repeat(64);},rows=>{rows[0].canonicalId++;},
    rows=>{rows[0].canonicalManifestVersion='0'.repeat(64);},rows=>{rows[0].canonicalManifestSha256='0'.repeat(64);},
    rows=>{rows[0].canonicalSourceDescriptorJSON='{}';},rows=>{rows[0].canonicalShard={...rows[1].canonicalShard};},
    rows=>{rows[0].exampleProof.examples[0].zh='不同例句。';},rows=>{rows[0].id+='-wrong';},rows=>{rows[0].row.term='different';},
    rows=>{rows[0].row.chineseAliases.push(rows[0].row.chineseAliases[0]);rows[0].rowSha256=sha(JSON.stringify(rows[0].row));},
    rows=>{rows[0].row.chineseAliases=[' 尾部空格 '];rows[0].rowSha256=sha(JSON.stringify(rows[0].row));},
    rows=>{rows[0].row.chineseAliases=['english'];rows[0].rowSha256=sha(JSON.stringify(rows[0].row));},
    rows=>{rows[0].row.englishForms=['unapproved form'];rows[0].rowSha256=sha(JSON.stringify(rows[0].row));},
  ]){const rows=structuredClone(bindings);mutate(rows);const current=await fixture(rows);await assert.rejects(loadQueryScopedChineseAliases(current));}
});
test('input discovery does not bypass a deliberately stale replay marker or issue result authority',async()=>{
  const directory=await productionFixture(),engineFile=path.join(directory,'vocab/js/expanded-dictionary.js');
  const before=await readFile(engineFile,'utf8');
  await writeFile(engineFile,before.replace(/^export const CHINESE_QUERY_ENGINE_BINDING = (['"])[a-f0-9]{64}\1;/mu,
    'export const CHINESE_QUERY_ENGINE_BINDING = '+JSON.stringify(ZERO_ENGINE_BINDING)+';'));
  const engine=await fingerprintChineseQueryEngine({root:directory,sourceManifestSha256,selectionSources:selected.selectionSources});
  const aliases=await loadQueryScopedChineseAliases({root:directory,engine,manifest,sourceManifestSha256});assert.equal(aliases.length,13);
  assert.notEqual(engine.markerValue,engine.engineBinding);await assert.rejects(replayChineseQueryInputs({root:directory,inputs:aliases}),/Replay requires the frozen current engine marker/u);
});
