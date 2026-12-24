import { lookupIntent } from "./lookup-intent.js";
import { normalizeSuggestionQuery } from "./dictionary-query-normalization.js?v=114";
import { personalWordbookUrl } from "./runtime-config.js?v=77";
import { dictionarySearchUrl } from "./dictionary-navigation.js?v=80";
import { navigationHref } from "./app-navigation.js?v=107";

// A second, read-only interpretation. Never feed a guess back to a form,
// choice button, collection queue or the user's original query.
const usable = text => text.length <= 200 && /[a-z\p{Script=Han}]/iu.test(text)
  && !/[<>\p{Cc}\p{Cf}]|javascript\s*:|:\/\//iu.test(text.normalize("NFKC"));

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (className) element.className = className;
  if (tag === "button") element.type = "button";
  return element;
}

function readingLink(label, query, base = location.href) {
  const link = node("a", label);
  link.href = navigationHref(dictionarySearchUrl(query, base), location.href);
  link.referrerPolicy = "no-referrer";
  return link;
}

function entry(row, { dictionary = false } = {}) {
  const article = node("div", "", "interpretation");
  if (row.term) {
    const term = dictionary ? readingLink(row.term, row.term) : node("strong", row.term);
    term.lang = "en";
    article.append(term);
  }
  if (row.meaning) article.append(node("p", row.meaning));
  if (row.exampleEn && row.exampleZh) {
    const example = node("p", row.exampleEn, "help-example");
    example.lang = "en";
    article.append(example, node("p", row.exampleZh, "help-translation"));
  }
  if (dictionary && row.source) article.append(node("small", [row.source, row.license].filter(Boolean).join(" · ")));
  return article;
}

// The three existing controllers own their own input, loading, recovery and
// collection behavior. Observe their settled state, including history restores.
function surface() {
  const get = id => document.getElementById(id);
  const library = get("library-lookup"), workspace = get("member-workspace");
  if (library) return {
    input: get("lookup-input"), status: get("lookup-status"), state: library,
    phase: () => library.dataset.phase, owner: () => library.dataset.owner === "true",
    checking: () => library.dataset.auth === "checking",
    spellingBusy: () => library.dataset.suggestionPhase === "loading",
    suggestions: get("lookup-choices"),
    firstSuggestion: () => get("lookup-choices").querySelector("[data-lookup-suggestion]")?.textContent.match(/^你是否想查 (.+)？$/u)?.[1]
  };
  if (workspace) return {
    input: get("member-dictionary-term"), status: get("member-dictionary-status"), state: get("member-dictionary-search"),
    phase() {
      if (workspace.hidden) return "idle";
      if (this.state.disabled) return "loading";
      if (!get("member-dictionary-result").hidden) return "ready";
      if (!this.status.textContent) return "idle";
      return this.status.textContent.startsWith("本站词典与已发布词条中未找到") ? "empty" : "error";
    },
    workspace, owner: () => !workspace.hidden && document.body.classList.contains("owner-workspace"),
    spellingBusy: () => get("member-dictionary-suggestion-panel").getAttribute("aria-busy") === "true",
    suggestions: get("member-dictionary-suggestions")
  };
  if (get("dictionary-query")) return {
    input: get("dictionary-query"), status: get("dictionary-status"), state: get("dictionary-status"),
    phase() { return this.status.dataset.phase; }, owner: () => false,
    spellingBusy: () => get("dictionary-suggestion-panel").getAttribute("aria-busy") === "true",
    suggestions: get("dictionary-suggestions")
  };
}

function mount(view) {
  const { input, status, workspace } = view;
  const worker = personalWordbookUrl(location);
  const sameSite = new URL(worker).origin === location.origin;
  const panel = node("section", "", "lookup-help");
  panel.id = "lookup-help";
  panel.setAttribute("aria-label", "查词补充");
  panel.hidden = true;
  const local = node("div"), answer = node("div"), controls = node("div", "", "help-actions");
  local.id = "lookup-help-local";
  answer.id = "lookup-help-answer";
  local.setAttribute("aria-live", "polite");
  answer.setAttribute("aria-live", "polite");
  const ask = node("button", "AI 解释", "help-ask");
  const autoLabel = node("label", "本页查不到时自动问 AI");
  const auto = node("input");
  auto.type = "checkbox";
  auto.autocomplete = "off";
  autoLabel.prepend(auto);
  const notice = node("small", "仅卓登录后可用 · 输入发给 Cloudflare · 各项 AI 功能每天共 20 次 · 解释不收录");
  notice.id = "lookup-help-notice";
  ask.setAttribute("aria-describedby", notice.id);
  auto.setAttribute("aria-describedby", notice.id);
  panel.append(local, answer, controls);
  status.after(panel);

  let active = null, submitted = "", session = null, wasOwner = view.owner();
  const lockKey = "zhuo-member-explicit-login-required";
  let locked = false;
  function loginRequired() {
    if (locked) return true;
    try { return sessionStorage.getItem(lockKey) === "1"; }
    catch { return true; }
  }
  const verified = () => session?.expiresAt > Date.now();
  function reset() {
    active?.abort.abort();
    active?.request?.abort();
    active = null;
    submitted = "";
    panel.hidden = true;
    panel.classList.remove("has-usage");
    local.replaceChildren();
    answer.replaceChildren();
    controls.replaceChildren();
    status.classList.remove("help-superseded");
    ask.textContent = "AI 解释";
  }
  function forget() {
    reset();
    session = null;
    auto.checked = false;
  }
  const current = job => job === active && !job.abort.signal.aborted
    && job.text === input.value.trim() && !workspace?.hidden;

  function actions(job) {
    if (workspace && !view.owner()) return;
    if (!sameSite) {
      const link = readingLink("在登录站点用 AI 解释", job.text, worker);
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      controls.replaceChildren(link, node("small", "仅卓可用，打开后可确认提问。"));
      return;
    }
    autoLabel.hidden = !view.owner() && !verified();
    controls.replaceChildren(ask, autoLabel, notice);
  }

  function showAnswer(job, data, question) {
    local.querySelector(".help-prompt")?.remove();
    const heading = node("h3", "AI 解释 · 仅供参考");
    answer.replaceChildren(heading, entry(data));
    for (const row of data.alternatives) answer.append(entry(row));
    if (data.clarification) {
      answer.append(node("p", data.clarification, "help-question"));
      const capacity = 200 - question.length - "（补充语境：）".length;
      if (capacity > 0) {
        const form = node("form", "", "help-context"), context = node("input");
        context.type = "text";
        context.autocomplete = "off";
        context.maxLength = capacity;
        context.placeholder = "补充原句或使用场景";
        context.setAttribute("aria-label", context.placeholder);
        const send = node("button", "继续解释");
        send.type = "submit";
        form.append(context, send);
        form.addEventListener("submit", event => {
          event.preventDefault();
          job.automatic = false;
          if (context.value.trim()) void explain(job, question + "（补充语境：" + context.value.trim() + "）");
        });
        answer.append(form);
      }
    }
    if (job.missing) status.classList.add("help-superseded");
  }

  async function explain(job, text = job.text) {
    if (!current(job) || !sameSite || job.request || !usable(text) || (workspace && !view.owner())) return;
    if (!navigator.onLine) {
      answer.replaceChildren(node("p", "当前离线，请联网后再问 AI。"));
      return;
    }
    const request = new AbortController();
    job.request = request;
    const { signal } = request;
    ask.textContent = "停止解释";
    answer.replaceChildren(node("p", "正在结合语境解释…"));
    try {
      if (loginRequired()) throw { status: 401 };
      const [{ createPersonalApi }, { validatePersonalSession }] = await Promise.all([
        import("./personal-api.js?v=100"), import("./personal-storage.js?v=82")
      ]);
      if (!current(job) || signal.aborted) return;
      const api = createPersonalApi();
      // A session read issues a new CSRF token. Reuse this tab's token so
      // repeated explanations don't evict the editor's still-active token.
      if (!verified()) {
        const result = await api.session({ authType: "github-owner", signal });
        if (!current(job) || signal.aborted) return;
        if (result.authenticated !== true || result.authType !== "github-owner") throw { status: 401 };
        session = validatePersonalSession(result);
      }
      autoLabel.hidden = false;
      const data = await api.explain(text, session.csrfToken, { signal });
      if (!current(job) || signal.aborted) return;
      if (typeof data.term !== "string" || typeof data.meaning !== "string" ||
        !Array.isArray(data.alternatives) || !(data.term && data.meaning || data.clarification)) throw new Error();
      showAnswer(job, data, text);
    } catch (error) {
      if (!current(job) || signal.aborted) return;
      if (error.status === 401 || error.status === 403) {
        session = null;
        auto.checked = false;
        autoLabel.hidden = true;
        const login = node("a", "用 GitHub 登录");
        login.href = "/api/v1/auth/login?view=library";
        login.target = "_blank";
        login.rel = "noopener noreferrer";
        login.addEventListener("click", () => {
          locked = false;
          try { sessionStorage.removeItem(lockKey); } catch { /* Login still requires a server session. */ }
        });
        answer.replaceChildren(login, document.createTextNode(" 后，回到本页重试。问题尚未提交给 AI。"));
      } else {
        if (error.status === 429) auto.checked = false;
        const message = error.code === "free_ai_daily_limit" ? "今天的 20 次 AI 额度已用完，仍可查本地词典。"
          : error.status === 429 ? "提问较频繁，请稍后再试。"
          : error.status === 502 ? "这次没能得到可靠解释。可以补充原句再试。"
          : "暂时无法使用 AI 解释。可以稍后重试或继续查词。";
        answer.replaceChildren(node("p", message));
      }
    } finally {
      if (current(job) && job.request === request) {
        job.request = null;
        ask.textContent = "AI 解释";
      }
    }
  }
  function stopRequest() {
    active.request.abort();
    active.request = null;
    ask.textContent = "AI 解释";
    answer.replaceChildren(node("p", "已停止等待解释。"));
  }
  auto.addEventListener("change", () => {
    if (auto.checked || !active?.automatic) return;
    active.automatic = false;
    if (active.request) stopRequest();
  });
  ask.addEventListener("click", () => {
    if (!active) return;
    active.automatic = false;
    if (active.request) stopRequest();
    else void explain(active);
  });

  async function preview(job, query, spelling = false) {
    try {
      const { searchExpandedDictionary, preloadExpandedDictionary } = await import("./expanded-dictionary.js?v=125");
      if (!current(job)) return false;
      const { signal } = job.abort;
      const { results } = await searchExpandedDictionary(query, { limit: 3, signal });
      // The main controller never runs its speller on a mixed-language
      // question. Try a single close correction to the extracted word only.
      if (current(job) && !results.length && !spelling && normalizeSuggestionQuery(query).length >= 5) {
        const { suggestDictionaryTerms } = await import("./dictionary-suggestions.js?v=125");
        const { version } = await preloadExpandedDictionary({ signal, timeoutMs: 3000 });
        const [choice] = await suggestDictionaryTerms(query, { dictionaryVersion: version, signal, limit: 1 });
        if (current(job) && choice?.distance === 1) return preview(job, choice.term, true);
      }
      if (!current(job) || !results.length) return false;
      local.replaceChildren(node("h3", spelling ? "拼写相近，你想查的是这个词吗？" : "按“" + query + "”查到的词典释义"));
      for (const row of results.slice(0, 3)) local.append(entry(row, { dictionary: true }));
      if (job.question) local.append(node("p", job.question, "help-question"));
      status.classList.add("help-superseded");
      return true;
    } catch { return false; }
  }

  async function finishMiss() {
    const job = active;
    if (!job?.waiting || !current(job)) return;
    // Consume the existing suggestion result once. Do not run a second
    // speller or spend a model call while the first one is still working.
    const word = normalizeSuggestionQuery(job.text);
    if (word && view.spellingBusy()) return;
    job.waiting = false;
    if (word.length >= 5) {
      const term = view.firstSuggestion?.() || view.suggestions.querySelector("[data-dictionary-suggestion]")?.dataset.dictionarySuggestion;
      if (term) {
        // A two-edit candidate is useful in a list but too weak to take
        // precedence over an owner's request for an explanation.
        const { boundedSpellingDistance } = await import("./dictionary-suggestions.js?v=125");
        if (current(job) && boundedSpellingDistance(word, term.toLowerCase(), 1) === 1 && await preview(job, term, true)) {
          if (current(job) && view.owner()) local.append(node("small", "上方预览只供查看。点选下方纠错候选会查词并公开收录。"));
          return;
        }
      }
    }
    if (current(job) && job.automatic && auto.checked && !job.request) void explain(job);
  }

  async function interpret(job, intent) {
    if (intent.hints.length) {
      if (job.missing) panel.classList.add("has-usage");
      local.append(node("h3", "常见用法"));
      for (const hint of intent.hints) local.append(entry(hint));
      if (job.missing) status.classList.add("help-superseded");
    }
    if (intent.question) local.append(node("p", intent.question, "help-question"));
    if (!job.missing || intent.hints.length) return;
    if (intent.query && await preview(job, intent.query)) return;
    if (!current(job)) return;
    if (!intent.question && !answer.childElementCount) {
      const prompt = /\p{Script=Han}/u.test(job.text)
        ? "还没确定你指的意思。可以贴出原句，或描述使用场景，比如“形容一个人总把事情拖到最后一刻”。"
        : "这个说法是在哪里看到或听到的？试试带上前后几个词，或用中文描述当时的场景。";
      local.append(node("p", prompt, "help-question help-prompt"));
    }
    if (status.textContent.startsWith("中文查询请")) status.classList.add("help-superseded");
    job.waiting = true;
    void finishMiss();
  }

  function update() {
    const owner = view.owner();
    if (wasOwner && view.checking?.()) {
      panel.hidden = true;
      return;
    }
    if ((wasOwner && !owner) || workspace?.hidden) forget();
    if (owner && !wasOwner) locked = false;
    wasOwner = owner;
    if (active) panel.hidden = false;
    const phase = view.phase(), text = input.value.trim();
    if (phase === "loading") {
      if (active) reset();
      return;
    }
    if (!usable(text) || !phase || phase === "idle" || phase === "cancelled") {
      if (active && !(active.draft && phase === "idle" && active.text === text)) reset();
      return;
    }
    const missing = phase === "empty" || phase === "refine" || phase === "error";
    if (active?.text === text && active.missing === missing && !active.draft) return;
    const automatic = submitted === text && auto.checked && (owner || verified())
      && (phase === "empty" || (phase === "error" && status.textContent.startsWith("中文查询请")));
    reset();
    const intent = lookupIntent(text);
    if (!missing && !intent.hints.length && !intent.question && !owner && !verified()) return;
    const job = { text, missing, automatic, abort: new AbortController(), question: intent.question };
    active = job;
    panel.hidden = false;
    actions(job);
    void interpret(job, intent);
  }
  function edited(event) {
    reset();
    const text = input.value.trim();
    // An owner can ask about an exact word without submitting the form
    // that normally publishes that word. Keystrokes never invoke AI.
    if (!event.isComposing && sameSite && usable(text) && (view.owner() || verified())) {
      active = { text, draft: true, abort: new AbortController() };
      panel.hidden = false;
      actions(active);
    }
  }
  input.addEventListener("input", edited);
  input.addEventListener("compositionstart", reset);
  input.addEventListener("compositionend", edited);
  input.form.addEventListener("submit", event => {
    reset();
    if (event.isTrusted && !event.isComposing) submitted = input.value.trim();
  }, true);
  const observer = new MutationObserver(update);
  observer.observe(view.state, { attributes: true, attributeFilter: ["disabled", "data-phase", "data-owner"] });
  if (workspace) {
    observer.observe(workspace, { attributes: true, attributeFilter: ["hidden"] });
    observer.observe(status, { childList: true });
  }
  const spellingObserver = new MutationObserver(finishMiss);
  spellingObserver.observe(view.suggestions, { childList: true });
  spellingObserver.observe(view.state.id === "library-lookup" ? view.state : view.suggestions.parentElement,
    { attributes: true, attributeFilter: ["aria-busy", "data-suggestion-phase"] });
  if (sameSite && typeof BroadcastChannel === "function") {
    try {
      const channel = new BroadcastChannel("zhuo-member-auth-v1");
      channel.onmessage = ({ data }) => {
        if (data?.type === "changed" || data?.type === "locked") {
          locked = data.type === "locked";
          forget();
        }
      };
    } catch { /* Cross-tab messaging may be unavailable in private browsing. */ }
  }
  window.addEventListener("pagehide", forget);
  window.addEventListener("pageshow", event => { if (event.persisted) update(); });
  update();
}

const view = surface();
if (view) mount(view);
