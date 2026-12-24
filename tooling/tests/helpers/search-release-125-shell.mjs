import {restoreSearchRelease125ModuleIfCurrent} from './search-release-125-modules.mjs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

// Complete125 shell authentication precedes the exact124 compatibility chain.
// This bridge says nothing about the separately regenerated engine/data binding.
const entries=new Map([
 ['index.html',{pins:[[14536,'745f027c7ae12af45d3e8c3e9b05fc0701b15d19673007dfe81a6b036ff07577'],[14660,'c1f8908a9d0a47672722ce15fe31a194d59fb2db5178900c7c2c861c6acef234']],current:'src="js/public-app-v113.js?v=125"',previous:'src="js/public-app-v113.js?v=124"'}],
 ['personal.html',{pins:[[24104,'ffb2595190cd7feaacdd69b52b4dcf6650c0fbdf319672a68ad7cf02172a731b'],[24205,'52e4257fe845c8c026d62bfeb8f07ea2659d45562fce98a201f7690484adad0a']],current:'src="js/personal-app-v108.js?v=125"',previous:'src="js/personal-app-v108.js?v=124"'}],
 ['owner.html',{pins:[[12864,'3784b894e132b75499a1118bc15f1b72c4dc1518a95b0cfa69a70cd3cccd7fcf'],[12913,'bb1648c9ddbcc9f98ccbbf352fee4c7147fd37cd5f49fff650860082baeaac6e']],current:'src="js/owner-app-v108.js?v=125"',previous:'src="js/owner-app-v108.js?v=122"'}],
 ['dictionary.html',{pins:[[7911,'634cc635a41171d0cd2bb47ad9dac8f5098daf3443ce8a7a4ece6b9b2619058f'],[8011,'ff3e962d7edd3a3b4a540e65e4fd607f538bd34161f45a0253d222827ea92766']],current:'src="js/dictionary-entry-v109.js?v=125"',previous:'src="js/dictionary-entry-v109.js?v=118"'}]
]);
export const SEARCH_RELEASE_125_URLS=Object.freeze([
 './js/public-app-v113.js?v=125','./js/personal-app-v108.js?v=125','./js/owner-app-v108.js?v=125','./js/dictionary-entry-v109.js?v=125',
 './js/dictionary-app-v109.js?v=125','./js/dictionary-app.js?v=125','./js/library-lookup-controller.js?v=125','./js/library-lookup-ui.js?v=125',
 './js/personal-lookup-flow.js?v=125','./js/dictionary-suggestions.js?v=125','./js/expanded-dictionary.js?v=125',
 './js/everyday-lookup.js?v=125','./js/everyday-lookup-data.js?v=125','./js/reviewed-senses-data.js?v=125','./js/search-experience-data.js?v=125',
 './js/dictionary-examples-current-v4.js?v=125','./js/dictionary-examples-ui-v108.js?v=125','./js/entry-detail-v113.js?v=125','./js/entry-detail-v108.js?v=125',
 './js/selected-common-sense.js?v=125','./js/selected-legacy-examples.js?v=125','./js/selected-legacy-examples-data.js?v=125',
 './js/reviewed-canonical-forms.js?v=125','./js/english-laundry-phrase-evidence.js?v=125','./js/chinese-query-cache.js?v=125','./js/chinese-query-cache-release.js?v=125'
]);
const workerPins=[[24904,'b9e08685a186484f09ad2da2780bd9d10667d38ecc6c096a00d21912e430f018'],[25371,'ec4bfb1c64448fbe3fd1c5957276b1418d6f4d02243b888d5698a5a711372aee']];
const writingAdditions = {
 'index.html': [
  '  <link rel="stylesheet" href="writing.css">',
  '    <a class="writing-shortcut" href="writing.html"><strong>写作积累</strong><span>优胜美地游记</span></a>'
 ],
 'sw.js': [
  '  "./writing.html", "./writing.css",',
  '      : /\\/writing(?:\\.html)?\\/?$/.test(url.pathname) ? "./writing.html"'
 ]
};

// Verify the current worker, then undo only the cache and routing changes
// before checking the writing collection and every earlier shell snapshot.
function beforeOfflineFixes(text) {
 const lf = text.replaceAll('\r\n','\n');
 assert.equal(createHash('sha256').update(lf).digest('hex'),
  '18ff958ae337ff6c411764531da41d9f788178c9f54de46f8a657901b13e66a8', 'offline worker snapshot changed');
 const original = lf
  .replace('  // A browser can revoke storage access after the worker is installed.\n','')
  .replace('caches.open(CACHE_NAME).catch(() => null)', 'caches.open(CACHE_NAME)')
  .replace('if (cache) await cache.put(request, response.clone());\n          else await response.clone().arrayBuffer();', 'await cache.put(request, response.clone());')
  .replace('cache?.match(request, { ignoreSearch: false }).catch(() => null)', 'cache.match(request, { ignoreSearch: false })')
  .replace('if (fallbackUrl && cache)', 'if (fallbackUrl)')
  .replace('cache.match(fallbackUrl).catch(() => null)', 'cache.match(fallbackUrl)')
  .replace(/    \/\/ Pages uses [^\n]*\n    const route = [\s\S]*?\n    const fallback = [^\n]*/u, [
   '    const fallback = url.pathname.endsWith("/owner.html") ? "./owner.html"',
   '      : /\\/personal(?:\\.html)?\\/?$/.test(url.pathname) ? "./personal.html"',
   '      : /\\/dictionary(?:\\.html)?\\/?$/.test(url.pathname) ? "./dictionary.html"',
   '      : /\\/writing(?:\\.html)?\\/?$/.test(url.pathname) ? "./writing.html"',
   '      : url.pathname.endsWith("/quick-notes.html") ? "./quick-notes.html" : "./index.html";'
  ].join('\n'));
 return text.includes('\r\n') ? original.replaceAll('\n','\r\n') : original;
}

// Validate the entire enhanced shell before removing the lookup additions.
// Older tests must still authenticate the exact same files as before.
const lookupPins = new Map([
 ['index.html', 'e73ae2b12330caf0e9c5c9d1be00666e1b7eada9552fefb680e721ec4c3c3a94'],
 ['dictionary.html', '8edce8af794c63ce43e9629877e892bfe89ed233f069d157fbc20e10017ff42d'],
 ['personal.html', '10fdbb0747dfe76c428c42cc30e3bc7e335b9dc265970de5495a54d50b24eb2b'],
 ['guide.html', 'd1ca01484e1c1982163180ca256cb7d5679b2e24da10f1d331d3d2bbe3d73cc9'],
 ['sw.js', '88c300377dc0ab5e1cd0488a29de2b7b1ce3a3c19882ad5e1d4dbebd6bcea35e']
]);
export function restoreBeforeLookupHelp(file, text) {
 const hash = lookupPins.get(file);
 if (!hash || !text.includes(file === 'guide.html' ? '本页查不到时自动问 AI' : 'lookup-help.')) return text;
 assert.equal(createHash('sha256').update(text.replaceAll('\r\n','\n')).digest('hex'), hash, file + ': lookup help snapshot changed');
 const nl = text.includes('\r\n') ? '\r\n' : '\n';
 if (file === 'sw.js') return text.replace('  "./lookup-help.css", "./js/lookup-help.js", "./js/lookup-intent.js",' + nl, '');
 if (file === 'guide.html') return text.replace(/      <p><strong>只记得大概意思？[^\n]*\n      <p>卓用 GitHub 登录后[^\n]*\n/u, '');
 const oldPrompt = {
  'index.html': '输入英文或中文',
  'dictionary.html': '输入英文、短语或中文意思',
  'personal.html': '英文或中文，例如 hip / 苹果'
 };
 return text.replace('  <link rel="stylesheet" href="lookup-help.css">' + nl, '')
  .replace('  <script type="module" src="js/lookup-help.js"></script>' + nl, '')
  .replace('单词、句子或描述', oldPrompt[file])
  .replace('普通查词不调用在线翻译或 AI。仅在卓登录后主动选择时，才会使用 AI 解释。',
   file === 'dictionary.html' ? '仅查询本站公开索引，不调用在线翻译或 AI。' : '按 Enter 查询 · 不调用在线翻译或 AI。');
}

export function restoreBeforeWritingCollection(file, text) {
 text = restoreBeforeLookupHelp(file, text);
 if (file === 'sw.js' && text.includes('const route = url.pathname.match(')) text = beforeOfflineFixes(text);
 const additions = writingAdditions[file];
 if (!additions?.some(line => text.includes(line))) return text;
 const eol = text.includes('\r\n') ? '\r\n' : '\n';
 for (const line of additions) {
  const fullLine = line + eol;
  assert.equal(text.split(fullLine).length, 2, file + ': exact writing collection addition');
  text = text.replace(fullLine, '');
 }
 return text;
}

function authenticate(text,pins,label){const bytes=Buffer.from(text),hash=createHash('sha256').update(bytes).digest('hex');assert(pins.some(([length,sha])=>bytes.length===length&&hash===sha),label+': release125 shell snapshot changed');}
export function restoreSearchRelease125Shell(file,text){const entry=entries.get(file);if(!entry)return text;text=restoreBeforeWritingCollection(file,text);authenticate(text,entry.pins,file);assert.equal(text.split(entry.current).length,2,'Exactly one125 entry URL');return text.replace(entry.current,entry.previous);}
export function restoreSearchRelease125ServiceWorkerShell(text){text=restoreBeforeWritingCollection('sw.js',text);authenticate(text,workerPins,'sw.js');const eol=text.includes('\r\n')?'\r\n':'\n',anchor='const SHELL = ['+eol,prefix=SEARCH_RELEASE_125_URLS.map(url=>'  '+JSON.stringify(url)+',').join(eol)+eol+eol;assert.equal(text.split(anchor+prefix).length,2,'Exactly one26-URL125 prefix');return text.replace(anchor+prefix,anchor);}
export function restoreSearchRelease125AssetIfCurrent(file,text){text=restoreSearchRelease125ModuleIfCurrent(file,text);const entry=entries.get(file);if(entry&&text.includes(entry.current))return restoreSearchRelease125Shell(file,text);return file==='sw.js'&&SEARCH_RELEASE_125_URLS.some(url=>text.includes(JSON.stringify(url)))?restoreSearchRelease125ServiceWorkerShell(text):text;}
