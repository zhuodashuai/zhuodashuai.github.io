import { expect, test } from "@playwright/test";
import { formatMeaningForDisplay, parsePublicSnapshot } from "../../../vocab/js/wordbook-schema.js";

// The controlled GET must reach page.route rather than a service worker fetch.
test.use({ serviceWorkers: "block" });

for (const width of [390, 1280]) {
  test(`Owner ${width}px refresh preserves unchanged row text nodes and focus while updating displayed senses`, async ({ context, page }, testInfo) => {
    await page.setViewportSize({ width, height: 844 });
    await context.addCookies([{
      name: "e2e_run", value: `owner-row-${width}-${testInfo.workerIndex}`, url: "http://127.0.0.1:4187"
    }]);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto("/owner.html");
    await page.getByRole("link", { name: "使用 GitHub 登录" }).click();
    await expect(page.locator("#owner-identity-text")).toHaveText("@zhuodashuai");
    const original = await (await page.request.get("/api/v1/owner/wordbook")).json();
    await expect(page.locator(".owner-entry-row")).toHaveCount(original.snapshot.entries.length);

    const unchanged = page.locator(".owner-entry-row").filter({
      has: page.getByRole("button", { name: "查看 perspicacious 的完整词条", exact: true })
    });
    const unchangedChildren = await unchanged.locator(".owner-entry-summary").evaluateHandle(node => [...node.childNodes]);
    const unchangedTermText = await unchanged.locator("strong").evaluateHandle(node => node.firstChild);
    const focusedTerm = unchanged.getByRole("button", { name: "查看 perspicacious 的完整词条", exact: true });
    const focusedHandle = await focusedTerm.elementHandle();
    const changed = structuredClone(original);
    changed.sha = "f".repeat(40);
    const hip = changed.snapshot.entries.find(entry => entry.term === "hip");
    // Keep revision, timestamps and top-level meaning unchanged: the renderer
    // must compare the complete displayed sense values, not metadata or identity.
    hip.senses[0].meaningZh = "髋部；髋关节（本次刷新后的义项）";
    const jab = changed.snapshot.entries.find(entry => entry.term === "jab at");
    jab.partOfSpeech = "verb phrase";
    jab.meaning = "① 朝某人猛戳\n② （言语上）抨击某人";
    parsePublicSnapshot(changed.snapshot, { allowLegacy: false });

    let release;
    const responseGate = new Promise(resolve => { release = resolve; });
    let requested;
    const requestStarted = new Promise(resolve => { requested = resolve; });
    await page.route("**/api/v1/owner/wordbook", async route => {
      requested();
      await responseGate;
      await route.fulfill({ status: 200, json: changed });
    });
    await page.getByRole("button", { name: "刷新远端" }).click();
    await requestStarted;
    await focusedTerm.focus();
    release();
    await expect(page.locator("#sync-detail")).toContainText("SHA fffffff");
    await expect(page.locator(".owner-entry-row")).toHaveCount(original.snapshot.entries.length);
    await expect(focusedTerm).toBeFocused();
    expect(await focusedHandle.evaluate(node => node.isConnected && document.activeElement === node)).toBe(true);
    expect(await unchangedChildren.evaluate(nodes => nodes.every(node => node.isConnected && node.parentElement?.className === "owner-entry-summary"))).toBe(true);
    expect(await unchangedTermText.evaluate(node => node.isConnected && node.parentElement?.tagName === "STRONG")).toBe(true);

    const hipRow = page.locator(`.owner-entry-row[data-entry-id="${hip.id}"]`);
    const jabRow = page.locator(`.owner-entry-row[data-entry-id="${jab.id}"]`);
    await expect(hipRow.locator(".owner-entry-part-of-speech + p")).toHaveText(formatMeaningForDisplay(hip).replace(/\n/g, ""));
    expect(await hipRow.locator(".owner-entry-part-of-speech + p").innerText()).toBe(formatMeaningForDisplay(hip));
    await expect(jabRow.locator(".owner-entry-part-of-speech")).toHaveText("词性 · verb phrase");
    expect(await jabRow.locator(".owner-entry-part-of-speech + p").innerText()).toBe(formatMeaningForDisplay(jab));
    await focusedTerm.press("Enter");
    await expect(page.getByRole("dialog")).toContainText("perspicacious");
    await page.keyboard.press("Escape");
    await expect(focusedTerm).toBeFocused();
    await page.locator("#owner-search").fill("hip");
    const matching = changed.snapshot.entries.filter(entry => [entry.term, entry.normalized, entry.standardForm, entry.partOfSpeech, entry.meaning, entry.definition, entry.tags.join(" ")].join(" ").toLocaleLowerCase("zh-CN").includes("hip"));
    await expect(page.locator(".owner-entry-row")).toHaveCount(matching.length);
    await page.locator("#owner-search").fill("");
    await expect(page.locator(".owner-entry-row")).toHaveCount(original.snapshot.entries.length);
    await expect(jabRow.getByRole("button", { name: "编辑", exact: true })).toBeEnabled();
    await expect(jabRow.getByRole("button", { name: "删除", exact: true })).toBeEnabled();
    expect(errors).toEqual([]);
  });
}
