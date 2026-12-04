import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {fingerprintChineseQueryEngine,selectionSource,loadQueryScopedChineseAliases} from '../../tooling/scripts/build-chinese-query-cache.mjs';
import {CHINESE_QUERY_CACHE_RELEASE} from '../js/chinese-query-cache-release.js';

const read=file=>readFile(new URL('../'+file,import.meta.url),'utf8');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const fresh=[
 'public-app-v113.js','dictionary-entry-v109.js','personal-app-v108.js','owner-app-v108.js',
 'chinese-query-cache-release.js','chinese-query-cache.js','dictionary-app-v109.js','dictionary-app.js',
 'dictionary-collection.js','dictionary-examples-current-v4.js','dictionary-examples-ui-v108.js',
 'entry-detail-v108.js','entry-detail-v113.js','entry-detail.js','expanded-dictionary.js',
 'library-lookup-controller.js','library-lookup-ui.js','owner-app.js','owner-public-library.js',
 'personal-api.js','personal-app.js','personal-lookup-flow.js','personal-selection.js',
 'personal-storage.js','personal-study.js','public-app.js','query-scoped-collection.js',
 'query-scoped-senses-data.js','query-scoped-senses.js','saved-card-search.js'
];

test('current126 offline graph retains every425 prior URL and refreshes all30 current dependencies',async()=>{
 const sw=await read('sw.js');
 const urls=JSON.parse(sw.match(/const SHELL = (\[[\s\S]*?\]);/u)[1].replace(/^\s*\/\/.*$/gmu,''));
 assert.equal(urls.length,455);assert.equal(new Set(urls).size,455);
 assert.deepEqual(urls.slice(0,30),fresh.map(name=>'./js/'+name+'?v=126'));
 assert.equal(sha(JSON.stringify(urls.slice(30))),'e2455e3ac682f2618a71b02475a9fe967bb12ccc9b3256b061473ae21dba853a');
 assert(sw.includes('const CACHE_NAME = "zhuo-wordbook-v100";'));
 assert(!urls.some(url=>url.includes('/api/')||url.includes('/data/chinese-query-cache/')));
 const changed=new Set(fresh);
 for(const name of fresh){
  const source=await read('js/'+name);
  for(const match of source.matchAll(/(?:from\s*|import\s*\(\s*|import\s*)["']\.\/([^"'?]+\.js)(?:\?v=([^"']+))?["']/gu)){
   if(changed.has(match[1]))assert.equal(match[2],'126',name+' must import the fresh current '+match[1]);
  }
 }
 for(const[file,name]of [['index.html','public-app-v113.js'],['dictionary.html','dictionary-entry-v109.js'],['personal.html','personal-app-v108.js'],['owner.html','owner-app-v108.js']]){
  assert((await read(file)).includes('src="js/'+name+'?v=126"'),file+' current entrypoint');
 }
});

test('current126 complete cache is bound to the actual frozen source graph and all13 scoped aliases',async()=>{
 const root=fileURLToPath(new URL('../../',import.meta.url));
 const bytes=await readFile(new URL('../data/expanded-dictionary/manifest.json',import.meta.url));
 const manifest=JSON.parse(bytes),sourceManifestSha256=sha(bytes),selected=await selectionSource(root);
 const fp=await fingerprintChineseQueryEngine({root,sourceManifestSha256,selectionSources:selected.selectionSources});
 assert.equal(Object.keys(fp.sourceFiles).length,26);
 assert.equal(CHINESE_QUERY_CACHE_RELEASE.schemaVersion,3);
 assert.equal(CHINESE_QUERY_CACHE_RELEASE.dictionaryVersion,manifest.version);
 assert.equal(fp.markerValue,fp.engineBinding);
 assert.equal(CHINESE_QUERY_CACHE_RELEASE.engineBinding,fp.engineBinding);
 assert.equal(CHINESE_QUERY_CACHE_RELEASE.sourceManifestSha256,sourceManifestSha256);
 assert.deepEqual(CHINESE_QUERY_CACHE_RELEASE.selectionSources,selected.selectionSources);
 assert(Object.hasOwn(fp.sourceFiles,'vocab/js/query-scoped-senses-data.js'));
 assert(Object.hasOwn(fp.sourceFiles,'vocab/js/query-scoped-senses.js'));
 const aliases=await loadQueryScopedChineseAliases({root,engine:fp,manifest,sourceManifestSha256});assert.equal(aliases.length,13);
 for(const query of aliases)assert(CHINESE_QUERY_CACHE_RELEASE.members.includes(query),'Complete cache omits '+query);
 assert.notEqual(fp.engineBinding,'906404e880562a13d1889876bc21951ef287aa8d0e7a4ec48713fe11f3e61a0d');
 assert.notEqual(CHINESE_QUERY_CACHE_RELEASE.buildVersion,'4497ffbbad7fe1bf8e739fd871a77b7408540db6aded8cad58a49961197f3259');
});
