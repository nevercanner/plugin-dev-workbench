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

## Tab 定位

- **服务**：`ctx.get('betterSidebar').registerTab(...)`（client 半，仅浏览器）。
- **tab id**：`plugin-dev:workbench`（带包前缀，不与 better-sidebar 内置 `editor/terminal/git...` 冲突）。
- **注入声明**：client `inject: ['slots']`；`betterSidebar` 绝不放 inject（它在应用中由 host 提供与否不确定，inject 前置条件一旦不可解析 apply 永不执行）。

## 功能

| 功能 | 说明 |
| --- | --- |
| 模板生成 | `minimal`（纯 host）与 `sidebar-ui`（host + 侧栏 tab 骨架）两种模板，落盘到 `D:\\dsh-plugins\\workspaces\\<name>\\` |
| 文件读写 | 限定 `D:\\dsh-plugins\\workspaces\` 内，路径穿越被 deny（`..` 直接 400） |
| 命令执行 | 白名单 `npm / pnpm / node`，cwd 锁死在插件目录，其它命令 403 |
| 热加载 | 快照 → stripTs 编译 → `import(url?t=ts)` 绕缓存 → `ctx.isolate()` 子上下文 apply → 卸载旧 fiber 后 disposer 已确认执行 |
| 日志面板 | 捕获目标插件 console 五级输出 + 生命周期事件，环形 500 条；面板日志区按级别着色、模板/失败过滤、导出 JSONL |
| 版本快照 | 每次热加载前自动备份到 `workspaces\\.versions\\<plugin>\\<timestamp>\\` |
| 本地库 | `D:\dsh-plugins\library\` 插件库一键安装（依赖拓扑排序复制 + 热加载激活），卸载只清工作区文件、`.versions` 快照保留 |
| 依赖图 | Kahn 分层 SVG：独立包在左、依赖在右；成环节点也会渲染（安装时被 409 拒绝并提示环路径） |
| 工作流 | `D:\dsh-plugins\workflows\*.yaml`（js-yaml 子集手写解析器）：create / reload / exec / assert_log 逐步执行，失败即停，步骤状态着色 |
| 版本回滚 | 面板选插件 → 快照时间线 → 一键回滚（先快照当前再覆盖） |
| 日志过滤 | 级别（info/warn/error/…）+ 模板名/失败关键词过滤，导出 JSONL |

## 工作台 UI

右侧栏「插件开发」tab 内是完整工作台界面（React 18，`h()` 直建元素，无构建链依赖）：

- **新建区**：插件名输入（校验 `^[a-zA-Z0-9][a-zA-Z0-9_-]*# plugin-dev-workbench —— 插件开发工作台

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

## Tab 定位

- **服务**：`ctx.get('betterSidebar').registerTab(...)`（client 半，仅浏览器）。
- **tab id**：`plugin-dev:workbench`（带包前缀，不与 better-sidebar 内置 `editor/terminal/git...` 冲突）。
- **注入声明**：client `inject: ['slots']`；`betterSidebar` 绝不放 inject（它在应用中由 host 提供与否不确定，inject 前置条件一旦不可解析 apply 永不执行）。

## 功能

| 功能 | 说明 |
| --- | --- |
| 模板生成 | `minimal`（纯 host）与 `sidebar-ui`（host + 侧栏 tab 骨架）两种模板，落盘到 `D:\\dsh-plugins\\workspaces\\<name>\\` |
| 文件读写 | 限定 `D:\\dsh-plugins\\workspaces\` 内，路径穿越被 deny（`..` 直接 400） |
| 命令执行 | 白名单 `npm / pnpm / node`，cwd 锁死在插件目录，其它命令 403 |
| 热加载 | 快照 → stripTs 编译 → `import(url?t=ts)` 绕缓存 → `ctx.isolate()` 子上下文 apply → 卸载旧 fiber 后 disposer 已确认执行 |
| 日志面板 | 捕获目标插件 console 五级输出 + 生命周期事件，环形 500 条；面板日志区按级别着色、模板/失败过滤、导出 JSONL |
| 版本快照 | 每次热加载前自动备份到 `workspaces\\.versions\\<plugin>\\<timestamp>\\` |

）+ 模板下拉（minimal / sidebar-ui）+「生成」按钮。
- **列表区**：工作区插件列表（名称 + 文件清单），点击进入编辑；空态提示「（空工作区）」；消息条（成功/错误 6s 自动消失）。
- **插件工作区**：「热加载 / 删除」按钮；文件清单（📁 目录 / 📄 文件）点击打开；文件编辑 textarea +「保存」。
- **命令执行**：白名单命令输入（npm / pnpm / node，回车即执行）+「执行」按钮；输出 `pre` 展示。
- **调试日志**：级别（log/info/warn/error/debug）+ 关键字过滤，点击「清空日志窗口」仅清本地 UI；环形 500 条，5s 自动刷新。
- **P1 副面板**：本地库（一键安装 / 卸载不污染快照）、工作流、版本回滚（`.versions\\<plugin>\\<timestamp>\\` 快照时间线）。
- **设置区**：`settings.section` slot 注册「插件开发工作台」入口。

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
```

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

## 验收状态

- host mock 单元（18 项断言）：ping / 模板生成 / 列表 / 读写 / 白名单拒绝（`rm -rf /` → 403）/ 热加载 / 日志 / 快照 / 二轮热加载文本更新 / 卸载清理 / 路径穿越 404 / sidebar-ui 模板生成 —— 全部通过。
- 真机：注入后 `/plugin-dev/api/*` 未授权返回 401（非 404）证明 host 前缀路由已注册；`settings.section` occupant `{id:"plugin-dev-workbench", order:999, active:true}` 证明 client apply 完整执行；右侧栏 tab 列表与内置 tab 并列出现「插件开发」（tab id `plugin-dev:workbench`）。
- P1（v0.2.0-p1）：库扫描 5 插件、拓扑排序 `lib-core → lib-feature-a/b`、成环 `lib-bad-cycle-a ↔ lib-bad-cycle-b` 安装 409 拒绝、卸载后 `.versions` 保留、SVG 依赖图渲染、工作流 demo/fail-early 逐步状态与失败即停、回滚（先快照再覆盖）、client 库/工作流/回滚/日志过滤 UI 全部就绪。
