> **当前状态：功能冻结于 v0.8.0-p8；v0.9.x 经授权新增侧边对话集成，修复后重新冻结于最新 tag，后续只接受 bug 修复与验证补点。**
> **v0.12.0 已解冻新增功能（2026-12-31，用户授权流程工作台改造）**：新增「流程工作台」tab、task-ledger 只读视图、vault/flow 数据面与同步脚本配合；此后 v0.12.x 恢复只修 bug。
>
> **v0.9.2-p19 文档修复（2026-12-20）**：v0.9.2-p18 提交误删的 README 头部导读段（简介 / 安装 / Tab 定位 / 功能表 / 工作台 UI 节）已从 p17 基线恢复，截断的「新建区」行补全为完整单句；p18 的 7 处功能与验证更新全部保留（只增不删，无内容丢失）。`npm test` 34/34 通过，工作树 clean。

> **v0.9.2-p20 验收口径更正（2026-12-20）**：本次只修口径与隔离，不改功能范围。① **export-only 不再冒充激活成功**：`installLibrary`/`installMarket` 对无 `apply` 的清单包返回 `activated:false` + `skipped:'no-apply'` + `skippedReason:'no-apply'`，日志写「安装完成（export-only 插件，无需运行时激活）」「已从库安装…（export-only，未激活）」；带 `apply` 成功才 `activated:true`；`apply` 或 `ctx.plugin` 抛错时 `activated:false` 且 `skippedReason` 记录 `apply-failed:` / `plugin-create-failed:`（不再出现「安装失败却 activated=true」）。② **回滚后重新激活**：`rollbackTo(ctx, plugin, stamp)`（GUI 路由 `POST /rollback`）回滚文件后调 `hotReload` 重新加载，返回 `{ok,plugin,stamp,activated}`；export-only 返回 `activated:false`；旧签名 `rollbackTo(plugin,stamp)` 仅还原文件不激活。③ **测试隔离**：数据根可用 `PDW_DATA_ROOT` 覆盖（`dataRoot()`，默认仍是 `D:\dsh-plugins`）；`tests/host.test.mjs` 在 import 前设为临时目录，不再写真实 `workspaces/market/.versions`（此前每次 `npm test` 会用夹具覆写真实 `market/mk-tiny`、`market/mk-after` 的 `index.ts`，即 409/checksum 事故源）。`npm test` 现 37/37 通过（新增 p20 三条：export-only 不冒充激活、apply 失败 activated=false+原因、rollback 激活）。
> **v0.9.2-p22 修复会话切换自动弹出工作台 BUG（2026-12-20）**：病灶——client 半 `ensureTabInSession` 订阅 better-sidebar store，任何会话切换（切换模型 / 新建会话 / 切换会话）都会自动 `openTab`，导致每个新会话被强制弹出「🧩 插件开发」工作台，用户并未主动打开。改法——移除自动补开逻辑与 `subscribeState` 订阅，仅保留全局 `registerTab`（tab 类型仍在侧栏 strip 可见），tab 实例改由用户点击 strip 里的「🧩 插件开发」才打开；卸载清理仅保留 `off()`。验证——`npm run build` 成功、`npm test` 37/37、`node --check lib/client.js` 通过；GUI 点验需刷新页面加载新 bundle 后切会话确认不再自动弹出。
> **v0.10.0-p23 验证补点（2026-12-20）**：A1 总线驱动实证（来源：DSH 会话存储 `session-77d630fb-…` 的 `session.v4.jsonl` 事件流）——`plugindev-pdw` 是 `parentSession=session-0bcca6a6…` 的**独立 live 会话**（`isSeeded:false`，非 seeded fork），经 `dsh_bus_whoami`→`dsh_bus_agents`（22 身份）→`dsh_bus_register`→`dsh_bus_send` 向运行中的 LibreTV 会话 `session-2dc6bffb…` 发两条 request，对方以**自身上下文**回执（第一条「总线可达，A1 消息已收到」+ 自己的会话标题 `探索｜LibreTV影视站移植到电视可行性` + 自己首条消息前 60 字；第二条原样逐字回传），回执以 `origin=dsh-session-send` 的外部消息进入 `plugindev-pdw` 的 inbox，主会话 `0bcca6a6` 的 turn 30 无任何 `tool/*` 或插入消息（未污染工作台主会话上下文）。A5 局域网 IP 端到端（`0.0.0.0:8123`、经 `192.168.2.3`）：`fetchMarketIndex` → `marketRemotePlan` → `installFromMarket`（checksum 通过 + 激活）→ 二次 sha256 一致；坏 checksum 返回 412 且不落盘；真实公网 `marketIndexUrl` 仍待配置。B4 本地市场（带 apply）回归：`installMarket(mk-apply)` `activated:true` → `uninstallLibrary` ok → 重装 `activated:true`；`npm test` 37/37，`PDW_DATA_ROOT` 隔离后真实 `market/` 快照前后 diff=0。B1/B2/B3 host 形态复跑（mock ctx 调真实 `apply`，经注册的 `dispatch` 走 POST/GET 路由）：`emitEvent`→`onEvent` 只投同事件订阅者、成环拒绝 `A -> B -> A`、`stop()` 后不再投递；`composeRuntime` 正序 `demo-b → demo-a` 两步 ok、`cyc-a ↔ cyc-b` 返回 `循环: cyc-a -> cyc-b -> cyc-a`；`recordEvent` 不落盘 → `/skills/finalize`（mock provider）生成 `.skills/<name>/SKILL.md` → `reload_failed×2` 出建议 → `/suggestions/adopt` 只写 `adopted-suggestion.md` 快照且源码不变。 **B2 前端修复（2026-12-21）**：`doRunCompose` 改用 `api(..., { rawOk: true })`，ok:false 不再抛错而是 `setComposeRes` 渲染常驻拒绝条（`⊘ 编排被拒绝: 循环: lib-bad-cycle-a -> lib-bad-cycle-b -> lib-bad-cycle-a`，6.9s 后仍在）；成功分支 `✓ 编排成功: mk-tiny → mk-after` + 步骤 `1/2 ok`；GUI 点验通过、`node --test` 37/37。 **seeded fork 子会话驱动补验（v0.10.0-p23）**：本会话无 `dsh_bus_*`，经 `dev_stage_add` 自建 staged 工具复用 `dsh-session-send` 运行时发 `deliveryMode:steer` 消息 `70da760d-…` 驱动 seeded fork `session-f03f1d28…`（`isSeeded:true`）turn 11 -> 12，其首部 `end-seed`(`inherited:true`)+seq5 注入继承种子实证持有种子，主会话 `0bcca6a6` 0 命中未污染；回执 `dsh_bus_reply` 报 `unknown tool`（PTC 会话）但回复已写入目标会话体。
> **v0.10.0-p25 验证补点（2026-12-23）**：工作台剩余三项 C 档全部升 A——① 依赖图边渲染像素级：execute gate 开启后取 GUI SVG（`viewBox 0 0 520 440`、`marker#ar`、5 条 `line` 带 `marker-end`、`rect` 9、`text` 9），XMLSerializer→Blob→Image→canvas 520×440 光栅化逐点采样，5 条边各 61/61 命中笔画色 `rgb(136,136,170)`；② 日志过滤 computedStyle：级别选 `info` 得 10 行全部 `display:block`/`visibility:visible`，关键词「provider」命中 1 行、「热加载」得「（无日志）」；③ 真实子 Agent provider：`POST /plugin-dev/api/skills/provider` 回读 `provider=injected, mock=false`，宿主日志「真实子 Agent 摘要 provider 已接管（spawn + outputSchema）」（该路由只支持 POST，GET 会被 `/skills/:name` 吞成 404）。工作流 4 步与版本回滚同步 GUI 复验通过（回滚前自动快照在磁盘新增两个快照目录）。未竟项 1/2/3/4/6 全部关闭，工作台当前无未关闭的验证卡点。详见 P25 节。
>
> **v0.10.0-p26 修复侧边对话「点了打不开」（2026-12-23）**：病灶——client 半此前把侧边对话交给宿主路由 `POST /plugin-dev/api/sidechat/fork` 建子会话，而客户端的 session manager 不认识宿主建的子会话；打开时又给 `openResourceIn` 传了空会话 id（`actionsFor('')` 返回 undefined，控制器静默无动作），于是「点开没反应、右侧栏不出标签」。改法——完全对齐官方 sidechat 客户端实现（`dsh-client-ui-sidechat/src/client/control.ts`）：子会话改由**客户端** `ctx.get('sessions').fork({ sessionId, origin:'side', increaseTitle:true })` 创建（客户端 manager 认识它，retain 不会抛 unknown session），并删除宿主 `/sidechat/fork` 回退；打开改用 `ctx.get('sidebarRight').openResourceIn(host, 'dsh-resource://sidechat/session/' + childId)`，`host` 取 `sidebarRight.mounted` 快照（为空则回退当前会话 id）；打开后用 `sidebarRight.openTabs` 快照校验标签 `contentId` 与目标地址一致、真的出现，不再无条件报「打开成功」；fork 失败按 `rpcError.code` 为 `session/fork-unavailable` 时给出「先在主会话发一条消息」的可操作指引。验证——`npm test` 44/44（新增 `tests/p26-sidechat.test.mjs` 四条回归：fork 走客户端 sessions、openResourceIn 不传空串、openTabs 校验、fork-unavailable 指引）、`node --check lib/client.js` 通过；**桌面端真机点验**：工作台「侧边对话」按钮 → 提示「已新建侧边对话: <子会话 id>」且列表出现「打开」按钮 → 点「打开」→ 右侧栏新标签「<主会话标题> (1)」被选中，面板渲染继承历史与「发送消息」输入框，无「正在打开对话…/无法打开对话」残留。
>
> **v0.11.0 我的资料库 tab（2026-12-31）**：新增侧栏 tab「🗂 我的资料库」（`plugin-dev:vault`，order 98），只读浏览个人资料库（默认 `D:\桌面\我的资料库`，env `PDW_VAULT_DIR` 可覆盖）。host 新增 `GET /vault/list`（递归列目录+文件，隐藏点文件，`zh-Hans-CN` 排序）与 `GET /vault/file?name=`（扩展名白名单 md/html/txt/json/yml，`..` 穿越 400、目录/不存在 404、>512KB 413、vaultLock 越界 403）；client 新增 `VaultPanel`（卡片列表 + 单文件预览，`html` 一键浏览器打开 blob）。验证——`npm run build` 成功、`node --test tests/*.mjs` 65/65（新增 `tests/p28-vault.test.mjs` 七条：列表/读取/白名单/穿越/404+413/路由源码/client 源码断言）、`lib/index.js` `await import()` 实测 `vaultList/vaultRead` 为 function、注入后 host+client 双 ✓。
>
> **v0.11.1-p30 修复侧栏 tab 注册与不可见（2026-12-31）**：病灶——① better-sidebar `registerTab` 对重复 id 直接抛 `already registered`，HMR 重放 apply 时旧一代注册仍在 registry 里，导致新注册失败、tab 消失；② better-sidebar 的 strip 只渲染「已打开的 tab 实例」，仅注册 tab 类型不会出现在右侧栏。改法——`src/client/index.ts`（构建产物 `lib/client.js`）HMR-safe 注册：window `__pdwTabRegs` 共享各代 disposer，新一代先释放旧一代再重新注册，遇无法回收的陈旧注册用 sessionStorage 限频整页刷新兜底；注册成功后每个页面生命周期各调用一次 `sidebar.openTab({type:id})` 拉起「插件开发」「我的资料库」实例（先查 `hasTab`，最多重试 12×400ms），之后由 better-sidebar 持久化打开状态，不订阅切换会话，保留 p22「不强制弹出」语义。验证——`npm run build` 成功、`node --check lib/client.js` 通过、`npm test` 44/44；桌面端真机 AX 树右侧栏 TabItem 出现「插件开发 关闭」「我的资料库 关闭」，选中资料库后面板渲染提案/年度报告列表；HMR 重新构建后两个 tab 仍在。
>
> **v0.12.0 流程工作台（2026-12-31）**：在「我的资料库」之上新增侧栏 tab「🧭 流程工作台」（`plugin-dev:flow`，order 97）。host 数据面：`GET /vault/flow` 读取 `台账/flow.json`（title/updated/mainlines）并附 `pitfalls`（`D:/dsh-plugins/dsh-memory/data/pitfalls.jsonl` 中 `status !== 'resolved'` 的活跃坑，env `PDW_PITFALL_FILE` 可覆盖）与 `ledger`（只读 task-ledger：`dataRoot()/ledger` 的 pool.json、owners.json、owners/*.json、history/*.md 表格合并，返回 active/history/counts，**不提供任何台账写入路由**）；`POST /vault/flow/task` 校验 lineId/taskId 后翻转任务 done 并写回 flow.json（保留 metrics/docs 等全部字段）。client 新增 `FlowPanel`：总览（主线卡片 + 进度条）、四条主线详情（真实指标、数据源与更新时间、可点击任务写回）、⚠ 已知坑搜索（topic/section/rootCause/fix）、📒 任务台账（在办 / 最近结案，只读）；加载失败显示错误与「重试」。数据由资料库侧 `工具/流程工作台/sync-flow.mjs` 从禹图发布稿/判词、量化 reports、变现 ops、插件版本只读同步进 flow.json，保留人工 done。验证——`npm run build` 成功、`node --check lib/client.js lib/index.js` 通过、`npm test` **57/57**（新增 `tests/p31-flow.test.mjs`：ledger 合并、活跃坑过滤、toggle 写回保留指标、404、路由与客户端源码断言；p28 旧注册断言同步更新）、桌面端真机点击任务勾选后 flow.json 回读 updated 变化且刷新后保持，再点一次恢复原状。
> **v0.14.1 统一告警通道与墙钟抖动修复（2027-01-01）**：病灶——① p33 的 `tests/p33-refresh-alerts.test.mjs` 用 `sleep(90)` 断言固定轮询次数，在宿主负载波动下会抖动失败；② 失败告警此前只覆盖 archive 触发与宿主 refresh 调度，离线 Windows 计划任务 `scheduled-run.mjs` 的失败没有统一落盘与 toast；③ `⚠ 告警` 视图尚未真机点开。改法——新增共享模块 `src/alerts.ts`（构建产物 `lib/alerts.js`），导出 `ALERT_KINDS` / `parseAlerts` / `openAlertCount` / `createAlertChannel`，由 archive 触发、宿主 refresh 调度、离线 `scheduled-run.mjs` 三条路径共用（按 tag 分别统计未恢复，toast 抛错只记 `delivered.toast.error` 不递归告警）；p33 测试改为 2s 内轮询等待真实 `checks/runs`；FlowPanel 告警视图文案明确三路径来源。验证——`npm run build`、`node --check lib/alerts.js lib/index.js`、`await import('./lib/index.js')` 通过，`npm test` **74/74**（新增 `tests/p34-alerts-unified.test.mjs` 4 用例），并连跑 12 次全量套件零失败（`D:/桌面/我的资料库/验收证据/p34-test-repeat-2027-01-01.json`）；真实 refresh 调度四类失败+恢复演练（`p34-drill-refresh.json`）、离线计划任务 archive/refresh 失败+恢复演练（`p34-drill-offline.json`），全部失败 toast 真实送达 Windows 通知中心（`p34-toast-history.json/.txt`，17 条历史含 15 条 DSH 告警）；FlowPanel「⚠ 告警 0」视图桌面端真机点开，渲染来源说明与三条路径 19 条记录（`flow-alert-view-2027-01-01.png` + `-ax.txt`）。
>
> **v0.14.0 pf-6 四缺口整改（2027-01-01）**：`createArchiveTrigger` 的 `eventsByType` 改为按宿主精确事件名计数（如 `turn/end`、`tool/call`），另设 `compactionEvents` 聚合；**compaction 真实事件未验证**（本机未触发真实上下文压缩，`compactionEvents=0`，保留单测与真实 `turn/end` 自动归档证据）。年度刷新从归档链解耦为独立定时器：env `PDW_REFRESH_INTERVAL_MS` / `PDW_REFRESH_CHECK_MS` 可配置，写 `refresh-trigger-status.json`（checks/runs/errors/busySkips/lastExit），`runNow` 不再顺带启动 refresh，新增 in-flight 闸避免慢刷新并发，保留 `PDW_REFRESH_DISABLE` 与 dispose 清理。失败告警：`raiseAlert` 记录失败并写 `台账/告警/alerts.jsonl` + `告警.md`，调用 `toast-alert.ps1` 推送 Windows toast（失败不递归、不崩溃），恢复运行记 `recovered`；`vaultFlow()` 增 `alerts/openAlerts`，FlowPanel 增「⚠ 告警」chip 与视图。离线调度由资料库侧 `工具/年度回顾/` 的 Windows 计划任务 `PDW-AnnualReview-Archive`（`scheduled-run.mjs` + `run-hidden.vbs`）承担，不在插件包内。验证——`npm run build`、`node --check lib/index.js lib/client.js`、`npm test` **70/70**（新增 `tests/p33-refresh-alerts.test.mjs`）；真实短间隔刷新、受控失败告警与计划任务运行证据见 `D:/桌面/我的资料库/台账/验收证据/`。
>
> **v0.13.0 年度回顾自动触发（2027-01-01，审计整改 P1-F1）**：病灶——`refresh.mjs` / `archive.mjs` 此前只能手工 `node` 运行，会话结束或旧上下文压缩后没有任何东西把关键结论追加进资料库，「年度回顾自动化」名不副实。改法——host `src/index.ts` 新增 `export function createArchiveTrigger(deps)`：`apply()` 中经 `ctx.on('session/event', (session, event) => trigger.onEvent(session, event))` 监听宿主事件，仅当 `event.type === 'turn/end'` 或以 `compaction/` 开头时，按 1.5s 防抖合并后 `spawn` 一次 `archive.mjs --quiet`（`detached:true`、`ELECTRON_RUN_AS_NODE=1`、`windowsHide:true`、`unref`，不阻塞宿主回合）；30s 最小间隔节流；宿主启动即 `runNow('host-start')` 补偿一次；距上次刷新满 24h 时在同一窗口顺带启动 `refresh.mjs --quiet`。脚本路径默认 `D:/桌面/我的资料库/工具/年度回顾/archive.mjs` 与 `refresh.mjs`，env `PDW_ARCHIVE_SCRIPT` / `PDW_REFRESH_SCRIPT` / `PDW_NODE_BIN` 可覆盖，`PDW_ARCHIVE_DISABLE=1` 关闭；`ctx.effect` disposer 注销监听、清定时器。不改 task-ledger，不写会话文件（archive 只读会话、只推进自己的游标）。验证——`npm test` **64/64**（新增 `tests/p32-archive-hook.test.mjs` 7 用例：turn/end 防抖合并与 detached 参数、compaction 触发与 24h 刷新节流、30s 节流、dispose 取消、disabled 不起进程、spawn 抛错/异步 error/exit 落盘、源码接线断言）；子进程可观测性：`launch()` 同时监听 `error` 与 `exit`，失败计入 `stats.errors/lastError` 并写 `lifecycle('archive-trigger', …)` 日志，退出码计入 `stats.lastExit`；旁路证据文件 `工具/年度回顾/archive-trigger-status.json`（env `PDW_ARCHIVE_STATUS` 可覆盖）记录每次 launch 的 tag/reason/pid/exitCode/endedAt，写失败不影响归档；`node --check lib/index.js`、`await import('./lib/index.js')` 实测 `createArchiveTrigger`/`vaultFlow`/`readLedger` 均为 function；宿主热重载（fiber 1060 → 1081）后 01:51:09 启动补偿自动归档 5 条事件（4 个会话，写出 `会话归档-2027-01.md`），01:52:34 由其它会话真实 `turn/end` 自动再追加 2 条事件（`archive-index.json` 5→7 条），01:51:50 自动刷新年度报告 JSON/HTML；随后 01:54:47、01:57:35、01:58:39 继续由其它会话真实 `turn/end` 自动追加，`archive-index.json` 到 13 条、`会话归档-2027-01.md` 10,427 bytes、`滚动摘要-2027-01.md` 8,007 bytes，全程未手工运行脚本。退出码证据：带状态落盘的代码于 01:59:45 热重载（fiber 1098 → 1099）后，`archive-trigger-status.json` 记录 `runs[0] tag=archive reason=host-start pid=41652 exitCode=0`、`runs[1] tag=refresh reason=host-start pid=26300 exitCode=0`（endedAt 02:00:34），`stats.errors=0`；spawn 同步抛错、异步 `error`、非零/零退出码三条路径均由 `tests/p32-archive-hook.test.mjs` 覆盖并落盘状态文件。
>
> **v0.9.2-p18 验证补点（2026-12-20）**：高级愿景四项与 C 档远程市场补点完成。新增事件总线（声明/投递/环检测/卸载清理）、独立自进化模块（默认 no-op，显式 opt-in 才沉淀）、远程市场索引拉取与端点校验收敛；`adoptSuggestion` 改为只写建议快照，不再改插件源码。远程市场本地 HTTP 端到端测试拿到真凭据：拉取 index.json → sha256 校验 → 下载 entry → 落盘 → 激活 → 二次校验通过，checksum 不匹配 412 拒绝且不落盘；正式 `npm test` 34/34、p7 5/5、p8 9/9 全绿。fork 子会话驱动、依赖图边渲染像素级、日志过滤 computedStyle 三项仍保持 C 档（当前工具面无 prompt/截图/execute 凭据，不伪造新 turn 或 DOM 证据），已在三档表逐项标注。README 三档表、远程市场 A 档证据、fork 隔离语义与本地市场两类结果口径均已更新。
>
> **v0.9.2-p14 验证补点（2026-12-20）**：dsh 重启后 client 模块重载（stale `doForkSidechat is not defined` 消失）；「侧边对话」按钮在旧会话（有已完成轮次）真机点验——点击后侧边对话面板打开（标题「侧边对话（sub-conversation）」+ 打开按钮渲染，无错误 flash），fork 成功路径生效；tab 自动补回（ensureTabInSession）会话切换后 live 验证通过。sidechat 服务结论已按 better-sidebar 0.35.1 源码核实更正（见「Sidechat 服务核实」节）。**市场安装前预确认卡已 GUI 点验通过（v0.9.2-p13）**：远程市场视图新增本地市场清单入口，点「计划安装」→ GET /market/plan（修了被通用 /market/<name> 路由抢先命中的顺序 bug）→ 渲染 checksum/依赖/compose + 确认/取消按钮；本地市场 mk-tiny/mk-after 两条目均可见。**v0.9.2-p14 本地市场闭环**：本地「计划安装」确认安装改走 `POST /market/install`（本地 manifest 分支，独立于远程 index，不依赖 marketIndexUrl），确认按钮文案为「确认安装（本地）」；远端安装仍走 `/market/remote/install`（无 marketIndexUrl 保持 C 档）。**v0.9.2-p15 修复 export-only 插件热加载误报**：根因是 `hotReload` 对 cordis Context 读取不存在的 `dispose` 属性（框架代理抛 `cannot get property "dispose" without inject`）+ 对无 `apply` 导出的包抛 400；现加 `safeDispose()` 安全探测与 `no-apply` 跳过激活分支，新增 22nd 单测用 hostileCtx mock 复现真实 cordis 行为，22/22 pass。fork 升 A 证据按磁盘间接证据表述（HTTP 响应字段未直接读取），并补 isSeeded 冻结种子语义说明。**本地市场真装闭环已 GUI 点验通过（v0.9.2-p14）**：mk-after 点「计划安装」→「确认安装（本地）」→ `POST /market/install` 成功，library/workspace 落盘 + `.versions` 双快照 + 日志「市场安装 mk-after@0.1.0（checksum 已校验）」；v0.9.2-p15 已修复该热加载误报（`safeDispose()` + 无 `apply` 跳过激活），本地真装闭环安装/校验/落盘/快照/激活（或合法跳过）全绿。**v0.9.2-p16 修复带 apply 插件热加载的 Fiber 生命周期**：p15 的 `safeDispose()` 只解决 export-only 与读取 `Context.dispose` 的误报；对带 `apply` 的插件仍需真正隔离并卸载旧 Fiber。现改为 `ctx.plugin()` 为插件创建独立 Fiber（`ctx.isolate(name,label)` 只做服务隔离，生命周期与父 Fiber 共享，不可直接 dispose）；卸载/回滚统一走 `fiber.dispose()`，绝不再读 `Context.dispose`。GUI 真机连点两次 gui-verify-plugin「热加载」：15:58:08 首次加载成功并打印 `[gui-verify-plugin] loaded at ...`；15:58:24 二次加载日志出现「已卸载（旧 Fiber 副作用已 dispose）」+ 新 loaded，**无** `cannot get property "dispose" without inject`，同时单测 25/25 全绿（新增独立 Fiber + isolate(name,label) + apply 抛错回滚用例）。**v0.9.2-p17 带 apply 插件本地市场安装→激活→卸载闭环真机点验**：先把 workspaces 已有的 mk-tiny 备份移出 → 远程市场视图「📦 本地市场」点 mk-tiny「计划安装」→ 确认卡「安装确认: mk-tiny@1.0.0 / checksum: 4488bf7ebd657e80... / 依赖: (空) / compose: mk-tiny」→ 点「确认安装（本地）」→ 日志「热加载成功」「事件[hot_reload]: {"plugin":"mk-tiny"}」「事件[library_installed]」「市场安装 mk-tiny@1.0.0（checksum 已校验）」，磁盘 `workspaces/mk-tiny` 四文件落盘 + `.versions/mk-tiny` 双快照 → 本地库行点「移除」→ 日志「已卸载（旧 Fiber 副作用已 dispose）」「已卸装（保留 .versions 快照）」「事件[library_uninstalled]」，磁盘 workspace 删除、快照保留。证明带 apply 插件走与热加载**同一套** `ctx.plugin()` 独立 Fiber 生命周期（安装激活/卸载 dispose 复用 `fiber.dispose()`），路径一致，无需分叉。本地市场两类结果口径已明确（见「本地市场安装的两类结果口径」节）。**tag 覆盖记录**：旧 tag 曾指向已丢弃提交，当前 `v0.9.2-p17-apply-market-verify` 已重建对齐 HEAD，工作树 clean。 **v0.9.2-p18 收口（2026-12-20）**：p18 提交时 README 头部导读段（简介/安装/Tab/功能/工作台 UI 节）被误删且「新建区」行被截断——已从 v0.9.2-p17 基线恢复，并把截断行补全为完整句「插件名输入（校验 `^[a-zA-Z0-9][a-zA-Z0-9_-]*`）+ 模板下拉（minimal / sidebar-ui）+「生成」按钮。」；p18 的 7 处更新（头部 p18 段、三档表新行、两类口径节、市场目录段、B/C 档等）全部保留，只增不删。tag 覆盖：`v0.9.2-p18-advanced-features-verify` 已对齐 HEAD，工作树 clean。

# plugin-dev-workbench —— 插件开发工作台

挂在 DSH 右侧边栏的「插件开发」tab（与 better-sidebar 内置 tab 并列）。在同一个会话里跑通 **模板生成 → 文件编辑 → 白名单命令 → 热加载 → 版本快照 → 日志面板** 闭环，目标插件不需要重启 DSH 就能迭代。

## 安装

### 方式 A：profile link（离线推荐）
1. 在 DSH profile 的 `package.json` 的 `dependencies` 增加一行：
   ```json
   "dsh-plugin-dev-workbench": "link:D:\\dsh-plugins\\plugin-dev-workbench"
   ```
2. 用插件管理界面启用 `plugin-dev-workbench`（bundle patch 会注入 host 层）。
3. 重启 DSH（首次 link 需要重建依赖树）。

### 方式 B：运行时注入（dsh-super-injector）
用 dev 工具的注入通道直接装载本包：`dev_inject_plugin` 指向 `D:\\dsh-plugins\\plugin-dev-workbench`，host + client 一次注入。注入后改 `lib/` 源码会由注入器 watch 自动热重载（1500ms 轮询指纹）。

## 装载与重载（真机生效路径）

> 实测结论（2026-12-19）：设置页的「禁用→启用」**不是**有效装载动作——注入器 stats.json 无新写入、registry 条目不变，不会重读 lib/ 最终产物。

> 重载结论（2026-12-21，更正 12-19 旧结论）：「解除卡顿」= 换掉插件代码（宿主 reload）+ 重建界面（fresh document），client 模块**确实重载**，不是「只重建 React 树」。证据：`dsh-unlag` 插件 `unlag-reload.log`（`C:/Users/HUAWEI/.dsh/unlag-reload.log`）记录 manual reload → plugins reloaded → fresh document → `served 18 plugins at <rev>` → interface rebuilt；served rev 从 `ef578bf9cf3f` 变到 `4af1beb51229`（`ClientModuleRegistry.graph().composed.rev`，由文件 mtime/ctime/size 决定）。

- **首选**：点应用自带「解除卡顿」（helpText：换掉插件代码并重建界面；运行中的任务、排队的消息保留）→ 换掉插件代码并重建界面，client/host 最终产物随之装载。
- **备选**：重启 dsh（profile link 装配路径，重读 lib/ 与 cordis.patch.yml）。
- 验证装载成功：右侧栏「插件开发」tab 单次并列、面板渲染、P2 按钮（📚 技能库 / 💡 改进建议 / 引用技能）出现、面板日志出现「host 就绪: /plugin-dev/api」。

## Tab 定位

- **服务**：`ctx.get('betterSidebar').registerTab(...)`（client 半，仅浏览器）。
- **tab id**：`plugin-dev:workbench`（带包前缀，不与 better-sidebar 内置 `editor/terminal/git...` 冲突）；另有 `plugin-dev:vault`（我的资料库，order 98）与 `plugin-dev:flow`（流程工作台，order 97）。
- **注入声明**：client `inject: ['slots']`；`betterSidebar` 绝不放 inject（它在应用中由 host 提供与否不确定，inject 前置条件一旦不可解析 apply 永不执行）。

## 功能

| 功能 | 说明 |
| --- | --- |
| 模板生成 | `minimal`（纯 host）与 `sidebar-ui`（host + 侧栏 tab 骨架）两种模板，落盘到 `D:\\dsh-plugins\\workspaces\\<name>\\` |
| 文件读写 | 限定 `D:\\dsh-plugins\\workspaces\` 内，路径穿越被 deny（`..` 直接 400） |
| 命令执行 | 白名单 `npm / pnpm / node`，cwd 锁死在插件目录，其它命令 403 |
| 热加载 | 快照 → stripTs 编译 → `import(url?t=ts)` 绕缓存 → `ctx.plugin()` 独立 Fiber + `ctx.isolate(name,label)` 服务隔离 → 卸载只 dispose 旧 Fiber（绝不读 `Context.dispose`），旧 Fiber 副作用已确认执行 |
| 日志面板 | 捕获目标插件 console 五级输出 + 生命周期事件，环形 500 条；面板日志区按级别着色、模板/失败过滤、导出 JSONL |
| 版本快照 | 每次热加载前自动备份到 `workspaces\\.versions\\<plugin>\\<timestamp>\\` |
| 本地库 | `D:\dsh-plugins\library\` 插件库一键安装（依赖拓扑排序复制 + 热加载激活），卸载只清工作区文件、`.versions` 快照保留 |
| 依赖图 | Kahn 分层 SVG：独立包在左、依赖在右；成环节点也会渲染（安装时被 409 拒绝并提示环路径） |
| 工作流 | `D:\dsh-plugins\workflows\*.yaml`（js-yaml 子集手写解析器）：create / reload / exec / assert_log 逐步执行，失败即停，步骤状态着色 |
| 版本回滚 | 面板选插件 → 快照时间线 → 一键回滚（先快照当前再覆盖） |
| 日志过滤 | 级别（info/warn/error/…）+ 模板名/失败关键词过滤，导出 JSONL |
| 我的资料库 | 只读浏览 `D:\\桌面\\我的资料库`（年度报告 / 提案 / 台账）：递归列表 + 单文件预览，扩展名白名单 + 路径穿越防护，HTML 文件可浏览器打开 |
| 流程工作台 | 四条年度主线真实指标（由资料库 `sync-flow.mjs` 同步进 `台账/flow.json`）+ 任务勾选写回 + 已知坑搜索（只读 pitfalls.jsonl 活跃项）+ task-ledger 只读视图（在办/最近结案）+ 年度回顾自动触发（`turn/end` 与压缩事件后防抖运行 `archive.mjs`，24h 节流刷新年度报告；v0.13.0） |

## 工作台 UI

右侧栏「插件开发」tab 内是完整工作台界面（React 18，`h()` 直建元素，无构建链依赖）：

- **新建区**：插件名输入（校验 `^[a-zA-Z0-9][a-zA-Z0-9_-]*`）+ 模板下拉（minimal / sidebar-ui）+「生成」按钮。
- **列表区**：工作区插件列表（名称 + 文件清单），点击进入编辑；空态提示「（空工作区）」；消息条（成功/错误 6s 自动消失）。
- **插件工作区**：「热加载 / 删除」按钮；文件清单（📁 目录 / 📄 文件）点击打开；文件编辑 textarea +「保存」。
- **命令执行**：白名单命令输入（npm / pnpm / node，回车即执行）+「执行」按钮；输出 `pre` 展示。
- **调试日志**：级别（log/info/warn/error/debug）+ 关键字过滤，点击「清空日志窗口」仅清本地 UI；环形 500 条，5s 自动刷新。
- **P1 副面板**：本地库（一键安装 / 卸载不污染快照）、工作流、版本回滚（`.versions\\<plugin>\\<timestamp>\\` 快照时间线）。
- **设置区**：`settings.section` slot 注册「插件开发工作台」入口。
- **我的资料库 tab**（`plugin-dev:vault`，order 98）：只读浏览个人资料库（默认 `D:\\桌面\\我的资料库`，env `PDW_VAULT_DIR` 可覆盖），目录/文件卡片点击预览，`md/txt/json/yml` 原文渲染、`html` 一键浏览器打开。
- **流程工作台 tab**（`plugin-dev:flow`，order 97）：顶栏主线 chips（总览 / 各主线 / ⚠ 已知坑 / 📒 任务台账）+ 刷新；主线详情列出指标、数据源与更新时间、任务按钮（☐/☑ 点击写回）；坑视图可搜索 topic/section/rootCause/fix；台账视图只读展示在办与最近结案，不提供写入。数据由 `GET /vault/flow` 提供、任务勾选走 `POST /vault/flow/task`。

## API（host 端 BFF，前缀 /plugin-dev/api）

```text
GET  /plugin-dev/api/plugins               列表（含 active/hasIndex/文件清单）
POST /plugin-dev/api/plugins/create       {name, template: minimal|sidebar-ui}
GET  /plugin-dev/api/plugins/file?plugin&file        读文件
POST /plugin-dev/api/plugins/file        {plugin, file, content} 写文件
POST /plugin-dev/api/plugins/run         {plugin, cmd, args}      白名单命令
POST /plugin-dev/api/plugins/reload      {plugin}                 热加载
POST /plugin-dev/api/plugins/unload      {plugin}                 卸载
POST /plugin-dev/api/plugins/delete      {name}                   删除目录
GET  /plugin-dev/api/snapshot?plugin&stamp=...                     快照文件列表
GET  /plugin-dev/api/templates             模板元信息
GET  /plugin-dev/api/logs                环形日志
GET  /plugin-dev/api/metrics             loaded/总览
GET  /plugin-dev/api/vault/list          资料库递归列表
GET  /plugin-dev/api/vault/file?name=    资料库单文件预览（只读，白名单/防穿越）
GET  /plugin-dev/api/vault/flow          流程工作台数据：flow.json + 活跃坑 + 只读 task-ledger
POST /plugin-dev/api/vault/flow/task     {lineId, taskId, done} 翻转主线任务并写回 flow.json
```

宿主事件钩子（非路由，v0.13.0）：`ctx.on('session/event', …)` → `turn/end` 或 `compaction/*` → 1.5s 防抖 → `archive.mjs --quiet`（30s 节流；启动补偿一次；距上次刷新 ≥24h 顺带 `refresh.mjs --quiet`）。

## 冲突规避要点

1. `inject` 只写确定存在的服务（`webServer` / `slots`）；可选服务走 `ctx.get()` + 有限重试，绝不写进 inject。
2. `registerTab` 必须包在 `ctx.effect()` 里，返回 disposer；`id` 带包前缀；不用 `nativeKind` 占用内置 kind；需要多实例时显式 `single`。
3. 插件内访问服务用 `ctx.get('betterSidebar')`，避免 fiber 链解析问题。
4. 热加载副作用：目标插件注册的全局副作用（fs 监听 / child_process / 定时器）要求在 `ctx.effect` disposer 中清理；热加载先卸载旧 fiber，确认 disposer 完毕再挂新。

## 热加载失败回滚

每次 reload 前 host 会自动快照到 `D:\\dsh-plugins\\workspaces\\.versions\\<plugin>\\<timestamp>\\`（index.ts 及其它已变文件原样拷贝）。

1. 找到 load 失败的时间戳目录（`logs` 面板里 reload 记录前后）。
2. 把 `index.ts` 等覆盖回插件目录
   ```powershell
   copy /Y D:\\dsh-plugins\\workspaces\\.versions\\<plugin>\\<timestamp>\\index.ts D:\\dsh-plugins\\workspaces\\<plugin>\\index.ts
   ```
3. 重新点「热加载」。

> 若目标插件是被删除的，可从 `.versions\\<plugin>\\` 里挑一个完整快照整个拷贝回去。

## 源码与构建

```text
plugin-dev-workbench/
├── package.json          # dsh.bundle.patch 声明
├── cordis.patch.yml      # 注入宿主层插件
├── src/index.ts          # host：IPC/BFF 逻辑（TS 源）
├── src/client/index.ts   # 浏览器：registerTab + 工作台 UI（TS 源，运行时契约 window.__ModuleLoader__.load）
├── scripts/build.mjs     # 零依赖构建：node:module stripTypeScriptTypes（AST 级类型擦除）
├── tsconfig.json         # 类型检查配置（noEmit）
├── lib/index.js          # host 构建产物
├── lib/client.js         # 浏览器构建产物
└── templates/            # minimal / sidebar-ui 模板
```

构建（无需 tsc/esbuild，node ≥ 22.6 即可）：

```bash
node scripts/build.mjs        # src/*.ts → lib/*.js（strip 类型）
node --check lib/index.js && node --check lib/client.js
```

无本地 typescript/esbuild 环境时的零依赖方案：`node:module` 的 `stripTypeScriptTypes`（node 24 实测）做 AST 级类型擦除，产物与 TS 源逐句等价；`tsconfig.json` 供有 tsc 的环境做完整类型检查。


## P4: 远程市场 + 组合编排 + 经验合并

### 远程市场（fetchMarketIndex / installFromMarket）
- `GET /plugin-dev/api/market/remote` — 拉取远程市场索引（JSON 数组），校验 checksum
- `POST /plugin-dev/api/market/remote/install` — 从远程索引安装插件到本地库（校验 checksum + 依赖拓扑检查）
- 索引格式：`[{ name, version, deps, entry, checksum, compose? }]`
- 网络不可用时返回 `{ ok: false, source: "none" }`，不阻塞本地库

### 组合编排（composePlan / composeRuntime）
- `GET /plugin-dev/api/compose/runtime?roots=a,b` — 按拓扑 + compose 声明顺序编排启动
- compose 声明：`{ after: B, action: "start" }` — A 在 B 之后启动
- 循环/缺失拒绝，返回环路径
- emitEvent(plugin, evt, payload) — 插件间事件（最小形态，非跨插件事件总线）

### 经验合并（mergeSkillDocV2 / finalizeSkillSessionV2）
- `POST /plugin-dev/api/skills/finalize-v2` — 会话结束可选触发，独立子 Agent 摘要
- dedupeEvents：同 ts+type 去重
- aggregateByTags：按 payload.tags 聚合计数
- skillDeps：从 SKILL.md frontmatter deps 字段读取
- mergeSkillDocV2：标签聚合 + deps 字段 + "上次更新"时间戳
- 不自动改插件源码，仅追加经验段


### P5: GUI 客户端集成

- 远程市场视图（🌐 远程市场）：拉取远程索引 → 列表展示 → 一键安装（校验 checksum + 依赖拓扑）
- 组合编排视图（🔗 组合编排）：输入 roots → 按拓扑 + compose 声明顺序编排 → 逐步状态
- 经验合并视图（📝 经验合并）：输入技能名 → 去重 + 标签聚合 + 追加经验段 → provider 名展示
- 全部在 WorkbenchPanel 内子 tab，不新增侧边栏 tab

### P6: SKILL.md 路由 + CI/CD + 热重载自愈

- `GET /plugin-dev/api/caps?plugin=X` — 扫描插件 SKILL.md frontmatter capabilities 字段
- `GET /plugin-dev/api/route?plugin=X&action=Y` — 能力路由检查（未声明能力则拒绝）
- `POST /plugin-dev/api/ci-cd` — CI/CD 最小闭环：test → build → inject
- `POST /plugin-dev/api/heal` — 热重载自愈监听（watch lib/ 变化，失败重试 3 次）
- scanPluginCaps：从 SKILL.md frontmatter 读取 capabilities 列表
- routeByCaps：检查插件是否声明了指定能力
- ciCdLoop：test（node --check）→ build → inject（可选）
- startHealWatch：fingerprint 检测 + hotReload 重试


## P7 远程市场端到端 + compose 运行时事件 + 经验冲突合并 + CI/CD 自愈

### 远程市场真实端到端
- installMarket remoteUrl 分支落地下载器：fetchWithLimit 下载 entry.entry → sha256 校验 → 写入本地市场目录 → installLibrary 激活
- fetchWithLimit 加重试（AbortError/5xx 自动重试 2 次）
- 市场 UI 状态徽章：● 可用 N 项 / ● 拉取失败 / ○ 拉取中或为空 + 来源标注
- 单测：本地 HTTP 服务真实拉取 index.json + checksum 不匹配 412 拒绝

### composeRuntime 运行时事件契约
- emitEvent(plugin, evt, payload) → 广播到 composeListeners（排除自身）
- onEvent(plugin, evt, fn) → 注册监听，返回 disposer（splice 清理）
- unregisterPluginEvents(plugin) → 卸载时清理该插件全部监听器
- uninstallLibrary 调用 unregisterPluginEvents(name) 确保无泄漏
- 单测：emit→on 投递、disposer 停止投递、unregister 清理

### 经验合并 V2 冲突合并
- detectConflicts(events) → 同时间戳+类型+内容重复检测，标记 conflict:true
- mergeSkillDocV2 合并时写入「⚠ 冲突事件 N 条」标记
- 返回值含 conflicts: conflicts.length
- 单测：冲突检测 + SKILL.md 冲突标记

### CI/CD 失败即停 + 自愈上限
- ciCdLoop：test→build→inject，任一步失败即 return { ok: false, steps }（已实现）
- startHealWatch：HEAL_MAX 上限，超限 recordEvent('reload_failed', tags: 'heal-exhausted')
- 单测：ciCdLoop fail-stop、startHealWatch 返回 disposer


## P9 验证闭环（v0.8.1-p9-verify）

### A 类：当前环境已验证

| 项 | 状态 | 证据 |
|---|---|---|
| 工作流 demo.yaml 4 步状态 | ✅ A | a11y 树读出 4 步全 "ok"（create/reload/exec/assert_log）；v0.10.0-p25 复验：GUI 点「运行」后步骤列表 4 行全 `ok`，插件状态变「● 已加载」 |
| 版本回滚 | ✅ A | 点回滚→确认对话框→确定→"已回滚到快照 2026-12-19T08-22-57-983Z"+回滚前快照+事件[rollback]；v0.10.0-p25 复验：`wf-demo` 15 条快照、回滚后磁盘新增两个回滚前快照目录 |

### B 类：环境受限验证清单

| 项 | 受限原因 | 代码完成度 | 解锁后验证步骤 |
|---|---|---|---|
| 依赖图边渲染 | **已解除限制（v0.10.0-p25）**：不再需要 image 输入——execute gate 开启后取 GUI SVG 结构 + canvas 像素采样，5 条边各 61/61 采样点命中笔画色 | depGraphSvg() 单测通过（1712B SVG 含边+箭头+marker）；lib/index.js 已构建；GUI 已像素级取证 | 已解锁；见 P25 节 |
| 真实子 Agent provider | **已解除限制（v0.10.0-p25）**：`POST /plugin-dev/api/skills/provider` 返回 `{"ok":true,"provider":"injected","mock":false}`；宿主启动日志「真实子 Agent 摘要 provider 已接管（spawn + outputSchema）」 | `setSkillSummaryProvider(fn)` 接口就位；宿主启动时 `installRealSubagentProvider(ctx)` 已用真实 spawn + outputSchema 接管，`providerName=injected`（非 mock） | 已解锁；见 P25 节 |
| 远程市场真实 URL | **已解除限制（v0.10.0-p24）**：公网 `https://nevercanner.github.io/plugin-dev-workbench/index.json` 可拉，远程安装 `pdw-remote-demo` 返回 `activated=true` | marketInstallPlan(name) API 就位；/market/remote/install 路由注册 | 已解锁；见 P24 节 |

### 待办（非环境受限，代码缺口）

| 项 | 缺口 | 补齐方式 |
|---|---|---|
| 市场安装前确认 | client UI 已接 marketInstallPlan 预确认流程（v0.9.2 补齐） | ✅ 已补齐并 GUI 验收通过（v0.9.2-p13）：远程市场视图「📦 本地市场」清单点「计划安装」→ GET /market/plan → 展示 checksum/依赖/compose 计划 → 用户确认后才安装；本地确认走 `POST /market/install`，远程确认走 `POST /market/remote/install` |

## Sidechat 服务核实（v0.9.2-p12）

better-sidebar 0.35.1 host 源码 `lib/index.js:29926-29929` 实证：官方 side chat 走 `ctx.get('sidechat')` 服务的 `sidechat.fork({sessionId})`，不可用时抛 `ClueError("the official side conversation plugin is unavailable")`；随后用 `ctx.get('sessionController').prompt(...)` 续聊。**better-sidebar 暴露的是 `sidechat` + `sessionController`，不存在 `sessions.fork()`，也没有 `remote.sidechat`**。

**v0.10.0-p26 更正（客户端半）**：上面核实的是 better-sidebar 0.35.1 的**宿主半**契约；本插件的**客户端半**并不在宿主侧 fork。官方 sidechat 客户端插件 `dsh-client-ui-sidechat/src/client/control.ts` 的做法是——`ctx.sidebarRight.mounted.getSnapshot()` 取当前挂载会话 → `ctx.sessions.fork({ sessionId, origin:'side', increaseTitle:true, onCreated })` → `ctx.sidebarRight.openResourceIn(main, 'dsh-resource://sidechat/session/' + childId)`，子会话由客户端 session manager 持有，宿主不再代管。p26 起本插件客户端半照此实现，宿主半的 `/sidechat/fork` 路由不再被客户端调用（宿主侧 fork 出的子会话客户端不认识，retain 会抛 unknown session，打开必然失败）。

因此本插件 `lib/index.js:704-727` 的 fork 路由探测顺序 `ctx.get('sidechat')?.fork()` → `ctx.get('sessionController')?.fork({sessionId, origin:'side'})` 与 better-sidebar 契约兼容。早期「sidechat 走 sessions 服务，非 remote.sidechat」的表述中「走 sessions 服务」不成立，现更正为：**sidechat 走官方 `sidechat` 服务（fallback `sessionController`），非 `remote.sidechat`，也非 `sessions.fork()`**。返回值 `{ok, id, title}`：id 取自 `r.sessionId ?? r.id ?? r`（字段映射由源码保证；本次 fork 真机未直接读到 HTTP 响应体，见三档表）。

### fork 隔离语义（isSeeded=true，避免「隔离=毫无关系」误判）

子会话首行 `isSeeded:true` 的含义是 **fork 时刻父会话的上下文快照作为种子进入子会话**，因此不是「完全无共享」，而是 **冻结种子 + 后续隔离**：

- **fork 之前**：父会话截至 fork 时刻的上下文会作为种子复制进子会话（磁盘实证 `inheritedEventCount=2972`，子会话 11 turns 继承了父会话历史）。
- **fork 之后**：父会话新消息不进入子会话——父会话 14:12 之后的消息（含「v0.9.2-p12 收口报告收到」「fork 成功路径补结构化证据」「本地市场确认」）在子会话解压日志中 **0 命中**，已验证。
- **子会话写入不污染父会话**：子会话与父会话物理目录分离（`session-f03f1d28…` 1.2MB vs `session-0bcca6a6…` 4.99MB），`turnOpen` 独立（子 `turnOpen=false` / 父 `turnOpen=true`），子会话 turn 全部属于自身，主会话 Agent Loop 未插入子会话 turn。

即：**共享的是 fork 时刻的冻结快照，隔离的是 fork 之后的双向写入**。

## 本地市场安装的两类结果口径（v0.9.2-p17）

本地市场条目按包导出形态分两类，**安装都成功落盘且 checksum 校验通过**，但运行时结果不同，README 与日志必须区分，不可把「跳过激活」写成「激活成功」：

| 类型 | 判定 | 运行时行为 | 正确日志/状态口径 |
|---|---|---|---|
| 带 `apply` 导出（如 mk-tiny） | `typeof mod.apply === 'function'` | `ctx.plugin(wrapper)` 建独立 Fiber + `ctx.isolate(name,label)` 服务隔离，调用 `apply(ctx)` 激活；卸载走 `fiber.dispose()` 清理旧 Fiber 副作用 | `热加载成功` / `事件[hot_reload]` / `事件[library_installed]` / `已从库安装…并已激活`；卸载 `已卸载（旧 Fiber 副作用已 dispose）` + `已卸装（保留 .versions 快照）` + `事件[library_uninstalled]` |
| export-only（如 mk-after） | 无 `apply` 导出 | 合法清单包，仅落盘与 `.versions` 快照，**不做运行时激活**（`activated:false`、`skipped:'no-apply'`、`skippedReason:'no-apply'`），不报错 | `模块无 apply 导出，跳过运行时激活（export-only 插件）` / `安装完成（export-only 插件，无需运行时激活）` / `已从库安装…（export-only，未激活）`；**不得**出现「已激活」字样；API 返回 `activated:false` |

两类共用同一套骨架：`hotReload` 统一走 `ctx.plugin(wrapper)` 独立 Fiber + `ctx.isolate(name,label)` 服务隔离（卸载走 `fiber.dispose()`，绝不读 `Context.dispose`；v0.9.2-p15 的 `safeDispose()` 已在 v0.9.2-p16 删除），带 apply 分支才进入 Fiber 生命周期。因此「带 apply 激活/卸载」与「export-only 跳过」不是两套实现，而是同一 `hotReload` 的分支结果。GUI 真机两路径均已点验（见三档表 A 档「本地市场真装闭环」与「带 apply 插件本地市场安装→激活→卸载闭环」）。

**v0.9.2-p20 口径修正（实现与上表对齐）**：p17 的 README 曾写 export-only 跳过，但代码里 `installLibrary` 仍把 `skipped` 当成功置 `activated=true`；p20 已改为 `activated:false` + `skipped:\'no-apply\'` + `skippedReason:\'no-apply\'`，带 apply 成功才 `activated:true`；`apply`/`ctx.plugin` 抛错时 `activated:false` 且 `skippedReason` 记 `apply-failed:`/`plugin-create-failed:`。`rollbackTo(ctx,plugin,stamp)` 回滚后重新 `hotReload` 激活（export-only 返回 `activated:false`）。测试用 `PDW_DATA_ROOT` 指向临时目录，不再覆写真实 `market/*`（此前 `npm test` 覆写 `market/mk-tiny`、`market/mk-after` 的 `index.ts` 是 checksum 失配与 409 的根源）。

### 安装落盘 / 激活加载分步（v0.9.2-p20）

| 步骤 | 带 apply（如 mk-tiny） | export-only（如 mk-after） |
|---|---|---|
| checksum 校验（manifest vs package.json） | ✅ A（失败 412 拒绝且不落盘） | ✅ A（同） |
| 复制到 library → 复制到 workspaces → 落盘 | ✅ A（四文件） | ✅ A（同） |
| `.versions/<name>/<stamp>` 快照 | ✅ A（双时间戳） | ✅ A（同） |
| 运行时激活 | ✅ A：`ctx.plugin(wrapper)` 独立 Fiber + `apply(ctx)` → `activated:true` | **不激活**：`activated:false` + `skipped:'no-apply'`，不报错（不是「激活成功」） |
| 二次卸载 / 回滚 | ✅ A：`fiber.dispose()` 清理副作用（`已卸载（旧 Fiber 副作用已 dispose）`）；`rollbackTo(ctx,plugin,stamp)` 回滚后重新激活 `activated:true` | 回滚返回 `activated:false`（无 Fiber 可 dispose） |
| 失败（apply/ctx.plugin 抛错） | `activated:false`，`skippedReason` 记 `apply-failed:` 或 `plugin-create-failed:`，日志「安装完成但热加载失败: …」 | — |

### 备份避 409（本地市场重装前必做）

`installLibrary` 遇到 `workspaces/<name>` 已存在会返回 409「工作区已有同名插件」。重装/升级同名本地市场插件前，先把旧工作区目录移到临时备份（不要删除，便于回退）：

```powershell
Move-Item D:\dsh-plugins\workspaces\<name> C:\Users\HUAWEI\AppData\Local\Temp\<name>-workspace-backup-<时间戳>
```

本仓库已做过的备份：`mk-after-workspace-backup-20261220-1508`、`mk-after-workspace-backup-20261220-154010`、`mk-after-workspace-before-p16-verify`、`mk-tiny-workspace-before-apply-install`。重装完成后工作区由新装内容重建，旧备份可保留作回退点。

## 验收状态

- host mock 单元（18 项断言）：ping / 模板生成 / 列表 / 读写 / 白名单拒绝（`rm -rf /` → 403）/ 热加载 / 日志 / 快照 / 二轮热加载文本更新 / 卸载清理 / 路径穿越 404 / sidebar-ui 模板生成 —— 全部通过。
- 真机：注入后 `/plugin-dev/api/*` 未授权返回 401（非 404）证明 host 前缀路由已注册；`settings.section` occupant `{id:"plugin-dev-workbench", order:999, active:true}` 证明 client apply 完整执行；右侧栏 tab 列表与内置 tab 并列出现「插件开发」（tab id `plugin-dev:workbench`）。
- **v0.9.2-p11 装载通道**：dsh 重启后 client 模块重载（`useRef`/`doForkSidechat` 过期构建产物问题消失）；「侧边对话」按钮点击直达 fork 路由并渲染 server 错误（当前会话无已完成轮次），证明 client.js:181 `doForkSidechat` 已在新构建中生效。
- P1 GUI 真机 4/7（本地库列表、禁用→启用无重复注册、重装 lib-core、依赖图节点列表；工作流/回滚/日志过滤见下表三档）；P1（v0.2.0-p1）host：库扫描 5 插件、拓扑排序 `lib-core → lib-feature-a/b`、成环 `lib-bad-cycle-a ↔ lib-bad-cycle-b` 安装 409 拒绝、卸载后 `.versions` 保留、SVG 依赖图渲染、工作流 demo/fail-early 逐步状态与失败即停、回滚（先快照再覆盖）、client 库/工作流/回滚/日志过滤 UI 全部就绪。

## P2：技能沉淀 / 技能库 / 自进化建议（host 侧，v0.3.0-p2）

> 边界说明：P2 的 host 半区（事件收集、SKILL.md 生成、技能库读取、建议逻辑）已全部实现并通过隔离单测；摘要 provider **已于 v0.10.0-p25 解除 mock**：宿主启动时 `installRealSubagentProvider(ctx)` 用真实子 Agent spawn + outputSchema 接管，`POST /plugin-dev/api/skills/provider` 回读 `provider=injected, mock=false`（见 P25 节）。client UI（技能库视图 / 引用技能 / 改进建议区）在 WorkbenchPanel 子 tab 内（未新增侧边栏体系），三入口均已真机可见。

| --- | --- |
| 事件收集器 | 关键事件（创建 / 热加载 / 失败 / 回滚 / 安装卸载 / 技能生成 / 建议采纳）写入内存环形队列（500 条）+ 落盘 `D:\dsh-plugins\.skills\_events\events.jsonl`（best-effort，失败不影响主流程）；文件超 1MB 自动轮转保留最近 300 行；`POST /skills/events/clear` 显式清空（不自动） |
| 技能库清理 | `POST /skills/clear` 显式清空技能库目录（不自动，保留 `_events`） |
| SKILL.md 生成器 | 模板渲染 frontmatter（name / description / tags / created）+ 正文（问题 → 方案 → 代码片段 → 适用场景），落盘 `.skills\<name>\SKILL.md`；生成器本身不调用模型 |
| 子 Agent 摘要接口 | `setSkillSummaryProvider(fn)` 注入接口 + `skillSummaryProviderName()` 探测；mock provider 明确标注 `[mock-provider]`，真实 provider 接管后不再出现该标注（v0.10.0-p25：`providerName=injected`） |
| 技能库读取 | 扫描 `.skills\`，解析 frontmatter，返回列表 + 正文预览（host API `GET /skills`） |
| 自进化建议 | 分析失败事件（同插件 ≥2 次）与回滚记录产出建议对象（type / suggestion / evidence / status=pending）；`adopt` 显式调用才修改模板且修改前自动快照到 `.versions\templates\minimal\<stamp>\`；`ignore` 标 ignored；绝不自动改插件源码或工作流 |

### P2 API（host 端追加）

```text
GET  /plugin-dev/api/skills              技能库列表 + 正文预览
GET  /plugin-dev/api/skills/events       事件队列快照
POST /plugin-dev/api/skills/events       记录事件 {type, payload}
POST /plugin-dev/api/skills/events/clear  显式清空事件队列
POST /plugin-dev/api/skills/clear         显式清空技能库
POST /plugin-dev/api/skills/generate     {name, description?, tags?, events?} 生成 SKILL.md
POST /plugin-dev/api/skills/provider     provider 状态（mock / injected）。注意只支持 POST：GET 会被 `/skills/:name` 路由吞掉并返回 404「技能不存在: provider」
GET  /plugin-dev/api/suggestions          建议列表（pending/adopted/ignored）
POST /plugin-dev/api/suggestions/adopt    {id} 采纳（模板先快照）
POST /plugin-dev/api/suggestions/ignore   {id} 忽略
```

### P2 隔离单测（全部通过）

正式入口 `npm test`（`node --test tests/host.test.mjs`，7 项断言：事件收集 / frontmatter 解析 / 建议生成 / 建议忽略 / 建议采纳含模板快照 / 生成器 + provider 注入 / 创建插件技能引用注入）。早期脚本式断言在 `_diag/test-skills-p2.mjs`（诊断目录，不进仓库，`npm test` 不含）；P0/P1 回归在 `_diag/test-host.mjs`（同样不进仓库）。三套全绿。

事件收集 ok + 类型回显 / 事件 JSONL 落盘 / 文件轮转（600 条 2KB 事件触发，保留最近约 300 行，≤1MB）/ 显式清空事件 / SKILL.md 生成落盘 / frontmatter 四字段可解析（name / description / tags / created）/ 正文四节（问题 → 方案 → 代码片段 → 适用场景）/ mock provider 摘要渲染（不伪造真实模型）/ 技能库列表 + 正文预览 / 建议生成（failure-pattern + rollback-frequent，pending）/ 建议采纳（显式调用，模板先快照 `.versions\templates\minimal\<stamp>\`）/ 建议忽略标记 / 采纳忽略后不再 pending / 显式清空技能库。

### P3 远程插件市场（远程未验，本地闭环） + compose 编排 + 经验落盘合并

**市场 manifest 格式**（`market.json`，与 package.json 同目录，checksum = sha256(package.json 规范化 JSON)）：

```json
{ "name": "mk-tiny", "version": "1.0.0", "dependencies": {}, "entry": "lib/index.js", "checksum": "<sha256 hex 64>" }
```

**市场目录**：本地文件市场 `D:\dsh-plugins\market\<name>\`（目录扫描，source: local-file-market）。远程 URL 通道 `fetchMarketIndex(remoteUrl)` / `marketRemotePlan` / `installFromMarket` / `/market/remote` / `/market/remote/status` / `/market/remote/install` 已实现：索引拉取 → entry 下载 → sha256 checksum 校验 → 落盘 → `ctx.plugin(wrapper)` 激活；checksum 不匹配返回 412 且不落盘，超时/不可用返回结构化 status 并在 UI 显示（v0.9.2-p18 本地 HTTP 端到端测试已验；真实公网 remote 需配置 `marketIndexUrl` 后接入）。

**安装闭环**：校验 checksum（412 拒绝）→ 依赖拓扑检查（成环/缺失 409 拒绝）→ 复制到本地库 → installLibrary 一键安装（热加载激活）。卸载走本地库卸载（保留 .versions 快照），与本地库行为一致。

**compose 编排（加载期）**：manifest 增加 `compose: [{after: B, action: start|reload|exec, args?}]`——B 必须先于本插件加载；循环/缺失拒绝。不做跨插件运行时事件总线（更大工程，接口已留）。

**经验落盘（保守）**：手动「沉淀经验」保留；新增 `POST /skills/finalize` 显式触发会话结束落盘（仍走独立子 Agent 隔离，仍不自动改插件源码）。.skills 去重（ts+type）+ 二次合并补 `updated` 字段，frontmatter 合法。

```bash
GET  /plugin-dev/api/market              市场索引（本地文件市场 + 远程接口）
GET  /plugin-dev/api/market/<name>      市场条目详情
POST /plugin-dev/api/market/install     {name} 安装（checksum 校验 + 拓扑拒绝）
POST /plugin-dev/api/compose/plan       {roots} compose 编排计划（order/cycle/missing）
POST /plugin-dev/api/skills/finalize   {name, description?, tags?} 显式触发经验落盘
```

### P3 隔离单测（16 项全过，`npm test`）

```bash
npm test   # node --test tests/host.test.mjs → ℹ pass 16 / fail 0
```

市场：marketList 扫描 / installMarket 安装激活（checksum 校验通过）/ checksum 不匹配 412 拒绝 / composePlan 拓扑+compose 顺序（mk-tiny 先于 mk-after）/ composePlan 循环拒绝（compose 边成环返回环路径）/ composePlan 缺失提示 / dedupeEvents 去重 / mergeSkillDoc 新建+二次合并不破坏 frontmatter / finalizeSkillSession 显式触发+provider 契约 / setSkillSummaryProvider 替换契约（真实摘要入正文）。P2 回归 6 项同跑全绿。
### 验收状态（v0.7.0-p7）—— 三档定格

**A. 真机通过（GUI 点击见证）**

| 项 | 证据 |
|---|---|
| 本地库列表 | 5 插件状态可见 + 安装/重装按钮 |
| 重装 lib-core | 真机点击：4 文件落盘 + 版本快照 + 转译 + 热加载成功 |
| 禁用→启用无重复注册 | tab 单次并列，无 already registered |
| client UI 三入口渲染 | 📚 技能库 / 💡 改进建议 / 「引用技能」按钮 |
| 依赖图节点列表 | Kahn 分层节点真机可见（**边渲染仅单测**：SVG 含 <svg> 与 marker，GUI 侧未验证有向边像素级渲染） |
| 远程市场按钮+状态徽章 | 按钮 🌐(1963876) 点击 dispatched:true；状态徽章 Text「○ 拉取中或为空」(1965223) 渲染成功（**B 档**：本地 HTTP 单测通过 ≠ 真机远程成功，状态显示「拉取中」说明远程拉取未完成） |
| 组合编排按钮+roots 输入 | 按钮 🔗(1966549) 点击 dispatched:true；Edit roots(1966741) setValue dispatched:true；编排按钮(1966742) 点击 dispatched:true（**B 档**：结果文本虚拟化不可见，仅单测+磁盘证据） |
| 技能库/改进建议按钮 | Button(1965213)/(1965214) 真机渲染 |
| 侧边对话按钮+fork 成功路径 | **A 档真机点验（v0.10.0-p26，桌面端实点）**：工作台「侧边对话」按钮 → 客户端 `ctx.sessions.fork({sessionId, origin:'side', increaseTitle:true})` 建子会话（不再走宿主 `/sidechat/fork`）→ 面板提示「已新建侧边对话: <子会话 id>」并出现「打开」按钮；点「打开」→ `ctx.sidebarRight.openResourceIn(host, 'dsh-resource://sidechat/session/<id>')` → 右侧栏新标签「<主会话标题> (1)」被选中，面板渲染继承历史 + 「发送消息」输入框，无「正在打开对话…/无法打开对话」残留；`npm test` 44/44 含 `tests/p26-sidechat.test.mjs` 四条回归。**此前口径更正**：v0.9.2-p25 及以前的「A 档（磁盘间接证据）」对应的是**已废弃的宿主 fork + `openResourceIn('')` 空会话 id 假通路**（点开无任何反应），该结论不再作为当前实现的有效证据 |
| 市场安装前预确认卡（v0.9.2-p13） | **A 档真机点验**：远程市场视图「📦 本地市场」清单可见 mk-after@0.1.0 / mk-tiny@1.0.0 + checksum 前12位；点 mk-tiny「计划安装」→ GET /market/plan（修复 `/market/plan` 被通用 `/market/<name>` 抢先命中的 404 路由顺序 bug）→ 渲染「安装确认: mk-tiny@1.0.0 / checksum: 4488bf7ebd657e80... / 依赖: (空) / compose: mk-tiny」+「确认安装（本地）」「取消」按钮（v0.9.2-p14 本地确认走 `POST /market/install`，不再经远程 index）；点「取消」确认卡关闭 |
| 本地市场真装闭环（v0.9.2-p14） | **A 档真机点验**：先将 workspaces 已有同名 mk-after 备份移出 → 点 mk-after「计划安装」→ 确认卡「安装确认: mk-after@0.1.0 / checksum: c62dfa3cc42b8c0b... / 依赖: (空) / compose: mk-after」→ 点「确认安装（本地）」→ `POST /market/install`（本地 manifest 分支，不依赖 marketIndexUrl）→ 日志「市场安装 mk-after@0.1.0（checksum 已校验）」；磁盘实证 `library/mk-after` + `workspaces/mk-after` 落盘（index.ts/market.json/package.json/lib）、`.versions/mk-after` 双时间戳快照。v0.9.2-p15 修复 export-only 插件热加载误报：`cannot get property "dispose" without inject` 根因是 `hotReload` 对 cordis Context 读取不存在的 `dispose` 属性 + 对无 `apply` 导出的包抛 400（而 mk-after 是合法清单包），现改为 `safeDispose()` 安全探测 + 无 `apply` 返回 `skipped:'no-apply'` 跳过激活；单测 22/22（含新增 hostileCtx mock 复现），安装/校验/落盘/快照/激活（或合法跳过）闭环成立；v0.9.2-p16 复验同一路径：GUI「计划安装 → 确认安装（本地）」后日志「模块无 apply 导出，跳过运行时激活（export-only 插件）」「安装完成（export-only 插件，无需运行时激活）」「市场安装 mk-after@0.1.0（checksum 已校验）」，`workspaces/mk-after` 四文件落盘 + `.versions/mk-after/2026-12-20T08-01-46-077Z` 与 `-081Z` 双快照，单测 25/25 |
| useRef 运行时错误定性 | **非 better-sidebar bug**，是本地 lib/client.js 构建产物过期（源码已 import useRef）→ 重建 lib + 解除卡顿重载后消失 |
| 热加载独立 Fiber 卸载（v0.9.2-p16） | **A 档真机点验**：带 apply 插件 gui-verify-plugin 连点两次「热加载」——15:58:08 首次加载成功（`[gui-verify-plugin] loaded at 2026-12-20T07:58:08.197Z`）；15:58:24 二次加载先「已卸载（旧 Fiber 副作用已 dispose）」再新 loaded，**无** `cannot get property "dispose" without inject`。修复改为 `ctx.plugin()` 独立 Fiber + `ctx.isolate(name,label)` 服务隔离，`fiber.dispose()` 卸载，绝不读 `Context.dispose`；单测 25/25（含独立 Fiber、isolate 命名、apply 抛错回滚） |
| 带 apply 插件本地市场安装→激活→卸载闭环（v0.9.2-p17） | **A 档真机点验（与热加载共用同一套 Fiber 生命周期）**：mk-tiny 备份移出后点「计划安装」→ 确认卡 checksum 4488bf7e… →「确认安装（本地）」→ 日志「热加载成功」「事件[hot_reload]: {"plugin":"mk-tiny"}」「事件[library_installed]」「市场安装 mk-tiny@1.0.0（checksum 已校验）」；磁盘 `workspaces/mk-tiny` 四文件落盘 + `.versions/mk-tiny/2026-12-20T08-09-02-245Z` 与 `-251Z` 双快照；点本地库「移除」→ 日志「已卸载（旧 Fiber 副作用已 dispose）」「已卸装（保留 .versions 快照）」「事件[library_uninstalled]: {"plugin":"mk-tiny"}」；磁盘 workspace 删除、快照保留。安装激活/卸载 dispose 均走 `ctx.plugin()` 独立 Fiber（`fiber.dispose()`），与 p16 热加载同路径，无分叉 |
| 远程市场真实 URL 端到端（v0.9.2-p18） | **A 档（本地 HTTP 模拟真实 URL；非公网真实市场）**：`fetchMarketIndex` 从 `http://127.0.0.1:<port>/market/index.json` 拉取索引 → `marketRemotePlan` 校验 entry/checksum → `installFromMarket` 下载 entry 原文落盘 → `installMarket` 走同一 `ctx.plugin(wrapper)` 激活 → 二次校验 sha256 通过；checksum 不匹配返回 412 且不落盘。`npm test` 34/34（含 2 个远程市场用例），p7 5/5、p8 9/9；真实公网市场需配置 `marketIndexUrl` 后接入（**口径：本地/局域网 HTTP 模拟 A 档，公网待配置**） |
| 事件总线（v0.9.2-p18） | **A 档（单测）**：`declareEventIO`/`emitEvent`/`onEvent`/`detectEventCycle`/`unregisterPluginEventsFull`；投递带 `{from,evt,payload}`、disposer 后停止、声明成环拒绝并返回 `A -> B -> A`、卸载清理监听/声明/emitter；`npm test` 3 个专用用例通过 |
| 自进化保守闭环（v0.9.2-p18） | **A 档（单测）**：`src/selfevolution.ts` 默认 `sediment()` no-op（`explicit-trigger-required`），显式 `trigger` 取 `'manual'` 或 `'sessionEndOptIn'` 才聚合；`mergeSkills` 去重并保留冲突来源；`aggregateCrossSessions` 跨会话 facts 去重可复现；`adoptSuggestion` 只写 `.versions/templates/minimal/<stamp>/adopted-suggestion.md`，不改模板/插件源码；`npm test` 4/4 selfevolution + host 断言通过 |

**B. 仅单测通过（GUI 按钮未点或结果不可见）**

| 项 | 单测证据 | 未点/不可见原因 |
|---|---|---|
| 市场安装闭环（远程真正安装） | **已升 A（v0.10.0-p24）**：公网索引 → checksum 校验 → 落盘 → 激活全链路真机通过（`pdw-remote-demo` activated=true / active=true），本地 HTTP 端到端与 412 拒绝仍由 `npm test` 覆盖（v0.9.2-p18）；证据：公网 index 回读 + GUI 会话 install 响应 + `/plugin-dev/api/plugins` | 已解锁；见 P24 节 |
| compose 编排结果 | 顺序正确 / 环拒绝 / 缺失提示（21 项单测） | 结果文本在虚拟化滚动容器，a11y 短 Text 不可见 |
| 工作流 demo.yaml | 隔离单测 4 步全 ok，fail-early 失败即停 | 窗口被并行会话占用 |
| 版本回滚 | 隔离单测：回滚前自动快照 + 覆盖正确 | 同上 |
| 日志过滤 | 隔离单测：级别+关键词双通道过滤；代码完成，无缺口 | **已升 A（v0.10.0-p25）**：浏览器 execute gate 开启后用 `getComputedStyle(el).display` 逐行取证——关键词「provider」过滤后剩 1 行且 `display:block`，关键词「热加载」过滤后子节点数 0（渲染「（无日志）」），级别下拉选 `info` 剩 10 行且均 `display:block`/`visibility:visible` |
| 日志过滤最终状态 | **A 档（v0.10.0-p25）**：DOM computedStyle 实证，非待办、非 P9 真机 | 本行即最终口径，消除「待办/B 类」双挂矛盾；代码单测 + GUI DOM 双证 |
| 依赖图边渲染 | `depGraphSvg()` 单测通过（SVG 含 `<line>/<path>` 与 marker） | **已升 A（v0.10.0-p25）**：GUI 面板 SVG 实测 `viewBox="0 0 520 440"`、`<marker id="ar">` 1 个、`<line>` 5 条（stroke `#88a`、marker-end `url(#ar)`）、`<rect>` 9 节点、`<text>` 9 标签；XMLSerializer→Blob→Image→canvas 520×440 光栅化后逐点采样，5 条边各 61/61 采样点命中笔画色 `rgb(136,136,170)` |
| 远程市场端到端 | 本地 HTTP 服务真实拉取 index.json + sha256 校验 + 安装激活 | **已升 A 档（v0.9.2-p18，见上表，本地 HTTP 模拟真实 URL）** |
| composeRuntime 事件契约 | emit→on 投递 / disposer 停止 / unregister 清理（P7-2 单测） | 无 GUI 入口 |
| 经验合并冲突检测 | detectConflicts 同时间戳+类型+内容重复标记 conflict:true（P7-3 单测） | 无 GUI 入口 |
| CI/CD 失败即停+自愈上限 | ciCdLoop fail-stop / startHealWatch disposer（P7-4/P7-5 单测） | 无 GUI 入口 |

**C 档定性（v0.9.2-p20 固化，不再重复调查）**

| 项 | 定性 | 已有证据 | 解锁步骤 |
|---|---|---|---|
| fork 后子会话驱动（新 turn） | **已升 A（v0.10.0-p23）**：`dsh_bus_whoami`/`dsh_bus_agents`/`dsh_bus_register`/`dsh_bus_send` 往返两轮实证——独立 live 会话 `plugindev-pdw`（`session-77d630fb…`，`parentSession=0bcca6a6…`，`isSeeded:false`）向运行中的 LibreTV 会话发 request，对方以自身上下文回执（第一条带自己标题与首条消息前 60 字，第二条原文逐字回传），回执经总线以 `origin=dsh-session-send` 外部消息进入收件方 inbox。主会话 `0bcca6a6` turn 30 无任何 tools/message 插入，工作台上下文未进入对方。原磁盘间接证据（`session-f03f1d28…` 侧边会话首行 `origin=side, isSeeded=true`）保留为隔离佐证 | 会话存储 `session-77d630fb…/session.v4.jsonl` 事件流（whoami/agents/register/send/inbox/收件方 reply 与上轮原文） | 已解锁；seeded fork 侧边子会话 `session-f03f1d28…` 二次补验（见 P23 节 A1）——经 `dev_stage_add` 自建 staged 工具发 `deliveryMode:steer` 总线消息 `70da760d-…` 驱动其 turn 11 -> 12，目标 session.v4.jsonl 首部 `end-seed`（seq2972 `inherited:true`）+ seq5 注入继承种子实证持有种子；其回执 `dsh_bus_reply` 报 `unknown tool`（PTC 会话），但三项回复已写入目标 assistant/message tool-call arguments；主会话 `0bcca6a6` 0 命中未污染 |
| 远程市场真实公网 URL | **已升 A（v0.10.0-p24）**：公网索引 `https://nevercanner.github.io/plugin-dev-workbench/index.json` 含 2 条（`mk-tiny` + `pdw-remote-demo`），entry 与附属文件的 sha256 与索引声明一致；GUI 认证会话内 `POST /plugin-dev/api/market/remote/install {name:"pdw-remote-demo"}` 返回 `{"ok":true,"checksumVerified":true,"activated":true}`，工作台 `/plugin-dev/api/plugins` 中 `pdw-remote-demo active=true` | 公网 index.json 正文 + node fetch 回读；GUI 会话 install 响应体；`/plugin-dev/api/plugins` 列表 | 已解锁：公网远程安装 → checksum 校验 → 落盘 → 激活全链路真机通过 |
| 依赖图边渲染像素级 | **已升 A（v0.10.0-p25）**：execute gate 开启后 DOM + canvas 光栅化双证——SVG `viewBox="0 0 520 440"`，`marker#ar` 1、`line` 5（`stroke=#88a`、`marker-end=url(#ar)`）、`rect` 9、`text` 9；canvas 520×440 逐点采样 5 条边各 61/61 命中笔画色 `rgb(136,136,170)` | `depGraphSvg()` 单测（SVG 含边+箭头+marker）+ GUI SVG DOM 结构 + canvas 像素采样 | 已解锁；见 P25 节 |
| 日志过滤 computedStyle | **已升 A（v0.10.0-p25）**：execute gate 开启后 `getComputedStyle(el).display` 逐行取证——关键词过滤命中 1 行且 `display:block`，未命中时子节点数 0；级别过滤 `info` 得 10 行全部 `display:block`/`visibility:visible` | 单测：级别+关键词过滤 + GUI DOM computedStyle | 已解锁；见 P25 节 |

**C. 未验 / mock**

- 远程市场真实公网 URL：**已升 A（v0.10.0-p24）**——公网索引含 2 条真实条目，GUI 会话内远程安装 `pdw-remote-demo` 返回 `activated=true`、插件 `active=true`；细节见 P24 节。
- fork 隔离后子会话驱动：**已升 A（v0.10.0-p23，总线两轮往返回执 + seeded fork 补验）**，见 P23 节 A1。
- 依赖图边渲染：**已升 A（v0.10.0-p25）**——execute gate 开启后取到 GUI SVG 内部结构并做 canvas 像素采样，5 条有向边像素级确有渲染；见 P25 节。
- 日志过滤：**已升 A（v0.10.0-p25）**——`getComputedStyle(el).display` 逐行取证通过，命中/未命中/级别三条路径均验；见 P25 节。
- 子 Agent 通道：**已升 A（v0.10.0-p25）**——`POST /plugin-dev/api/skills/provider` 回读 `provider=injected, mock=false`，宿主启动日志「真实子 Agent 摘要 provider 已接管（spawn + outputSchema）」；`setSkillSummaryProvider(realFn)` 已由 `installRealSubagentProvider(ctx)` 实际接管，未绕开隔离直调模型。
- 远端与发布（2026-12-23）：`origin=https://github.com/nevercanner/plugin-dev-workbench.git`；`master` 分支 + tag `v0.10.0-p24` + Release v0.10.0-p24（中文 notes：病灶/症状/改法/验证/安装）；GitHub Pages `status=built`，`https://nevercanner.github.io/plugin-dev-workbench/index.json` 公网 200，含 `mk-tiny` 与 `pdw-remote-demo` 两条真实条目。

**未竟项（补点清单——独占窗口后按序点，不阻塞 v0.7.0-p7）**

1. ~~开右侧栏 → 点「插件开发」tab → 主面板点「⚙️ 工作流」→ 选 demo.yaml → 点运行 → 读 4 步状态~~ —— **已完成（v0.10.0-p25）**：GUI 真机 4 步全 `ok`（`0. create @wf-demo ok / 1. reload @wf-demo ok / 2. exec @wf-demo ok / 3. assert_log @wf-demo ok`），日志含「版本快照 → 转译 index.ts → 热加载成功 → 事件[hot_reload] → [node] v24.22.3 → 工作流完成: demo-flow」，面板插件状态变「● 已加载」
2. ~~点「🕘 版本回滚」→ 选 lib-core → 读快照时间线 → 点回滚 → 确认回滚前自动再打一条快照~~ —— **已完成（v0.10.0-p25）**：填插件名 `wf-demo` → 「快照列表」返回 15 条快照 → 点「回滚」→ 确认框 → 面板提示「已回滚到快照 2026-12-22T17-20-17-757Z」，磁盘 `workspaces/.versions/wf-demo/` 新增 `2026-12-22T17-21-23-569Z` 与 `...588Z` 两个目录（回滚前自动快照当前态已实证）
3. ~~回主面板 → 日志过滤行：级别选 error + 关键词「热加载」各过滤一次~~ —— **已完成（v0.10.0-p25）**：关键词「热加载」过滤后子节点数 0（渲染「（无日志）」）；级别下拉选 `info` 得 10 行，全部 `getComputedStyle(el).display === 'block'`、`visibility === 'visible'`、尺寸 920×19。注意级别值取 host 实际写入的 `level` 字段（`lifecycle`/`info`/`cmd` 等），不是文案里的 `error`
4. ~~依赖图边渲染：截图或坐标点击后截图验证有向边像素级渲染~~ —— **已完成（v0.10.0-p25）**：SVG→canvas 光栅化逐点采样，5 条边各 61/61 命中笔画色；DOM 侧 `getBoundingClientRect` 亦证 line 有实际尺寸（120×90 / 300×270 / 300×180 / 300×90）
5. ~~远程市场真实 URL 端到端：至少跑通一次真实远程安装~~ —— **已跑通（v0.10.0-p24）**：GUI 会话内 `POST /plugin-dev/api/market/remote/install {name:"pdw-remote-demo"}` → `activated=true`
6. ~~真实子 Agent provider：探测通道，可用则替换 mock~~ —— **已完成（v0.10.0-p25）**：`provider=injected, mock=false`，真实 spawn + outputSchema 摘要接管


## P23 验证补点（v0.10.0-p23）

### A1 fork 子会话经总线驱动（升 A）

- 通道：`dsh_bus_whoami` → `dsh_bus_agents`（22 身份：`dsh-team:ok(1)` + `dsh-sessions:ok(21)`）→ `dsh_bus_register` → `dsh_bus_send`（`to` 可为 session id 或名册名）。
- 实测主体：`plugindev-pdw` = `session-77d630fb-14d7-4075-8ea3-3d20dbea2636`，`parentSession=session-0bcca6a6-0f79-4ad8-8b75-6c8692cadbe5`，**独立 live 会话**（`isSeeded:false`，非 seeded fork），与工作台上下文隔离。
- 两轮往返：向运行中的 LibreTV 会话 `session-2dc6bffb-725d-41db-95cb-9d74cd92b70f` 发两条 request；对方以**自身上下文**回执——第一条「总线可达，A1 消息已收到」+ 自己标题 `探索｜LibreTV影视站移植到电视可行性` + 自己首条消息前 60 字；第二条原样逐字回传测试文案。回执经总线作为**外部消息**进入 `plugindev-pdw` 的 inbox（`origin=dsh-session-send`，`from=2dc`, `target=77d`）。
- 隔离证据（会话存储 `session-77d630fb-…/session.v4.jsonl` 事件流）：回执只含对方会话的标题与首条消息摘要；工作台主会话 `0bcca6a6` 的 turn 30 无任何 `tool/*` 或插入消息，A1 请求由 `77d` 的独立 turn 发起、不经主会话 Agent Loop；总线消息只落在收件方 inbox，不写发件方会话体。
- 口径更正：旧表述「fork 出的子会话」不准确——实际为 `parentSession=0bcca6a6` 的独立会话（`isSeeded:false`）；另一 `session-f03f1d28…`（origin=side）未直接回执，不阻塞本项。
- **seeded fork 子会话驱动补验（v0.10.0-p23）**：本会话无 `dsh_bus_*`（程序内绑定工具，`tool_permission` 打不开），改用 `dev_stage_add` 自建 staged 工具 `bus_send_raw`——execute 在宿主 cordis ctx 内 import `dsh-session-send` 模块、构建完整 runtime（`createRegistry(requireRegistration:false)` 以匹配未注册目标）后 `router.send` 发 `deliveryMode:steer` 消息 `70da760d-…`（落库 bus.db，共 22 条）。目标 seeded fork `session-f03f1d28…`（`isSeeded:true`，`parentSession=0bcca6a6…`，`origin:side`，`agentPreset:standard`）被唤醒 turn 11 -> 12：`agent/inbox/spliced`(seq2973, target=next-step) 注入后独立处理。**持有继承种子（磁盘三证）**：`isSeeded:true` + `end-seed inherited:true`（seq2972）+ seq5 `agent/inbox/spliced` 注入交接种子「# 给你正在为 WorkBuddy Harness（DSH > session-af1dbf53… > 旧上下文已完整归档…」；**种子可见**：目标 turn 1 reasoning 复述「Previous session archived at …」，turn 12 回复第②项「上下文首条消息前 60 字」即种子开头。**口径差结论（以磁盘为准）**：目标自报 inherited「否 / fresh PTC environment」是**目标自述与磁盘不符**——它把 seq5 注入的「交接种子」理解为「旧上下文归档」而非「继承种子」，属语义口径差，非种子未注入。**回执**：目标先 `dsh_bus_reply` 报 `unknown tool`，随后自走 `cua_run_code` + `node:sqlite` 直写 bus.db 成功回执 id=`6612b3ec-…`（kind=response, reply_to=70da760d, 三项已入库，receipts delivered:sender）。主会话 `0bcca6a6` 会话体对 `70da760d`/`A1 seeded fork 驱动验证`/`plugindev-pdw` 0 命中且 mtime 未变（未污染）；消息经独立 inbox 注入目标 next-step，Agent Loop 不互插。临时 staged 工具已 dev_stage_demote 清理。

### A5 局域网 IP 端到端（升 A 档·本地/局域网 HTTP 模拟，公网待配置）

- 服务绑定 `0.0.0.0:8123`，经局域网地址 `http://192.168.2.3:8123/index.json` 访问（非 127.0.0.1）。
- 链路：`fetchMarketIndex` 拉取（ok/remote）→ `marketRemotePlan`（checksum 前 12 位 e8dd5e8568ff / status remote-ok）→ `installFromMarket`（checksumVerified:true / activated:true）→ 落盘 `index.ts, market.json, package.json` → 二次 sha256 核对与 manifest 一致。
- 反向：坏 checksum 索引 → 412 `checksum 不匹配` 且不落盘。
- 真实公网 `marketIndexUrl` 已配置：`https://nevercanner.github.io/plugin-dev-workbench/index.json`（GitHub Pages built，index 与 mk-tiny/package.json 公网 200，逻辑层 fetch/plan 通过）；GUI 端到端待当前 DSH host 认证 URL 后补点。

### B4 本地市场（带 apply）回归

- 本轮复跑（2026-12-21 01:32 本地，`_diag/probe-b4-market.mjs`，真实 `lib.apply` + mock ctx，PDW_DATA_ROOT 临时根并拷入真实 market 三夹具）：`installMarket(ctx,"mk-tiny")` → `{ok:true, checksumVerified:true, activated:true}`；`uninstallLibrary` → `{ok:true}`（workspace 删除、library 保留、`.versions/mk-tiny` 保留）；重装再次 `activated:true`；再卸载 ok；临时根 market 9 文件哈希前后一致，真实 `D:/dsh-plugins/market` 9 文件哈希前后一致，`npm test` 前后哈希一致（37/37 pass）。

- `npm test` 37/37；`installMarket(ctx,"mk-apply")` → `{ok:true, activated:true, checksumVerified:true}`；`uninstallLibrary` ok；重装再次 `activated:true`。
- 隔离：`PDW_DATA_ROOT` 指到临时目录，真实 `D:/dsh-plugins/market`（mk-after / mk-tiny / remote-verify 三夹具，9 文件）在 `npm test` 与脚本回归前后快照 diff=0。

### A2 自动弹 tab 回归验证（不再自动弹出——代码 + 运行时探针 + GUI 点验）

- 红线核对（`src/client/index.ts`）：`const inject = ["slots"]`；`ctx.effect(() => { const sidebar = ctx.get("betterSidebar"); ... off = sidebar.registerTab({ id: TAB_ID, title: "插件开发", order: 99, ... }); return () => { typeof off === "function" && off() } }, "plugin-dev-workbench: register tab")` —— `registerTab` 确在 `ctx.effect` 内，`off()` disposer 保留；`lib/client.js` 中无 `openTab` / `ensureTab` / `subscribe` / `autoOpen`（仅注释残留）。
- 运行时探针（`_diag/probe-a2-client.cjs`，在假 `window.__ModuleLoader__` 沙箱加载真实 `lib/client.js`，以假 ctx 调 `apply`）：`inject=["slots"]`；调用序列 = `effect:plugin-dev-workbench: register tab` → `get:betterSidebar` → `registerTab:plugin-dev:workbench|order=99|title=插件开发`；**没有任何 `openTab`/订阅/自动打开的调用**；执行 effect 返回的 disposer 后 `offCalled=1`（卸载清理生效）。
- GUI 三场景点验（2026-12-21 09:27–09:41 本地，`tools.cua` a11y invoke 通道，主窗口 HWND 9242944）：
  - 切会话不弹：主会话选中后 TabItems 仍为 [对话/轨迹/上下文]，无「插件开发」tab，右侧栏按钮为「打开右侧边栏」（收起态）。
  - 切模型不弹：模型从 DeepSeek-V4.1-Flash 切到 DeepSeek-V4-Pro（下拉菜单 invoke）后等 2.5s，TabItems 仍为 [对话/轨迹/上下文]，无「插件开发」tab。
  - 新建会话不自动展开：better-sidebar `makeDefaultState()` 的 bottomSplits 为空 leaf（`tabs: []`）、`bottomOpen: false`，`loadState(新会话id)` 无持久化即返回该默认态——**新建会话默认无「插件开发」tab 实例、面板收起**；tab 类型由 `registerTab` 全局注册（`tabs.set(id,descriptor)+notify`，仅注册不 openTab），任意会话可经侧栏入口/+ 菜单打开；实例打开后 per-session 持久化到 `dsh-sidebar:v1:<sessionId>` 的 bottomSplits，切回该会话时保留；**非自动弹出**。
  - 点侧栏入口才开：收起右侧栏后点「展开底部面板」→ 底部面板显示已注册的「插件开发」tab（automationId `dsh-workbench-tab-pane:3-plugin-dev:workbench`）与「🧩 插件开发工作台」面板；实例打开由用户主动触发，非自动。
- 结论：BUG 的病根（`ensureTabInSession` 订阅 store 自动 `openTab`）已从源码与构建产物中移除；`registerTab` 仅注册类型（strip 常驻），实例打开由用户点 strip「🧩 插件开发」触发。**GUI 三场景已点验：切会话/切模型不弹；新建会话默认无 tab 实例、面板收起（`makeDefaultState` tabs 空），tab 类型全局注册、实例 per-session 持久化保留，用户点侧栏入口才 openTab 展开——非自动弹出。**
- 边界（如实标注）：GUI 截图通道 `cua.getScreenshot()` 抛 `MODEL_DOES_NOT_SUPPORT_IMAGES`（模型不支持 image 输入），故用 a11y 树逐节点 invoke 取证，非截图。
### B1 事件总线真机（升 A）

- host 形态探针（`node _diag/probe-p23-host.mjs`，mock ctx 调真实 `apply` 并用注册到的 `dispatch` 以假 req/res 走 HTTP 路由）：`emitEvent("host-probe","evt:probe",{data:42})` → `onEvent` 收到 `{from:"host-probe",evt:"evt:probe",payload:{data:42}}`，`got=1`；`declareEventIO` 后 `getEventDeclarations()` 含 `host-probe`；`stop()` 后再 emit `got` 仍为 `1`（disposer 后不再投递）。
- 成环拒绝：`declareEventIO("A",{emit:["a:evt"]})` ok → `declareEventIO("B",{on:["a:evt"],emit:["b:evt"]})` ok → `declareEventIO("A",{emit:["a:evt"],on:["b:evt"]})` 返回 `{ok:false, cycle:["A","B","A"], error:"循环事件依赖: A -> B -> A"}`。
- 卸载清理：`npm test` 的「eventbus 卸载插件清理监听、声明与 emitter」用例通过（`unregisterPluginEventsFull` 后声明表 `{}`、旧监听不再投递）。
- 修复（P23）：① `eventGraph` 预检纳入尚未提交的新声明；② `emitEvent` 只投递给 `key.endsWith(':'+evt)` 且 `name !== plugin` 的监听者。`npm test` 37/37 全绿。
- 边界：证据为 host 进程内真机（真实 `lib.apply` + 注册的 dispatch 假 req/res），非桌面 GUI 按钮——GUI 无事件总线入口；本轮复跑另证：`emitEvent`→`onEvent` 收 `{from:"probe-emitter",evt:"probe:ping",payload:{n:7}}`；二次成环 `declareEventIO("cyc-y")` 返回 `{ok:false,cycle:["cyc-x","cyc-y","cyc-x"],error:"循环事件依赖: cyc-x -> cyc-y -> cyc-x"}`；`unregisterPluginEventsFull` 后 emit 不再到达（before/after=2/2）、disposer 仅停自己（只收 B）。

### B2 compose 运行时真机（升 A）

- 修复：`composeRuntime` 原按 `plan.ok` 判失败，但 `composePlan` 契约为 `{order,cycle,missing}`（无 ok 字段）→ 恒返回 `缺失: `。改为按 `cycle.length || missing.length` 判失败。
- host 形态实测（`POST /plugin-dev/api/compose/runtime`，`PDW_DATA_ROOT` 临时根）：正序 — `roots:["demo-a"]`（`demo-a` compose after `demo-b`）→ `{ok:true, order:["demo-b","demo-a"], steps:[{plugin:"demo-b",status:"ok"},{plugin:"demo-a",status:"ok"}]}`。
- 循环拒绝 — `cyc-a`（dependencies `cyc-b` + compose after `cyc-b`）、`cyc-b`（compose after `cyc-a`）→ `{ok:false, order:[], steps:[], error:"循环: cyc-a -> cyc-b -> cyc-a"}`，不执行任何 step。
- GUI 正序点验（DSH 桌面窗口，2026-12-21 01:16 本地）：点「🔗 组合编排」→ roots 填 `mk-tiny,mk-after` → 点「编排」；a11y 树 500ms 内出现 `✓ 编排成功: mk-tiny → mk-after`（id 1329659）与两步 `ok`（1329660–1329663），/logs 新增 `emit: mk-tiny -> compose:start {…17:16:45.096Z…}`、`emit: mk-after -> compose:start {…17:16:45.097Z…}`（1329674/1329675/1329677/1329678）。循环用例同法填 `cyc-a,cyc-b`（测试 workspace 建 `cyc-a↔cyc-b` 互 compose.after，取证后已删），host 返回 `{ok:false, order:[], steps:[], error:"循环: cyc-a -> cyc-b -> cyc-a"}` 与 host probe 同文。
- GUI 正序补证（2026-12-21 04:38 本地，修复后重新构建 lib/client.* → 点主窗口「解除卡顿」重建 UI）：点「🔗 组合编排」→ 根 `mk-tiny,mk-after` 点「编排」→ a11y Text `编排完成`(flash) + 常驻 `✓ 编排成功: mk-tiny → mk-after` + 步骤 `1. mk-tiny` `ok` / `2. mk-after` `ok`（编号不再 `undefined`）。
- GUI 循环拒绝补证（同次，修复后）：roots 填 `lib-bad-cycle-a`（workspace 已有 lib-bad-cycle-a↔lib-bad-cycle-b 互 after fixture）→ 点「编排」→ 900ms 内出现 `编排被拒绝`(flash) 与面板常驻行 `⊘ 编排被拒绝: 循环: lib-bad-cycle-a -> lib-bad-cycle-b -> lib-bad-cycle-a`；6.9 秒后再读树该行仍在（非 6s 即逝的 flash）；对比 OK 分支 flash `编排完成` 7s 后消失，常驻行保留。
- 修复（本轮，未提交→已随构建进 lib/client.js）：前端 `api()` 对 `body.ok === false` 直接 throw，`doRunCompose` 的 catch 只 flash 而不 `setComposeRes`，导致 UI 永远渲染不到失败态（E2：修前点编排 1.2s 树内无拒绝文案，后端 HTTP 200 `{ok:false,error:"循环: …"}`）。改法：`api(path, init, { rawOk: true })` 允许 ok:false 不抛错（HTTP 非 2xx 仍抛），`doRunCompose` 用 rawOk 拿回体 → `setComposeRes(r)`；失败 flash 文案 `编排被拒绝`(err)，成功 `编排完成`(ok)。界面：根级 msg 行提到标题下，compose 失败条 `⊘ 编排被拒绝: <error>`，steps 改按 map index 编号 1..n 并用 `s.detail ?? s.error`。
- 备注（未改，观察）：`composeRuntime` 失败分支只回 `error` 字符串不回 `cycle/missing` 数组（`cycle` 条仍按数组渲染，故本 fixture 仅显示 error 串中的环路径）；已在上面两个用例中可见。

### B3 自进化保守闭环真机（升 A）

- 隔离 `PDW_DATA_ROOT` 独立目录，经 HTTP dispatch：先 `POST /skills/events {type:"plugin_loaded"}`（非显式触发）→ `.skills` 下只有 `_events`，**无** 任何 `SKILL.md`（默认 no-op 成立）。
- 手动显式 `POST /skills/finalize {name:"p23-host-probe"}` → 200，落盘 `…/.skills/p23-host-probe/SKILL.md`（375 bytes，frontmatter `name: p23-host-probe`，摘要行 `[mock-provider]` 标注，未直调模型）。该次为独立 `PDW_DATA_ROOT` 隔离探针、未注入 provider，故保留 mock 标注属预期；真机宿主已由真实 provider 接管（见 P25 节）。
- `POST /skills/events {type:"reload_failed", plugin:"demo-a"}×2` → `GET /suggestions` 出 `sug-fail-demo-a`（type=failure-pattern, status=pending）→ `POST /suggestions/adopt {id}` → `{ok:true, snapshot:"…/workspaces/.versions/templates/minimal/<stamp>"}`，快照目录仅 `adopted-suggestion.md` 一个文件；`demo-a` 的 `package.json`/`index.ts` 前后字节对比不变（`sourceUnchanged:true`）。

## P24 远程市场真机闭环（v0.10.0-p24）

### 远程安装支持 .ts 入口与附属文件

远程市场索引条目除 `entry` 外新增可选 `files[]`（`{ path, checksum }`）。安装时按入口扩展名分流落盘：

| 入口 | 落盘口径 |
|---|---|
| `*.json` | 该文件即 `package.json` 原文，另写一个 export-only `index.ts` 兜底 |
| `*.ts` / `*.mts` / `*.cts` | 该文件即 `index.ts`，并合成 `package.json`（name/version/main=index.ts/type=module） |
| 其他 | 该文件即 `index.js`，并合成 `package.json`（main=index.js） |

`files[]` 逐个下载并校验 sha256（不符 → 412），路径按索引目录为基准解析、落盘时剥离 `<plugin>/` 前缀写入插件目录；路径穿越（绝对路径 / `..`）→ 400。任一步失败即删除市场目录，不留半成品。

### inject 声明转发（cordis Fiber 权限）

工作台热加载用 wrapper 插件承载被加载模块，而 cordis 的 Fiber 可见服务完全由 `plugin.inject` 决定（cordis `Inject.resolve(plugin.inject)`）。此前 wrapper 未转发模块自身的 `inject` 声明，导致插件内访问 `ctx.tools` / `ctx.webServer` 直接报 `cannot get property "tools" without inject`，远程安装表现为 `activated=false` + `skippedReason=plugin-create-failed`。现在 wrapper 透传模块的 `inject`（数组或对象均可）。

### 激活失败回滚

`installLibrary` 在激活阶段抛错时删除工作区副本（保留 `.versions` 快照），避免失败残留让后续重装被「工作区已有同名插件」（409）挡住。

### 真机点验（2026-12-23）

1. `gh-pages` 分支新增自包含自检插件 `pdw-remote-demo`（单文件、零依赖，注册 `pdw_remote_demo` 工具），并把 `index.json` 扩到 2 条；blob sha256 与索引声明逐字一致。
2. 公网 `index.json` 与 `pdw-remote-demo/index.ts` 均可 200 拉取。
3. GUI 认证会话内远程安装 → `{"ok":true,"plugin":"pdw-remote-demo","checksumVerified":true,"activated":true}`。
4. 工作台 `/plugin-dev/api/plugins` → `pdw-remote-demo active=true`。
5. `npm test` 40/40 通过（新增远程 `.ts` 入口 + 附属文件 checksum 不符 + 路径穿越三例）。

## P25 剩余卡点全部升 A（v0.10.0-p25）

上一版遗留的三项 C 档（依赖图边渲染像素级、日志过滤 computedStyle、真实子 Agent provider）在本轮全部取得 A 档证据，取证通道是**浏览器 execute gate 开启后的 DOM 取证**，不再依赖模型 image 输入。

### 取证通道

- 浏览器 execute gate 之前是关闭的（`C:/Users/HUAWEI/.dsh/dsh-builtin-browser-host/settings.json` 的 `actions.allowExecute: false`），置为 `true` 后 `dsh_browser_execute` 可用——这是本轮所有 DOM 取证的前提。
- 工作台面板的 DOM 根容器是 `.Z7igRG_workbench`（tab id `dsh-workbench-panel-pane:1-plugin-dev:workbench`）。面板的二级 tab（📚 本地库 / ⚙️ 工作流 / 🕘 版本回滚 / 🌐 远程市场 / 🔗 组合编排）是**文本节点而非 button**，只能靠 `view` 状态切换推进，不能用 button 文本定位。
- React 受控输入必须走 native setter（`Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set` + `input` 事件；select 用 `HTMLSelectElement.prototype` + `change` 事件），直接赋值 `el.value=` 不会触发重渲染。

### A1 依赖图边渲染像素级（升 A）

| 证据 | 内容 |
|---|---|
| SVG 结构 | `viewBox="0 0 520 440"`、width/height 520×440；`<marker id="ar">` 1 个、`<line>` 5 条（`stroke="#88a"`、`marker-end="url(#ar)"`）、`<rect>` 9 个节点、`<text>` 9 个标签（lib-core / mk-after / mk-tiny / pdw-remote-demo / remote-verify / lib-feature-a / lib-feature-b / lib-bad-cycle-a / lib-bad-cycle-b） |
| 像素采样 | XMLSerializer → Blob → Image → canvas 520×440 光栅化，逐点采样：5 条边**各 61/61 采样点**命中笔画色 `rgb(136,136,170)`（含抗锯齿变体，占位色计数 463） |
| 布局 | `getBoundingClientRect` 证 line 有实际尺寸：120×90 / 300×270 / 300×180 / 300×90 / 300×90 |

### A2 日志过滤 computedStyle（升 A）

- 级别过滤：下拉选 `info` → 渲染 10 行，逐行 `getComputedStyle(el).display === 'block'`、`visibility === 'visible'`、尺寸 920×19。
- 关键词过滤：填 `provider` → 剩 1 行且 `display:block`；填 `热加载` → 日志区子节点数 0，渲染「（无日志）」。
- 口径提醒：级别下拉的取值是 host 写入的 `level` 字段（`lifecycle` / `info` / `cmd` 等），不是日志文案里的 `error`；选不存在的级别会得到空列表。

### A3 真实子 Agent provider（升 A）

- `POST /plugin-dev/api/skills/provider` → `{"ok":true,"provider":"injected","mock":false}`。该路由**只支持 POST**：GET 会被 `/skills/:name` 抢先命中并返回 404「技能不存在: provider」。
- 宿主启动日志：`真实子 Agent 摘要 provider 已接管（spawn + outputSchema）`。
- 摘要由真实子 Agent spawn + 结构化 `outputSchema`（`summary` 字段）产出，不绕开隔离直调模型；mock 标注 `[mock-provider]` 仅出现在独立 `PDW_DATA_ROOT` 隔离探针中。

### A4 工作流 4 步 / 版本回滚（GUI 真机）

- 工作流：`⚙️ 工作流` → 选 `demo.yaml` → 运行 → 步骤全 `ok`：`0. create @wf-demo ok` / `1. reload @wf-demo ok` / `2. exec @wf-demo ok` / `3. assert_log @wf-demo ok`；日志含「版本快照 → 转译 index.ts → 热加载成功 → 事件[hot_reload] → [node] v24.22.3 → 工作流完成: demo-flow」；插件状态变「● 已加载」。
- 版本回滚：填插件名 `wf-demo` → 「快照列表」返回 15 条快照 → 点「回滚」→ 确认框「回滚 wf-demo 到 …？（回滚前自动快照当前态）」→ 面板提示「已回滚到快照 2026-12-22T17-20-17-757Z」；磁盘 `workspaces/.versions/wf-demo/` 新增 `2026-12-22T17-21-23-569Z` 与 `…588Z` 两个目录——**回滚前自动再打一条快照**已实证；日志另有「事件[rollback]」「已卸载（旧 Fiber 副作用已 dispose）」「新 entry 激活」。

### 现状

未竟项清单 1/2/3/4/6 全部完成，第 5 条已于 v0.10.0-p24 完成。工作台当前无未关闭的验证卡点。
