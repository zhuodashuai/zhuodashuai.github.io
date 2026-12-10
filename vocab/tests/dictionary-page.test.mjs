import {readPublished125Asset} from '../../tooling/tests/helpers/published125-raw.mjs';
import {restoreSearchRelease125AssetIfCurrent} from '../../tooling/tests/helpers/search-release-125-shell.mjs';
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createDictionaryController, createDictionaryCountLoader, initialDictionaryQuery, numberedDictionaryMeaning, dictionaryMeaningLines, dictionaryChoicePreview, dictionaryChoiceDescription, personalDictionaryLink, ownerDictionaryLink } from "../js/dictionary-app.js";
import { createDictionaryController as createStandaloneDictionaryController } from "../js/dictionary-app-v109.js";

const row = (term = "watch") => ({ term, partOfSpeech: "noun · verb", meaning: "① n. 手表\n② v. 观看", source: "ECDICT", license: "MIT", url: "https://github.com/skywind3000/ECDICT" });
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const createController = options => createDictionaryController({ suggest: async () => [], ...options });
const settleSuggestions = () => new Promise(resolve => setImmediate(resolve));

test("fragment prefilling is bounded, decoded once, and never a search parameter", () => {
  assert.equal(initialDictionaryQuery("#q=by%20some%20fluke"), "by some fluke");
  assert.equal(initialDictionaryQuery("#q=%E7%9B%91%E8%A7%86"), "监视");
  assert.equal(initialDictionaryQuery("#q=24%2F7"), "24/7");
  assert.equal(initialDictionaryQuery("#lookup=watch"), "");
  for (const value of ["#q=%E0%A4%A", `#q=${"a".repeat(201)}`, "#q=word%00", null]) assert.equal(initialDictionaryQuery(value), "");
});

test("link enters the personal book with a canonical fragment, not a write action", () => {
  const local = new URL(personalDictionaryLink("jab at", { href: "http://127.0.0.1:4187/dictionary.html" }));
  assert.equal(local.pathname, "/personal.html"); assert.equal(local.search, ""); assert.equal(local.hash, "#lookup=jab%20at");
  const deployed = new URL(personalDictionaryLink("24/7", { href: "https://zhuodashuai.github.io/vocab/dictionary.html" }));
  assert.equal(deployed.origin, "https://zhuo-wordbook-api.zhuo-wordbook-api.workers.dev");
  assert.equal(deployed.hash, "#lookup=24%2F7");
});

test("owner search enters the fixed authenticated Worker with the query only in the fragment", () => {
  const url = new URL(ownerDictionaryLink("apple", { href: "https://zhuodashuai.github.io/vocab/dictionary.html" }));
  assert.equal(url.origin, "https://zhuo-wordbook-api.zhuo-wordbook-api.workers.dev");
  assert.equal(url.pathname, "/personal.html"); assert.equal(url.search, "?auth=owner"); assert.equal(url.hash, "#lookup=apple");
});

test("meaning numbering is additive only when the source has not numbered it", () => {
  assert.equal(numberedDictionaryMeaning("n. 手表"), "① n. 手表");
  assert.equal(numberedDictionaryMeaning("① n. 手表\n② v. 观看"), "① n. 手表\n② v. 观看");
  assert.equal(numberedDictionaryMeaning("1. 观看\n2. 留意"), "1. 观看\n2. 留意");
  assert.equal(numberedDictionaryMeaning(""), "");
});

test("manifest count failure stays isolated and can recover after a successful lookup retry", async () => {
  let calls = 0, failed = true; const values = [];
  const refresh = createDictionaryCountLoader({ preload: async () => {
    calls++; if (failed) throw new Error("unavailable"); return { counts: { records: 17 } };
  }, onChange: value => values.push(value) });
  const first = refresh(); assert.equal(first, refresh()); assert.equal(await first, false);
  assert.equal(calls, 1); assert.deepEqual(values, [null]);
  failed = false; assert.equal(await refresh(), true); assert.equal(calls, 2); assert.deepEqual(values, [null, 17]);
});

test("meaning rows preserve source numbering and synonym groups without inventing senses", () => {
  assert.deepEqual(dictionaryMeaningLines("① n. 髋部；臀部\n② adj. 时髦的；消息灵通的"), ["① n. 髋部；臀部", "② adj. 时髦的；消息灵通的"]);
  assert.deepEqual(dictionaryMeaningLines("n. 监视；监督"), ["① n. 监视；监督"]);
  assert.deepEqual(dictionaryMeaningLines("1. 原义\r\n\r\n2. 引申义"), ["1. 原义", "2. 引申义"]);
  assert.deepEqual(dictionaryMeaningLines(""), []);
  assert.deepEqual(dictionaryMeaningLines("<img src=x onerror=alert(1)>"), ["① <img src=x onerror=alert(1)>"]);
});

test("candidate previews stay short and readable without changing the full source meaning", () => {
  assert.equal(dictionaryChoicePreview(" ① n. 苹果\n② adj. 苹果的 "), "① n. 苹果 ② adj. 苹果的");
  assert.equal(dictionaryChoicePreview("词".repeat(81)), "词".repeat(80) + "…");
  assert.equal(dictionaryChoicePreview("😀".repeat(81)), "😀".repeat(80) + "…");
  assert.equal(dictionaryChoicePreview(""), "");
});

test("candidate descriptions prefer the scoped sense without mutating the complete source entry", () => {
  const entry = { ...row("foundation"), meaning: "① n. 基础；地基\n② n. 基金会", matchedSense: "建筑物的地基",
    matchedPartOfSpeech: "noun", alternatives: [{ meaning: "创建；创立", partOfSpeech: "noun", source: "other source" }] };
  const before = structuredClone(entry);
  Object.freeze(entry.alternatives[0]); Object.freeze(entry.alternatives); Object.freeze(entry);
  assert.equal(dictionaryChoiceDescription(entry), "建筑物的地基");
  assert.deepEqual(entry, before);
  assert.equal(dictionaryChoiceDescription({ ...entry, matchedSense: " \n " }), dictionaryChoicePreview(entry.meaning));
  assert.equal(dictionaryChoiceDescription({ ...entry, matchedSense: null }), dictionaryChoicePreview(entry.meaning));
  assert.equal(dictionaryChoiceDescription({ matchedSense: "词".repeat(81), meaning: "完整原义" }), "词".repeat(80) + "…");
  assert.equal(dictionaryChoiceDescription({ meaning: " ① n. 苹果\n② adj. 苹果的 " }), "① n. 苹果 ② adj. 苹果的");
  assert.equal(dictionaryChoiceDescription(undefined), "");
});

test("English result preserves all POS, complete meaning and independent source variants", async () => {
  const entry = { ...row(), alternatives: [{ partOfSpeech: "verb", meaning: "留意；密切关注", source: "卓式原创释义（AI复核，精选义项）", license: "original", url: "https://zhuodashuai.github.io/vocab/" }] };
  let call;
  const controller = createController({ search: async (...args) => { call = args; return { results: [entry], hasMore: false }; } });
  await controller.submit("watch");
  assert.equal(call[0], "watch"); assert.equal(call[1].limit, 20); assert.ok(call[1].signal instanceof AbortSignal);
  assert.equal(controller.getState().phase, "ready"); assert.deepEqual(controller.getState().results[0], entry);
  assert.equal(controller.select(-1), false); assert.equal(controller.select(1), false);
});

test("Chinese choices are capped at twenty and retain selected variant POS", async () => {
  const entries = Array.from({ length: 21 }, (_, index) => row(`entry-${index}`));
  entries[1] = { ...entries[1], partOfSpeech: "adjective", meaning: "时髦的", source: "selected source" };
  const controller = createController({ search: async () => ({ results: entries, hasMore: false }) });
  await controller.submit("时髦"); assert.equal(controller.getState().results.length, 20); assert.equal(controller.getState().hasMore, true);
  assert.equal(controller.select(1), true);
  const selected = controller.getState().results[controller.getState().selectedIndex];
  assert.equal(selected.partOfSpeech, "adjective"); assert.equal(selected.source, "selected source");
});

for (const [name, create] of [["reusable", createDictionaryController], ["standalone", createStandaloneDictionaryController]]) {
  test(`${name} integrated related matches use one ranked page stream without the legacy eight-result request`, async () => {
    let legacyCalls = 0;
    const first = [row("direct"), { ...row("related-first"), matchType: "related", matchedChinese: "高兴" }];
    const controller = create({ suggest: async () => [], relatedSearch: async () => { legacyCalls++; throw new Error("Legacy sidecar must not run"); },
      search: async (_input, { offset }) => offset === 0
        ? { results: first, hasMore: true, nextOffset: 2, total: 4, relatedIntegrated: true }
        : { results: [first[1], row("ranked-next"), { ...row("related-last"), matchType: "related", matchedChinese: "快乐" }], hasMore: false, nextOffset: 4, total: 4, relatedIntegrated: true } });
    await controller.submit("开心"); await settleSuggestions(); controller.select(1);
    assert.equal(controller.getState().relatedIntegrated, true); assert.equal(controller.getState().canLoadMore, true);
    await controller.loadMore(); await settleSuggestions();
    assert.equal(legacyCalls, 0);
    assert.deepEqual(controller.getState().results.map(item => item.term), ["direct", "related-first", "ranked-next", "related-last"]);
    assert.equal(controller.getState().results[controller.getState().selectedIndex], first[1]);
    assert.equal(controller.getState().results[3].matchedChinese, "快乐");
    assert.equal(controller.getState().canLoadMore, false);
    controller.change("another"); assert.equal(controller.getState().relatedIntegrated, false);
  });

  test(`${name} verified alias fallback stays explicitly partial and offers no global paging`, async () => {
    let legacyCalls = 0;
    const controller = create({ suggest: async () => [], relatedSearch: async () => { legacyCalls++; return { results: [], hasMore: false }; },
      search: async () => ({ results: [row("live agent")], hasMore: false, nextOffset: null, offset: 0,
        coverage: "basic", relatedIntegrated: true }) });
    await controller.submit("人工客服"); await settleSuggestions();
    assert.equal(controller.getState().coverage, "basic"); assert.equal(controller.getState().phase, "ready");
    assert.equal(controller.getState().canLoadMore, false); assert.equal(legacyCalls, 0);
    assert.match(controller.getState().message, /完整中文检索暂不可用/u);
    assert.equal(controller.select(0), true);
  });

  test(`${name} pagination uses the next offset, deduplicates pages, and preserves the selected definition`, async () => {
    const calls = [], first = Array.from({ length: 20 }, (_, index) => row(`head-${index}`));
    const controller = create({ suggest: async () => [], search: async (_input, options) => {
      calls.push(options);
      return options.offset === 0 ? { results: first, hasMore: true, nextOffset: 20 }
        : { results: [first[19], row("sweltering"), row("stifling")], hasMore: false, nextOffset: 23 };
    } });
    await controller.submit("热"); controller.select(7);
    assert.equal(controller.getState().canLoadMore, true);
    assert.equal(await controller.loadMore(), true);
    assert.deepEqual(calls.map(item => [item.offset, item.limit]), [[0, 20], [20, 20]]);
    assert.equal(controller.getState().results.length, 22);
    assert.equal(controller.getState().results[controller.getState().selectedIndex], first[7]);
    assert.deepEqual(controller.getState().results.slice(-2).map(item => item.term), ["sweltering", "stifling"]);
    assert.equal(controller.getState().canLoadMore, false); assert.equal(await controller.loadMore(), false);
  });

  test(`${name} further direct matches precede associations without changing a selected associated word`, async () => {
    const controller = create({ suggest: async () => [], search: async (_input, { offset }) => offset === 0
      ? { results: [row("direct-first")], hasMore: true, nextOffset: 20 }
      : { results: [row("direct-later")], hasMore: false, nextOffset: 21 },
    relatedSearch: async () => ({ results: [{ ...row("happy"), matchType: "related", matchedChinese: "高兴" }], hasMore: false }) });
    await controller.submit("开心"); await settleSuggestions(); controller.select(1);
    await controller.loadMore();
    assert.deepEqual(controller.getState().results.map(item => item.term), ["direct-first", "direct-later", "happy"]);
    assert.equal(controller.getState().selectedIndex, 2);
    assert.equal(controller.getState().results[2].matchedChinese, "高兴");
  });

  test(`${name} a failed page keeps definitions and retries the same offset without concurrent requests`, async () => {
    const delayed = deferred(), calls = []; let fail = true;
    const controller = create({ suggest: async () => [], search: async (_input, options) => {
      calls.push(options);
      if (!options.offset) return { results: [row("hot")], hasMore: true, nextOffset: 20 };
      if (fail) { await delayed.promise; throw new Error("private transport address"); }
      return { results: [row("warm")], hasMore: false, nextOffset: 21 };
    } });
    await controller.submit("热");
    const page = controller.loadMore(); assert.equal(controller.getState().morePhase, "loading");
    assert.equal(controller.select(0), true); assert.equal(await controller.loadMore(), false);
    delayed.resolve(); assert.equal(await page, false);
    assert.equal(controller.getState().phase, "ready"); assert.equal(controller.getState().morePhase, "error");
    assert.equal(controller.getState().results[0].term, "hot");
    assert.doesNotMatch(controller.getState().message, /private|transport/u);
    fail = false; assert.equal(await controller.loadMore(), true);
    assert.deepEqual(calls.map(item => item.offset), [0, 20, 20]);
    assert.deepEqual(controller.getState().results.map(item => item.term), ["hot", "warm"]);
  });

  test(`${name} unfinished associations do not advertise a hidden direct-pagination action`, async () => {
    const related = [{ ...row("happy"), matchType: "related", matchedChinese: "高兴" }];
    const controller = create({ suggest: async () => [], search: async (_input, { offset }) => offset === 0
      ? { results: [row("direct-first")], hasMore: true, nextOffset: 20 }
      : { results: [row("direct-last")], hasMore: false, nextOffset: 21 },
    relatedSearch: async () => ({ results: related, hasMore: true }) });
    await controller.submit("开心"); await settleSuggestions();
    assert.equal(controller.getState().canLoadMore, true);
    assert.match(controller.getState().message, /查看更多/u);
    await controller.loadMore();
    assert.equal(controller.getState().hasMore, true);
    assert.equal(controller.getState().canLoadMore, false);
    assert.doesNotMatch(controller.getState().message, /查看更多/u);
    assert.match(controller.getState().message, /部分近义关联未展开/u);

    const onlyRelated = create({ suggest: async () => [], search: async () => ({ results: [], hasMore: false }),
      relatedSearch: async () => ({ results: related, hasMore: true }) });
    await onlyRelated.submit("开心"); await settleSuggestions();
    assert.equal(onlyRelated.getState().hasMore, true);
    assert.equal(onlyRelated.getState().canLoadMore, false);
    assert.doesNotMatch(onlyRelated.getState().message, /查看更多/u);
    assert.match(onlyRelated.getState().message, /部分近义关联未展开/u);
  });

  test(`${name} limited fallback stays selectable, advertises no pagination, and resets after a complete query`, async () => {
    let limited = true;
    const controller = create({ suggest: async () => [], search: async () => ({ results: [row("fallback")],
      hasMore: true, nextOffset: 20, coverage: limited ? "limited" : "full" }),
    relatedSearch: async () => ({ results: [{ ...row("happy"), matchType: "related", matchedChinese: "高兴" }], hasMore: false }) });
    await controller.submit("开心"); await settleSuggestions();
    assert.equal(controller.getState().phase, "ready"); assert.equal(controller.select(0), true);
    assert.equal(controller.getState().coverage, "limited"); assert.equal(controller.getState().canLoadMore, false);
    assert.match(controller.getState().message, /当前仅显示部分匹配，完整检索索引尚未更新，请刷新后重试。/u);
    assert.doesNotMatch(controller.getState().message, /查看更多/u); assert.equal(await controller.loadMore(), false);
    assert.deepEqual(controller.getState().results.map(item => item.term), ["fallback", "happy"]);
    controller.change("新查询"); assert.equal(controller.getState().coverage, null);
    limited = false; await controller.submit("新查询");
    assert.equal(controller.getState().coverage, "full"); assert.equal(controller.getState().canLoadMore, true);
    assert.doesNotMatch(controller.getState().message, /尚未更新|仅显示部分/u);
  });

  test(`${name} an empty limited fallback is not a confirmed miss or a spelling-suggestion request`, async () => {
    let suggested = false;
    const controller = create({ search: async () => ({ results: [], hasMore: false, coverage: "limited" }),
      suggest: async () => { suggested = true; return []; } });
    await controller.submit("热"); await settleSuggestions();
    assert.equal(controller.getState().phase, "refine"); assert.equal(controller.getState().canLoadMore, false);
    assert.equal(suggested, false); assert.match(controller.getState().message, /完整检索索引尚未更新/u);
  });

  test(`${name} a limited fallback during pagination preserves the existing ranked page and selected card`, async () => {
    const controller = create({ suggest: async () => [], search: async (_input, { offset }) => offset === 0
      ? { results: [row("hot"), row("warm")], hasMore: true, nextOffset: 20, coverage: "full" }
      : { results: [row("old-scan-first")], hasMore: true, coverage: "limited", ranking: "limited" } });
    await controller.submit("热"); controller.select(1); await controller.loadMore();
    assert.deepEqual(controller.getState().results.map(item => item.term), ["hot", "warm"]);
    assert.equal(controller.getState().selectedIndex, 1); assert.equal(controller.getState().coverage, "limited");
    assert.equal(controller.getState().canLoadMore, false); assert.equal(controller.getState().phase, "ready");
    assert.match(controller.getState().message, /当前仅显示部分匹配/u);
  });

  test(`${name} cancelled or stale pages cannot replace a newer query or its selected card`, async () => {
    for (const action of ["edit", "cancel", "submit"]) {
      const delayed = deferred(); let pageSignal;
      const controller = create({ suggest: async () => [], search: async (query, options) => {
        if (options.offset) { pageSignal = options.signal; return delayed.promise; }
        return { results: [row(query)], hasMore: query === "热", nextOffset: 20 };
      } });
      await controller.submit("热"); const page = controller.loadMore();
      if (action === "edit") controller.change("冷");
      if (action === "cancel") controller.cancel();
      if (action === "submit") await controller.submit("冷");
      assert.equal(pageSignal.aborted, true);
      delayed.resolve({ results: [row("stale")], hasMore: false, nextOffset: 21 }); await page;
      assert.deepEqual(controller.getState().results.map(item => item.term), action === "edit" ? [] : [action === "cancel" ? "热" : "冷"]);
      if (action === "cancel") { assert.equal(controller.getState().phase, "ready"); assert.equal(controller.getState().canLoadMore, true); }
    }
  });
}

test("optional Chinese associations never delay direct results or replace the selected card", async () => {
  const delayed = deferred(); const direct = [row("direct-a"), row("direct-b")];
  const controller = createController({ search: async () => ({ results: direct, hasMore: false }), relatedSearch: () => delayed.promise });
  assert.equal(await controller.submit("开心"), true);
  assert.equal(controller.getState().phase, "ready"); assert.equal(controller.getState().relatedPhase, "loading");
  assert.equal(controller.select(1), true);
  delayed.resolve({ results: [{ ...row("happy"), matchType: "related", matchedChinese: "高兴" },
    { ...row("direct-a"), matchType: "related", matchedChinese: "快乐" }], hasMore: false });
  await settleSuggestions();
  assert.deepEqual(controller.getState().results.map(item => item.term), ["direct-a", "direct-b", "happy"]);
  assert.equal(controller.getState().selectedIndex, 1); assert.equal(controller.getState().relatedPhase, "ready");
});

test("late or failed Chinese associations cannot overwrite edits, cancellation or usable direct meanings", async () => {
  const delayed = deferred(); let signal;
  const controller = createController({ search: async () => ({ results: [row("chuffed")], hasMore: false }), relatedSearch: (_, options) => {
    signal = options.signal; return delayed.promise;
  } });
  await controller.submit("开心"); await settleSuggestions(); controller.change("watch"); assert.equal(signal.aborted, true);
  delayed.resolve({ results: [{ ...row("happy"), matchType: "related", matchedChinese: "高兴" }] });
  await settleSuggestions(); assert.deepEqual(controller.getState().results, []); assert.equal(controller.getState().phase, "idle");
  const failed = createController({ search: async () => ({ results: [row("chuffed")], hasMore: false }), relatedSearch: async () => { throw new Error("offline"); } });
  await failed.submit("开心"); await settleSuggestions();
  assert.equal(failed.getState().phase, "ready"); assert.equal(failed.getState().relatedPhase, "error"); assert.equal(failed.getState().results[0].term, "chuffed");
});

test("related-only results can be previewed without rewriting input or requesting English associations", async () => {
  let calls = 0;
  const controller = createController({ search: async () => ({ results: [], hasMore: false }), relatedSearch: async () => {
    calls++; return { results: [{ ...row("happy"), matchType: "related", matchedChinese: "高兴" }], hasMore: false };
  } });
  await controller.submit("不常见中文"); await settleSuggestions(); assert.equal(calls, 0);
  await controller.submit("开心"); await settleSuggestions();
  assert.equal(controller.getState().phase, "ready"); assert.equal(controller.getState().input, "开心");
  await controller.submit("heppy"); await settleSuggestions(); assert.equal(calls, 1);
});

test("unfinished optional Chinese candidates request refinement instead of claiming no word exists", async () => {
  const controller = createController({ search: async () => ({ results: [], hasMore: false }),
    relatedSearch: async () => ({ results: [], hasMore: true }) });
  await controller.submit("开心"); await settleSuggestions();
  assert.equal(controller.getState().phase, "refine"); assert.equal(controller.getState().hasMore, true);
  assert.doesNotMatch(controller.getState().message, /没有找到|未收录/u);
});

test("an unfinished bounded reverse lookup is a refinement request, not a false missing-word claim", async () => {
  const controller = createController({ search: async () => ({ results: [], hasMore: true }) });
  await controller.submit("的");
  assert.equal(controller.getState().phase, "refine"); assert.equal(controller.getState().hasMore, true);
  assert.deepEqual(controller.getState().results, []); assert.match(controller.getState().message, /候选较多.*更具体/u);
  assert.doesNotMatch(controller.getState().message, /没有找到|未收录|不存在/u);
});

test("editing cancels the current query, removes old cards, and ignores late completion", async () => {
  const first = deferred(), second = deferred(), calls = [];
  const controller = createController({ search: (query, options) => { calls.push([query, options]); return query === "first" ? first.promise : second.promise; } });
  const firstRun = controller.submit("first"); controller.change("second");
  assert.equal(calls[0][1].signal.aborted, true); assert.equal(controller.getState().phase, "idle"); assert.deepEqual(controller.getState().results, []);
  const secondRun = controller.submit("second"); second.resolve({ results: [row("second")], hasMore: false }); await secondRun;
  first.resolve({ results: [row("first")], hasMore: false }); await firstRun;
  assert.equal(controller.getState().results[0].term, "second");
});

test("cancel is immediate, clears all prior meaning, and permits retry", async () => {
  const pending = deferred(); let calls = 0;
  const controller = createController({ search: async () => { calls++; if (calls === 1) return pending.promise; return { results: [row()], hasMore: false }; } });
  const run = controller.submit("watch"); controller.cancel(); assert.equal(controller.getState().phase, "cancelled");
  pending.resolve({ results: [row("stale")], hasMore: false }); await run; assert.deepEqual(controller.getState().results, []);
  await controller.submit("watch"); assert.equal(controller.getState().results[0].term, "watch");
});

test("repeat submit during loading does not start a second request", async () => {
  const pending = deferred(); let calls = 0;
  const controller = createController({ search: () => { calls++; return pending.promise; } });
  const first = controller.submit("watch"); assert.equal(await controller.submit("watch"), false); assert.equal(calls, 1);
  pending.resolve({ results: [], hasMore: false }); await first; assert.equal(controller.getState().phase, "empty");
});

test("misses, ambiguity and network errors never keep a stale card or invent definitions", async () => {
  let outcome = "ready";
  const controller = createController({ search: async () => {
    if (outcome === "error") throw new Error("provider secret must not appear");
    if (outcome === "ambiguous") throw Object.assign(new Error("ambiguous"), { code: "ambiguous_dictionary_match" });
    return { results: outcome === "ready" ? [row()] : [], hasMore: false };
  } });
  await controller.submit("watch"); outcome = "missing"; await controller.submit("xyzzy_missing");
  assert.equal(controller.getState().phase, "empty"); assert.deepEqual(controller.getState().results, []);
  outcome = "error"; await controller.submit("watch"); assert.equal(controller.getState().phase, "error");
  assert.deepEqual(controller.getState().results, []); assert.doesNotMatch(controller.getState().message, /secret/u);
  outcome = "ambiguous"; await controller.submit("ambiguous"); assert.match(controller.getState().message, /没有自动选取/u);
});

test("a successful exact miss completes before optional spelling suggestions and never silently selects a word", { timeout: 1000 }, async () => {
  const pending = deferred(), calls = [], phases = [];
  const controller = createController({ search: async () => ({ results: [], hasMore: false }),
    suggest: (input, options) => { calls.push({ input, options }); return pending.promise; },
    onChange: state => phases.push(state.phase) });
  assert.equal(await controller.submit("heppy"), true);
  assert.equal(controller.getState().phase, "empty"); assert.equal(controller.getState().suggestionPhase, "loading");
  assert.equal(controller.getState().input, "heppy"); assert.deepEqual(controller.getState().results, []);
  assert.equal(calls.length, 1); assert.equal(calls[0].input, "heppy");
  assert.equal(calls[0].options.limit, 5); assert.equal(calls[0].options.timeoutMs, 3000);
  assert.ok(calls[0].options.signal instanceof AbortSignal);
  pending.resolve([{ term: "happy", distance: 1 }]); await settleSuggestions();
  assert.equal(controller.getState().suggestionPhase, "ready");
  assert.deepEqual(controller.getState().suggestions, [{ term: "happy", distance: 1 }]);
  assert.equal(controller.getState().phase, "empty"); assert.equal(controller.getState().input, "heppy");
  assert.deepEqual(controller.getState().results, []); assert.equal(controller.select(0), false);
  assert.equal(phases.filter(phase => phase === "ready").length, 0);
});

test("exact hits, broad Chinese refinement, ambiguous forms and index failures do not request suggestions", async () => {
  let calls = 0;
  for (const response of [{ results: [row()], hasMore: false }, { results: [], hasMore: true },
    new Error("network"), Object.assign(new Error("ambiguous"), { code: "ambiguous_dictionary_match" })]) {
    const controller = createController({ search: async () => { if (response instanceof Error) throw response; return response; },
      suggest: async () => { calls++; return [{ term: "happy", distance: 1 }]; } });
    await controller.submit("query"); await settleSuggestions();
    assert.equal(controller.getState().suggestionPhase, "idle"); assert.deepEqual(controller.getState().suggestions, []);
  }
  assert.equal(calls, 0);
});

test("suggestion errors stay isolated from successful missing-word results and never expose exception text", async () => {
  const controller = createController({ search: async () => ({ results: [], hasMore: false }),
    suggest: () => { throw new Error("secret internal service address"); } });
  assert.equal(await controller.submit("heppy"), true); await settleSuggestions();
  assert.equal(controller.getState().phase, "empty"); assert.equal(controller.getState().suggestionPhase, "error");
  assert.deepEqual(controller.getState().results, []); assert.deepEqual(controller.getState().suggestions, []);
  assert.doesNotMatch(controller.getState().message, /secret|internal/u);
});

test("late abort-ignoring suggestions cannot repopulate cards after input edits, cancellation or a newer query", async () => {
  for (const action of ["edit", "cancel", "submit"]) {
    const pending = deferred(); let signal;
    const controller = createController({ search: async input => ({ results: input === "happy" ? [row("happy")] : [], hasMore: false }),
      suggest: (_input, options) => { signal = options.signal; return pending.promise; } });
    await controller.submit("heppy");
    if (action === "edit") controller.change("next");
    if (action === "cancel") controller.cancel();
    if (action === "submit") await controller.submit("happy");
    assert.equal(signal.aborted, true);
    pending.resolve([{ term: "happy", distance: 1 }]); await settleSuggestions();
    assert.equal(controller.getState().suggestionPhase, "idle"); assert.deepEqual(controller.getState().suggestions, []);
    assert.equal(controller.getState().phase, action === "edit" ? "idle" : action === "cancel" ? "cancelled" : "ready");
    assert.equal(controller.getState().input, action === "edit" ? "next" : action === "cancel" ? "heppy" : "happy");
    assert.deepEqual(controller.getState().results, action === "submit" ? [row("happy")] : []);
  }
});

test("a new missing-word request replaces old suggestions and safely bounds candidate rendering", async () => {
  const controller = createController({ search: async () => ({ results: [], hasMore: false }),
    suggest: async input => input === "heppy" ? [{ term: "happy", distance: 1 }]
      : [{ term: "receive", distance: 1 }, { term: "receive", distance: 1 }, { term: "bad\u0000term", distance: 1 },
        null, ...Array.from({ length: 9 }, (_, index) => ({ term: `candidate ${index}`, distance: 2 }))] });
  await controller.submit("heppy"); await settleSuggestions();
  assert.equal(controller.getState().suggestions[0].term, "happy");
  const next = controller.submit("recieve");
  assert.deepEqual(controller.getState().suggestions, []); assert.equal(controller.getState().suggestionPhase, "idle");
  await next; await settleSuggestions();
  assert.equal(controller.getState().suggestions.length, 5); assert.equal(controller.getState().suggestions[0].term, "receive");
  assert.equal(controller.getState().suggestions.some(candidate => candidate.term === "happy" || candidate.term.includes("\u0000")), false);
  assert.equal(controller.getState().input, "recieve"); assert.deepEqual(controller.getState().results, []);
});

test("public document has labelled Enter form, no account or provider calls, and safe text rendering", async () => {
  const html = await readFile(new URL("../dictionary.html", import.meta.url), "utf8");
  const script = await readFile(new URL("../js/dictionary-app-v109.js", import.meta.url), "utf8");
  const css = await readFile(new URL("../dictionary.css", import.meta.url), "utf8");
  assert.match(html, /for="dictionary-query"/u); assert.match(html, /type="submit"/u); assert.match(html, /role="status" aria-live="polite"/u);
  assert.match(html, /dictionary\.css\?v=114/u); assert.match(html, /src="js\/dictionary-entry-v109\.js\?v=126"/u);
  assert.doesNotMatch(html.match(/<form[\s\S]*?<\/form>/u)[0], /\bname=/u);
  assert.match(html, /connect-src 'self';/u); assert.match(html, /MIT 许可证/u);
  assert.match(script, /expanded-dictionary\.js\?v=126/u); assert.match(script, /counts\.records/u);
  assert.match(script, /import\("\.\/dictionary-suggestions\.js\?v=125"\)/u);
  assert.match(html, /id="dictionary-suggestion-panel"[^>]*aria-labelledby="dictionary-suggestion-title"/u);
  assert.match(html, /<details id="dictionary-choice-disclosure" open>/u);
  assert.match(html, /<summary[^>]*class="choice-summary"[\s\S]*?切换词条[\s\S]*?<\/summary>/u);
  assert.match(html, /仅提供拼写建议，点选后查词/u);
  assert.match(script, /import\("\.\/dictionary-examples-current-v4\.js\?v=126"\)/u);
  assert.ok(html.indexOf('id="dictionary-add"') < html.indexOf('id="dictionary-example-panel"'));
  assert.doesNotMatch(script, /innerHTML|localStorage|indexedDB|\/api\/|fetch\(|registerServiceWorker|82920/u);
  assert.match(css, /@media \(max-width: 640px\)/u); assert.match(css, /min-width: 0/u);
});

test('published125 dictionary shells preserve their old118 finite import proof',async()=>{
 const html=restoreSearchRelease125AssetIfCurrent('dictionary.html',await readPublished125Asset('dictionary.html'));
 const script=restoreSearchRelease125AssetIfCurrent('js/dictionary-app-v109.js',await readPublished125Asset('js/dictionary-app-v109.js'));
 assert.match(html,/src="js\/dictionary-entry-v109\.js\?v=118"/u);
 assert.match(script,/expanded-dictionary\.js\?v=118/u);
 assert.match(script,/import\("\.\/dictionary-suggestions\.js\?v=118"\)/u);
 assert.match(script,/import\("\.\/dictionary-examples-current-v4\.js\?v=118"\)/u);
});
