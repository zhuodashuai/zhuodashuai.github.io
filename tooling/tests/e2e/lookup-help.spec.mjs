import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";

const origin = "http://127.0.0.1:4187";
const endpoint = "/api/v1/owner/ai/explain";
const explanation = {
  term: "on the house", meaning: "店家免费招待，账单里不会收这一项的钱。",
  exampleEn: "The coffee is on the house.", exampleZh: "咖啡是店里送的。",
  alternatives: [{ term: "my treat", meaning: "我请客，由说话人付款。" }], clarification: ""
};

test.beforeEach(async ({ page, context }) => {
  await context.addCookies([{ name: "e2e_run", value: randomUUID(), url: origin }]);
  page.on("pageerror", error => { throw error; });
});
async function owner(context) {
  await context.addCookies([{ name: "e2e_auth", value: "owner", url: origin }]);
}
async function query(input, text) {
  await input.fill(text);
  await input.press("Enter");
}
function traffic(page) {
  const requests = [];
  page.on("request", request => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/api/") && path !== "/api/v1/public/wordbook") requests.push({ path, method: request.method() });
  });
  return requests;
}

test.describe("context and AI lookup", () => {
  test.use({ serviceWorkers: "block" });
  for (const [path, selector] of [["/", "#lookup-input"], ["/dictionary.html", "#dictionary-query"], ["/personal.html?auth=owner", "#member-dictionary-term"]]) {
    test("local questions, colloquial senses and definitions stay read-only on " + path, async ({ context, page }) => {
      if (path.includes("personal")) await owner(context);
      await page.setViewportSize({ width: 360, height: 820 });
      await page.goto(path);
      const input = page.locator(selector);
      await expect(input).toBeEditable();
      if (selector === "#lookup-input") await expect(page.locator("#entry-count")).not.toHaveText("0");
      if (selector === "#dictionary-query") await expect(page.locator("#dictionary-submit")).toBeEnabled();
      const requests = traffic(page);
      const local = page.locator("#lookup-help-local");
      await query(input, "abacus 是什么意思");
      await expect(local.locator("a").first()).toHaveText(/abacus/i);
      await expect(local).toContainText("算盘");
      await expect(input).toHaveValue("abacus 是什么意思");
      await query(input, "做事情总是拖到最后一刻的人");
      await expect(local).toContainText("procrastinator");
      await query(input, "break a leg");
      await expect(local).toContainText(/演出|表演/);
      await expect(local.locator(".help-example")).toBeVisible();
      await query(input, "ghosting");
      await expect(local).toContainText(/断掉联系|断联/);
      await expect(local).not.toContainText("procrastinator");
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await input.fill("new input");
      await expect(local).toBeEmpty();
      expect(requests.filter(r => r.method !== "GET")).toEqual([]);
      if (!path.includes("personal")) expect(requests).toEqual([]);
    });
  }

  test("typo previews a possibility, no automatic correction or session query", async ({ page }) => {
    const requests = traffic(page);
    await page.goto("/dictionary.html");
    await expect(page.locator("#dictionary-submit")).toBeEnabled();
    const input = page.locator("#dictionary-query");
    await query(input, "heppy");
    const local = page.locator("#lookup-help-local");
    await expect(local.locator("a").first()).toHaveText("happy");
    await expect(local).toContainText(/快乐|幸福|高兴/);
    await expect(page.locator("#dictionary-result")).toBeHidden();
    await expect(input).toHaveValue("heppy");
    await query(input, "what does bank mean?");
    await expect(local).toContainText("银行");
    await expect(local).toContainText("河岸");
    await expect(local.locator("a").first()).toHaveText(/bank/i);
    await page.locator("#dictionary-clear").click();
    await expect(page.locator("#lookup-help")).toBeHidden();
    expect(requests).toEqual([]);
  });

  test("a misspelled word inside a question is a suggestion, not a rewritten query", async ({ page }) => {
    const requests = traffic(page);
    await page.goto("/dictionary.html");
    await expect(page.locator("#dictionary-submit")).toBeEnabled();
    const input = page.locator("#dictionary-query"), question = "帮我查一下 recieve 是什么意思";
    await query(input, question);
    const local = page.locator("#lookup-help-local");
    await expect(local.locator("a").first()).toHaveText("receive");
    await expect(local).toContainText("拼写相近");
    await expect(local).toContainText("收");
    await expect(input).toHaveValue(question);
    expect(requests).toEqual([]);
  });

  test("owner may ask, clarify and opt into automatic misses only, never publish or send a restored link", async ({ page, context }) => {
    await owner(context);
    await page.setViewportSize({ width: 390, height: 844 });
    const requests = traffic(page), bodies = [];
    await page.route("**" + endpoint, async route => {
      const request = route.request();
      expect(request.headers()["x-csrf-token"]).toMatch(/^e2e-csrf/u);
      expect(request.method()).toBe("POST");
      bodies.push(request.postDataJSON());
      await route.fulfill({ json: bodies.length === 1
        ? { term: "", meaning: "", exampleEn: "", exampleZh: "", alternatives: [], clarification: "是谁付钱，餐馆还是朋友？" }
        : bodies.length === 2 ? { ...explanation, clarification: "免费提供的是什么？" } : explanation });
    });
    await page.goto("/dictionary.html");
    await expect(page.locator("#dictionary-submit")).toBeEnabled();
    const input = page.locator("#dictionary-query"), help = page.locator("#lookup-help");
    const answer = page.locator("#lookup-help-answer");
    const prompt = "这杯店家请客那句话咋说";
    await query(input, prompt);
    await expect(help).toBeVisible();
    expect(requests).toEqual([]);
    await help.getByRole("button", { name: "AI 解释" }).click();
    await expect(answer).toContainText("餐馆还是朋友");
    await answer.getByRole("textbox").fill("餐馆");
    await answer.getByRole("button", { name: "继续解释" }).click();
    await expect(answer).toContainText("on the house");
    await expect(answer).toContainText("我请客");
    await answer.getByRole("textbox").fill("咖啡");
    await answer.getByRole("button", { name: "继续解释" }).click();
    await expect(answer).toContainText("咖啡");
    expect(bodies).toEqual([{ input: prompt }, { input: prompt + "（补充语境：餐馆）" },
      { input: prompt + "（补充语境：餐馆）（补充语境：咖啡）" }]);
    await help.getByRole("checkbox").check();
    await query(input, "abacus");
    await expect(page.locator("#dictionary-result")).toBeVisible();
    await query(input, "break a leg");
    await expect(page.locator("#lookup-help-local")).toContainText(/演出|表演/);
    await query(input, "what does abacus mean?");
    await expect(page.locator("#lookup-help-local")).toContainText("算盘");
    await query(input, "heppy");
    await expect(page.locator("#lookup-help-local")).toContainText("happy");
    await query(input, "look afetr");
    await expect(page.locator("#lookup-help-local")).toContainText("look after");
    await query(input, "a madeup contextual phrase zz");
    await expect(answer).toContainText("咖啡");
    await expect(input).toHaveValue("a madeup contextual phrase zz");
    await page.evaluate(() => { location.hash = "#q=anotherunknownword"; });
    await expect(input).toHaveValue("anotherunknownword");
    await expect(page.locator("#dictionary-status")).toHaveAttribute("data-phase", "empty");
    await expect(answer).toBeEmpty();
    expect(bodies.slice(3)).toEqual([{ input: "a madeup contextual phrase zz" }]);
    expect(requests.filter(r => r.path.endsWith("/session"))).toHaveLength(1);
    expect(requests.filter(r => r.method !== "GET" && r.path !== endpoint)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });

  test("disabling automatic lookup during spelling recovery or session lookup revokes the pending question", async ({ context, page }) => {
    await owner(context);
    await page.goto("/?auth=owner");
    await expect(page.locator("#library-lookup")).toHaveAttribute("data-owner", "true");
    const input = page.locator("#lookup-input"), checkbox = page.locator("#lookup-help").getByRole("checkbox");
    const requests = traffic(page);
    const hold = async pattern => {
      let release;
      const wait = new Promise(resolve => { release = resolve; });
      await page.route(pattern, async route => { await wait; await route.continue().catch(() => {}); }, { times: 1 });
      return release;
    };
    const resumeSpelling = await hold("**/data/dictionary-suggestions/manifest.json*");
    await input.fill("帮我查一下 recieve 是什么意思");
    await checkbox.check();
    const spelling = page.waitForRequest("**/data/dictionary-suggestions/manifest.json*");
    await input.press("Enter");
    await spelling;
    await checkbox.uncheck();
    resumeSpelling();
    await expect(page.locator("#lookup-help-local")).toContainText("receive");
    const resumeSession = await hold("**/api/v1/member/session");
    const session = page.waitForRequest("**/api/v1/member/session");
    await checkbox.check();
    await query(input, "这段 zuxiwer 是哪里的用法");
    await session;
    await checkbox.uncheck();
    resumeSession();
    await expect(page.locator("#lookup-help-answer")).toContainText("已停止");
    await query(input, "heppy");
    await expect(page.locator("#lookup-help-local")).toContainText("公开收录");
    await page.locator("#lookup-help-local a").click();
    await expect(page.locator("#dictionary-term")).toHaveText("happy");
    expect(requests.filter(r => r.method !== "GET")).toEqual([]);
  });

  test("an explicit logout mark blocks a leftover cookie from sending a question", async ({ context, page }) => {
    await owner(context);
    await page.addInitScript(() => sessionStorage.setItem("zhuo-member-explicit-login-required", "1"));
    const requests = traffic(page);
    await page.goto("/dictionary.html#q=ghosting");
    await page.locator(".help-ask").click();
    await expect(page.locator("#lookup-help-answer")).toContainText("登录");
    expect(requests).toEqual([]);
  });

  for (const [path, selector] of [["/?auth=owner", "#lookup-input"], ["/personal.html?auth=owner", "#member-dictionary-term"]]) {
    test("owner can explain an exact term without public collection and opt into misses on " + path, async ({ context, page }) => {
      await owner(context);
      await page.route("**" + endpoint, route => route.fulfill({ json: explanation }));
      await page.goto(path);
      const input = page.locator(selector);
      if (selector === "#lookup-input") await expect(page.locator("#library-lookup")).toHaveAttribute("data-owner", "true");
      else await expect(page.locator("body")).toHaveClass(/owner-workspace/u);
      const requests = traffic(page);
      await input.fill("apple");
      await page.locator("#lookup-help .help-ask").click();
      await expect(page.locator("#lookup-help-answer")).toContainText("on the house");
      await page.locator("#lookup-help").getByRole("checkbox").check();
      if (selector === "#lookup-input") {
        const verified = page.waitForResponse("**/api/v1/member/session");
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await verified;
        await expect(page.locator("#library-lookup")).toHaveAttribute("data-owner", "true");
        await expect(page.locator("#lookup-help-answer")).toContainText("on the house");
        await expect(page.locator("#lookup-help").getByRole("checkbox")).toBeChecked();
      }
      await query(input, "zzunknownwordxx");
      await expect(page.locator("#lookup-help-answer")).toContainText("on the house");
      expect(requests.filter(r => r.method !== "GET").map(r => r.path)).toEqual([endpoint, endpoint]);
    });
  }

  test("anonymous attempts only request a login, never send the query", async ({ page }) => {
    const requests = traffic(page);
    await page.goto("/dictionary.html#q=missingmeaningzz");
    await page.locator(".help-ask").click();
    await expect(page.locator("#lookup-help-answer a")).toHaveAttribute("href", "/api/v1/auth/login?view=library");
    expect(requests).toEqual([{ method: "GET", path: "/api/v1/member/session" }]);
  });

  test("Pages hands off a question in a fragment only, with no private calls on either origin", async ({ context, page }) => {
    const pages = "https://zhuodashuai.github.io/vocab/";
    const worker = "https://zhuo-wordbook-api.zhuo-wordbook-api.workers.dev/";
    const blocked = [];
    await context.route("**/*", async route => {
      const url = new URL(route.request().url());
      const root = [pages, worker].find(prefix => url.href.startsWith(prefix));
      if (!root || route.request().method() !== "GET" || url.pathname.includes("/api/") || url.searchParams.has("q")) {
        blocked.push(url.href);
        return route.abort();
      }
      const response = await route.fetch({ url: origin + "/" + url.href.slice(root.length) });
      await route.fulfill({ response });
    });
    const question = "I saw it on the house 这里怎么理解";
    await page.goto(pages + "dictionary.html");
    await expect(page.locator("#dictionary-submit")).toBeEnabled();
    await query(page.locator("#dictionary-query"), question);
    const link = page.getByRole("link", { name: "在登录站点用 AI 解释" });
    await expect(link).toHaveAttribute("referrerpolicy", "no-referrer");
    const popup = context.waitForEvent("page");
    await link.click();
    const destination = await popup;
    await expect(destination.locator("#dictionary-query")).toHaveValue(question);
    await expect(destination.locator(".help-ask")).toBeVisible();
    expect(destination.url().startsWith(worker + "dictionary.html")).toBe(true);
    expect(blocked).toEqual([]);
  });

  test("a stale answer cannot replace a new query and quota errors leave local results usable", async ({ page, context }) => {
    await owner(context);
    let unblock, started;
    const pending = new Promise(resolve => { unblock = resolve; });
    const requested = new Promise(resolve => { started = resolve; });
    let calls = 0;
    await page.route("**" + endpoint, async route => {
      if (++calls === 1) {
        started();
        await pending;
        return route.fulfill({ json: explanation }).catch(() => {});
      }
      await route.fulfill({ status: 429, json: { error: { code: "free_ai_daily_limit" } } });
    });
    await page.goto("/dictionary.html#q=unknownphrasezz");
    await page.locator(".help-ask").click();
    await requested;
    await query(page.locator("#dictionary-query"), "rizz");
    unblock();
    await expect(page.locator("#lookup-help-local")).toContainText("魅力");
    await page.locator(".help-ask").click();
    await expect(page.locator("#lookup-help-answer")).toContainText("额度已用完");
    await expect(page.locator("#lookup-help-answer")).not.toContainText("on the house");
    await expect(page.locator("#lookup-help-local")).toContainText("魅力");
  });
});

test("offline first visit still explains a common phrase and never silently attempts AI", async ({ page, context }) => {
  await page.goto("/");
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await context.setOffline(true);
  try {
    await page.goto("/dictionary.html#q=break+a+leg");
    await expect(page.locator("#lookup-help-local")).toContainText(/演出|表演/);
    await page.locator(".help-ask").click();
    await expect(page.locator("#lookup-help-answer")).toContainText("当前离线");
  } finally { await context.setOffline(false); }
});
