// Optional UI adapter. The literal card head is independently authenticated by
// the additive reader; this does not approve arbitrary user-input form aliases.
// Existing selected-sense labels, book passages, cards and learning writes stay
// with their original UI. A failed optional example never blocks a meaning.
import { DICTIONARY_EXAMPLE_SOURCE, createDictionaryExamplesController as legacyController } from './dictionary-examples.js?v=96';
import { createAdditiveExamplesLoader } from './dictionary-examples-additive.js';
import { dictionaryExamplesRelease } from './dictionary-examples-release-v4.js';
import { loadEverydayExamples,hasAssociatedEverydayExampleHead,loadAssociatedEverydayExamples,
  hasSourceCorrectionExampleHead,loadSourceCorrectionExamples,sourceCorrectionLegacyExampleContext,
  matchesSourceCorrectionLegacyDTO } from './everyday-lookup.js?v=125';
import { applyExampleCorrections } from './dictionary-example-corrections.js';
import { selectedGroupOriginalContext, matchesSelectedGroupOriginalDTO, hasSelectedCommonSenseHead } from './selected-common-sense.js?v=125';
import { hasSelectedLegacyExampleHead, selectedLegacyOriginalContext, matchesSelectedLegacyOriginalDTO } from './selected-legacy-examples.js?v=125';
import { queryScopedExamples } from './query-scoped-senses.js?v=126';
export { DICTIONARY_EXAMPLE_SOURCE };
let clients=new WeakMap();
let repairClients=new WeakMap(), componentClients=new WeakMap(), generation=0;
const active=new Set();
// Eight selected roles only; these heads retain their complete valid old DTOs.
const componentHeads=new Set(['respectable','persistently','burden','honor','snuff','fertilize','socialize','claim']);
function componentClient(fetchImpl){
  if(componentClients.has(fetchImpl))return componentClients.get(fetchImpl);
  const started=generation;
  const pending=import('./canonical-example-components.js').then(module=>{
    if(started!==generation)throw Object.assign(new Error('已停止读取例句。'),{name:'AbortError'});
    const client=module.createCanonicalExampleComponents({fetchImpl,loadOriginalEntry:(term,options)=>originalClient(fetchImpl).load(term,options)});
    active.add(client);return client;
  });
  componentClients.set(fetchImpl,pending);
  pending.catch(()=>{if(componentClients.get(fetchImpl)===pending)componentClients.delete(fetchImpl);});
  return pending;
}
async function componentFallback(term,before,fetchImpl,signal){
  const original=await originalClient(fetchImpl).load(term,{signal,lookupQuery:term});
  if(signal?.aborted)throw Object.assign(new Error('已停止读取例句。'),{name:'AbortError'});
  if(before===undefined)return original;
  // Exact old-selected contexts are already authenticated by the immutable
  // original reader and need neither optional component asset to survive.
  if(original?.term===term&&original.senses.some(s=>before.partOfSpeech===s.partOfSpeech&&before.meaning===s.meaningZh))return original;
  try{
    // This data-only fallback can retain an authenticated old card when its
    // optional resolver module is unavailable. New/unrelated contexts get none.
    const {CANONICAL_EXAMPLE_COMPONENTS:table}=await import('./canonical-example-components-data.js');
    if(signal?.aborted)throw Object.assign(new Error('已停止读取例句。'),{name:'AbortError'});
    const row=table.rows.find(r=>r.term===term);
    const allowed=row&&[...row.canonicalContexts,...row.legacyContexts].some(c=>JSON.stringify(c)===JSON.stringify(before));
    if(allowed&&JSON.stringify(original)===JSON.stringify(row.expectedOriginalEntry))return original;
  }catch(error){if(signal?.aborted)throw Object.assign(new Error('已停止读取例句。'),{name:'AbortError'});if(error?.name==='AbortError')throw error;}
  // Both new assets may be absent during a partial offline update. The old
  // canonical context needs genuine existing pins, never caller labels alone.
  const controller=new AbortController(),stop=()=>controller.abort();signal?.addEventListener('abort',stop,{once:true});
  let timer,client,rejectStopped;
  const stopped=new Promise((_,reject)=>{rejectStopped=()=>reject(Object.assign(new Error('已停止读取例句。'),{name:'AbortError'}));});
  controller.signal.addEventListener('abort',rejectStopped,{once:true});if(signal?.aborted)controller.abort();
  const deadline=new Promise(resolve=>{timer=setTimeout(()=>{resolve(null);controller.abort();},5500);});
  const snapshot=JSON.stringify(original);
  const work=(async()=>{
    const [{CANONICAL_EXAMPLE_REPAIRS:release},{createCanonicalSourceClient,canonicalDisplayContexts}]=await Promise.all([
      import('./canonical-example-repairs-data.js'),import('./canonical-example-repair-source.js')]);
    if(controller.signal.aborted)return null;
    if(JSON.stringify(release.pins)!==JSON.stringify(dictionaryExamplesRelease.source))return null;
    client=createCanonicalSourceClient(release.pins,{fetchImpl});active.add(client);
    const record=await client.readLiteral(term,{signal:controller.signal});
    return !controller.signal.aborted&&canonicalDisplayContexts(record).some(c=>JSON.stringify(c)===JSON.stringify(before))
      &&JSON.stringify(original)===snapshot?original:null;
  })();
  try{return await Promise.race([work,deadline,stopped]);}
  catch(error){if(signal?.aborted||error?.name==='AbortError'&&!controller.signal.aborted)throw error;return null;}
  finally{clearTimeout(timer);signal?.removeEventListener('abort',stop);controller.signal.removeEventListener('abort',rejectStopped);controller.abort();client?.close();if(client)active.delete(client);}
}
// Finite literal heads only. The build test checks this list against the
// independently approved table. Do not fetch a new optional module for every
// ordinary card, or make an incomplete offline update disable legacy examples.
const canonicalRepairHeads=new Set(["DEM","E","FOB","M","TB","abbr","aerospace","audio","blur","bootleg","bootstrap","breakaway","bse","carney","cart","cavalier","characterize","cherokee","cleric","contemporary","dairy","deadpan","defeatist","downward","duff","ersatz","etcetera","fact-finding","farrow","feminist","flathead","follow-up","foo","fore","gay","head-on","hieroglyphic","hubble","ice-cream","indie","jettison","knock-on","laundry","melville","midland","molly","monmouth","navajo","offside","offstage","pinky","primo","pro","qed","retro","sabine","sales","savvy","scupper","semiliterate","sheepshead","situationist","sooner","south","starboard","steinway","substantial","sus","swank","thankyou","uptown","wally","wholemeal","wot","x-ray"]);
function originalClient(fetchImpl) {
  let client=clients.get(fetchImpl);
  if(!client){client=createAdditiveExamplesLoader(dictionaryExamplesRelease,{fetchImpl});clients.set(fetchImpl,client);active.add(client);}
  return client;
}
function repairClient(fetchImpl) {
  if(repairClients.has(fetchImpl))return repairClients.get(fetchImpl);
  const started=generation;
  const pending=import('./dictionary-canonical-example-repairs.js').then(module=>{
    if(started!==generation)throw Object.assign(new Error('已停止读取例句。'),{name:'AbortError'});
    const client=module.createCanonicalExampleRepairs({fetchImpl,
      loadOriginalEntry:(term,options)=>originalClient(fetchImpl).load(term,options)});
    active.add(client);return client;
  });
  repairClients.set(fetchImpl,pending);
  pending.catch(()=>{if(repairClients.get(fetchImpl)===pending)repairClients.delete(fetchImpl);});
  return pending;
}
// Snapshot data fields without evaluating a saved card's accessors. Keep the
// full literal head, POS and Chinese meaning; approximate sense overlap cannot
// authorize a replacement example.
function canonicalCard(entry,term) {
  if(!entry||typeof entry!=='object'||Array.isArray(entry)
    || ![Object.prototype,null].includes(Object.getPrototypeOf(entry)))return null;
  const own=(object,key)=>{const d=Object.getOwnPropertyDescriptor(object,key);return d?.enumerable&&Object.hasOwn(d,'value')?d.value:undefined;};
  let meaning=own(entry,'meaning');
  if(meaning&&typeof meaning==='object'&&!Array.isArray(meaning)
    &&[Object.prototype,null].includes(Object.getPrototypeOf(meaning)))meaning=own(meaning,'zh');
  const declared=Object.getOwnPropertyDescriptor(entry,'term');
  const card={term:declared?own(entry,'term'):term,partOfSpeech:own(entry,'partOfSpeech'),meaning};
  return Object.values(card).every(value=>typeof value==='string'&&value.trim())?card:null;
}
function senseText(value) {
  if (typeof value !== 'string') return '';
  return value.split(/\r?\n/u).map(line => line.trim()
    .replace(/^(?:[①-⑳]|\d{1,2}(?:\.(?!\d)|[、)）]))\s*/u, ''))
    .join(' ').normalize('NFKC').replace(/\s+/gu, ' ').trim();
}
function savedSense(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const meaning = typeof entry.meaning === 'string' ? entry.meaning : entry.meaning?.zh;
  const partOfSpeech = senseText(entry.partOfSpeech).toLocaleLowerCase('en-US');
  return partOfSpeech && senseText(meaning) ? { partOfSpeech, meaning: senseText(meaning) } : null;
}
function sameSavedSense(sense, card) {
  return card && senseText(sense.partOfSpeech).toLocaleLowerCase('en-US') === card.partOfSpeech
    && senseText(sense.meaningZh) === card.meaning;
}
export function loadDictionaryExamples(term,{fetchImpl=globalThis.fetch,savedEntry,...options}={}){
  if(typeof fetchImpl!=='function')return Promise.reject(new Error('无法读取学习例句。'));
  if(options.signal?.aborted){const error=new Error('已取消读取例句。');error.name='AbortError';return Promise.reject(error);}
  const queryScoped = queryScopedExamples(term, savedEntry);
  if (queryScoped.recognized) {
    if (Object.keys(options).some(key => key !== 'signal')) return Promise.resolve(null);
    return Promise.resolve(queryScoped.entry).then(entry => {
      if (options.signal?.aborted) throw Object.assign(new Error('已取消读取例句。'), { name: 'AbortError' });
      return queryScopedExamples(term, savedEntry).contextJSON === queryScoped.contextJSON ? entry : null;
    });
  }
  if(hasSourceCorrectionExampleHead(term)){
    if(Object.keys(options).some(key=>key!=='signal'))return Promise.resolve(null);
    const head=loadSourceCorrectionExamples(term)?.term;
    const before=savedEntry===undefined?undefined:canonicalCard(savedEntry,head);
    if(before===null||before&&before.term!==head)return Promise.resolve(null);
    const own=loadSourceCorrectionExamples(term,{context:before});
    const unchanged=()=>savedEntry===undefined||JSON.stringify(canonicalCard(savedEntry,head))===JSON.stringify(before);
    if(own)return Promise.resolve(own).then(value=>options.signal?.aborted
      ?Promise.reject(Object.assign(new Error('已取消读取例句。'),{name:'AbortError'})):unchanged()?value:null);
    const binding=sourceCorrectionLegacyExampleContext(term,before,dictionaryExamplesRelease.source);
    if(!binding)return Promise.resolve(null);
    return originalClient(fetchImpl).load(head,{...options,lookupQuery:head})
      .then(async entry=>{
        const legacy=await applyExampleCorrections(head,entry,{signal:options.signal});
        return unchanged()&&matchesSourceCorrectionLegacyDTO(binding,legacy)?legacy:null;
      }).catch(error=>{if(options.signal?.aborted||error?.name==='AbortError')throw error;return null;});
  }
  if(hasAssociatedEverydayExampleHead(term)){
    if(Object.keys(options).some(key=>key!=='signal'))return Promise.resolve(null);
    const before=savedEntry===undefined?undefined:canonicalCard(savedEntry,term);
    if(before===null||before&&before.term!==term)return Promise.resolve(null);
    const entry=loadAssociatedEverydayExamples(term,{context:before,sourcePins:dictionaryExamplesRelease.source});
    return Promise.resolve(entry).then(result=>options.signal?.aborted
      ?Promise.reject(Object.assign(new Error('已取消读取例句。'),{name:'AbortError'}))
      :savedEntry!==undefined&&JSON.stringify(canonicalCard(savedEntry,term))!==JSON.stringify(before)?null:result);
  }
  if(componentHeads.has(term)){
    if(Object.keys(options).some(key=>key!=='signal'))return Promise.resolve(null);
    const before=savedEntry===undefined?undefined:canonicalCard(savedEntry,term);
    if(before===null||before&&before.term!==term)return Promise.resolve(null);
    return componentClient(fetchImpl).then(client=>client.load(term,{signal:options.signal,savedEntry,lookupQuery:term}))
      .catch(error=>{
        if(options.signal?.aborted)throw Object.assign(new Error('已停止读取例句。'),{name:'AbortError'});
        if(error?.name==='AbortError')throw error;
        // A partial optional-module update must not erase valid base examples.
        return componentFallback(term,before,fetchImpl,options.signal);
      }).then(result=>savedEntry!==undefined&&JSON.stringify(canonicalCard(savedEntry,term))!==JSON.stringify(before)?null:result);
  }
  const oldCard = savedEntry === undefined ? null : canonicalCard(savedEntry, term);
  if (savedEntry !== undefined && hasSelectedCommonSenseHead(term) && (!oldCard || oldCard.term !== term)) return Promise.resolve(null);
  const preserved = oldCard && selectedGroupOriginalContext(term, oldCard);
  if (preserved) {
    // Exact approved old context -> exact original DTO only. A later card edit
    // or a changed immutable DTO cannot borrow this finite preservation route.
    const snapshot = JSON.stringify(oldCard);
    return originalClient(fetchImpl).load(term,{...options,lookupQuery:term}).then(entry =>
      JSON.stringify(canonicalCard(savedEntry,term)) === snapshot
        && matchesSelectedGroupOriginalDTO(preserved,entry) ? entry : null);
  }
  // A selected replacement must keep independently approved old examples on
  // these exact historic card identities. This grants no new pair or source sense.
  if (savedEntry !== undefined && hasSelectedLegacyExampleHead(term)) {
    const context = canonicalCard(savedEntry, term);
    if (!context || context.term !== term) return Promise.resolve(null);
    const binding = selectedLegacyOriginalContext(term, context);
    if (binding) return originalClient(fetchImpl).load(term, { ...options, lookupQuery: term })
      .then(entry => JSON.stringify(canonicalCard(savedEntry, term)) === JSON.stringify(context)
        && matchesSelectedLegacyOriginalDTO(binding, entry) ? entry : null)
      .catch(error => { if (options.signal?.aborted || error?.name === 'AbortError') throw error; return null; });
  }
  if(canonicalRepairHeads.has(term)) {
    const context=savedEntry===undefined?undefined:canonicalCard(savedEntry,term);
    if(context===null)return Promise.resolve(null);
    return repairClient(fetchImpl).then(client=>client.load(term,{signal:options.signal,savedEntry,lookupQuery:term}))
      .then(entry=>savedEntry!==undefined&&JSON.stringify(canonicalCard(savedEntry,term))!==JSON.stringify(context)?null:entry)
      .catch(error=>{if(options.signal?.aborted||error?.name==='AbortError')throw error;return null;});
  }
  const everyday=loadEverydayExamples(term);
  // A new everyday sense must not replace an existing saved homograph: e.g.
  // bench press (a machine) and bench press (the exercise) have the same head.
  // Only exact saved POS/meaning identity authorizes the local fast answer.
  const scoped = Boolean(everyday) && savedEntry !== undefined;
  const card = scoped ? savedSense(savedEntry) : null;
  if(everyday && (!scoped || everyday.senses.some(sense => sameSavedSense(sense, card))))return Promise.resolve(everyday);
  const client=originalClient(fetchImpl);
  return client.load(term,{...options,lookupQuery:term}).then(async entry=>{
    if (!scoped) return applyExampleCorrections(term,entry,{signal:options.signal});
    const selected = entry?.senses.filter(sense => sameSavedSense(sense, card)) || [];
    if (!selected.length) return null;
    // Authenticate corrections against the complete original entry before
    // selecting its saved sense; never hash a filtered or reconstructed DTO.
    const corrected = await applyExampleCorrections(term,entry,{signal:options.signal});
    const ids = new Set(selected.map(sense => sense.id));
    return { ...corrected, senses: corrected.senses.filter(sense => ids.has(sense.id)) };
  });
}
export function createDictionaryExamplesController({load=loadDictionaryExamples,onChange=()=>{}}={}){
  let savedEntry, managedGuard;
  const controller = legacyController({load:(term,options)=>{
    const entry=savedEntry, guard=managedGuard;
    if(guard&&!guard())return Promise.resolve(null);
    return Promise.resolve(load(term,{...options,savedEntry:entry})).then(result=>guard&&!guard()?null:result);
  },onChange});
  return { ...controller,
    show(term, options = {}) {
      // Copy only the display identity now. A later card edit or switch cannot
      // change the meaning associated with an already started async request.
      const entry = options.savedEntry;
      managedGuard=undefined;
      const queryScoped = queryScopedExamples(term, entry);
      if (queryScoped.recognized) {
        // The selected context needs its canonical term and any explicitly
        // declared provenance too. The legacy generic copy below omits them.
        const valid = queryScoped.entry !== null;
        savedEntry = valid ? JSON.parse(queryScoped.contextJSON) : null;
        const identity = queryScoped.contextJSON;
        managedGuard = () => valid && queryScopedExamples(term, entry).contextJSON === identity;
      } else if((canonicalRepairHeads.has(term)||componentHeads.has(term)||hasSelectedCommonSenseHead(term)||hasSelectedLegacyExampleHead(term)||hasAssociatedEverydayExampleHead(term)||hasSourceCorrectionExampleHead(term))&&entry!==undefined){
        savedEntry=canonicalCard(entry,term);
        const identity=JSON.stringify(savedEntry);
        managedGuard=()=>identity!=='null'&&JSON.stringify(canonicalCard(entry,term))===identity;
      } else savedEntry = entry === undefined ? undefined : {
        partOfSpeech: entry?.partOfSpeech,
        meaning: typeof entry?.meaning === 'string' ? entry.meaning : entry?.meaning?.zh,
      };
      return controller.show(term);
    },
    clear() { savedEntry = undefined; managedGuard=undefined; controller.clear(); },
  };
}
export function resetDictionaryExamplesCacheForTests(){
  generation++;for(const client of active)client.close();active.clear();clients=new WeakMap();repairClients=new WeakMap();componentClients=new WeakMap();
}
