import { searchExpandedDictionary, preloadExpandedDictionary, searchRelatedChineseDictionary } from "./expanded-dictionary.js?v=126";
import { chineseSearchPlan } from "./chinese-search.js?v=95";
import { personalWordbookUrl } from "./runtime-config.js?v=77";
import { normalizeSuggestionQuery } from "./dictionary-query-normalization.js?v=114";
import { queryScopedCollectionPlan, queryScopedBindingForQuery } from "./query-scoped-senses.js?v=126";
import { learningExampleSourceLabel } from "./example-source-label.js";

// Queries live in the fragment only. No form control has a name, so even the
// no-JavaScript form fallback cannot put a word into a request's query string.
export function initialDictionaryQuery(hash) {
  if (typeof hash !== "string" || hash.length > 2500) return "";
  const raw = hash.replace(/^#/u, "").split("&").find(item => item.startsWith("q="));
  if (!raw) return "";
  try {
    const query = decodeURIComponent(raw.slice(2).replace(/\+/gu, " "));
    return query.length <= 200 && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(query) ? query : "";
  } catch { return ""; }
}

export function numberedDictionaryMeaning(value) {
  if (!value) return "";
  return /^\s*(?:[①-⑳]|\d+[.、])/u.test(value) ? value : `① ${value}`;
}

// The disclosure already supplies its own list ordinal. Hide only one leading
// source sense marker in its preview; keep stored definitions and inner points.
export function dictionaryExampleMeaningLabel(value) {
  return value.replace(/^\s*(?:[①-⑳]|[1-9]\d?[.、](?!\d))\s*/u, "");
}

// Source newlines are sense boundaries; semicolons may only separate synonyms.
export function dictionaryMeaningLines(value) {
  return numberedDictionaryMeaning(value).split(/\r?\n/u).filter(line => line.trim());
}

export function dictionaryChoicePreview(value) {
  const characters = Array.from(value.replace(/\s+/gu, " ").trim());
  return characters.length > 80 ? `${characters.slice(0, 80).join("")}…` : characters.join("");
}

// A reviewed query sense is a better disambiguation hint than the first of
// several unrelated meanings. This never replaces the complete source card.
export function dictionaryChoiceDescription(entry) {
  const contextual = entry?.matchType === "mention" || entry?.matchType === "compound";
  return dictionaryChoicePreview(!contextual && typeof entry?.matchedSense === "string" && entry.matchedSense.trim()
    ? entry.matchedSense : entry?.meaning || "");
}

/** Rank examples for the selected sense without altering their source data. */
export function dictionaryExampleSensePlan(entry, result) {
  const senses = Array.isArray(entry?.senses) ? entry.senses : [];
  const scoped = typeof result?.matchedPartOfSpeech === "string" && Boolean(result.matchedPartOfSpeech.trim())
    && typeof result?.matchedSense === "string" && Boolean(result.matchedSense.trim());
  if (!scoped) return { scoped: false, hasMatch: false,
    items: senses.map((sense, index) => ({ sense, matched: false, open: index === 0, label: "" })) };
  // Shared Chinese wording is not proof of an identical example sense: a
  // building's foundation and an abstract basis can both be called 基础.
  // Only IDs reviewed for this particular head and query sense may open.
  // Bind the complete reviewed content too: a newer example manifest may
  // reuse an ID while an older application graph is still cached offline.
  const reviewedIds = new Set(Array.isArray(result.matchedExampleSenseIds)
    ? result.matchedExampleSenseIds.filter(id => typeof id === "string" && id.trim()) : []);
  const proofs = Array.isArray(result.matchedExampleSenseEvidence) ? result.matchedExampleSenseEvidence : [];
  const validHead = value => typeof value === "string" && value.length <= 200 && Boolean(value.trim())
    && /[\p{Script=Latin}\d]/u.test(value) && !/[<>\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(value)
    && !/javascript\s*:/iu.test(value);
  const sameHead = validHead(entry?.term) && validHead(result.term) && entry.term === result.term;
  const targetRole = ["noun", "verb", "adjective", "adverb"].includes(result.matchedPartOfSpeech)
    ? result.matchedPartOfSpeech : null;
  const roleOf = value => {
    if (typeof value !== "string" || value.length > 200 || /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(value)) return null;
    const roles = new Set(value.normalize("NFKC").toLowerCase().match(/\b(?:noun|verb|adjective|adverb)\b/gu) || []);
    return roles.size === 1 ? [...roles][0] : null;
  };
  const matchesProof = sense => sameHead && targetRole && roleOf(sense.partOfSpeech) === targetRole
    && reviewedIds.has(sense.id) && proofs.some(proof => proof?.id === sense.id
    && proof.partOfSpeech === sense.partOfSpeech && proof.meaningZh === sense.meaningZh
    && Array.isArray(proof.examples) && Array.isArray(sense.examples) && proof.examples.length === sense.examples.length
    && sense.examples.every((example, index) => typeof example?.en === "string" && typeof example?.zh === "string"
      && example.en === proof.examples[index]?.en && example.zh === proof.examples[index]?.zh));
  const items = senses.map(sense => ({ sense, matched: Boolean(matchesProof(sense)), open: false }));
  // Sorting this new wrapper array preserves every original sense, example,
  // provenance field and relative order within the matching/other partitions.
  items.sort((a, b) => Number(b.matched) - Number(a.matched));
  items.forEach((item, index) => { item.open = index === 0 && item.matched;
    item.label = item.matched ? "本次义项" : "其他义项"; });
  return { scoped: true, hasMatch: items.some(item => item.matched), items };
}

function renderMeaning(document, target, value) {
  target.replaceChildren();
  dictionaryMeaningLines(value).forEach(line => {
    const paragraph = document.createElement("p"); paragraph.className = "meaning-line";
    paragraph.textContent = line; target.append(paragraph);
  });
}

export function personalDictionaryLink(term, targetLocation = globalThis.location, result) {
  let query = term;
  if (result !== undefined) {
    const ownData = key => {
      const descriptor = result && typeof result === "object" ? Object.getOwnPropertyDescriptor(result, key) : null;
      return descriptor?.enumerable && Object.hasOwn(descriptor, "value") ? descriptor.value : undefined;
    };
    if (ownData("term") !== term) return null;
    const plan = queryScopedCollectionPlan(result);
    if (plan?.requiresScopedCollection || ownData("source") === "卓式词典·义项补充") {
      // The recipient understands lookup text, so replay this exact approved
      // Chinese alias instead of silently reopening the English head default.
      const alias = ownData("matchedChinese"), binding = queryScopedBindingForQuery(alias);
      if (!plan?.selection || !binding || binding.term !== term || !binding.row.chineseAliases.includes(alias)
        || plan.selection.id !== binding.id || plan.selection.rowSha256 !== binding.rowSha256) return null;
      query = alias;
    }
  }
  const target = new URL(personalWordbookUrl(targetLocation));
  target.hash = `lookup=${encodeURIComponent(query)}`;
  return target.href;
}

export function ownerDictionaryLink(term = "", targetLocation = globalThis.location, result) {
  const href = personalDictionaryLink(term, targetLocation, result);
  if (!href) return null;
  const target = new URL(href);
  target.searchParams.set("auth", "owner");
  return target.href;
}

export function createDictionaryCountLoader({ preload = preloadExpandedDictionary, onChange = () => {} } = {}) {
  let pending = null;
  return () => {
    if (pending) return pending;
    pending = Promise.resolve().then(() => preload()).then(manifest => {
      onChange(manifest.counts.records); return true;
    }).catch(() => { onChange(null); return false; }).finally(() => { pending = null; });
    return pending;
  };
}

function queryError(error) {
  if (error?.code === "ambiguous_dictionary_match") return "这个形式对应多个词或语境，请输入英文原形；没有自动选取。";
  if (error?.code === "dictionary_timeout") return "读取词典超时，请重试。";
  if (/^请输入|^中文查询请/u.test(error?.message || "")) return error.message;
  return "暂时无法读取词典，请检查网络后重新查询。";
}

// Optional suggestions are loaded only after an exact, successful miss. They
// never turn an approximate match into a definition or write to a wordbook.
async function defaultDictionarySuggestions(input, { signal } = {}) {
  const module = await import("./dictionary-suggestions.js?v=125");
  const manifest = await preloadExpandedDictionary({ signal, timeoutMs: 3000 });
  return module.suggestDictionaryTerms(input, { signal, timeoutMs: 3000, limit: 5, dictionaryVersion: manifest.version });
}

// Spelling candidates apply to Latin input only. A Chinese miss needs keyword
// recovery, never an English spelling download or a briefly flashing panel.
export function isDictionarySpellingQuery(input) {
  return Boolean(normalizeSuggestionQuery(input));
}

export function dictionaryPhraseComponents(input) {
  if (!isDictionarySpellingQuery(input)) return [];
  const words = normalizeSuggestionQuery(input).split(" ");
  if (words.length < 2 || words.length > 8 || words.some(word => !/^[\p{Script=Latin}\p{M}]+(?:['’\-][\p{Script=Latin}\p{M}]+)*$/u.test(word))) return [];
  const grammar = new Set(["a", "an", "the", "to", "of", "in", "on", "at", "for", "with", "and", "or", "by"]);
  return [...new Set(words.filter(word => !grammar.has(word.toLowerCase())))].slice(0, 5);
}

/** Sequence + abort guards also protect against a late, abort-ignoring loader. */
export function createDictionaryController({ search = searchExpandedDictionary, suggest = defaultDictionarySuggestions,
  relatedSearch = async () => ({ results: [], hasMore: false }), onChange = () => {} } = {}) {
  let sequence = 0, pending = null, suggestionPending = null, relatedPending = null, morePending = null;
  let directResults = [], relatedResults = [], directHasMore = false, relatedHasMore = false, nextOffset = 0, directCoverage = null, relatedIntegrated = false;
  let state = { phase: "idle", input: "", previousResult: null, results: [], selectedIndex: 0, hasMore: false, canLoadMore: false,
    coverage: null, relatedIntegrated: false, morePhase: "idle", message: "", suggestions: [], suggestionPhase: "idle", relatedPhase: "idle" };
  function publish(next) { state = { ...state, ...next }; onChange(state); return state; }
  function stop() { sequence++; pending?.abort(); pending = null; suggestionPending?.abort(); suggestionPending = null;
    relatedPending?.abort(); relatedPending = null; morePending?.abort(); morePending = null; }
  function resetPages() { directResults = []; relatedResults = []; directHasMore = false; relatedHasMore = false; nextOffset = 0; directCoverage = null; relatedIntegrated = false; }
  function resultState() {
    const selected = state.results[state.selectedIndex]?.term, seen = new Set();
    const results = [...directResults, ...relatedResults].filter(row => !seen.has(row.term) && seen.add(row.term));
    return { results, selectedIndex: Math.max(0, results.findIndex(row => row.term === selected)),
      hasMore: directHasMore || relatedHasMore, coverage: directCoverage, relatedIntegrated,
      canLoadMore: !["limited", "basic"].includes(directCoverage) && directHasMore && nextOffset > 0 };
  }
  function resultMessage(results, hasMore, canLoadMore) {
    if (directCoverage === "limited") return "当前仅显示部分匹配，完整检索索引尚未更新，请刷新后重试。";
    if (directCoverage === "basic") return "当前仅显示已验证的词组结果，完整中文检索暂不可用，请重试查询。";
    return results.length ? (results.length === 1 && !hasMore ? "已找到词条。"
      : `已显示 ${results.length} 项${canLoadMore ? "，可继续查看更多"
        : hasMore ? "，部分近义关联未展开，可换更具体的中文继续查" : "，选择词条查看"}。`)
      : hasMore ? `候选较多，当前范围尚未确认匹配。${canLoadMore ? "可继续查看更多，或用" : "请用"}更具体的中文释义查询。`
        : /\p{Script=Han}/u.test(state.input) ? "没有找到对应释义。试试更短的中文关键词，或输入英文单词、短语。"
          : "没有找到对应词条。请检查拼写，或使用英文原形。";
  }
  function pageOffset(response, offset, length) {
    return Number.isSafeInteger(response.nextOffset) && response.nextOffset > offset
      ? response.nextOffset : offset + length;
  }
  function change(input) {
    const previous = state.phase === "ready" && state.results[state.selectedIndex]
      ? { query: state.input, result: state.results[state.selectedIndex] } : state.previousResult;
    stop(); resetPages();
    return publish({ input, phase: "idle", previousResult: typeof input === "string" && input.trim() ? previous : null,
      results: [], selectedIndex: 0, hasMore: false, canLoadMore: false,
      coverage: null, relatedIntegrated: false, morePhase: "idle", message: "", suggestions: [], suggestionPhase: "idle", relatedPhase: "idle" });
  }
  function cancel() {
    if (morePending) {
      stop();
      return publish({ morePhase: "idle", relatedPhase: state.relatedPhase === "loading" ? "idle" : state.relatedPhase,
        message: "已停止加载，已显示的词条可继续查看。" });
    }
    stop();
    resetPages();
    return publish({ phase: "cancelled", previousResult: null, results: [], selectedIndex: 0, hasMore: false, canLoadMore: false,
      coverage: null, relatedIntegrated: false, morePhase: "idle", message: "已停止查询。", suggestions: [], suggestionPhase: "idle", relatedPhase: "idle" });
  }
  function startRelated(input, current) {
    if (relatedIntegrated) return;
    if (!chineseSearchPlan(input.normalize("NFKC").replace(/^[\p{P}\p{Z}]+|[\p{P}\p{Z}]+$/gu, "").trim())) return;
    const controller = new AbortController(); relatedPending = controller;
    publish({ relatedPhase: "loading" });
    // Direct meanings and their save links are ready before optional associations.
    // Late associations append only; they never change a user's selected card.
    void Promise.resolve().then(() => {
      if (current !== sequence || controller.signal.aborted) return { results: [] };
      return relatedSearch(input, { signal: controller.signal, limit: 8, timeoutMs: 5000 });
    }).then(response => {
      if (current !== sequence || controller.signal.aborted) return;
      const seen = new Set(directResults.map(row => row.term));
      const extra = (Array.isArray(response?.results) ? response.results : []).filter(row => {
        if (!row || row.matchType !== "related" || typeof row.term !== "string" || !row.term.trim()
          || typeof row.matchedChinese !== "string" || seen.has(row.term)) return false;
        seen.add(row.term); return true;
      }).slice(0, 8);
      relatedResults = extra; relatedHasMore = Boolean(response?.hasMore);
      const next = resultState();
      publish({ relatedPhase: "ready", ...next,
        ...(extra.length ? { phase: "ready", message: `${resultMessage(next.results, next.hasMore, next.canLoadMore)}近义关联已单独标注。` }
          : !next.results.length && response?.hasMore ? { phase: "refine", message: directCoverage === "limited"
            ? resultMessage(next.results, next.hasMore, next.canLoadMore)
            : "相关候选较多，当前范围尚未确认匹配。请用更具体的中文释义继续查。" } : {}) });
    }).catch(() => {
      if (current === sequence && !controller.signal.aborted) publish({ relatedPhase: "error" });
    }).finally(() => { if (current === sequence) relatedPending = null; });
  }
  function startSuggestions(input, current) {
    const controller = new AbortController(); suggestionPending = controller;
    publish({ suggestions: [], suggestionPhase: "loading" });
    // Do not await this sidecar: the input and submit button are already usable,
    // and the successful missing-word query can complete independently.
    void Promise.resolve().then(() => {
      if (current !== sequence || controller.signal.aborted) return [];
      return suggest(input, { signal: controller.signal, limit: 5, timeoutMs: 3000 });
    }).then(candidates => {
      if (current !== sequence || controller.signal.aborted) return;
      const seen = new Set();
      const suggestions = (Array.isArray(candidates) ? candidates : []).filter(candidate => {
        if (typeof candidate?.term !== "string" || !candidate.term.trim() || candidate.term.length > 200
          || /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(candidate.term) || seen.has(candidate.term)) return false;
        seen.add(candidate.term); return true;
      }).slice(0, 5);
      publish({ suggestions, suggestionPhase: "ready" });
    }).catch(() => {
      if (current === sequence && !controller.signal.aborted) publish({ suggestions: [], suggestionPhase: "error" });
    }).finally(() => { if (current === sequence) suggestionPending = null; });
  }
  async function submit(input = state.input) {
    if (state.phase === "loading" && input === state.input) return false;
    stop(); resetPages();
    const current = sequence, controller = new AbortController(); pending = controller;
    publish({ input, phase: "loading", previousResult: null, results: [], selectedIndex: 0, hasMore: false, canLoadMore: false,
      coverage: null, relatedIntegrated: false, morePhase: "idle", message: "正在查询…", suggestions: [], suggestionPhase: "idle", relatedPhase: "idle" });
    try {
      const response = await search(input, { signal: controller.signal, limit: 20, offset: 0 });
      if (current !== sequence || controller.signal.aborted) return false;
      directResults = response.results.slice(0, 20); directHasMore = Boolean(response.hasMore || response.results.length > 20);
      relatedIntegrated = response.relatedIntegrated === true;
      directCoverage = ["limited", "basic"].includes(response.coverage) ? response.coverage : "full";
      nextOffset = directCoverage === "full" ? pageOffset(response, 0, directResults.length) : 0;
      const next = resultState();
      publish({ phase: next.results.length ? "ready" : next.hasMore || directCoverage === "limited" ? "refine" : "empty", ...next,
        relatedPhase: relatedIntegrated ? "ready" : "idle", message: resultMessage(next.results, next.hasMore, next.canLoadMore) });
      const { results, hasMore } = next;
      if (!results.length && !hasMore && directCoverage === "full" && isDictionarySpellingQuery(input)) startSuggestions(input, current);
      if (!relatedIntegrated) startRelated(input, current);
      return true;
    } catch (error) {
      if (current !== sequence || controller.signal.aborted) return false;
      publish({ phase: error?.name === "AbortError" ? "cancelled" : "error", previousResult: null, results: [], selectedIndex: 0, hasMore: false, canLoadMore: false,
        message: error?.name === "AbortError" ? "已停止查询。" : queryError(error) });
      return false;
    } finally { if (current === sequence) pending = null; }
  }
  async function loadMore() {
    if (!state.canLoadMore || morePending || pending || !["ready", "refine"].includes(state.phase)) return false;
    const current = sequence, input = state.input, offset = nextOffset, controller = new AbortController(); morePending = controller;
    publish({ morePhase: "loading", message: "正在加载更多，已显示的词条可继续查看…" });
    try {
      const response = await search(input, { signal: controller.signal, limit: 20, offset });
      if (current !== sequence || controller.signal.aborted) return false;
      // A release mismatch can fall back to an old bounded scan. Its offsets
      // are not pages of the global ranking, so keep the current verified list.
      if (["limited", "basic"].includes(response.coverage)) {
        directCoverage = response.coverage; nextOffset = 0;
        const next = resultState();
        publish({ ...next, morePhase: "idle", message: resultMessage(next.results, next.hasMore, false) });
        return true;
      }
      const page = response.results.slice(0, 20), after = pageOffset(response, offset, page.length);
      if (response.hasMore && after <= offset) throw new Error("Invalid dictionary page.");
      const seen = new Set(directResults.map(row => row.term));
      directResults = [...directResults, ...page.filter(row => !seen.has(row.term) && seen.add(row.term))];
      directHasMore = Boolean(response.hasMore || response.results.length > 20); nextOffset = after;
      const next = resultState();
      publish({ ...next, morePhase: "idle", phase: next.results.length ? "ready" : next.hasMore ? "refine" : "empty",
        message: resultMessage(next.results, next.hasMore, next.canLoadMore) });
      return true;
    } catch (error) {
      if (current !== sequence || controller.signal.aborted) return false;
      publish({ morePhase: "error", message: "暂时无法加载更多；已显示的词条仍可查看，请重试。" });
      return false;
    } finally { if (morePending === controller) morePending = null; }
  }
  function select(index) {
    if (state.phase !== "ready" || !Number.isSafeInteger(index) || index < 0 || index >= state.results.length) return false;
    publish({ selectedIndex: index }); return true;
  }
  return { change, cancel, submit, loadMore, select, getState: () => state };
}

function sourceLine(document, result) {
  const line = document.createElement("p"); line.className = "source";
  line.append("来源：");
  let url;
  try { url = new URL(result.url); } catch { /* No untrusted URL is rendered. */ }
  if (url?.protocol === "https:" && !url.username && !url.password) {
    const link = document.createElement("a"); link.href = url.href; link.target = "_blank"; link.rel = "noopener noreferrer";
    link.textContent = result.source; line.append(link);
  } else line.append(result.source);
  if (result.license) line.append(` · ${result.license}`);
  return line;
}

export function mountDictionaryPage(document, window) {
  const get = id => document.getElementById(id);
  const form = get("dictionary-form"), input = get("dictionary-query"), submit = get("dictionary-submit"), cancel = get("dictionary-cancel");
  const status = get("dictionary-status"), result = get("dictionary-result"), choices = get("dictionary-choices");
  const suggestionPanel = get("dictionary-suggestion-panel"), suggestionStatus = get("dictionary-suggestion-status");
  const suggestionList = get("dictionary-suggestions");
  const count = get("dictionary-count"), resultsRegion = get("dictionary-results"), heading = get("dictionary-term");
  const choiceDisclosure = get("dictionary-choice-disclosure");
  const searchPanel = get("dictionary-search-panel"), header = document.querySelector(".app-header");
  const displayContext = get("dictionary-display-context"), recovery = get("dictionary-recovery");
  const components = get("dictionary-components"), clear = get("dictionary-clear");
  document.documentElement.classList.add("dictionary-search-shell");
  function measureSearch() {
    const headerHeight = header?.getBoundingClientRect().height || 0;
    const searchHeight = searchPanel?.getBoundingClientRect().height || 0;
    document.documentElement.style.setProperty("--dictionary-search-clearance", `${Math.ceil(headerHeight + searchHeight + 24)}px`);
    const visibleHeight = window.visualViewport?.height || window.innerHeight;
    document.documentElement.style.setProperty("--dictionary-visible-height", `${Math.round(visibleHeight)}px`);
    document.body.classList.toggle("dictionary-keyboard-open", visibleHeight < window.innerHeight * .75);
  }
  const resize = window.ResizeObserver ? new window.ResizeObserver(measureSearch) : null;
  if (header) resize?.observe(header);
  if (searchPanel) resize?.observe(searchPanel);
  window.addEventListener("resize", measureSearch);
  window.visualViewport?.addEventListener?.("resize", measureSearch);
  measureSearch();
  const compactChoices = window.matchMedia?.("(max-width: 860px)");
  let lastChoiceQuery = null;
  function resetChoiceDisclosure() {
    const open = !compactChoices?.matches;
    const hidesFocus = !open && choices.contains(document.activeElement);
    choiceDisclosure.open = open;
    if (hidesFocus) heading.focus({ preventScroll: true });
  }
  compactChoices?.addEventListener?.("change", resetChoiceDisclosure);
  resetChoiceDisclosure();
  let lastResults = null, lastSelected = null;
  const examplePanel = get("dictionary-example-panel"), exampleStatus = get("dictionary-example-status");
  const exampleSource = get("dictionary-example-source");
  const exampleContent = get("dictionary-example-content"), exampleRetry = get("dictionary-example-retry");
  let exampleSequence = 0, exampleController = null, exampleModule = null;
  function renderExamples(state) {
    examplePanel.hidden = state.phase === "idle" || state.phase === "missing";
    examplePanel.setAttribute("aria-busy", String(state.phase === "loading"));
    exampleStatus.textContent = state.message; exampleRetry.hidden = state.phase !== "error";
    exampleContent.replaceChildren();
    if (state.phase !== "ready") return;
    if (exampleSource) exampleSource.textContent = [...new Set(state.entry.senses.map(sense => learningExampleSourceLabel(sense.source)))].join("；");
    const plan = dictionaryExampleSensePlan(state.entry, lastSelected);
    if (plan.scoped && !plan.hasMatch) exampleStatus.textContent = "当前义项暂无匹配例句，以下为其他词义例句。";
    plan.items.forEach(({ sense, open, label }, index) => {
      const details = document.createElement("details"); details.className = "example-sense"; details.open = open;
      const summary = document.createElement("summary"); summary.textContent = `${index + 1}. ${label ? `${label}：` : ""}${sense.partOfSpeech} · ${dictionaryExampleMeaningLabel(sense.meaningZh)}`;
      const list = document.createElement("ol");
      sense.examples.forEach(example => {
        const item = document.createElement("li"), en = document.createElement("p"), zh = document.createElement("p");
        en.lang = "en"; en.textContent = example.en; zh.lang = "zh-CN"; zh.textContent = example.zh;
        item.append(en, zh); list.append(item);
      });
      details.append(summary, list); exampleContent.append(details);
    });
  }
  function clearExamples() {
    exampleSequence++; exampleController?.clear();
    renderExamples({ phase: "idle", message: "" });
  }
  function showExamples(term) {
    clearExamples(); const current = exampleSequence;
    renderExamples({ phase: "loading", message: "正在读取学习例句…" });
    // Do not add a JS/data dependency to the critical meaning/CTA path. A late
    // import/download is guarded separately from the primary query controller.
    exampleModule ||= import("./dictionary-examples-current-v4.js?v=126");
    void exampleModule.then(module => {
      if (current !== exampleSequence || lastSelected?.term !== term) return;
      exampleController ||= module.createDictionaryExamplesController({ onChange: renderExamples });
      void exampleController.show(term, { savedEntry: lastSelected });
    }).catch(() => {
      exampleModule = null;
      if (current === exampleSequence && lastSelected?.term === term) renderExamples({ phase: "error", message: "例句暂不可用，词义查询不受影响。" });
    });
  }
  exampleRetry.addEventListener("click", () => { if (lastSelected) showExamples(lastSelected.term); });
  get("dictionary-personal-link").href = personalWordbookUrl(window.location);
  const refreshCount = createDictionaryCountLoader({ onChange(total) {
    count.textContent = total === null ? "词条数量暂不可用，仍可重试查词" : `${new Intl.NumberFormat("zh-CN").format(total)} 个词条`;
  } });

  const controller = createDictionaryController({ relatedSearch: searchRelatedChineseDictionary, onChange(state) {
    if (state.input !== lastChoiceQuery) { lastChoiceQuery = state.input; resetChoiceDisclosure(); }
    const busy = state.phase === "loading";
    const previous = state.phase === "idle" ? state.previousResult : null;
    const selected = state.phase === "ready" ? state.results[state.selectedIndex] : previous?.result || null;
    clear.hidden = !state.input;
    displayContext.hidden = !previous;
    displayContext.textContent = previous ? `当前仍显示“${dictionaryChoicePreview(previous.query)}”的结果；按 Enter 查询新输入。` : "";
    recovery.hidden = state.phase !== "empty";
    components.replaceChildren();
    const parts = state.phase === "empty" ? dictionaryPhraseComponents(state.input) : [];
    get("dictionary-component-title").hidden = parts.length === 0;
    parts.forEach(term => {
      const button = document.createElement("button"); button.type = "button";
      button.className = "quiet-button"; button.lang = "en"; button.textContent = term;
      button.addEventListener("click", () => { input.value = term; controller.change(term); void run(); });
      components.append(button);
    });
    submit.disabled = busy; submit.textContent = busy ? "查询中…" : "查词";
    cancel.hidden = !busy && state.morePhase !== "loading";
    resultsRegion.setAttribute("aria-busy", String(busy || state.morePhase === "loading"));
    status.textContent = state.message; status.dataset.phase = ["limited", "basic"].includes(state.coverage) ? state.coverage : state.phase;
    const relatedStatus = get("dictionary-related-status");
    relatedStatus.textContent = state.relatedPhase === "loading" ? "正在补充近义关联，不影响查看已有释义…"
      : state.relatedPhase === "error" ? "近义关联暂不可用；已有释义仍可使用。"
        : state.results.some(row => row.matchType === "related") ? "近义关联仅供找词，具体含义和用法请看原释义。" : "";
    relatedStatus.hidden = !relatedStatus.textContent;
    suggestionPanel.hidden = state.suggestionPhase === "idle" || (state.suggestionPhase === "ready" && !state.suggestions.length);
    suggestionPanel.setAttribute("aria-busy", String(state.suggestionPhase === "loading"));
    suggestionStatus.textContent = state.suggestionPhase === "loading" ? "正在查找相近拼写…"
      : state.suggestionPhase === "error" ? "拼写建议暂不可用；可修改输入后重试。"
        : state.suggestions.length ? `找到 ${state.suggestions.length} 个拼写建议。` : "";
    suggestionList.replaceChildren();
    state.suggestions.forEach(candidate => {
      const item = document.createElement("li"), button = document.createElement("button");
      button.type = "button"; button.lang = "en"; button.textContent = candidate.term;
      button.dataset.dictionarySuggestion = candidate.term;
      button.addEventListener("click", () => {
        input.value = candidate.term; controller.change(candidate.term); void run();
      });
      item.append(button); suggestionList.append(item);
    });
    get("dictionary-owner-link").href = ownerDictionaryLink(state.input, window.location);
    result.hidden = !selected;
    // Reserve the compact switcher while related results are pending, rather
    // than inserting a large list above a definition the reader has started.
    get("dictionary-choice-panel").hidden = state.phase !== "ready" && !state.canLoadMore
      || state.results.length < 2 && state.relatedPhase !== "loading" && !state.canLoadMore;
    if (state.results !== lastResults) {
      const focusedTerm = choices.contains(document.activeElement) ? document.activeElement.dataset.dictionaryTerm : undefined;
      lastResults = state.results; choices.replaceChildren();
      state.results.forEach((entry, index) => {
        const item = document.createElement("li"), button = document.createElement("button"); button.type = "button";
        button.dataset.dictionaryTerm = entry.term; button.setAttribute("aria-controls", "dictionary-result");
        const term = document.createElement("strong"); term.textContent = entry.term; term.lang = "en"; button.append(term);
        const meta = document.createElement("span"); meta.className = "choice-meta";
        const pos = document.createElement("span"); pos.className = "choice-pos";
        pos.textContent = entry.matchedPartOfSpeech || entry.partOfSpeech || "词性未标注"; meta.append(pos); button.append(meta);
        const meaning = document.createElement("span"); meaning.className = "choice-meaning";
        meaning.textContent = dictionaryChoiceDescription(entry); button.append(meaning);
        if (entry.matchType === "related") {
          const badge = document.createElement("span"); badge.className = "related-badge";
          badge.textContent = `近义关联：${entry.matchedChinese}`; meta.append(badge);
        } else if (entry.matchType === "mention" || entry.matchType === "compound") {
          const badge = document.createElement("span"); badge.className = "context-badge";
          badge.textContent = entry.matchType === "mention" ? "解释中提及" : "相关释义"; meta.append(badge);
        }
        button.addEventListener("click", () => {
          controller.select(index);
          if (compactChoices?.matches) choiceDisclosure.open = false;
          heading.focus({ preventScroll: true });
          heading.scrollIntoView({ block: "nearest" });
        });
        item.append(button); choices.append(item);
      });
      if (focusedTerm !== undefined) [...choices.querySelectorAll("button")]
        .find(button => button.dataset.dictionaryTerm === focusedTerm)?.focus({ preventScroll: true });
    }
    [...choices.querySelectorAll("button")].forEach((button, index) => button.setAttribute("aria-pressed", String(index === state.selectedIndex)));
    get("dictionary-choice-count").textContent = state.results.length ? `${state.results.length} 项` : "";
    const more = get("dictionary-more");
    more.hidden = !state.canLoadMore; more.disabled = state.morePhase === "loading";
    more.textContent = state.morePhase === "loading" ? "加载中…" : state.morePhase === "error" ? "重试加载更多" : "查看更多";
    if (!selected) {
      clearExamples();
      heading.textContent = ""; get("dictionary-pos").textContent = ""; get("dictionary-meaning").textContent = "";
      get("dictionary-source").replaceChildren(); get("dictionary-variants").replaceChildren();
      get("dictionary-add").removeAttribute("href"); lastSelected = null; return;
    }
    const add = get("dictionary-add");
    const addHref = previous ? null : personalDictionaryLink(selected.term, window.location, selected);
    if (!addHref) {
      add.removeAttribute("href"); add.setAttribute("aria-disabled", "true"); add.tabIndex = -1;
    } else {
      add.href = addHref;
      add.removeAttribute("aria-disabled"); add.removeAttribute("tabindex");
    }
    if (selected === lastSelected) return;
    lastSelected = selected;
    heading.textContent = selected.term; get("dictionary-pos").textContent = selected.partOfSpeech || "词性未标注";
    renderMeaning(document, get("dictionary-meaning"), selected.meaning);
    const relatedMatch = get("dictionary-related-match");
    const contextual = selected.matchType === "mention" || selected.matchType === "compound";
    relatedMatch.hidden = selected.matchType !== "related" && !selected.matchedSense && !contextual;
    relatedMatch.textContent = contextual
      ? `${selected.matchType === "mention" ? "解释中提及" : "相关释义"}${selected.matchedChinese ? `：“${selected.matchedChinese}”` : ""}，请按完整词义判断。`
      : selected.matchedSense
        ? `${selected.matchType === "related" ? `近义关联：${selected.matchedChinese} · ` : "本次匹配："}${selected.matchedPartOfSpeech} · ${selected.matchedSense}（限此义项）`
        : selected.matchType === "related" ? `近义关联：${selected.matchedChinese}（不代表可直接互换）` : "";
    const matched = get("dictionary-matched-form"); matched.hidden = !selected.matchedForm;
    matched.textContent = selected.matchedForm ? `查询形式：${selected.matchedForm}` : "";
    const provenance = sourceLine(document, selected); get("dictionary-source").replaceChildren(...provenance.childNodes);
    const variants = get("dictionary-variants"); variants.replaceChildren();
    const alternatives = selected.alternatives || [], panel = get("dictionary-variant-panel");
    panel.hidden = alternatives.length === 0; panel.open = false;
    get("dictionary-variant-summary").textContent = `其他来源释义（${alternatives.length}）`;
    alternatives.forEach((alternative, index) => {
      const section = document.createElement("section"); section.className = "variant";
      const title = document.createElement("h3"); title.textContent = alternative.source || `来源 ${index + 1}`;
      const pos = document.createElement("p"); pos.className = "part-of-speech"; pos.textContent = alternative.partOfSpeech || "词性未标注";
      const meaning = document.createElement("div"); meaning.className = "meaning"; renderMeaning(document, meaning, alternative.meaning);
      section.append(title, pos, meaning, sourceLine(document, alternative)); variants.append(section);
    });
    showExamples(selected.term);
  } });

  let lastLocation = window.location.href, navigationSequence = 0;
  function writeQueryHistory(query, mode) {
    const href = `${window.location.pathname}${window.location.search}${query ? `#q=${encodeURIComponent(query)}` : ""}`;
    if (mode !== "none") {
      try {
        if (mode === "replace") window.history.replaceState(null, "", href);
        else if (initialDictionaryQuery(window.location.hash) !== query) window.history.pushState(null, "", href);
      } catch { /* Querying still works when browser history is unavailable. */ }
    }
    lastLocation = window.location.href;
  }
  async function run({ historyMode = "push", focusResult = true, query: locationQuery } = {}) {
    const query = typeof locationQuery === "string" ? locationQuery : input.value, currentNavigation = ++navigationSequence;
    const completed = await controller.submit(query);
    if (!completed || controller.getState().input !== query || currentNavigation !== navigationSequence) return;
    // A successful retry may have repaired an initially unavailable manifest.
    // Reusing its cache restores the count without blocking the result or input.
    void refreshCount();
    writeQueryHistory(query, historyMode);
    if (focusResult && controller.getState().phase === "ready") {
      // Present multiple matches before their auto-preview; a single match can
      // take the reader directly to the definition, even above a phone keyboard.
      const target = controller.getState().results.length > 1 && choiceDisclosure.open ? choices.querySelector("button") : heading;
      target.focus({ preventScroll: true }); target.scrollIntoView({ block: "nearest" });
    }
  }
  form.addEventListener("submit", event => { event.preventDefault(); if (!submit.disabled) void run(); });
  input.addEventListener("input", () => { navigationSequence++; controller.change(input.value); });
  clear.addEventListener("click", () => {
    navigationSequence++; input.value = ""; controller.change(""); writeQueryHistory("", "push"); input.focus();
  });
  get("dictionary-edit-query").addEventListener("click", () => { input.focus(); input.select(); });
  get("dictionary-add").addEventListener("click", event => {
    if (get("dictionary-add").getAttribute("aria-disabled") === "true") event.preventDefault();
  });
  cancel.addEventListener("click", () => { controller.cancel(); input.focus(); });
  get("dictionary-more").addEventListener("click", () => void controller.loadMore().then(() => {
    if (get("dictionary-more").hidden && document.activeElement === get("dictionary-more")) heading.focus({ preventScroll: true });
  }));
  window.addEventListener("pagehide", () => controller.cancel());
  function restoreLocation(force = false) {
    if (!force && lastLocation === window.location.href) return;
    lastLocation = window.location.href; navigationSequence++;
    const query = initialDictionaryQuery(window.location.hash);
    // A search input strips CR/LF. Display layout as spaces, but query the
    // validated fragment verbatim so wrapped words reach the engine intact.
    input.value = query.replace(/[\t\r\n]+/gu, " "); controller.change(query);
    if (query) void run({ historyMode: "none", focusResult: false, query });
  }
  window.addEventListener("popstate", () => restoreLocation());
  window.addEventListener("hashchange", () => restoreLocation());
  window.addEventListener("pageshow", event => { if (event.persisted) restoreLocation(true); });

  // The HTML gates native implicit submission until the actual listeners exist.
  // Adopt text typed during module download without clearing it or waiting on data.
  controller.change(input.value);

  // Manifest warming is deliberately independent of form readiness. It never
  // reads an account, downloads every shard, or holds the input disabled.
  void refreshCount();
  const initial = initialDictionaryQuery(window.location.hash);
  if (initial) {
    input.value = initial.replace(/[\t\r\n]+/gu, " "); controller.change(initial);
    void run({ historyMode: "replace", focusResult: false, query: initial });
  }
  return controller;
}

if (typeof document !== "undefined" && typeof window !== "undefined" && document.body?.dataset.page === "dictionary") mountDictionaryPage(document, window);
