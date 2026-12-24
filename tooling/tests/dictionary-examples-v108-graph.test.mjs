import {restoreSearchRelease125ModuleIfCurrent} from './helpers/search-release-125-modules.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createHash} from 'node:crypto';
import { readV108HistoricalProgram, decodeHistoricalV108Archive, V108_HISTORICAL_COMMIT } from './helpers/historical-v108-programs.mjs';
import { restoreChineseSearchPaginationShell } from './helpers/chinese-search-pagination-shell.mjs';
import { restoreSearchExperienceShell } from './helpers/search-experience-shell.mjs';
const root=new URL('../../',import.meta.url),sha=b=>createHash('sha256').update(b).digest('hex');
const d42SenseSource='    source.textContent = [...new Set(state.entry.senses.map(sense => sense.source))].join("；");';
const d42SourceLabel='<p id="dictionary-example-source" class="source">原创例句 · 仅覆盖所列义项</p>';
const historicalSourceLabel='<p class="source">原创例句 · AI 复核 · 仅覆盖所列义项</p>';
function restoreD42SourceLabel(text){
 assert.equal(text.split(d42SourceLabel).length,2,'Expected exactly the named D42 author-selfcheck source label');
 return text.replace(d42SourceLabel,historicalSourceLabel);
}
function restoreD42ExampleUi(raw){
 const text=raw.toString('utf8'),eol=text.includes('\r\n')?'\r\n':'\n';
 const oldSource='      source.textContent = module.DICTIONARY_EXAMPLE_SOURCE;'+eol;
 const controller='      controller ||= module.createDictionaryExamplesController({ onChange: render });'+eol;
 const renderAnchor='    if (state.phase !== "ready") return;'+eol+d42SenseSource+eol+'    for (const sense of state.entry.senses) {';
 const loadAnchor='      if (current !== sequence || selected !== entry) return false;'+eol+controller;
 assert.equal(text.split(d42SenseSource+eol).length,2,'Expected exactly the named D42 per-sense source assignment');
 assert.equal(text.split(renderAnchor).length,2,'D42 source assignment must occupy its exact ready-render location');
 assert.equal(text.split(oldSource).length,1,'D42 must have replaced the old fixed source assignment');
 assert.equal(text.split(controller).length,2,'Expected the unchanged controller anchor');
 assert.equal(text.split(loadAnchor).length,2,'Expected the exact historical source-assignment location');
 return Buffer.from(text.replace(d42SenseSource+eol,'').replace(controller,oldSource+controller));
}
function restoreSavedSenseContext(raw) {
 const current='      return await controller.show(entry.term, { savedEntry: entry });';
 const historical='      return await controller.show(entry.term);';
 const text=raw.toString('utf8');
 assert.equal(text.split(current).length,2,'Expected exactly one saved-sense context handoff');
 assert.equal(text.split(historical).length,1,'Old call must be replaced, not duplicated');
 return Buffer.from(text.replace(current,historical));
}
function restorePublicSavedSenseContext(text) {
 const current='      void exampleController.show(term, { savedEntry: lastSelected });\n';
 const historical='      void exampleController.show(term);\n';
 const anchor='      exampleController ||= module.createDictionaryExamplesController({ onChange: renderExamples });\n';
 assert.equal(text.split(current).length,2,'Expected exactly one public saved-sense handoff');
 assert.equal(text.split(historical).length,1,'Old public call must be replaced, not duplicated');
 assert.equal(text.split(anchor+current).length,2,'Public saved-sense handoff must remain after the controller anchor');
 return text.replace(current,historical);
}
const copies=[
  {
    "oldName": "dictionary-app.js",
    "newName": "dictionary-app-v108.js",
    "replacements": [
      [
        "./dictionary-examples.js?v=96",
        "./dictionary-examples-current-v4.js"
      ]
    ],
    "allowedOldRaw": [
      {
        "bytes": 27904,
        "sha256": "a339ebc6db4d9dd30c850bd738fce561eff1bc05c485d76e7c27cba8b8bd1d5d"
      },
      {
        "bytes": 27482,
        "sha256": "b3f79d355d1525093f11f4c04526b393bedce47760f320dbee4f8c402a7b4702"
      }
    ]
  },
  {
    "oldName": "dictionary-entry.js",
    "newName": "dictionary-entry-v108.js",
    "replacements": [
      [
        "./dictionary-app.js?v=104",
        "./dictionary-app-v108.js"
      ],
      [
        "./dictionary-offline-warm.js?v=102",
        "./dictionary-offline-warm-v108.js"
      ]
    ],
    "allowedOldRaw": [
      {
        "bytes": 707,
        "sha256": "98c34b0adbf0c672cd8f25cdcb58c710d5163c2d6e01b2fe4f6144e7e117fba9"
      },
      {
        "bytes": 693,
        "sha256": "827db615cdb51ea3a51dc52f922e3b0cf8ad72fd1af2338212feb584f984a67f"
      }
    ]
  },
  {
    "oldName": "dictionary-examples-ui.js",
    "newName": "dictionary-examples-ui-v108.js",
    "replacements": [
      [
        "./dictionary-examples.js?v=96",
        "./dictionary-examples-current-v4.js"
      ]
    ],
    "allowedOldRaw": [
      {
        "bytes": 3781,
        "sha256": "d5f3047f2121bac6b6b7fb6eb846cb85f856fa519888d4df74ba45005892f922"
      },
      {
        "bytes": 3704,
        "sha256": "17a2e489872802b82d269dcefee079b3204f60f8bfac6a670c2e3ae5569fa454"
      }
    ]
  },
  {
    "oldName": "entry-detail.js",
    "newName": "entry-detail-v108.js",
    "replacements": [
      [
        "./dictionary-examples-ui.js?v=96",
        "./dictionary-examples-ui-v108.js"
      ]
    ],
    "allowedOldRaw": [
      {
        "bytes": 19123,
        "sha256": "ab354f775e27edd29765a4af0288a9d6b804be941a8da96193cfd2b9c8f9e7ef"
      },
      {
        "bytes": 18752,
        "sha256": "5132a2c0499fcfc525805ede48673d02dc911da05dc9ece19dfce854a5d46c77"
      }
    ]
  },
  {
    "oldName": "public-app.js",
    "newName": "public-app-v108.js",
    "replacements": [
      [
        "./entry-detail.js?v=96",
        "./entry-detail-v108.js"
      ]
    ],
    "allowedOldRaw": [
      {
        "bytes": 42605,
        "sha256": "b6f9ef9457d259cc7cc085058c536c36177c9e8b94f595c2f886f1833d56d1a1"
      },
      {
        "bytes": 41786,
        "sha256": "d2ad956b8fb5c9f0c8ee340d65a39181ca251c239bad262faec269d69e4f9b17"
      }
    ]
  },
  {
    "oldName": "owner-app.js",
    "newName": "owner-app-v108.js",
    "replacements": [
      [
        "./entry-detail.js?v=96",
        "./entry-detail-v108.js"
      ]
    ],
    "allowedOldRaw": [
      {
        "bytes": 99551,
        "sha256": "041f0f2ce9f01b78b1bd3ef4f7f1ccc2503dff83d11da8d4a2a14e421bce3850"
      },
      {
        "bytes": 97555,
        "sha256": "2497f82365080a1f613407f140f4367eeadc9937cde3be377d7b355e881ef5ca"
      }
    ]
  },
  {
    "oldName": "personal-app.js",
    "newName": "personal-app-v108.js",
    "replacements": [
      [
        "./dictionary-examples-ui.js?v=96",
        "./dictionary-examples-ui-v108.js"
      ]
    ],
    "allowedOldRaw": [
      {
        "bytes": 116576,
        "sha256": "69e830f79a25087e4b7029c176aa764678fa6c8e0d9252e504cc8f26cfe2a61f"
      },
      {
        "bytes": 114712,
        "sha256": "910a686162a1cf6b52cf6ab7a436704d81e93086ba73202cbda3316e68868cab"
      }
    ]
  },
  {
    "oldName": "dictionary-offline-warm.js",
    "newName": "dictionary-offline-warm-v108.js",
    "replacements": [],
    "allowedOldRaw": [
      {
        "bytes": 8829,
        "sha256": "9618905728b7d1115fde9cc32308523d962d3e381ed0f6b51b409f81dd3d4e95"
      },
      {
        "bytes": 8655,
        "sha256": "8e3919b396b60675aef13a4bc4547306d8d6a7a350ff8e13c12ea188425bad90"
      }
    ]
  }
];
const html=[
  {
    "file": "vocab/index.html",
    "from": "js/public-app.js?v=104",
    "to": "js/public-app-v108.js",
    "allowedOldRaw": [
      {
        "bytes": 14588,
        "sha256": "3d369ea2063096f7fc9774f1b3f3b35ff07125bc445fc1ad28302af2829550cb"
      },
      {
        "bytes": 14464,
        "sha256": "0fbe6c4bbc02402c6167cfb9d1c03eabf35dcdff9ff714838bd96d214d192520"
      }
    ]
  },
  {
    "file": "vocab/owner.html",
    "from": "js/owner-app.js?v=104",
    "to": "js/owner-app-v108.js",
    "allowedOldRaw": [
      {
        "bytes": 12841,
        "sha256": "e12119f6f07361c8621e9de6629ab8d3f3195afb38f17a2f6ca534fbe0e1a0ac"
      },
      {
        "bytes": 12792,
        "sha256": "4200f5f7fa6ddd0fd9dcf39353f1d37e5526f0fb1c81ec4016571533d8840e76"
      }
    ]
  },
  {
    "file": "vocab/personal.html",
    "from": "js/personal-app.js?v=107",
    "to": "js/personal-app-v108.js",
    "allowedOldRaw": [
      {
        "bytes": 23502,
        "sha256": "ffa3e9ddc2ba67c14f442f5eb909b26c40c4db73600d9a230d9ee7dc3d97a0da"
      },
      {
        "bytes": 23404,
        "sha256": "f6de803cc1328084c98b622c36676bc23f8467fec47b2e35563015b7e1a42371"
      }
    ]
  },
  {
    "file": "vocab/dictionary.html",
    "from": "js/dictionary-entry.js?v=104",
    "to": "js/dictionary-entry-v108.js",
    "allowedOldRaw": [
      {
        "bytes": 7125,
        "sha256": "172d8291795bf1e7bfe6662709c45f0da56766a247132d05d0ef6df2d7fc91af"
      },
      {
        "bytes": 7033,
        "sha256": "1a7be77491d52b66c743c31bb41e6d623676232b12af2f88c518c941bba430bf"
      }
    ]
  }
];
const navigation=[
  {
    "file": "vocab/js/app-navigation.js",
    "writingSha": [
      "966b29e37635ae10a4d4f318063edba2ee8b801b3b19caa2eb3f52227d4d8a55",
      "7132a537065acd63f64f27a48efe848ac5f005833223c7dc081757048289ad57"
    ],
    "allowedSha": [
      "cb995c795591f021bf631690701473be9a4a2af5c321decfaa6436cd926181cc",
      "0a7ec829b6cb48fa514e55809521485e70001d94c75b8612846b782ea2e5f947"
    ]
  },
  {
    "file": "vocab/js/app-navigation-entry.js",
    "writingSha": [
      "4b8fc76a59544c62e8e2182096551e751945baf39704848a0220edd26ac0835d",
      "1bc15c20b7bdbc355e59b569274fff86e1dc34d7c4ad2e35f4e14b4af7cefc2b"
    ],
    "allowedSha": [
      "34714ad53014d31d5899dd8f93bf236f4349a70bcfb13537e3fd1c6aef17e9d7",
      "21247ca81b5451a45ed7e032ddd67b8eaf5b6882ec6fb6be81de895de6db9e7f"
    ]
  }
];
const warmerAddition="    if (/^data\\/dictionary-examples\\/(?:catalogue-v4|delta-v4)\\/[a-f0-9]{64}\\.bin$/u.test(path)) return url.href;";
// Current search behavior is covered by dictionary-page/library-lookup tests.
// These historical copy assertions continue to use exactly the original pins.
for(const item of copies)test('archived v108 exact mechanical copy preserves its old URL/body: '+item.oldName,async()=>{
 const oldRaw=await readV108HistoricalProgram(item.oldName),nextRaw=await readV108HistoricalProgram(item.newName);
 // Undo only D42's named source-aware label change on both copies before the frozen comparison.
 const old=item.oldName==='dictionary-examples-ui.js'?restoreD42ExampleUi(oldRaw):oldRaw;
 const next=item.oldName==='dictionary-examples-ui.js'?restoreD42ExampleUi(restoreSavedSenseContext(nextRaw)):nextRaw;
 assert(item.allowedOldRaw.some(t=>t.bytes===old.length&&t.sha256===sha(old)),'Original body differs from its exact Git/Windows pins');
 let restored=next.toString('utf8');
 for(const[from,to]of item.replacements){assert.equal(restored.split(to).length,2);restored=restored.replace(to,from);}
 if(item.oldName==='dictionary-offline-warm.js'){const eol=old.includes(Buffer.from('\r\n'))?'\r\n':'\n';assert.equal(restored.split(warmerAddition+eol).length,2);restored=restored.replace(warmerAddition+eol,'');}
 assert.deepEqual(Buffer.from(restored),old,'No change beyond the named imports or one strict URL branch');
});
for(const item of html)test('the historical v108 HTML shell is exact after undoing the named v109 startup child: '+item.file,async()=>{
 const current=await fs.readFile(new URL(item.file,root));let shell=restoreSearchExperienceShell(item.file.split('/').at(-1),current.toString());
 if(item.file==='vocab/index.html'){
  assert.equal(shell.split('src="js/public-app-v113.js?v=115"').length,2,'Exactly one reversible reading-policy entry point');
  assert(!shell.includes('src="js/public-app-v108.js"'));
  shell=shell.replace('src="js/public-app-v113.js?v=115"','src="js/public-app-v108.js"');
 }
 let text=restoreChineseSearchPaginationShell(item.file.split('/').at(-1),shell);
 // Undo only the fresh, named shell-navigation gate; all historical hashes below remain exact.
 assert.equal(text.split('src="js/app-navigation-ready-v110.js"').length,2);
 text=text.replace('src="js/app-navigation-ready-v110.js"',item.file==='vocab/personal.html'
  ? 'src="js/app-navigation-ready-v109.js"' : 'src="js/app-navigation-entry.js?v=107"');
 const ready110Tags=item.file==='vocab/personal.html' ? ['<footer class="app-footer">']
  : ['<header class="topbar app-header">',item.file==='vocab/dictionary.html'
   ? '<footer class="app-footer">' : '<footer class="site-footer app-footer">'];
 for(const tag of ready110Tags){const gated=tag.slice(0,-1)+' inert data-app-navigation-pending>';
  assert.equal(text.split(gated).length,2);text=text.replace(gated,tag);}
 if(item.file==='vocab/personal.html'){
  assert.equal(text.split('src="js/app-navigation-ready-v109.js"').length,2);
  assert.equal(text.split('<header class="personal-topbar app-header" inert data-app-navigation-pending>').length,2);
  text=text.replace('src="js/app-navigation-ready-v109.js"','src="js/app-navigation-entry.js?v=107"')
   .replace('<header class="personal-topbar app-header" inert data-app-navigation-pending>','<header class="personal-topbar app-header">');
  for(const[id,mode]of[['member-github-owner-link','owner'],['member-standard-login-link','member']]){
   const gated=`id="${id}" href="personal.html?auth=${mode}" inert data-app-navigation-pending`;
   assert.equal(text.split(gated).length,2);text=text.replace(gated,`id="${id}" href="personal.html?auth=${mode}"`);
  }
 }
 if(item.file==='vocab/dictionary.html'){
  text=restoreD42SourceLabel(text);
  assert.equal(text.split('src="js/dictionary-entry-v109.js"').length,2);
  assert.equal(text.split('<button id="dictionary-submit" type="submit" disabled>准备中…</button>').length,2);
  text=text.replace('src="js/dictionary-entry-v109.js"','src="js/dictionary-entry-v108.js"')
   .replace('<button id="dictionary-submit" type="submit" disabled>准备中…</button>','<button id="dictionary-submit" type="submit">查词</button>');
 }
 assert.equal(text.split('src="'+item.to+'"').length,2);assert(!text.includes('src="'+item.from+'"'));
 const restored=Buffer.from(text.replace('src="'+item.to+'"','src="'+item.from+'"'));
 assert(item.allowedOldRaw.some(t=>t.bytes===restored.length&&t.sha256===sha(restored)));
 assert(text.includes('src="js/app-navigation-entry.js?v=107"'));
});

test('the archived v109 application preserves v108 after exact readiness, source and public saved-sense additions',async()=>{
 const before=(await fs.readFile(new URL('vocab/js/dictionary-app-v108.js',root),'utf8')).replace(/\r\n/gu,'\n');
 const current=(await readV108HistoricalProgram('dictionary-app-v109.js')).toString('utf8').replace(/\r\n/gu,'\n');
 const sourceLookup='  const exampleSource = get("dictionary-example-source");\n';
 const sourceRender='    if (exampleSource) exampleSource.textContent = [...new Set(state.entry.senses.map(sense => sense.source))].join("；");\n';
 assert.equal(current.split(sourceLookup).length,2);assert.equal(current.split(sourceRender).length,2);
 assert.equal(current.split('  const examplePanel = get("dictionary-example-panel"), exampleStatus = get("dictionary-example-status");\n'+sourceLookup+'  const exampleContent = get("dictionary-example-content"), exampleRetry = get("dictionary-example-retry");\n').length,2);
 assert.equal(current.split('    if (state.phase !== "ready") return;\n'+sourceRender+'    const plan = dictionaryExampleSensePlan(state.entry, lastSelected);\n').length,2);
 const historicalCurrent=restorePublicSavedSenseContext(current).replace(sourceLookup,'').replace(sourceRender,'');
 const addition='  // The HTML gates native implicit submission until the actual listeners exist.\n  // Adopt text typed during module download without clearing it or waiting on data.\n  controller.change(input.value);\n\n';
 assert.equal(current.split(addition).length,2);assert.equal(historicalCurrent.replace(addition,''),before);
 assert(current.indexOf(addition)>current.indexOf('form.addEventListener("submit"'));
 const entry=restoreSearchRelease125ModuleIfCurrent('js/dictionary-entry-v109.js',await fs.readFile(new URL('vocab/js/dictionary-entry-v109.js',root),'utf8'));
 assert.equal(entry.split('import "./dictionary-app-v109.js?v=118"').length,2);
 const oldEntry=(await fs.readFile(new URL('vocab/js/dictionary-entry-v108.js',root),'utf8')).replace(/\r\n/gu,'\n');
 assert.equal(entry.split('./dictionary-offline-warm-v108.js?v=118').length,2,'Exactly the current cache-aware offline replay child');
 assert.equal(entry.replace(/\r\n/gu,'\n').replace('./dictionary-offline-warm-v108.js?v=118','./dictionary-offline-warm-v108.js').replace('./dictionary-app-v109.js?v=118','./dictionary-app-v108.js'),oldEntry);
 assert(!entry.includes('dictionary-app-v108.js'));assert(entry.includes('from "./pwa.js?v=77"'));
 assert(entry.includes('from "./dictionary-offline-warm-v108.js?v=118"'));
 const sw=await fs.readFile(new URL('vocab/sw.js',root),'utf8');
 for(const file of['dictionary-app-v108.js','dictionary-entry-v108.js','dictionary-app-v109.js','dictionary-entry-v109.js'])assert(sw.includes('"./js/'+file+'"'));
});

test('historical program fixtures bind exact Git blobs and reject altered archive bytes',async()=>{
 assert.equal(V108_HISTORICAL_COMMIT,'f5ec5db6b21663b1e5f97217069bb08590d7f667');
 const raw=await fs.readFile(new URL('tooling/tests/fixtures/dictionary-v108-graph/f5ec5db-programs.json.gz',root));
 const packet=decodeHistoricalV108Archive(raw);
 assert.equal(Object.keys(packet.files).length,17);
 const changed=Buffer.from(raw);changed[Math.floor(changed.length/2)]^=1;
 assert.throws(()=>decodeHistoricalV108Archive(changed),/integrity/u);
 assert.throws(()=>decodeHistoricalV108Archive(raw.subarray(1)),/length/u);
});

test('public saved-sense restoration rejects changed, duplicated or relocated handoffs and keeps unrelated bytes',async()=>{
 const current=(await fs.readFile(new URL('vocab/js/dictionary-app-v109.js',root),'utf8')).replace(/\r\n/gu,'\n');
 const call='      void exampleController.show(term, { savedEntry: lastSelected });\n';
 assert.throws(()=>restorePublicSavedSenseContext(current.replace(call,call.replace('savedEntry','meaning'))));
 assert.throws(()=>restorePublicSavedSenseContext(current+call));
 assert.throws(()=>restorePublicSavedSenseContext(current.replace(call,'')+call));
 assert.throws(()=>restorePublicSavedSenseContext(current+'      void exampleController.show(term);\n'));
 const extra='\n// unrelated mutation\n';
 assert.equal(restorePublicSavedSenseContext(current+extra),restorePublicSavedSenseContext(current)+extra);
 const legacy=await fs.readFile(new URL('vocab/js/dictionary-app-v108.js',root),'utf8');
 assert(!legacy.includes('savedEntry: lastSelected'),'Previously served v108 application remains unchanged');
});

test('D42 historical restoration rejects altered or duplicated source additions and retains unrelated bytes',async()=>{
 const ui=(await readV108HistoricalProgram('dictionary-examples-ui.js')).toString('utf8');
 const eol=ui.includes('\r\n')?'\r\n':'\n';
 assert.throws(()=>restoreD42ExampleUi(Buffer.from(ui.replace(d42SenseSource,d42SenseSource.replace('；',';')))));
 assert.throws(()=>restoreD42ExampleUi(Buffer.from(ui+eol+d42SenseSource+eol)));
 assert.throws(()=>restoreD42ExampleUi(Buffer.from(ui.replace(d42SenseSource+eol,'')+eol+d42SenseSource+eol)));
 const extra='\n// unrelated change\n';
 assert.equal(restoreD42ExampleUi(Buffer.from(ui+extra)).toString(),restoreD42ExampleUi(Buffer.from(ui)).toString()+extra);
 assert.throws(()=>restoreD42SourceLabel(d42SourceLabel.replace('仅覆盖','覆盖')));
 assert.throws(()=>restoreD42SourceLabel(d42SourceLabel+d42SourceLabel));
 assert.equal(restoreD42SourceLabel(d42SourceLabel+extra),historicalSourceLabel+extra);
});

test('saved-sense restoration is one exact current-UI call and leaves every other byte accountable',async()=>{
 const current=await fs.readFile(new URL('vocab/js/dictionary-examples-ui-v108.js',root),'utf8');
 const call='      return await controller.show(entry.term, { savedEntry: entry });';
 assert.throws(()=>restoreSavedSenseContext(Buffer.from(current.replace(call,call.replace('savedEntry','meaning')))));
 assert.throws(()=>restoreSavedSenseContext(Buffer.from(current+'\n'+call)));
 const extra='\n// unrelated mutation\n';
 assert.equal(restoreSavedSenseContext(Buffer.from(current+extra)).toString(),restoreSavedSenseContext(Buffer.from(current)).toString()+extra);
 const legacy=await fs.readFile(new URL('vocab/js/dictionary-examples-ui.js',root),'utf8');
 assert(!legacy.includes('savedEntry: entry'),'Previously served legacy UI remains unchanged');
});
// Authenticate the entire current file before projecting the writing route
// out of the historical navigation107 comparison. Keep both transports exact.
function restoreBeforeWritingNavigation(item, raw) {
 assert(item.writingSha.includes(sha(raw)), item.file + ': writing navigation snapshot changed');
 const source=raw.toString('utf8'), eol=source.includes('\r\n')?'\r\n':'\n';
 if(item.file.endsWith('app-navigation-entry.js')) return source.replace('  "a.writing-shortcut[href]",'+eol,'');
 return source
  .replace('"guide.html", "writing.html"', '"guide.html"')
  .replace('"guide", "writing"', '"guide"')
  .replace('const QUERY_SCOPE_ROUTES = new Set(["dictionary.html", "writing.html"]);'+eol,'')
  .replace('QUERY_SCOPE_ROUTES.has(appRoute(source))', 'appRoute(source) === "dictionary.html"')
  .replaceAll('QUERY_SCOPE_ROUTES.has(route)', 'route === "dictionary.html"')
  .replaceAll('queryScope', 'dictionary')
  .replace('wb_ fragments or a wb_ query.', 'wb_ fragments (dictionary: wb_ query).')
  .replace('Lookups and writing section links replace the fragment. Keep the public', 'Dictionary lookup owns/replaces its q fragment. Public scope alone uses')
  .replace('scope in the query on those routes so it also survives a reload.', 'namespaced query fields there so explicit new lookups and reloads retain it.');
}
test('v108 does not retarget navigation107 and retains pwa77',async()=>{
 for(const item of navigation) {
  const raw=await fs.readFile(new URL(item.file,root));
  assert(item.allowedSha.includes(sha(restoreBeforeWritingNavigation(item, raw))), item.file);
 }
 const entry=await fs.readFile(new URL('vocab/js/dictionary-entry-v108.js',root),'utf8');
 assert(entry.includes('from "./pwa.js?v=77"'));assert(entry.includes('import "./dictionary-app-v108.js"'));assert(entry.includes('from "./dictionary-offline-warm-v108.js"'));
});
test('archived v108 loader keeps its old wrapper while the active example UI uses the fresh compatible graph',async()=>{
 for(const[name,specifier]of[['dictionary-app-v108.js','./dictionary-examples-current-v4.js'],['dictionary-examples-ui-v108.js','./dictionary-examples-current-v4.js?v=118']]){
  const body=restoreSearchRelease125ModuleIfCurrent('js/'+name,await fs.readFile(new URL('vocab/js/'+name,root),'utf8'));
  assert.equal(body.split('import('+JSON.stringify(specifier)+')').length,2);
  assert(!body.includes('import("./dictionary-examples.js'));
 }
});
