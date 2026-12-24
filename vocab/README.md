# 卓的单词本

`/vocab/` 是卓的个人英语单词本，做成可安装的只读公共 PWA。使用说明见 `guide.html`（站内「使用手册」）。公开页面支持搜索、类型筛选、朗读、详情与 JSON 导出；公开 canonical data 位于 `data/owner-wordbook.json`（schema v3）。

## 权限边界

- 访客只能浏览公开快照，没有浏览器端写入入口。
- `?mode=personal` 不再代表身份，也不能解锁编辑功能。
- 所有者管理页由 `wordbook-api/` 的 Cloudflare Worker 同源托管；`vocab/` 整个目录随 Worker 一起部署，
  因此管理页的改动需要 `wrangler deploy` 才会生效（推送到 `main` 后由 CI 自动执行，详见 [`wordbook-api/README.md`](../wordbook-api/README.md)）。
- 只有 GitHub App OAuth 实际验证为 `zhuodashuai` 且 user ID 为 `156042078` 时，服务端才授予添加、编辑、删除、AI 整理和发布权限。
- GitHub token、OAuth client secret 和可选的 OpenAI key 只存在于服务端；前端不提供 PAT/API key 输入，也不把凭据写入 Web Storage、IndexedDB、Cache Storage 或 Service Worker。

## 数据与离线

- `quick-notes.html` 是本机私人的空白随手记，不查词、不调用 AI，也不写公开词库或复习记录。独立 IndexedDB `wordbook-quick-notes` 保存多页原始文字；冲突另存副本。自己的 JSON 备份仅新增恢复，不用旧页覆盖新内容；当前页可复制或导出文字以供后续整理。跨设备、跨浏览器与跨来源迁移需手动备份，不能把学习记录备份当作随手记备份。
- IndexedDB v6 分离草稿、发布队列、公开缓存、复习状态和隔离记录，并使部署前的旧管理标签页失效。
- 草稿先落本机，显式发布才产生 GitHub commit。
- 发布使用 Git blob SHA 与幂等 mutation ID；每次任务绑定收到卓点击的页面运行实例，Worker 同时强制 v38 客户端与队列协议。旧页面、旧队列或另一个标签页不能替本次页面提交；远端变化时进入冲突流程，绝不静默覆盖。
- Worker 发布边界还会拒绝空白、零宽占位、纯英文的“中文释义”，并拒绝任何仍带“待复核”标签的词条；这两项不能被旧客户端或直接 API 请求绕过。
- 公开快照和私人复习状态严格分离。
- Service Worker 对 `/api/*` network-only；首次安装不会打断输入，新版本由用户点击后更新。

## AI 与出处

- 在首页、中英查词或我的词本里，可以直接问“abacus 是什么意思”、输入口语短句或描述意思。浏览器先使用本站词典、拼写建议和常见用法。补充解释和拼写预览不会改写输入或收录词条。卓在收录模式下按 Enter 时，原有的英文精确命中收录规则仍然适用。
- 在 Worker 登录后，卓可以点「AI 解释」，或为本页开启「本页查不到时自动问 AI」。只在主动提交后把这次问题和手动补充的语境发送给 Cloudflare Workers AI。重新打开页面需要再次开启。解释仅供参考，不会写入草稿或词库。
- 默认使用 Worker 自带的 Cloudflare Workers AI binding，无需第三方模型 API key。首轮由 `@cf/zai-org/glm-4.7-flash` 整理。若结果未通过服务端质量闸门，先改用 `@cf/google/gemma-4-26b-a4b-it`，仍未通过才用 `@cf/openai/gpt-oss-120b` 作最后兜底。查词解释仅使用首选模型。三款均共享账户 allocation，生产配置不设付费 fallback。整个 Owner 账户每 UTC 日最多 20 次 AI 请求，由整理、查词解释和同义词比对共享。额度用完后仍能查词和编辑本地草稿。
- 上述应用上限控制本站请求，但不能感知同一 Cloudflare 账户中其他 Worker 的用量；Workers Paid 账户仍可能在免费 allocation 之外产生 Cloudflare 用量费用。严格零超额费用还需要账户保持 Workers Free 或使用账户侧预算控制。
- Cloudflare 路径先读取完整英文词条对应的本地 ECDICT 证据，再让模型做分义项、中文组织和例句补充。没有本地证据时会显示更强的人工复核警告。
- ECDICT 精确命中但英文资料不完整时，已有中文不会被清空：它会作为“待复核”候选保留且禁止发布；每分钟限流时，精确词条也可使用这一安全本地兜底。
- Cloudflare 与可选的 OpenAI 共用同一份严格结构和语义质量校验；AI 输出只进入草稿，不能绕过卓的人工核对直接发布。OpenAI 只有在主动改配置时才会使用，并可能产生 API 费用。已退役服务不再有配置或调用入口；旧词条与备份的来源记录仍按原值保留，不会影响读取和恢复。
- 管理页会明确区分“正在整理”“结果待复核”“整理失败”和“整理完成”。HTTP 200 但中文、英文释义、义项或双语例句为空的响应仍会被浏览器拒绝，并可在原草稿上一键重试；切换到另一份草稿不会把迟到结果写错位置。
- 对单词、短语、短语动词、习语和搭配，AI 只会在卓已经亲自输入并保存为草稿或公开词条的英文中判断同义关系。未由卓输入的模型候选一律丢弃，不会写进 `synonyms`，更不会自动建立额外词条。句子、名言和谚语不保存同义词。
- 发布时，同义词还必须对应另一条已经发布的真实词条；删除或改名时会同步清理或改写引用，避免悬空关系。同义词不参与重复词判断；搜索同时命中独立词条和他词的同义词时，独立精确词条排在最前。
- 拼写更正始终是建议；`recieve → receive` 必须由卓选择采用、保留或手动修改。
- `jab at` 作为完整短语处理，不拆成 `jab`。
- 名言与谚语只能标记 `verified`、`candidate`、`unverified` 或 `disputed`。Cloudflare 默认路径没有实时网页证据，因此作者、作品、年份和 URL 强制保持空白；只有实际取得可复查来源后才允许填写候选出处。

## 验证

从仓库根目录运行：

```bash
pnpm test:security
pnpm test
pnpm --dir wordbook-api check
pnpm --dir wordbook-api exec wrangler deploy --dry-run
pnpm test:e2e
```

完整架构、迁移、安全设计和一次性生产配置见 [`wordbook-api/README.md`](../wordbook-api/README.md)。`quality/` 保留 100 词公开质量数据与历史词典管线证据，但不参与所有者身份验证或发布。
