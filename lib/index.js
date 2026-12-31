/**
 * plugin-dev-workbench — host 半（纯 ESM，cordis loader 直接加载 lib/index.js）。
 * 职责与冲突规避见 README：
 *   1. /plugin-dev/api 前缀路由（webServer）——工作台唯一数据面。
 *   2. 工作区沙箱：所有文件操作锁定在 D:\dsh-plugins\workspaces 内。
 *   3. 命令执行：白名单 [npm, pnpm, node]，cwd 锁定插件目录。
 *   4. 热加载：版本快照 → 轻量 TS→JS → ctx.plugin() 独立 Fiber + isolate 服务隔离 → Fiber.dispose() 卸载。
 *   5. 调试日志：环形缓冲。
 * 硬性规则：inject 只声明 ['webServer']；前缀唯一；副作用都在 effect disposer 清理。
 *
 * 本文件是 src 源（TypeScript）。构建脚本 scripts/build.mjs 会擦除类型注解后
 * 输出到 lib/index.js（运行时直接装载的 ESM 产物）。逻辑与事务保持与基线一致。
 */
import { appendFileSync, readFileSync, writeFileSync, mkdirSync, existsSync, statSync, readdirSync, rmSync, copyFileSync, cpSync } from 'node:fs'
import { join, resolve, sep, relative, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'

export const name = 'dsh-plugin-dev-workbench'
export const description = '插件开发工作台：模板生成 / 文件读写 / 白名单命令 / 热加载 / 调试日志 / 版本快照（better-sidebar 原生 tab）'
export const inject = ['webServer']

const API_PREFIX = '/plugin-dev/api'
// 根目录可被 PDW_DATA_ROOT 覆盖（测试隔离用；生产/桌面端不设置，默认仍是 D:\dsh-plugins）。
// dataRoot() 在模块加载时调用一次（import 之前设置 env 即生效）；测试在 import lib 前设置 PDW_DATA_ROOT。
function dataRoot()         {
  const fromEnv = typeof process !== 'undefined' ? String(process.env?.PDW_DATA_ROOT ?? '').trim() : ''
  return fromEnv ? resolve(fromEnv) : resolve('D:\\dsh-plugins')
}
const WORKSPACE = resolve(dataRoot(), 'workspaces')
const VERSIONS_DIR = join(WORKSPACE, '.versions')
const TEMPLATES = resolve('D:\\dsh-plugins\\plugin-dev-workbench\\templates')
// 我的资料库（年度报告 / 提案 / 台账）：只读数据源，PDW_VAULT_DIR 可覆盖（测试隔离）
const VAULT_DIR = (() => {
  const fromEnv = typeof process !== 'undefined' ? String(process.env?.PDW_VAULT_DIR ?? '').trim() : ''
  return fromEnv ? resolve(fromEnv) : resolve('D:\\桌面\\我的资料库')
})()
const VAULT_MAX_BYTES = 512 * 1024
const VAULT_EXT = /\.(md|html?|txt|json|ya?ml)$/i
const CMD_WHITELIST = ['npm', 'pnpm', 'node']
const LOG_CAP = 500

const NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/

/* ---------- 调试日志环形缓冲 ---------- */
const logs             = []
function pushLog(level        , source        , message        )       {
  logs.push({ ts: new Date().toISOString(), level, source, message: String(message ?? '') })
  if (logs.length > LOG_CAP) logs.splice(0, logs.length - LOG_CAP)
}
function lifecycle(source        , message        )       { pushLog('lifecycle', source, message) }

/* ---------- 沙箱路径校验 ---------- */
function lock(rel                           )         {
  const abs = resolve(WORKSPACE, String(rel ?? ''))
  if (abs !== WORKSPACE && !abs.startsWith(WORKSPACE + sep)) {
    const err      = new Error('路径越界：只能访问 ' + WORKSPACE); err.status = 403; throw err
  }
  return abs
}
function lockPluginRel(plugin        , rel               )                                             {
  if (!NAME_RE.test(String(plugin ?? ''))) { const e      = new Error('非法插件名'); e.status = 400; throw e }
  const pdir = lock(plugin)
  if (!existsSync(pdir) || !statSync(pdir).isDirectory()) { const e      = new Error('插件目录不存在'); e.status = 404; throw e }
  return { pdir, abs: rel ? lock(join(plugin, rel)) : pdir, rel: String(rel ?? '') }
}

/* ---------- 版本快照 ---------- */
function snapshot(plugin        )                {
  try {
    const { pdir } = lockPluginRel(plugin, null)
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const dest = join(VERSIONS_DIR, plugin, stamp)
    mkdirSync(dest, { recursive: true })
    const parts = ''
    for (const ent of readdirSync(pdir)) {
      if (ent === 'node_modules' || ent === '.versions' || ent === '.git') continue
      const srcp = join(pdir, ent)
      if (statSync(srcp).isDirectory()) cpSync(srcp, join(dest, ent), { recursive: true })
      else copyFileSync(srcp, join(dest, ent))
    }
    lifecycle(plugin, '版本快照 -> ' + relative(WORKSPACE, dest).split(sep).join('/'))
    recordEvent('snapshot_created', { plugin, dir: dest })
    return relative(WORKSPACE, dest).split(sep).join('/')
  } catch (err     ) {
    lifecycle(plugin, '快照失败: ' + String(err?.message ?? err))
    return null
  }
}

/* ---------- 轻量 TS→JS（模板的受控子集） ---------- */
function stripTs(src        )         {
  const lines = String(src ?? '').split(/\r?\n/)
  const out           = []
  let depth = 0
  for (const line of lines) {
    const t = line.trim()
    if (!t || t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')) { out.push(line); continue }
    if (/^(import|export)\s+type\s+/.test(t)) { continue }
    if (/^interface\s+[A-Za-z_$][\w$]*/.test(t)) { depth = 1; continue }
    if (/^type\s+[A-Za-z_$][\w$]*\s*=/.test(t)) { if (t.endsWith(';')) continue; depth = 1; continue }
    if (depth > 0) {
      depth += (t.match(/{/g)?.length ?? 0) - (t.match(/}/g)?.length ?? 0)
      if (depth <= 0) depth = 0
      continue
    }
    out.push(line)
  }
  return out.join('\n')
}

/* ---------- 热加载核心 ---------- */
const loaded = new Map                      ()
// 每个插件最近一次热加载「未激活」的原因：no-apply（合法跳过）或 apply-failed/plugin-create-failed（失败）。
// installLibrary 用它决定是否把 activated 标为 false 并回报 skipped/skippedReason，避免把失败写成已激活。
const loadedSkippedReason = new Map                ()
// cordis Context 没有公开的 dispose 属性：读插件 Context 上的 "dispose" 会触发框架代理的
// `cannot get property "dispose" without inject`。正确做法是用 ctx.plugin()
// 为每个目标插件创建独立 Fiber，卸载/回滚走 fiber.dispose()——绝不读 Context.dispose。
// ctx.isolate(name, label) 只创建服务隔离作用域，与父 fiber 共享生命周期，
// 因此不能直接 dispose isolate child，必须挂到独立 plugin fiber 上。
async function disposeFiber(fiber     )                {
  if (!fiber) return
  try { await fiber.dispose?.() } catch {}
}
async function hotReload(ctx     , plugin        , opts                          = {})                                                                                                  {
  const { pdir } = lockPluginRel(plugin, null)
  snapshot(plugin)
  const srcTs = join(pdir, 'index.ts')
  const outJs = join(pdir, 'lib', 'index.js')
  mkdirSync(join(pdir, 'lib'), { recursive: true })
  if (existsSync(srcTs)) {
    const src = readFileSync(srcTs, 'utf8')
    writeFileSync(outJs, stripTs(src), 'utf8')
    lifecycle(plugin, '转译 index.ts -> lib/index.js')
  }
  if (!existsSync(outJs)) { const e      = new Error('缺少可加载的 lib/index.js（或 index.ts）'); e.status = 400; throw e }
  await unloadPlugin(ctx, plugin)
  const moduleUrl = pathToFileURL(outJs).href + '?t=' + Date.now()
  const mod      = await import(moduleUrl)
  const apply = mod?.apply ?? mod?.default?.apply
  if (typeof apply !== 'function') {
    // export-only 模块（如 mk-after 的 `export const y = 2`）是合法的清单包，
    // 只是无需 apply；不创建 Fiber、不触碰任何 dispose，返回 skipped 而非误报失败。
    lifecycle(plugin, '模块无 apply 导出，跳过运行时激活（export-only 插件）')
    return { ok: true, plugin, url: moduleUrl, skipped: 'no-apply' }
  }
  let cfg      = mod?.Config
  try { cfg = typeof cfg === 'function' ? cfg() : (cfg ?? {}) } catch { cfg = {} }
  const original                                            = {}
  const interceptor                                            = {}
  for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
    original[level] = (console       )[level]
    interceptor[level] = (...args           ) => {
      pushLog(level === 'log' ? 'info' : level, plugin, args.map(a => typeof a === 'object' ? JSON.stringify(a) : String(a)).join(' '))
      ;(original       )[level].apply(console, args)
    }
  }
  const consoleOff = () => { for (const level of Object.keys(original)) (console       )[level] = original[level] }
  if (typeof ctx.plugin !== 'function') {
    const e      = new Error('宿主未提供 ctx.plugin()，无法为插件 ' + plugin + ' 建立独立 Fiber'); e.status = 500
    throw e
  }
  // ctx.plugin() 创建独立 Fiber；wrapper 的 apply 在该 Fiber 自己的 Context 中运行。
  // isolate(name, label) 只做服务隔离，与 Fiber 共享生命周期；卸载一律 fiber.dispose()，
  // 绝不读 Context.dispose，也绝不 dispose 宿主的 ctx.fiber。
  const wrapperDisposers                    = []
  /* 关键：cordis 的 Fiber 权限来自 plugin.inject；不转发被加载模块的 inject 声明，
   * 插件里 ctx.tools / ctx.webServer 会报 "cannot get property ... without inject"。*/
  const modInject      = (mod       )?.inject
  const wrapper = {
    name: 'workbench:' + plugin,
    inject: Array.isArray(modInject) ? [...modInject] : (modInject ?? []),
    apply: async (childCtx     , _cfg     ) => {
      const scope = typeof childCtx.isolate === 'function' ? childCtx.isolate('workbench:' + plugin, plugin) : childCtx
      const busScope                          = {
        declareEvents: (decl                         ) => declareEventIO(plugin, decl),
        emit: (evt        , payload                          = {}) => emitEvent(plugin, evt, payload),
        on: (evt        , fn                  ) => {
          const stop = onEvent(plugin, evt, fn)
          wrapperDisposers.push(stop)
          return stop
        },
      }
      try {
        if (typeof (scope       ).provide === 'function') (scope       ).provide('workbench.eventBus', busScope)
        await apply(scope, cfg, busScope)
        lifecycle(plugin, '热加载成功')
        recordEvent('hot_reload', { plugin })
      } catch (err     ) {
        consoleOff()
        const message = '加载失败: ' + String(err?.message ?? err)
        lifecycle(plugin, message)
        recordEvent('reload_failed', { plugin, error: String(err?.message ?? err).slice(0, 200) })
        loadedSkippedReason.set(plugin, 'apply-failed: ' + String(err?.message ?? err))
        throw new Error(message)
      }
    },
  }
  Object.assign(console, interceptor)
  let fiber     
  try {
    fiber = await ctx.plugin(wrapper, {})
  } catch (err     ) {
    consoleOff()
    loadedSkippedReason.set(plugin, 'plugin-create-failed: ' + String(err?.message ?? err))
    const e      = new Error('加载失败: ' + String(err?.message ?? err)); e.status = 500
    throw e
  }
  loadedSkippedReason.delete(plugin)
  loaded.set(plugin, { fiber, consoleOff, moduleUrl, disposers: wrapperDisposers })
  return { ok: true, plugin, url: moduleUrl }
}
async function unloadPlugin(ctx     , plugin        )                   {
  const rec = loaded.get(plugin)
  if (!rec) return false
  try { rec.consoleOff?.() } catch {}
  await disposeFiber(rec.fiber)
  unregisterPluginEventsFull(plugin)
  unregisterEventEmitter(plugin)
  for (const dispose of rec.disposers ?? []) { try { dispose() } catch {} }
  loaded.delete(plugin)
  lifecycle(plugin, '已卸载（旧 Fiber 副作用已 dispose）')
  return true
}

/* ---------- 本地库 / 依赖拓扑 / 工作流 / 回滚 / 依赖图（P1） ---------- */
const LIBRARY = resolve(dataRoot(), 'library')
const WORKFLOWS = resolve(dataRoot(), 'workflows')
let _yaml      = null
async function loadYaml(raw        )               {
  if (!_yaml) _yaml = await import(pathToFileURL('D:/dsh-plugins/plugin-dev-workbench/src/vendor/js-yaml.mjs').href)
  return _yaml.load(raw)
}
function libraryList()           {
  if (!existsSync(LIBRARY)) return []
  try { return readdirSync(LIBRARY).filter(d => { try { return statSync(join(LIBRARY, d)).isDirectory() && !d.startsWith('.') } catch { return false } }) } catch { return [] }
}
function readMeta(dirRoot        , d        )                      {
  try {
    const p = join(dirRoot, d, 'package.json')
    if (!existsSync(p)) return {}
    return JSON.parse(readFileSync(p, 'utf8'))
  } catch { return {} }
}
function depsOf(n        )           {
  const m = libraryList().includes(n) ? readMeta(LIBRARY, n) : readMeta(WORKSPACE, n)
  return Object.keys(m?.dependencies ?? {})
}
function topoDeps(roots          )                                                          {
  const nodes = new Set        (roots)
  for (const n of roots) for (const d of depsOf(n)) nodes.add(d)
  const deps = new Map                  ()
  for (const n of nodes) deps.set(n, depsOf(n).filter(d => nodes.has(d)))
  const indeg = new Map                (); const adj = new Map                  ()
  for (const n of nodes) { indeg.set(n, 0); adj.set(n, []) }
  for (const n of nodes) for (const d of deps.get(n) ) { adj.get(d) .push(n); indeg.set(n, indeg.get(n)  + 1) }
  const q = [...nodes].filter(n => indeg.get(n) === 0)
  const order           = []; const seen = new Set(q)
  while (q.length) {
    const u = q.shift() 
    order.push(u)
    for (const v of adj.get(u) ) { if (!seen.has(v)) { indeg.set(v, indeg.get(v)  - 1); if (indeg.get(v) === 0) { seen.add(v); q.push(v) } } }
  }
  const finished = new Set(order)
  const missing = [...nodes].filter(n => !roots.includes(n))
  const leftover = [...nodes].filter(n => !finished.has(n))
  const cycleRoot = leftover.find(n => roots.includes(n))
  let cycle           = []
  if (cycleRoot) {
    const p           = [cycleRoot]; const onPath = new Set([cycleRoot])
    const visit = (u        )                  => {
      for (const v of deps.get(u) ) {
        if (onPath.has(v)) return p.slice(p.indexOf(v)).concat(v)
        if (!p.includes(v)) { p.push(v); onPath.add(v); const r = visit(v); if (r) return r; p.pop(); onPath.delete(v) }
      }
      return null
    }
    cycle = visit(cycleRoot) ?? [cycleRoot, cycleRoot]
  }
  return { order, cycle, missing }
}
function listLibrary()                                 {
  return libraryList().map(d => {
    const m = readMeta(LIBRARY, d)
    const deps = Object.keys(m?.dependencies ?? {})
    return { name: d, description: m?.description ?? '', version: m?.version ?? '0.0.0', dependencies: deps, installed: existsSync(join(WORKSPACE, d)) }
  })
}
function safeTreeOf(name        )           { try { return treeOf(name) } catch { return [] } }
async function installLibrary(ctx     , name        )                                                                                                                                                          {
  if (!NAME_RE.test(String(name ?? ''))) { const e      = new Error('非法插件名'); e.status = 400; throw e }
  const src = join(LIBRARY, name)
  if (!existsSync(src) || !statSync(src).isDirectory()) { const e      = new Error('库中无此插件: ' + name); e.status = 404; throw e }
  const deps = depsOf(name)
  const roots = [name]
  for (const d of deps) if (libraryList().includes(d) || existsSync(join(WORKSPACE, d))) roots.push(d)
  const topo = topoDeps(roots)
  if (topo.cycle.length) { const e      = new Error('安装被拒绝：依赖成环 ' + topo.cycle.join(' -> ')); e.status = 409; throw e }
  if (topo.missing.length) { const e      = new Error('安装被拒绝：缺少依赖 ' + topo.missing.join(', ')); e.status = 409; throw e }
  const dest = lock(name)
  if (existsSync(dest)) { const e      = new Error('工作区已有同名插件'); e.status = 409; throw e }
  mkdirSync(dest, { recursive: true })
  for (const ent of readdirSync(src)) {
    if (ent === 'node_modules' || ent === '.versions' || ent === '.git') continue
    const sp = join(src, ent)
    if (statSync(sp).isDirectory()) cpSync(sp, join(dest, ent), { recursive: true })
    else copyFileSync(sp, join(dest, ent))
  }
  snapshot(name)
  let activated = false
  let skipped                    
  let skippedReason                    
  let error                    
  try { if (existsSync(join(dest, 'index.ts')) || existsSync(join(dest, 'lib', 'index.js'))) {
    loadedSkippedReason.delete(name)
    const reload = await hotReload(ctx, name)
    if (reload?.skipped === 'no-apply') {
      // 合法清单包：落盘+快照完成，无运行时激活。activated 保持 false（跳过 ≠ 激活成功）。
      skipped = 'no-apply'
      skippedReason = 'no-apply'
      lifecycle(name, '安装完成（export-only 插件，无需运行时激活）')
    } else if (reload?.ok) {
      activated = true
    }
  } } catch (err) {
    error = String(err?.message ?? err)
    skippedReason = loadedSkippedReason.get(name) ?? error
    lifecycle(name, '安装完成但热加载失败: ' + error)
  /* 激活失败不留半成品：删掉工作区副本，否则重装会被「工作区已有同名插件」挡住 */
  try { rmSync(dest, { recursive: true, force: true }) } catch {}
  }
  lifecycle(name, '已从库安装' + (deps.length ? '（依赖 ' + deps.join(',') + '）' : '（无依赖）') + (activated ? ' 并已激活' : skipped === 'no-apply' ? '（export-only，未激活）' : '（未激活）'))
  recordEvent('library_installed', { plugin: name, deps: deps.join(','), activated })
  return { ok: true, plugin: name, files: safeTreeOf(name), deps, activated, ...(skipped ? { skipped } : {}), ...(skippedReason ? { skippedReason } : {}), ...(error ? { error } : {}) }
}
async function uninstallLibrary(ctx     , name        )                                           {
  const { pdir } = lockPluginRel(name, null)
  if (loaded.has(name)) await unloadPlugin(ctx, name)
  try { snapshot(name) } catch {}
  rmSync(pdir, { recursive: true, force: true })
  lifecycle(name, '已卸装（保留 .versions 快照）')
  recordEvent('library_uninstalled', { plugin: name })
    unregisterPluginEvents(name)
    unregisterPluginEventsFull(name)
return { ok: true, plugin: name }
}
function versionsOf(plugin        )           {
  const vd = join(VERSIONS_DIR, plugin)
  if (!existsSync(vd)) return []
  return readdirSync(vd).sort().reverse()
}
async function rollbackTo(ctxOrPlugin     , stamp        , maybeStamp         , opts                         = {})                                                                                               {
  // 兼容两种签名：rollbackTo(plugin, stamp)（旧，不激活）与 rollbackTo(ctx, plugin, stamp)（GUI 路由，回滚后重新热加载）。
  const hasCtx = ctxOrPlugin && typeof ctxOrPlugin === 'object' && maybeStamp !== undefined
  const ctx = hasCtx ? ctxOrPlugin : null
  const plugin = String(hasCtx ? stamp : ctxOrPlugin ?? '')
  const which = String(hasCtx ? maybeStamp : stamp ?? '')
  const { pdir } = lockPluginRel(plugin, null)
  const src = join(VERSIONS_DIR, plugin, which)
  if (!existsSync(src) || !statSync(src).isDirectory()) { const e      = new Error('快照不存在: ' + which); e.status = 404; throw e }
  // 回滚前先快照当前工作区态（回滚点本身也保留在 .versions）
  snapshot(plugin)
  for (const ent of readdirSync(pdir)) {
    if (ent === '.versions' || ent === '.git' || ent === 'node_modules') continue
    rmSync(join(pdir, ent), { recursive: true, force: true })
  }
  for (const ent of readdirSync(src)) {
    const sp = join(src, ent)
    if (statSync(sp).isDirectory()) cpSync(sp, join(pdir, ent), { recursive: true })
    else copyFileSync(sp, join(pdir, ent))
  }
  lifecycle(plugin, '已回滚到快照 ' + which)
  recordEvent('rollback', { plugin, stamp: which })
  let activated                     
  let error                    
  if (ctx && opts?.activate !== false) {
    try {
      const r = await hotReload(ctx, plugin)
      activated = !!r?.ok && r?.skipped !== 'no-apply'
      if (r?.skipped === 'no-apply') lifecycle(plugin, '回滚后未激活（export-only 插件，无需运行时激活）')
    } catch (err     ) {
      error = String(err?.message ?? err)
      activated = false
      lifecycle(plugin, '回滚后热加载失败: ' + error)
    }
  }
  return { ok: true, plugin, stamp: which, ...(activated !== undefined ? { activated } : {}), ...(error ? { error } : {}) }
}
async function workflowExec(ctx     , file        )                                                                                {
  const wfPath = resolve(WORKFLOWS, String(file ?? ''))
  if (!wfPath.startsWith(WORKFLOWS + sep)) { const e      = new Error('工作流路径越界'); e.status = 403; throw e }
  if (!existsSync(wfPath)) { const e      = new Error('工作流不存在: ' + file); e.status = 404; throw e }
  const doc = await loadYaml(readFileSync(wfPath, 'utf8'))
  const srcSteps        = Array.isArray(doc?.steps) ? doc.steps : []
  const steps                                 = srcSteps.map((s     , i        ) => ({ idx: i, action: s?.action ?? '', plugin: s?.plugin ?? '', status: 'pending' }))
  for (const s of steps) {
    const step      = srcSteps[s.idx          ] ?? {}
    s.status = 'running'
    try {
      if (step.action === 'create') {
        const dir = join(WORKSPACE, String(step.plugin ?? ''))
        if (existsSync(dir)) { s.detail = 'exists (skipped)'; s.status = 'ok'; continue }
        const r = createPlugin(step.plugin, step.template ?? 'minimal')
        s.detail = (r.files?.length ?? 0) + ' files'
      } else if (step.action === 'reload') {
        const r = await hotReload(ctx, step.plugin)
        s.detail = r.url
      } else if (step.action === 'exec') {
        const r = await runCommand(step.plugin, step.cmd, step.args ?? [])
        if (!r.ok) throw new Error('命令退出码 ' + r.exitCode)
        s.detail = (r.output ?? '').slice(0, 200)
      } else if (step.action === 'assert_log') {
        const found = logs.some(l => l.source === step.plugin && String(l.message).includes(String(step.match ?? '')))
        if (!found) throw new Error('未在 ' + step.plugin + ' 日志中找到 ' + step.match)
        s.detail = 'matched'
      } else {
        throw new Error('未知动作 ' + step.action)
      }
      s.status = 'ok'
    } catch (err     ) {
      s.status = 'failed'
      s.error = String(err?.message ?? err)
      lifecycle('workflow', '步骤 ' + s.idx + ' 失败: ' + s.error)
      return { ok: false, name: doc?.name ?? file, steps }
    }
  }
  lifecycle('workflow', '工作流完成: ' + (doc?.name ?? file))
  return { ok: true, name: doc?.name ?? file, steps }
}
function depGraphSvg(plugins          )         {
  const nodes = [...new Set(plugins)]
  const depsM = new Map                  ()
  for (const n of nodes) depsM.set(n, depsOf(n).filter(d => nodes.includes(d)))
  const indeg = new Map                (); const adj = new Map                  ()
  for (const n of nodes) { indeg.set(n, 0); adj.set(n, []) }
  for (const n of nodes) for (const d of depsM.get(n) ) { adj.get(d) .push(n); indeg.set(n, indeg.get(n)  + 1) }
  const q = nodes.filter(n => indeg.get(n) === 0); const order           = []
  const seen = new Set(q)
  while (q.length) { const u = q.shift() ; order.push(u); for (const v of adj.get(u) ) { if (!seen.has(v)) { indeg.set(v, indeg.get(v)  - 1); if (indeg.get(v) === 0) { seen.add(v); q.push(v) } } } }
  for (const n of nodes) { if (!order.includes(n)) order.push(n) }
  const depth = new Map                ()
  for (const n of order) { const srcs = nodes.filter(x => (depsM.get(x) ?? []).includes(n)); depth.set(n, srcs.length ? Math.max(...srcs.map(s => (depth.get(s) ?? 0) + 1)) : 0) }
  const byLayer = new Map                  ()
  for (const n of order) { const l = depth.get(n) ?? 0; byLayer.set(l, [...(byLayer.get(l) ?? []), n]) }
  const W = 120, H = 40, GX = 60, GY = 50, PAD = 20
  const nLayers = byLayer.size || 1
  const totalW = PAD * 2 + nLayers * W + (nLayers - 1) * GX
  const maxPer = Math.max(1, ...[...byLayer.values()].map(l => l.length))
  const totalH = PAD * 2 + maxPer * H + (maxPer - 1) * GY
  let svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + totalW + '" height="' + totalH + '" viewBox="0 0 ' + totalW + ' ' + totalH + '">'
  svg += '<defs><marker id="ar" markerWidth="8" markerHeight="8" refX="7" refY="3" orient="auto"><path d="M0,0 L7,3 L0,6 z" fill="#88a"/></marker></defs>'
  const pos = new Map                                  ()
  for (const [li, items] of byLayer.entries()) {
    const x = PAD + li * (W + GX)
    let y = PAD + (totalH - items.length * H - (items.length - 1) * GY) / 2
    for (const n of items) { pos.set(n, { x, y }); y += H + GY }
  }
  for (const n of order) for (const d of depsM.get(n) ?? []) {
    const src = pos.get(d), dst = pos.get(n); if (!src || !dst) continue
    svg += '<line x1="' + (src.x + W) + '" y1="' + (src.y + H / 2) + '" x2="' + dst.x + '" y2="' + (dst.y + H / 2) + '" stroke="#88a" stroke-width="1.5" marker-end="url(#ar)"/>'
  }
  for (const n of order) {
    const d = pos.get(n); if (!d) continue
    svg += '<rect x="' + d.x + '" y="' + d.y + '" width="' + W + '" height="' + H + '" rx="6" fill="#1e88e5" opacity="0.92"/>'
    svg += '<text x="' + (d.x + W / 2) + '" y="' + (d.y + H / 2 + 5) + '" text-anchor="middle" fill="#fff" font-size="12" font-family="sans-serif">' + n + '</text>'
  }
  return svg + '</svg>'
}


/* ---------- 模板生成 ---------- */
const FILL_PLUGIN = '__PLUGIN_NAME__'
const FILL_TITLE = '__PLUGIN_TITLE__'
function listTemplates()           {
  if (!existsSync(TEMPLATES)) return []
  return readdirSync(TEMPLATES).filter(d => { try { return statSync(join(TEMPLATES, d)).isDirectory() } catch (err) { return false } })
}
function createPlugin(plugin        , template        , skills           )                                                   {
  const tpl = String(template ?? 'minimal')
  if (!NAME_RE.test(plugin) || !listTemplates().includes(tpl)) { const e      = new Error('非法插件名或模板'); e.status = 400; throw e }
  const dest = lock(plugin)
  if (existsSync(dest)) { const e      = new Error('插件已存在'); e.status = 409; throw e }
  mkdirSync(dest, { recursive: true })
  const srcTpl = join(TEMPLATES, tpl)
  const skillCtx           = []
  const walk = (cur        , rel        )       => {
    for (const ent of readdirSync(cur)) {
      const sp = join(cur, ent)
      const rp = rel ? rel + '/' + ent : ent
      if (statSync(sp).isDirectory()) { mkdirSync(join(dest, rp), { recursive: true }); walk(sp, rp) }
      else {
        let content = readFileSync(sp, 'utf8')
        content = content.split(FILL_PLUGIN).join(plugin).split(FILL_TITLE).join(plugin)
        writeFileSync(join(dest, rp), content, 'utf8')
      }
    }
  }
  walk(srcTpl, '')
  // P2：引用技能 → 技能正文作为上下文注入 index.ts 头部注释（不破坏代码）
  const wanted = Array.isArray(skills) ? skills.map((s) => String(s).trim()).filter(Boolean) : []
  if (wanted.length) {
    const idxFile = join(dest, 'index.ts')
    if (existsSync(idxFile)) {
      const skillBlocks = wanted.map((s) => {
        const skillPath = join(SKILLS_DIR, s, 'SKILL.md')
        if (!existsSync(skillPath)) return '// [技能引用] ' + s + '（技能不存在，已跳过）'
        const body = readFileSync(skillPath, 'utf8').trim()
        const head = body.split('\n').slice(0, 40).join('\n')
        return '// [技能引用] ' + s + '\n// ' + head.split('\n').join('\n// ')
      })
      const prev = readFileSync(idxFile, 'utf8')
      writeFileSync(idxFile, '/* 引用技能：' + wanted.join(', ') + ' */\n' + skillBlocks.join('\n') + '\n' + prev, 'utf8')
      skillCtx.push(...wanted)
    }
  }
  lifecycle(plugin, '已生成（模板 ' + tpl + '）' + (skillCtx.length ? '，引用技能 ' + skillCtx.join(', ') : ''))
  recordEvent('plugin_created', { plugin, template: tpl, skills: skillCtx })
  return { ok: true, plugin, files: treeOf(plugin) }
}
function treeOf(plugin        )           {
  const { pdir } = lockPluginRel(plugin, null)
  const out           = []
  const walk = (d        , rel        )       => {
    for (const ent of readdirSync(d).sort()) {
      if (ent === 'node_modules' || ent === '.git') continue
      const p = join(d, ent)
      const rp = rel ? rel + '/' + ent : ent
      if (statSync(p).isDirectory()) { out.push(rp + '/'); walk(p, rp) }
      else out.push(rp)
    }
  }
  walk(pdir, '')
  return out
}

/* ---------- 命令执行 ---------- */
function runCommand(plugin        , cmd        , args          )                                                                    {
  const { pdir } = lockPluginRel(plugin, null)
  if (!CMD_WHITELIST.includes(cmd)) {
    lifecycle(plugin, '命令被白名单拒绝: ' + cmd + (args?.length ? ' ' + args.join(' ') : ''))
    const e      = new Error('命令不在白名单（npm / pnpm / node）：' + cmd); e.status = 403; throw e
  }
  const exec = cmd === 'node' ? process.execPath : process.platform === 'win32' ? cmd + '.cmd' : cmd
  return new Promise((resolveP, rejectP) => {
    const proc = spawn(exec, args ?? [], { cwd: pdir, windowsHide: true })
    let out = ''
    proc.stdout?.on('data', (d        ) => { const s = d.toString(); out += s; pushLog('cmd', plugin, '[' + cmd + '] ' + s) })
    proc.stderr?.on('data', (d        ) => { const s = d.toString(); out += s; pushLog('cmd', plugin, '[' + cmd + '] ' + s) })
    proc.on('error', (err       ) => {
      lifecycle(plugin, '命令启动失败: ' + String(err?.message ?? err))
      rejectP(Object.assign(new Error(String(err?.message ?? err)), { status: 500 }))
    })
    proc.on('close', (code               ) => {
      lifecycle(plugin, '命令完成: ' + cmd + (code === 0 ? '' : ' (exit ' + code + ')'))
      resolveP({ ok: code === 0, exitCode: code, output: out.slice(0, 20000) })
    })
  })
}

/* ---------- 文件读写 ---------- */
function readFileSafe(plugin        , rel        )         {
  const { abs } = lockPluginRel(plugin, rel)
  if (!existsSync(abs) || statSync(abs).isDirectory()) { const e      = new Error('文件不存在'); e.status = 404; throw e }
  return readFileSync(abs, 'utf8')
}
function writeFileSafe(plugin        , rel        , content        )                                {
  const { abs } = lockPluginRel(plugin, rel)
  if (!rel || /(^|\/)\.\.(\/|$)/.test(rel)) { const e      = new Error('非法相对路径'); e.status = 400; throw e }
  const i = Math.max(abs.lastIndexOf('/'), abs.lastIndexOf('\\'))
  mkdirSync(abs.slice(0, i), { recursive: true })
  writeFileSync(abs, content, 'utf8')
  return { ok: true, file: rel }
}

/* ---------- 我的资料库（只读白名单） ---------- */
function vaultLock(rel        )         {
  const s = String(rel ?? '')
  if (!s || /(^|\/)\.\.(\/|$)/.test(s)) { const e      = new Error('非法路径'); e.status = 400; throw e }
  const abs = resolve(VAULT_DIR, s)
  if (abs !== VAULT_DIR && !abs.startsWith(VAULT_DIR + sep)) { const e      = new Error('路径越界：只能访问 ' + VAULT_DIR); e.status = 403; throw e }
  return abs
}
function vaultList()                                                                                 {
  const out                                                                                 = []
  const walk = (dir        , rel        )       => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      if (ent.name.startsWith('.')) continue
      const r = rel ? rel + '/' + ent.name : ent.name
      if (ent.isDirectory()) { out.push({ name: r, type: 'dir' }); walk(join(dir, ent.name), r) }
      else { const st = statSync(join(dir, ent.name)); out.push({ name: r, type: 'file', size: st.size, updated: st.mtime.toISOString() }) }
    }
  }
  try { walk(VAULT_DIR, '') } catch (err) {}
  return out.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'))
}
function vaultRead(rel        )                                    {
  const abs = vaultLock(rel)
  if (!existsSync(abs) || statSync(abs).isDirectory()) { const e      = new Error('文件不存在'); e.status = 404; throw e }
  if (!VAULT_EXT.test(String(rel ?? ''))) { const e      = new Error('不支持的文件类型（仅 md/html/txt/json/yml）'); e.status = 400; throw e }
  if (statSync(abs).size > VAULT_MAX_BYTES) { const e      = new Error('文件过大（>' + Math.round(VAULT_MAX_BYTES / 1024) + 'KB），暂不支持预览'); e.status = 413; throw e }
  return { name: String(rel), content: readFileSync(abs, 'utf8') }
}

/* ---------- 流程工作台（vault 台账 + 已知坑） ---------- */
const FLOW_FILE = ()         => join(VAULT_DIR, '台账', 'flow.json')
const PITFALL_FILE = (() => {
  const fromEnv = typeof process !== 'undefined' ? String(process.env?.PDW_PITFALL_FILE ?? '').trim() : ''
  return fromEnv ? resolve(fromEnv) : 'D:/dsh-plugins/dsh-memory/data/pitfalls.jsonl'
})()
const LEDGER_DIR = ()         => resolve(dataRoot(), 'ledger')
function readLedger()      {
  const root = LEDGER_DIR()
  const active        = []
  const seen = new Set        ()
  const addTasks = (tasks     , source        )       => {
    for (const [key, t] of Object.entries(tasks || {})) {
      const x      = t || {}
      // task-ledger 的 tasks 是以任务号为键的对象，值里通常没有独立的 id 字段
      const id = String(x.id ?? x.taskId ?? x.key ?? key ?? '')
      if (!id || seen.has(id)) continue
      seen.add(id)
      active.push({ id, title: String(x.title ?? x.name ?? id), status: String(x.status ?? 'doing'), owner: String(x.owner_name ?? x.ownerName ?? x.owner ?? ''), category: String(x.category ?? ''), tags: Array.isArray(x.tags) ? x.tags : String(x.tags ?? '').split(/[、,，]/).filter(Boolean), created: String(x.created ?? ''), started: String(x.started ?? ''), updated: String(x.updated ?? x.last_progress ?? ''), source })
    }
  }
  try { addTasks(JSON.parse(readFileSync(join(root, 'pool.json'), 'utf8')).tasks, 'pool') } catch (err) {}
  try {
    const owners = JSON.parse(readFileSync(join(root, 'owners.json'), 'utf8'))
    for (const w of Object.values(owners?.workers || {})) {
      const file = String((w       )?.file ?? '')
      if (!file || /[\\/]|\.\./.test(file)) continue
      try { addTasks(JSON.parse(readFileSync(join(root, 'owners', file), 'utf8')).tasks, 'owner') } catch (err) {}
    }
  } catch (err) {}
  const history        = []
  try {
    for (const name of readdirSync(join(root, 'history')).filter((n) => n.endsWith('.md')).sort().reverse()) {
      const lines = readFileSync(join(root, 'history', name), 'utf8').split(/\r?\n/)
      for (const line of lines) {
        if (!line.startsWith('|') || /^\|\s*-+/.test(line)) continue
        const c = line.split('|').slice(1, -1).map((s) => s.trim())
        if (c.length < 11 || c[0] === 'Finished') continue
        history.push({ finished: c[0], created: c[1], title: c[2], category: c[3], tags: c[4], owner: c[5], ownerName: c[6], summary: c[9], result: c[10] })
      }
    }
  } catch (err) {}
  history.sort((a, b) => String(b.finished).localeCompare(String(a.finished)))
  return { ok: true, dir: root, active, history: history.slice(0, 30), counts: { active: active.length, done: history.filter((h) => h.result === 'done').length, cancelled: history.filter((h) => h.result === 'cancelled').length } }
}
function vaultFlow()      {
  let data      = {}
  try { data = JSON.parse(readFileSync(FLOW_FILE(), 'utf8')) } catch (err) { data = {} }
  let pitfalls        = []
  try {
    pitfalls = readFileSync(PITFALL_FILE, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => { try { return JSON.parse(l) } catch (err) { return null } }).filter((p) => p && p.status !== 'resolved')
  } catch (err) {}
  const alerts = readAlerts()
  return { ok: true, title: data.title || '我的流程工作台', updated: data.updated || '', mainlines: Array.isArray(data.mainlines) ? data.mainlines : [], pitfalls, ledger: readLedger(), alerts, openAlerts: openAlertCount(alerts) }
}
function vaultFlowToggle(body     )      {
  const data = vaultFlow()
  const m = data.mainlines.find((x     ) => x.id === body?.lineId)
  const t = m && Array.isArray(m.tasks) ? m.tasks.find((x     ) => x.id === body?.taskId) : null
  if (!t) { const e      = new Error('任务不存在'); e.status = 404; throw e }
  t.done = !!body.done
  data.updated = new Date().toISOString()
  mkdirSync(dirname(FLOW_FILE()), { recursive: true })
  writeFileSync(FLOW_FILE(), JSON.stringify({ title: data.title, updated: data.updated, mainlines: data.mainlines }, null, 2), 'utf8')
  return { ok: true, flow: data }
}

/* ---------- Host apply ---------- */
/* ==================== P8: 清欠账 + 新功能 ==================== */

/* P8-5: composeRuntime 事件环检测 + 卸载清理补齐 */

                                                   
                                                                                    
                                                      

const eventDeclarations = new Map                   ()
const eventEmitters = new Map                  ()

function eventList(value         )           {
  if (Array.isArray(value)) return [...new Set(value.map((x) => String(x)).filter(Boolean))]
  if (value && typeof value === 'object') {
    return [...new Set(Object.keys(value                           ).filter((key) => (value                           )[key] !== false))]
  }
  return []
}

function eventGraph(declsFor                                , plugins                   )                        {
  const read = declsFor ?? ((plugin        ) => eventDeclarations.get(plugin) ?? {})
  // 预检（declareEventIO）时需要把“尚未提交的新声明”也纳入：显式传入插件集合。
  const allPlugins = new Set        (plugins ?? [])
  for (const p of eventDeclarations.keys()) allPlugins.add(p)
  const emitters = new Map                  ()
  for (const [plugin, events] of eventEmitters) emitters.set(plugin, events.slice())
  for (const plugin of allPlugins) {
    const merged = [...(emitters.get(plugin) ?? []), ...eventList(read(plugin).emit)]
    emitters.set(plugin, [...new Set(merged)])
  }
  const graph = new Map                  ()
  for (const consumer of new Set([...allPlugins, ...emitters.keys()])) {
    const ons = eventList(read(consumer).on)
    if (!ons.length) continue
    const edges = new Set        ()
    for (const [emitter, events] of emitters) {
      if (emitter === consumer) continue
      if (events.some((evt) => ons.includes(evt))) edges.add(emitter)
    }
    graph.set(consumer, [...edges])
  }
  return graph
}

function findEventCycle(graph                       )           {
  const visited = new Set        ()
  const stack = new Set        ()
  const path           = []
  let cycle           = []
  const dfs = (node        )          => {
    visited.add(node)
    stack.add(node)
    path.push(node)
    for (const next of graph.get(node) ?? []) {
      if (cycle.length) return true
      if (stack.has(next)) {
        cycle = path.slice(path.indexOf(next)).concat(next)
        return true
      }
      if (!visited.has(next) && dfs(next)) return true
    }
    path.pop()
    stack.delete(node)
    return false
  }
  for (const node of graph.keys()) {
    if (cycle.length) break
    if (!visited.has(node)) dfs(node)
  }
  return cycle
}

export function detectEventCycle()                                   {
  const cycle = findEventCycle(eventGraph())
  return cycle.length ? { ok: false, cycle } : { ok: true, cycle: [] }
}

export function declareEventIO(plugin        , decl           )                                                    {
  const emit = eventList(decl?.emit)
  const on = eventList(decl?.on)
  const nextDecls = new Map(eventDeclarations)
  nextDecls.set(plugin, { emit, on })
  const cycle = findEventCycle(eventGraph((name) => nextDecls.get(name) ?? {}, nextDecls.keys()))
  if (cycle.length) {
    const message = '循环事件依赖: ' + cycle.join(' -> ')
    lifecycle('eventbus', message)
    return { ok: false, cycle, error: message }
  }
  eventDeclarations.set(plugin, { emit, on })
  lifecycle('eventbus', 'declare: ' + plugin + ' emit=[' + emit.join(',') + '] on=[' + on.join(',') + ']')
  return { ok: true }
}

export function registerEventEmitter(plugin        , events          , callback                                                         )             {
  const names = eventList(events)
  eventEmitters.set(plugin, names)
  const cycle = findEventCycle(eventGraph())
  if (cycle.length) {
    eventEmitters.delete(plugin)
    const message = '循环事件依赖: ' + cycle.join(' -> ')
    lifecycle('eventbus', message)
    throw new Error(message)
  }
  declareEventIO(plugin, { emit: names })
  let active = true
  return () => {
    if (!active) return
    active = false
    eventEmitters.delete(plugin)
  }
}

export function unregisterEventEmitter(plugin        )       {
  if (eventEmitters.delete(plugin)) lifecycle('eventbus', 'unregister emitter: ' + plugin)
}

export function getEventDeclarations()                                                   {
  const out                                                   = {}
  for (const [plugin, decl] of eventDeclarations) out[plugin] = { emit: eventList(decl.emit), on: eventList(decl.on) }
  return out
}

export function resetEventBusForTest()       {
  for (const key of Object.keys(composeListeners)) delete composeListeners[key]
  eventDeclarations.clear()
  eventEmitters.clear()
}

export function unregisterPluginEventsFull(plugin        )       {
  const keys = Object.keys(composeListeners).filter((key) => key.startsWith(plugin + ':'))
  for (const key of keys) delete composeListeners[key]
  eventDeclarations.delete(plugin)
  eventEmitters.delete(plugin)
}

/* P8-6: 市场安装前确认流程 */
export function marketInstallPlan(name) {
  try {
    const meta = readMarketManifest(join(MARKET_DIR, name))
    if (!meta) return { ok: false, name, error: '插件不存在' }
    const deps = depsOf(name)
    return {
      ok: true, name, version: meta.version, checksum: meta.checksum,
      deps: deps.length ? deps : undefined,
      composePlan: [name], source: 'local'
    }
  } catch (err     ) {
    return { ok: false, name, error: String(err?.message ?? err) }
  }
}

/* 远程市场计划：与安装共用同一索引和 checksum，确认卡展示的是将校验的真实值 */
export async function marketRemotePlan(ctx     , name        , indexUrl         ) {
  if (!NAME_RE.test(String(name ?? ''))) return { ok: false, name, error: '非法插件名', source: 'remote' }
  const idx = await fetchMarketIndex(ctx, indexUrl)
  if (!idx.ok) return { ok: false, name, error: idx.error ?? '远程索引不可用', source: idx.source, status: /超时/.test(idx.error ?? '') ? 'timeout' : 'error' }
  const entry = idx.entries.find((it     ) => it?.name === name)
  if (!entry) return { ok: false, name, error: '远程索引中无此插件: ' + name, source: 'remote', status: 'not-found' }
  const deps = Object.keys(entry.dependencies ?? {})
  return {
    ok: true, name, version: String(entry.version ?? ''), checksum: String(entry.checksum ?? ''),
    entry: String(entry.entry ?? ''), deps: deps.length ? deps : undefined,
    files: Array.isArray(entry.files) ? entry.files.map((f     ) => ({ path: String(f?.path ?? ''), checksum: f?.checksum ? String(f.checksum) : undefined })).filter((f     ) => !!f.path) : undefined,
    composePlan: [name], source: 'remote', status: 'remote-ok'
  }
}

/* P8-7: 经验合并冲突处理增强 — 冲突事件保留两者并标冲突 */
export function mergeSkillDocV3(name, description, tags, events) {
  const conflicts = detectConflicts(events)
  const skillPath = join(SKILLS_DIR, name, 'SKILL.md')
  if (!existsSync(skillPath)) {
    // 新建：sync renderSkillMd instead of async generateSkillDoc
    const doc = renderSkillMd(name, events, description, tags)
    mkdirSync(join(SKILLS_DIR, name), { recursive: true })
    writeFileSync(skillPath, doc, 'utf8')
    return { ok: true, path: skillPath, conflicts: conflicts.length }
  }
  // 合并：保留两者，冲突事件标 ⚠
  const existing = readFileSync(skillPath, 'utf8')
  const fm = parseFrontmatter(existing)
  const mergedTags = [...new Set([...(fm.tags ?? '').split(',').map((s) => s.trim()).filter(Boolean), ...tags])].join(', ')
  const conflictLines = conflicts.length
    ? '\n> ⚠ 冲突事件 ' + conflicts.length + ' 条（保留两者，标记冲突）\n'
    : ''
  const body = existing.split(/\n---\n/).slice(1).join('\n---\n')
  const updated = '---\nname: ' + name + '\ndescription: ' + description + '\ntags: ' + mergedTags + '\ncreated: ' + (fm.created ?? nowIso()) + '\n---\n' + conflictLines + body
  writeFileSync(skillPath, updated, 'utf8')
  return { ok: true, path: skillPath, conflicts: conflicts.length }
}

/* P8-8: CI/CD 闭环异常记录落盘 */
export function recordHealEvent(plugin, attempt, ok, detail) {
  try {
    mkdirSync(join(SKILLS_DIR, '_events'), { recursive: true })
    const entry = { ts: nowIso(), plugin, attempt, ok, detail }
    appendFileSync(HEAL_LOG, JSON.stringify(entry) + '\n', 'utf8')
    recordEvent('heal_event', { plugin, attempt, ok, detail })
  } catch {}
}

export function getHealLog(limit) {
  try {
    if (!existsSync(HEAL_LOG)) return []
    const raw = readFileSync(HEAL_LOG, 'utf8').trim().split('\n').filter(Boolean)
    const entries = raw.map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
    return entries.slice(-limit).reverse()
  } catch { return [] }
}


export { resolveMarketIndexUrl, marketList, installMarket, composePlan, composeOf, mergeSkillDoc, dedupeEvents, finalizeSkillSession, fetchMarketIndex, setSkillSummaryProvider, skillSummaryProviderName, mockSummaryProvider, clearEvents, generateSkillDoc, parseFrontmatter, installFromMarket, composeRuntime, emitEvent, onEvent, mergeSkillDocV2, finalizeSkillSessionV2, unregisterPluginEvents, detectConflicts, vaultList, vaultRead, vaultFlow, vaultFlowToggle, readLedger, readAlerts, openAlertCount, }
/* ---------- P32：会话事件 → 年度回顾自动归档 ----------
 * 宿主每次派发 session/event：turn/end（一轮收尾）或 compaction/*（上下文压缩）后，
 * 防抖 debounceMs 起一个 detached 子进程跑 archive.mjs --quiet，把新增字节归档进资料库台账；
 * 两次运行至少间隔 minIntervalMs；距上次 refresh ≥ refreshEveryMs 时顺带跑 refresh.mjs --quiet。
 * 宿主启动时先跑一次（补偿应用未运行期间的会话）。路径与开关可用 env 覆盖：
 *   PDW_ARCHIVE_SCRIPT / PDW_REFRESH_SCRIPT / PDW_ARCHIVE_DISABLE=1 / PDW_NODE_BIN
 */
const ARCHIVE_SCRIPT = (() => {
  const fromEnv = typeof process !== 'undefined' ? String(process.env?.PDW_ARCHIVE_SCRIPT ?? '').trim() : ''
  return fromEnv || 'D:/桌面/我的资料库/工具/年度回顾/archive.mjs'
})()
const REFRESH_SCRIPT = (() => {
  const fromEnv = typeof process !== 'undefined' ? String(process.env?.PDW_REFRESH_SCRIPT ?? '').trim() : ''
  return fromEnv || 'D:/桌面/我的资料库/工具/年度回顾/refresh.mjs'
})()
const ARCHIVE_STATUS = (() => {
  const fromEnv = typeof process !== 'undefined' ? String(process.env?.PDW_ARCHIVE_STATUS ?? '').trim() : ''
  return fromEnv || 'D:/桌面/我的资料库/工具/年度回顾/archive-trigger-status.json'
})()
const REFRESH_STATUS = (() => {
  const fromEnv = typeof process !== 'undefined' ? String(process.env?.PDW_REFRESH_STATUS ?? '').trim() : ''
  return fromEnv || 'D:/桌面/我的资料库/工具/年度回顾/refresh-trigger-status.json'
})()
const ALERTS_FILE = (() => {
  const fromEnv = typeof process !== 'undefined' ? String(process.env?.PDW_ALERTS_FILE ?? '').trim() : ''
  return fromEnv || 'D:/桌面/我的资料库/台账/告警/alerts.jsonl'
})()
const TOAST_SCRIPT = (() => {
  const fromEnv = typeof process !== 'undefined' ? String(process.env?.PDW_TOAST_SCRIPT ?? '').trim() : ''
  return fromEnv || 'D:/桌面/我的资料库/工具/年度回顾/toast-alert.ps1'
})()
const ALERT_KINDS = ['spawn-failed', 'spawn-error', 'nonzero-exit', 'signal-exit']
function readAlerts(limit = 40)        {
  try {
    return readFileSync(ALERTS_FILE, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => { try { return JSON.parse(l) } catch (err) { return null } }).filter(Boolean).slice(-limit)
  } catch (err) { return [] }
}
function openAlertCount(alerts       )         {
  let open = 0
  for (const a of alerts || []) {
    if (a?.kind === 'recovered') open = 0
    else if (ALERT_KINDS.includes(String(a?.kind ?? ''))) open++
  }
  return open
}

/* ---------- P33：归档触发器（只做归档；可观测按事件类型计数；失败走告警通道） ---------- */
export function createArchiveTrigger(deps      = {})      {
  const spawnFn = deps.spawn ?? spawn
  const toastFn = deps.toastFn ?? null
  const now = deps.now ?? (() => Date.now())
  const debounceMs = Number(deps.debounceMs ?? 1500)
  const minIntervalMs = Number(deps.minIntervalMs ?? 30000)
  const archiveScript = String(deps.archiveScript ?? ARCHIVE_SCRIPT)
  const nodeBin = String(deps.nodeBin ?? process.env?.PDW_NODE_BIN ?? process.execPath)
  const statusFile = deps.statusFile === undefined ? '' : String(deps.statusFile)
  const alertsFile = deps.alertsFile === undefined ? '' : String(deps.alertsFile)
  const toastScript = String(deps.toastScript ?? TOAST_SCRIPT)
  const toastTimeoutMs = Number(deps.toastTimeoutMs ?? 15000)
  const disabled = deps.disabled !== undefined ? !!deps.disabled : String(process.env?.PDW_ARCHIVE_DISABLE ?? '') === '1'
  const stats      = { events: 0, eventsByType: {}, compactionEvents: 0, lastEvent: '', lastEventAt: 0, lastAnyEvent: '', runs: 0, skipped: 0, errors: 0, recoveries: 0, alerts: 0, lastRun: 0, lastExit: null, lastError: null, lastAlertAt: 0 }
  const runs        = []
  const alerts        = []
  try {
    if (alertsFile && existsSync(alertsFile)) for (const l of readFileSync(alertsFile, 'utf8').split(/\r?\n/)) { if (l.trim()) { try { alerts.push(JSON.parse(l)) } catch (err) {} } }
  } catch (err) {}
  let timer      = null
  let pending = ''
  let alertSeq = 0
  let lastRunFailed = false
  function persistAlerts()       {
    if (!alertsFile) return
    try {
      mkdirSync(dirname(alertsFile), { recursive: true })
      writeFileSync(alertsFile, alerts.slice(-200).map((a) => JSON.stringify(a)).join('\n') + '\n', 'utf8')
      const open = openAlertCount(alerts)
      const md = ['# 年度回顾告警记录', '', '- 最近更新：' + new Date(now()).toISOString(), '- 当前未恢复告警：' + open + ' 条；累计记录：' + alerts.length + ' 条', '- 机器可读：同目录 alerts.jsonl', '', '| 时间 | 类型 | 任务 | 触发源 | 退出码/信号 | 投递结果 | 摘要 |', '| --- | --- | --- | --- | --- | --- | --- |', ...alerts.slice(-40).map((a) => '| ' + [a.at, a.kind, a.tag, a.reason, a.kind === 'recovered' ? '—' : String(a.exitCode ?? a.signal ?? '—'), a.kind === 'recovered' ? '—' : (a.delivered?.toast?.ok ? 'toast 已调用' : 'toast 未送达（文件已落盘）'), String(a.message ?? '').replace(/\|/g, '/').slice(0, 120)].join(' | ') + ' |'), ''].join('\n')
      writeFileSync(join(dirname(alertsFile), '告警.md'), md, 'utf8')
    } catch (err) { /* 告警落盘失败不能反过来拖垮归档触发链 */ }
  }
  function showToast(title        , message        )      {
    try {
      if (typeof toastFn === 'function') { const r = toastFn(title, message); return r && typeof r === 'object' ? r : { ok: r !== false } }
      const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', toastScript, '-Title', title, '-Message', message], { windowsHide: true, timeout: toastTimeoutMs, encoding: 'utf8' })
      if (r.error) return { ok: false, error: String(r.error.message || r.error) }
      if (r.status !== 0) return { ok: false, exitCode: r.status, error: String(r.stderr || r.stdout || '').trim().slice(-300) }
      return { ok: true, exitCode: 0 }
    } catch (err) { return { ok: false, error: String(err?.message ?? err) } }
  }
  function raiseAlert(rec     , kind        , message        )       {
    if (rec && rec.alerted) return
    if (rec) rec.alerted = true
    lastRunFailed = true
    alertSeq++
    const a      = { id: String(now()) + '-' + alertSeq, at: new Date(now()).toISOString(), kind, tag: rec?.tag ?? 'archive', reason: rec?.reason ?? '', message: String(message ?? '').slice(0, 500), pid: rec?.pid ?? null, exitCode: rec?.exitCode ?? null, signal: rec?.signal ?? null, delivered: { file: false, toast: { ok: false, pending: true } } }
    alerts.push(a)
    stats.alerts++
    stats.lastAlertAt = now()
    persistAlerts()
    a.delivered.file = true
    const toast = showToast('DSH 年度回顾告警：' + a.tag + ' 失败', kind + '（' + a.reason + '）' + a.message.slice(0, 160))
    a.delivered.toast = toast
    persistAlerts()
    lifecycle('archive-trigger', 'ALERT ' + kind + ' ' + a.tag + ' (' + a.reason + '): ' + a.message.slice(0, 200) + ' | toast=' + (toast?.ok ? 'ok' : 'failed'))
  }
  function writeStatus()       {
    if (!statusFile) return
    try {
      mkdirSync(dirname(statusFile), { recursive: true })
      writeFileSync(statusFile, JSON.stringify({ updated: new Date(now()).toISOString(), pid: process.pid, disabled, stats, runs: runs.slice(-20), alerts: alerts.slice(-20) }, null, 2), 'utf8')
    } catch (err) { /* 状态文件只是旁路证据，写失败不影响归档；下一次生命周期日志仍可见 */ }
  }
  function launch(script        , tag        , reason        )       {
    let child     
    const rec      = { at: now(), tag, reason, pid: null, exitCode: null, signal: null, endedAt: null, error: null, alerted: false }
    try {
      child = spawnFn(nodeBin, [script, '--quiet'], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, detached: true, stdio: 'ignore', windowsHide: true })
    } catch (err) {
      stats.errors++
      const msg = String(err?.message ?? err)
      rec.error = msg
      rec.exitCode = -1
      stats.lastError = { at: now(), tag, reason, message: msg }
      lifecycle('archive-trigger', 'spawn failed ' + tag + ' (' + reason + '): ' + msg)
      raiseAlert(rec, 'spawn-failed', msg)
      writeStatus()
      return
    }
    rec.pid = child?.pid ?? null
    runs.push(rec)
    if (runs.length > 50) runs.shift()
    if (child && typeof child.on === 'function') {
      child.on('error', (err     ) => {
        stats.errors++
        rec.error = String(err?.message ?? err)
        stats.lastError = { at: now(), tag, reason, message: rec.error }
        lifecycle('archive-trigger', 'spawn error ' + tag + ' (' + reason + '): ' + rec.error)
        raiseAlert(rec, 'spawn-error', rec.error)
        writeStatus()
      })
      child.on('exit', (code     , signal     ) => {
        rec.exitCode = code
        rec.signal = signal ?? null
        rec.endedAt = now()
        stats.lastExit = { tag, reason, code, signal: signal ?? null, at: rec.endedAt, pid: rec.pid }
        lifecycle('archive-trigger', tag + ' exit code=' + code + (signal ? ' signal=' + signal : '') + ' (' + reason + ', pid=' + rec.pid + ')')
        if (signal) {
          stats.errors++
          const msg = 'terminated by signal ' + signal + ' (exit code ' + code + ')'
          stats.lastError = { at: now(), tag, reason, message: msg }
          raiseAlert(rec, 'signal-exit', msg)
        } else if (code !== 0) {
          stats.errors++
          const msg = 'exit code ' + code
          stats.lastError = { at: now(), tag, reason, message: msg }
          raiseAlert(rec, 'nonzero-exit', msg)
        } else {
          if (lastRunFailed) {
            lastRunFailed = false
            stats.recoveries++
            alerts.push({ id: String(now()) + '-r' + (++alertSeq), at: new Date(now()).toISOString(), kind: 'recovered', tag, reason, message: '恢复：后续 archive 运行 exit code 0（pid=' + rec.pid + '）', pid: rec.pid, exitCode: 0, delivered: { file: true, toast: { ok: false, skipped: true } } })
            persistAlerts()
            lifecycle('archive-trigger', 'RECOVERED ' + tag + ' exit code=0 (pid=' + rec.pid + ')')
          }
        }
        writeStatus()
      })
    }
    if (child && typeof child.unref === 'function') child.unref()
    writeStatus()
  }
  function runNow(reason        )          {
    if (disabled) { stats.skipped++; return false }
    const t = now()
    if (stats.lastRun && t - stats.lastRun < minIntervalMs) { stats.skipped++; return false }
    stats.lastRun = t
    stats.runs++
    launch(archiveScript, 'archive', reason)
    lifecycle('archive-trigger', 'archive run (' + reason + ')')
    return true
  }
  function onEvent(_session     , event     )       {
    const type = String(event?.type ?? '')
    if (!type) return
    stats.eventsByType[type] = Number(stats.eventsByType[type] ?? 0) + 1
    stats.lastAnyEvent = type
    stats.lastEventAt = now()
    const isCompaction = type.startsWith('compaction/')
    if (isCompaction) stats.compactionEvents = Number(stats.compactionEvents ?? 0) + 1
    if (type !== 'turn/end' && !isCompaction) return
    stats.events++
    stats.lastEvent = type
    if (disabled) { stats.skipped++; writeStatus(); return }
    pending = type
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => { timer = null; runNow(pending || type) }, debounceMs)
    if (timer && typeof timer.unref === 'function') timer.unref()
    writeStatus()
  }
  function dispose()       { if (timer) { clearTimeout(timer); timer = null } }
  return { onEvent, runNow, dispose, stats, runs, alerts }
}

/* ---------- P33：年度刷新独立调度器（自有 setInterval，与 turn/end 无关） ---------- */
export function createRefreshScheduler(deps      = {})      {
  const spawnFn = deps.spawn ?? spawn
  const now = deps.now ?? (() => Date.now())
  const intervalMs = Number(deps.intervalMs ?? (Number(process.env?.PDW_REFRESH_INTERVAL_MS ?? 0) || 24 * 3600 * 1000))
  const checkMs = Number(deps.checkMs ?? (Number(process.env?.PDW_REFRESH_CHECK_MS ?? 0) || 60000))
  const refreshScript = String(deps.refreshScript ?? REFRESH_SCRIPT)
  const nodeBin = String(deps.nodeBin ?? process.env?.PDW_NODE_BIN ?? process.execPath)
  const statusFile = deps.statusFile === undefined ? '' : String(deps.statusFile)
  const disabled = deps.disabled !== undefined ? !!deps.disabled : String(process.env?.PDW_REFRESH_DISABLE ?? '') === '1'
  const stats      = { checks: 0, runs: 0, errors: 0, skipped: 0, busySkips: 0, lastCheckAt: 0, lastRun: 0, lastExit: null, lastError: null }
  const runs        = []
  let timer      = null
  let inFlight      = null
  function writeStatus()       {
    if (!statusFile) return
    try {
      mkdirSync(dirname(statusFile), { recursive: true })
      writeFileSync(statusFile, JSON.stringify({ updated: new Date(now()).toISOString(), pid: process.pid, intervalMs, checkMs, disabled, stats, runs: runs.slice(-20) }, null, 2), 'utf8')
    } catch (err) {}
  }
  function launch(reason        )       {
    const rec      = { at: now(), tag: 'refresh', reason, pid: null, exitCode: null, signal: null, endedAt: null, error: null }
    let child     
    try {
      child = spawnFn(nodeBin, [refreshScript, '--quiet'], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, detached: true, stdio: 'ignore', windowsHide: true })
    } catch (err) {
      stats.errors++
      rec.error = String(err?.message ?? err)
      stats.lastError = { at: now(), message: rec.error }
      lifecycle('refresh-scheduler', 'spawn failed (' + reason + '): ' + rec.error)
      writeStatus()
      return
    }
    rec.pid = child?.pid ?? null
    inFlight = child ?? null
    runs.push(rec)
    if (runs.length > 50) runs.shift()
    if (child && typeof child.on === 'function') {
      child.on('error', (err     ) => { if (inFlight === child) inFlight = null; stats.errors++; rec.error = String(err?.message ?? err); stats.lastError = { at: now(), message: rec.error }; lifecycle('refresh-scheduler', 'spawn error: ' + rec.error); writeStatus() })
      child.on('exit', (code     , signal     ) => {
        if (inFlight === child) inFlight = null
        rec.exitCode = code; rec.signal = signal ?? null; rec.endedAt = now()
        stats.lastExit = { tag: 'refresh', reason, code, signal: signal ?? null, at: rec.endedAt, pid: rec.pid }
        if (code !== 0 || signal) { stats.errors++; rec.error = signal ? ('signal ' + signal) : ('exit code ' + code); stats.lastError = { at: now(), message: rec.error } }
        lifecycle('refresh-scheduler', 'refresh exit code=' + code + ' (' + reason + ', pid=' + rec.pid + ')')
        writeStatus()
      })
    }
    if (child && typeof child.unref === 'function') child.unref()
    writeStatus()
  }
  function tick()       {
    stats.checks++
    const t = now()
    stats.lastCheckAt = t
    if (disabled) { stats.skipped++; writeStatus(); return }
    if (!stats.lastRun || t - stats.lastRun >= intervalMs) {
      // 上一轮刷新还没退出就到期：不并发起第二个子进程（实测 45s 间隔下 refresh 需 77–95s，
      // 不设闸会同时跑 3–4 个 node 抢写同一份 HTML），记为 busySkips，等它退出后的下一次检查再补跑。
      if (inFlight) { stats.busySkips++; writeStatus(); return }
      stats.lastRun = t
      stats.runs++
      launch(stats.runs === 1 ? 'initial-due' : 'interval-due')
    }
    writeStatus()
  }
  function start()       {
    if (timer) return
    tick()
    timer = setInterval(tick, checkMs)
    if (timer && typeof timer.unref === 'function') timer.unref()
  }
  function dispose()       { if (timer) { clearInterval(timer); timer = null } }
  return { start, tick, dispose, stats, runs, intervalMs, checkMs }
}

export function apply(ctx     , config                          = {})       {
  PLUGIN_CONFIG = config ?? {}
  const dispatch = async (req     , res     )                => {
    const send = (status        , body         )       => {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      res.end(JSON.stringify(body))
    }
    const fail = (err     )       => {
      const status = err?.status ?? 500
      lifecycle('api', '[' + status + '] ' + String(err?.message ?? err))
      send(status, { ok: false, error: { code: 'E_' + status, message: String(err?.message ?? err) } })
    }
    try {
      const url = new URL(req.url ?? '/', 'http://localhost')
      const part = url.pathname.replace(/^\/plugin-dev\/api/, '') || '/'
      const method = req.method ?? 'GET'
      if (method === 'GET') {
        if (part === '/ping') return send(200, { ok: true, ts: Date.now() })
        if (part === '/templates') return send(200, { ok: true, templates: listTemplates() })
        if (part === '/metrics') return send(200, { ok: true, workspace: WORKSPACE, templates: listTemplates(), loaded: [...loaded.keys()] })
        if (part === '/logs') return send(200, { ok: true, logs: logs.slice() })
        if (part === '/plugins') {
          const plugins                                 = []
          for (const d of readdirSync(WORKSPACE)) {
            try {
              const dir = join(WORKSPACE, d)
              if (!statSync(dir).isDirectory() || d.startsWith('.')) continue
              plugins.push({ name: d, active: loaded.has(d), hasIndex: existsSync(join(dir, 'index.ts')) || existsSync(join(dir, 'lib', 'index.js')), files: treeOf(d) })
            } catch (err) {}
          }
          return send(200, { ok: true, plugins })
        }
        if (part === '/plugins/file') {
          const plugin = url.searchParams.get('plugin'); const file = url.searchParams.get('file')
          return send(200, { ok: true, content: readFileSafe(plugin ?? '', file ?? '') })
        }
        if (part === '/plugins/tree') {
          return send(200, { ok: true, files: treeOf(url.searchParams.get('plugin') ?? '') })
        }
        if (part === '/library') return send(200, { ok: true, library: listLibrary() })
        if (part === '/versions') {
          const plugin = url.searchParams.get('plugin')
          if (!plugin) return send(200, { ok: true, versions: {} })
          return send(200, { ok: true, versions: { [plugin]: versionsOf(plugin) } })
        }
        if (part === '/graph') return send(200, { ok: true, svg: depGraphSvg(libraryList()) })
        if (part === '/workflows') {
          if (!existsSync(WORKFLOWS)) return send(200, { ok: true, files: [] })
          return send(200, { ok: true, files: readdirSync(WORKFLOWS).filter((f) => /\.(ya?ml)$/.test(f)).sort() })
        }
        // 我的资料库（只读）：列表 + 单文件预览，白名单扩展名 + 路径穿越防护
        if (part === '/vault/list') return send(200, { ok: true, dir: VAULT_DIR, entries: vaultList() })
        if (part === '/vault/file') return send(200, vaultRead(url.searchParams.get('name') ?? ''))
        if (part === '/vault/flow') return send(200, vaultFlow())

        if (part === '/skills') return send(200, { ok: true, skills: scanSkillLibrary() })
        if (part === '/skills/events') return send(200, { ok: true, events: events.slice() })
        if (part === '/suggestions') return send(200, { ok: true, suggestions: analyzeSuggestions() })
  if (part === '/market') return send(200, { ok: true, market: marketList() })
  if (part === '/market/plan') {
    const name = url.searchParams.get('name') ?? ''
    if (url.searchParams.get('source') === 'remote') return send(200, await marketRemotePlan(ctx, name, url.searchParams.get('url') ?? undefined))
    return send(200, marketInstallPlan(name))
  }
  // /market/remote 与 /market/remote/status 必须先于 /market/ 兜底分支，否则被当作
  // 「按名字查本地市场条目」吞掉，返回 404「市场中无此插件」。
  if (part.startsWith('/market/') && !part.startsWith('/market/remote')) { const m = marketList().find((it     ) => it.name === part.slice('/market/'.length)); if (!m) return send(404, { ok: false, error: '市场中无此插件' }); return send(200, { ok: true, manifest: m }) }
        if (part.startsWith('/skills/')) {
          const skillName = decodeURIComponent(part.slice('/skills/'.length))
          const skillPath = join(SKILLS_DIR, skillName, 'SKILL.md')
          if (!existsSync(skillPath)) return send(404, { ok: false, error: { code: 'E_404', message: '技能不存在: ' + skillName } })
          return send(200, { ok: true, name: skillName, preview: readFileSync(skillPath, 'utf8').slice(0, 4000) })
        }

  if (part === '/market/remote') return send(200, await fetchMarketIndex(ctx, url.searchParams.get('url') ?? undefined))
  if (part === '/market/remote/status') {
    const r = await fetchMarketIndex(ctx, url.searchParams.get('url') ?? undefined)
    return send(200, { ok: r.ok, source: r.source, entries: r.entries.length, error: r.error, status: r.ok ? 'ok' : (/超时/.test(r.error ?? '') ? 'timeout' : /HTTP 502|拉取失败/.test(r.error ?? '') ? 'error' : 'unconfigured') })
  }
  if (part === '/compose/runtime') return send(200, await composeRuntime(ctx, (url.searchParams.get('roots') ?? '').split(',').filter(Boolean)))
        if (part === '/heal/log') return send(200, { ok: true, entries: getHealLog() })
        if (part === '/market/plan') return send(200, marketInstallPlan(url.searchParams.get('name') ?? ''))
        return send(404, { ok: false, error: { code: 'E_404', message: 'no such get route: ' + part } })
      }
      if (method === 'POST') {
        const body      = safeJsonParse(await readBody(req))
        if (part === '/vault/flow/task') return send(200, vaultFlowToggle(body))
        if (part === '/plugins/create') return send(200, createPlugin(body?.name, body?.template, body?.skills))
        if (part === '/plugins/delete') {
          const plugin = body?.name
          const { pdir } = lockPluginRel(plugin, null)
          if (loaded.has(plugin)) await unloadPlugin(ctx, plugin)
          rmSync(pdir, { recursive: true, force: true })
          lifecycle(plugin, '已删除插件目录')
          return send(200, { ok: true })
        }
        if (part === '/plugins/file') { const r = writeFileSafe(body?.plugin, body?.file, body?.content); return send(200, r) }
        if (part === '/plugins/run') { const r = await runCommand(body?.plugin, body?.cmd, body?.args ?? []); return send(200, r) }
        if (part === '/plugins/reload') { const r = await hotReload(ctx, body?.plugin); return send(200, r) }
        if (part === '/plugins/unload') { const r = await unloadPlugin(ctx, body?.plugin); return send(200, { ok: r }) }
        if (part === '/plugins/snapshot') { const r = snapshot(body?.plugin); return send(200, { ok: !!r, path: r }) }
        if (part === '/library/install') { const r = await installLibrary(ctx, body?.name); return send(200, r) }
        if (part === '/library/uninstall') { const r = await uninstallLibrary(ctx, body?.name); return send(200, r) }
        if (part === '/rollback') { const r = await rollbackTo(ctx, body?.plugin, body?.stamp); return send(200, r) }
        if (part === '/workflow') { const r = await workflowExec(ctx, body?.file); return send(200, r) }

        if (part === '/skills/events') return send(200, recordEvent(body?.type ?? 'manual', body?.payload ?? {}))
        if (part === '/skills/events/clear') return send(200, clearEvents())
        if (part === '/skills/clear') return send(200, clearSkills())
        if (part === '/skills/generate') return send(200, await generateSkillDoc(body ?? {}))
        if (part === '/skills/provider') return send(200, { ok: true, provider: skillSummaryProviderName(), mock: skillSummaryProviderName() === 'mock' })
        if (part === '/suggestions') return send(200, analyzeSuggestions())
        if (part === '/suggestions/adopt') return send(200, adoptSuggestion(body?.id ?? ''))
        if (part === '/suggestions/ignore') return send(200, ignoreSuggestion(body?.id ?? ''))
          if (part === '/market/install') { const r = await installMarket(ctx, body?.name ?? '', body?.remoteUrl ? String(body.remoteUrl) : undefined); return send(200, r) }
  if (part === '/compose/plan') { const r = composePlan((body?.roots ?? []).map(String)); return send(200, r) }
  if (part === '/skills/finalize') { const r = await finalizeSkillSession(body ?? {}); return send(200, r) }
  if (part === '/market/remote/install') return send(200, await installFromMarket(ctx, body?.name, body?.url))
  if (part === '/compose/runtime') return send(200, await composeRuntime(ctx, body?.roots ?? []))
  if (part === 'skills/finalize-v2') return send(200, await finalizeSkillSessionV2(body ?? {}))
        if (part === '/market/plan') {
    const name = String(body?.name ?? '')
    if (body?.source === 'remote') return send(200, await marketRemotePlan(ctx, name, body?.url ? String(body.url) : undefined))
    return send(200, marketInstallPlan(name))
  }
        if (part === '/skills/merge-v3') return send(200, mergeSkillDocV3(body?.name ?? '', body?.description ?? '', body?.tags ?? [], body?.events ?? []))
        if (part === '/heal/record') return send(200, recordHealEvent(body?.plugin ?? '', body?.attempt ?? 0, body?.ok ?? false, body?.detail ?? ''))
        if (part === '/sidechat/fork') {
          try {
            const srcId = body?.sessionId ?? ''
            if (!srcId) return send(502, { ok: false, error: { code: 'E_NO_SIDCHAT', message: '缺少 sessionId' } })
            // 官方 sidechat 插件服务（better-sidebar 期待 ctx.get('sidechat')）
            const sidechat = ctx.get('sidechat')
            if (sidechat?.fork) {
              const r = await sidechat.fork({ sessionId: srcId })
              const id = r?.sessionId ?? r?.id ?? r
              return send(200, { ok: true, id: String(id), title: '侧边对话' })
            }
            // 会话 fork 正路：sessionController.fork（origin:'side' 记录 parentSession）
            const controller = ctx.get('sessionController')
            if (controller?.fork) {
              const r = await controller.fork({ sessionId: srcId, origin: 'side' })
              const id = r?.sessionId ?? r?.id ?? (typeof r === 'string' ? r : undefined)
              if (!id) throw new Error('fork 未返回会话标识')
              return send(200, { ok: true, id: String(id), title: '侧边对话' })
            }
            return send(502, { ok: false, error: { code: 'E_NO_SIDCHAT', message: 'sidechat 服务不可用（sidechat / sessionController.fork 均不可达）' } })
          } catch (err) {
            return send(502, { ok: false, error: { code: 'E_SIDCHAT_FORK', message: String(err?.message ?? err) } })
          }
        }
    return send(404, { ok: false, error: { code: 'E_404', message: 'no such post route: ' + part } })
  }
  return send(405, { ok: false, error: { code: 'E_405', message: 'method not allowed' } })
} catch (err) { return fail(err) }
  }
  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix', path: API_PREFIX, handler: dispatch,
  }), 'plugin-dev-workbench: api')
  ctx.effect(() => {
    const dispatchEvent = (name        , payload                         ) => emitEvent(name, name, payload)
    const stop = registerEventEmitter('workbench', ['compose:start'], (evt, payload) => dispatchEvent(evt, payload))
    return () => stop()
  }, 'plugin-dev-workbench: event-dispatcher')
  ctx.effect(() => {
    const trigger = createArchiveTrigger({ statusFile: ARCHIVE_STATUS, alertsFile: ALERTS_FILE, toastScript: TOAST_SCRIPT })
    let off     
    try {
      if (typeof ctx.on === 'function') off = ctx.on('session/event', (session     , event     ) => trigger.onEvent(session, event))
    } catch (err) { lifecycle('archive-trigger', 'listen failed: ' + String(err?.message ?? err)) }
    trigger.runNow('host-start')
    return () => { try { if (typeof off === 'function') off() } catch {} ; trigger.dispose() }
  }, 'plugin-dev-workbench: session-archive-trigger')
  ctx.effect(() => {
    // P33：年度刷新由独立调度器（自有 setInterval）负责，与 turn/end 归档链解耦
    const refreshScheduler = createRefreshScheduler({ statusFile: REFRESH_STATUS })
    refreshScheduler.start()
    lifecycle('refresh-scheduler', 'started checkMs=' + refreshScheduler.checkMs + ' intervalMs=' + refreshScheduler.intervalMs)
    return () => { try { refreshScheduler.dispose() } catch {} }
  }, 'plugin-dev-workbench: annual-refresh-scheduler')
  ctx.effect(() => () => {
    for (const [p, rec] of [...loaded.entries()]) {
      try { rec.consoleOff?.() } catch {}
      void disposeFiber(rec.fiber)
      unregisterPluginEventsFull(p)
      unregisterEventEmitter(p)
      for (const dispose of rec.disposers ?? []) { try { dispose() } catch {} }
      loaded.delete(p)
    }
  }, 'plugin-dev-workbench: shutdown')
  installRealSubagentProvider(ctx)
  lifecycle('workbench', 'host 就绪: ' + API_PREFIX)
}
async function readBody(req     )                  {
  return new Promise((resolveP, rejectP) => {
    const chunks           = []
    req.on('data', (c        ) => chunks.push(c))
    req.on('end', () => resolveP(Buffer.concat(chunks).toString('utf8')))
    req.on('error', rejectP)
  })
}
function safeJsonParse(raw        )          { try { return JSON.parse(raw || '{}') } catch { return {} } }

/* ---------- 轻量类型（构建脚本擦除，仅 IDE 提示） ---------- */
                                                                                 
                                                                                                              
/* ================= P2：技能沉淀 / 技能库 / 自进化建议（host 侧，解锁后接真实子 Agent provider） ================= */

const SKILLS_DIR = resolve(dataRoot(), '.skills')
const HEAL_LOG = join(SKILLS_DIR, '_events', 'heal-log.jsonl')
const EVENTS_DIR = join(SKILLS_DIR, '_events')
const SKILL_EVENT_CAP = 500
const events                                                                        = []
/* P4: 远程市场 + compose 运行时编排 + 落盘增强 */
function nowIso()         { return new Date().toISOString() }
/* 远程索引 URL 解析顺序：显式参数 > 插件自身 config > profile 清单 dsh.marketIndexUrl > 环境变量 > 空。
   注意：不能用 ctx.config —— cordis 中不存在名为 config 的 service，未 declare/provide 时读取会抛
   cannot get property config without inject，导致 /market/remote 500。 */
let PLUGIN_CONFIG                          = {}
function profileMarketIndexUrl(ctx     )         {
  try {
    const pc = ctx?.get?.('profileContext')
    const dir = pc?.dir
    if (!dir) return ''
    const raw = readFileSync(join(dir, 'package.json'), 'utf8')
    const u = JSON.parse(raw)?.dsh?.marketIndexUrl
    return typeof u === 'string' ? u.trim() : ''
  } catch { return '' }
}
function resolveMarketIndexUrl(ctx     , explicit         )         {
  const fromExplicit = String(explicit ?? '').trim()
  if (fromExplicit) return fromExplicit
  const fromConfig = String((PLUGIN_CONFIG       )?.marketIndexUrl ?? '').trim()
  if (fromConfig) return fromConfig
  const fromProfile = profileMarketIndexUrl(ctx)
  if (fromProfile) return fromProfile
  return String(process.env?.PDW_MARKET_INDEX_URL ?? '').trim()
}
const MARKET_TIMEOUT_MS = 10000
const MARKET_MAX_BYTES = 1048576

function sha256(data        )         {
  return createHash('sha256').update(data, 'utf8').digest('hex')
}

async function fetchWithLimit(url        , timeoutMs        , maxBytes        )                  {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { 'accept': 'application/json' } })
    if (!res.ok) { const e      = new Error('远程索引 HTTP ' + res.status); e.status = 502; throw e }
    const len = Number(res.headers.get('content-length') ?? 0)
    if (len > maxBytes) { const e      = new Error('远程索引过大: ' + len + ' bytes'); e.status = 502; throw e }
    const buf = await res.arrayBuffer()
    if (buf.byteLength > maxBytes) { const e      = new Error('远程索引超过大小上限'); e.status = 502; throw e }
    return new TextDecoder().decode(buf)
  } catch (err     ) {
    if (err.name === 'AbortError') { const e      = new Error('远程索引超时'); e.status = 504; throw e }
    if (!err.status) { const e      = new Error('远程索引拉取失败: ' + String(err?.message ?? err)); e.status = 502; throw e }
    throw err
  } finally { clearTimeout(timer) }
}

                                                                                                                                                                                                                                      

async function fetchMarketIndex(ctx     , url         )                                                                                   {
  const u = resolveMarketIndexUrl(ctx, url)
  if (!u) return { ok: false, entries: [], source: 'none', error: '未配置 marketIndexUrl' }
  try {
    const raw = await fetchWithLimit(u, MARKET_TIMEOUT_MS, MARKET_MAX_BYTES)
    let parsed     
    try { parsed = JSON.parse(raw) } catch { const e      = new Error('远程索引 JSON 解析失败'); e.status = 502; throw e }
    const entries = Array.isArray(parsed) ? parsed : (parsed?.entries ?? parsed?.plugins ?? [])
    if (!Array.isArray(entries)) return { ok: false, entries: [], source: 'remote', error: '索引格式非数组' }
    return { ok: true, entries, source: 'remote' }
  } catch (err     ) {
    return { ok: false, entries: [], source: 'remote', error: String(err?.message ?? err) }
  }
}

/* 远程索引附属文件路径净化：只允许相对 POSIX 路径，禁止 .. / 绝对路径 / 盘符 */
function safeRelPath(p        )                {
  const raw = String(p ?? '').replace(/\\/g, '/').trim()
  if (!raw) return null
  if (raw.startsWith('/') || /^[a-zA-Z]:/.test(raw)) return null
  const parts = raw.split('/').filter((x) => x && x !== '.')
  if (!parts.length) return null
  if (parts.some((x) => x === '..')) return null
  return parts.join('/')
}

async function installFromMarket(ctx     , name        , indexUrl         )                                                                                                                                                                                                                        {
  if (!NAME_RE.test(String(name ?? ''))) { const e      = new Error('非法插件名'); e.status = 400; throw e }
  const plan = await marketRemotePlan(ctx, name, indexUrl)
  if (!plan.ok) { const e      = new Error(plan.error ?? '远程索引不可用'); e.status = plan.status === 'timeout' ? 504 : plan.status === 'not-found' ? 404 : 502; throw e }
  const base = resolveMarketIndexUrl(ctx, indexUrl)
  const entryUrl = new URL(plan.entry, base || 'https://invalid.local/').href
  let code = ''
  try { code = await fetchWithLimit(entryUrl, MARKET_TIMEOUT_MS, MARKET_MAX_BYTES) } catch (err     ) { const e      = new Error('entry 下载/校验失败: ' + String(err?.message ?? err)); e.status = err?.status ?? 502; throw e }
  const actual = sha256(code)
  if (actual !== plan.checksum) { const e      = new Error('checksum 不匹配: 期望 ' + plan.checksum.slice(0, 12) + '… 实际 ' + actual.slice(0, 12) + '…'); e.status = 412; throw e }
  const localDir = join(MARKET_DIR, name)
  rmSync(localDir, { recursive: true, force: true })
  mkdirSync(localDir, { recursive: true })
  /* 落盘口径（v0.10.0-p24）：
   *  - entry 指向 .json  → 该文件即 package.json 原文（保持旧语义），另写一个 export-only index.ts 兜底
   *  - entry 指向 .ts    → 该文件即插件源码 index.ts，并合成 package.json（name/version/main/type）
   *  - entry 指向 .js    → 该文件即插件源码 index.js，并合成 package.json
   *  - entry.files[]     → 附属文件逐个下载并校验 sha256，写入插件目录（支持多文件包）
   * checksum 语义不变 = entry 原文 sha256；清单里用 entryFile 记录被校验的文件名，供安装阶段二次校验。*/
  try {
    const entryName = String(plan.entry ?? '').replace(/^.*\//, '') || 'index.ts'
    const dot = entryName.lastIndexOf('.')
    const ext = dot > 0 ? entryName.slice(dot).toLowerCase() : '.ts'
    let entryFile = ''
    if (ext === '.json') {
      entryFile = 'package.json'
      writeFileSync(join(localDir, entryFile), code, 'utf8')
      writeFileSync(join(localDir, 'index.ts'), 'export const name = "' + name + '"\nexport function apply() {}\n', 'utf8')
    } else if (ext === '.ts' || ext === '.mts' || ext === '.cts') {
      entryFile = 'index.ts'
      writeFileSync(join(localDir, entryFile), code, 'utf8')
      writeFileSync(join(localDir, 'package.json'), JSON.stringify({ name, version: plan.version || '0.0.0', main: 'index.ts', type: 'module', dependencies: {} }, null, 2), 'utf8')
    } else {
      entryFile = 'index.js'
      writeFileSync(join(localDir, entryFile), code, 'utf8')
      writeFileSync(join(localDir, 'package.json'), JSON.stringify({ name, version: plan.version || '0.0.0', main: 'index.js', type: 'module', dependencies: {} }, null, 2), 'utf8')
    }
    for (const f of (plan.files ?? [])) {
      const rel = safeRelPath(String(f?.path ?? ''))
      if (!rel) { const e      = new Error('非法附属文件路径: ' + String(f?.path ?? '')); e.status = 400; throw e }
      const fu = new URL(rel, base || 'https://invalid.local/').href
      let fc = ''
      try { fc = await fetchWithLimit(fu, MARKET_TIMEOUT_MS, MARKET_MAX_BYTES) } catch (err     ) { const e      = new Error('附属文件下载失败: ' + rel + ' — ' + String(err?.message ?? err)); e.status = err?.status ?? 502; throw e }
      if (f.checksum && sha256(fc) !== String(f.checksum).toLowerCase()) { const e      = new Error('附属文件 checksum 不匹配: ' + rel); e.status = 412; throw e }
      /* 索引里的路径以索引目录为基准（如 <plugin>/README.md）；落盘时去掉插件名前缀，写到插件目录内 */
      const prefix = name + '/'
      const relLocal = rel.startsWith(prefix) ? rel.slice(prefix.length) : rel
      if (!relLocal) { const e      = new Error('非法附属文件路径: ' + rel); e.status = 400; throw e }
      const dest = join(localDir, relLocal)
      mkdirSync(dirname(dest), { recursive: true })
      writeFileSync(dest, fc, 'utf8')
    }
    writeFileSync(join(localDir, 'market.json'), JSON.stringify({ name, version: plan.version, dependencies: Object.fromEntries((plan.deps ?? []).map((d        ) => [d, '*'])), entry: plan.entry, checksum: actual, entryFile, compose: undefined }, null, 2), 'utf8')
  } catch (err) {
    rmSync(localDir, { recursive: true, force: true })
    throw err
  }
  const r = await installMarket(ctx, name)
  return { ...r, checksumVerified: true, compose: undefined }
}
/* compose 运行时编排：加载期按拓扑 + compose 顺序执行 */
const composeListeners                                            = {}
function emitEvent(plugin        , evt        , payload                          = {})       {
  const declared = eventDeclarations.get(plugin)
  const registered = eventEmitters.get(plugin) ?? []
  if (declared && ![...registered, ...eventList(declared.emit)].includes(evt)) {
    const message = '事件未声明: ' + plugin + ' -> ' + evt
    lifecycle('eventbus', message)
    throw new Error(message)
  }
  const cycle = findEventCycle(eventGraph())
  if (cycle.length) {
    const message = '循环事件依赖: ' + cycle.join(' -> ')
    lifecycle('eventbus', message)
    throw new Error(message)
  }
  lifecycle('compose', 'emit: ' + plugin + ' -> ' + evt + ' ' + JSON.stringify(payload))
  for (const [name, fns] of Object.entries(composeListeners)) {
    // key = plugin:evt（全名比较自环过滤，保留既有 dispose 语义）；只投递给订阅了同一事件的监听者
    if (name === plugin) continue
    if (!name.endsWith(':' + evt)) continue
    for (const fn of fns) { try { fn({ from: plugin, evt, payload }) } catch {} }
  }
}
function onEvent(plugin        , evt        , fn                  )             {
  const key = plugin + ':' + evt
  if (!composeListeners[key]) composeListeners[key] = []
  composeListeners[key].push(fn)
  return () => { const arr = composeListeners[key]; if (arr) { const i = arr.indexOf(fn); if (i >= 0) arr.splice(i, 1) } }
}

function unregisterPluginEvents(plugin        )       {
  const keys = Object.keys(composeListeners).filter((k) => k.startsWith(plugin + ':'))
  for (const k of keys) delete composeListeners[k]
  lifecycle('compose', 'unregister events for ' + plugin + ' (' + keys.length + ' listeners)')
}
async function composeRuntime(ctx     , roots          )                                                                                                                               {
  const plan = composePlan(roots)
  // composePlan 契约为 { order, cycle, missing }（无 ok 字段）；按 cycle/missing 判失败，避免恒走失败分支。
  if (plan.cycle.length || plan.missing.length) return { ok: false, order: [], steps: [], error: plan.cycle.length ? '循环: ' + plan.cycle.join(' -> ') : '缺失: ' + plan.missing.join(', ') }
  const steps                                                             = []
  for (const name of plan.order) {
    steps.push({ plugin: name, status: 'running' })
    try {
      const pdir = lock(name, null)
      const entry = existsSync(join(pdir, 'index.ts')) ? 'index.ts' : (existsSync(join(pdir, 'lib', 'index.js')) ? 'lib/index.js' : null)
      if (!entry) { steps[steps.length - 1].status = 'failed'; steps[steps.length - 1].detail = '无入口文件'; return { ok: false, order: plan.order, steps } }
      const stepCompose = (composeOf(name)         ).find((s     ) => s?.action === name) ?? (composeOf(name)         )[0]
      const emitsOn = eventList(stepCompose?.on)
      if (emitsOn.length) declareEventIO(name, { emit: emitsOn })
      const triggers = emitsOn.length ? emitsOn : ['compose:start']
      for (const evt of triggers) emitEvent(name, evt, { ts: nowIso(), action: stepCompose?.action ?? name })
      steps[steps.length - 1].status = 'ok'
    } catch (err     ) {
      steps[steps.length - 1].status = 'failed'
      steps[steps.length - 1].detail = String(err?.message ?? err)
      return { ok: false, order: plan.order, steps }
    }
  }
  return { ok: true, order: plan.order, steps }
}

/* 落盘增强：按标签聚合 + 跨会话去重 + frontmatter 版本/依赖字段 */
function parseSkillFrontmatter(raw        )                         {
  const m = raw.match(/^---\n([\s\S]*?)\n---/)
  if (!m) return {}
  const out                         = {}
  for (const line of m[1].split('\n')) {
    const kv = line.match(/^(\w+):\s*(.*)$/)
    if (kv) out[kv[1]] = kv[2].replace(/^["']|["']$/g, '')
  }
  return out
}

function skillDeps(name        )           {
  const skillPath = join(SKILLS_DIR, name, 'SKILL.md')
  if (!existsSync(skillPath)) return []
  const raw = readFileSync(skillPath, 'utf8')
  const fm = parseSkillFrontmatter(raw)
  return (fm.deps ?? '').split(',').map((s) => s.trim()).filter(Boolean)
}

function aggregateByTags(events                                                                       )                         {
  const tags                         = {}
  for (const ev of events) {
    const t = String(ev.payload?.tags ?? ev.payload?.tag ?? 'general')
    tags[t] = (tags[t] ?? 0) + 1
  }
  return tags
}

function detectConflicts(events                                                                       )                                                         {
  const seen = new Map                ()
  const conflicts                                                         = []
  for (const e of events) {
    const key = e.ts + '|' + e.type + '|' + JSON.stringify(e.payload).slice(0, 200)
    const count = (seen.get(key) ?? 0) + 1
    seen.set(key, count)
    if (count > 1) conflicts.push({ ts: e.ts, type: e.type, conflict: true })
  }
  return conflicts
}
function mergeSkillDocV2(name        , events                                                                       , summary        )                                                                                        {
  const conflicts = detectConflicts(events)
  const deduped = dedupeEvents(events)
  const tags = aggregateByTags(deduped)
  const deps = skillDeps(name)
  const existingPath = join(SKILLS_DIR, name, 'SKILL.md')
  const existing = existsSync(existingPath) ? readFileSync(existingPath, 'utf8') : ''
  const fm = parseSkillFrontmatter(existing)
  const prevCount = existing ? (existing.match(/^- \[/gm) ?? []).length : 0
  if (existing && prevCount > 0) {
    const tsList = deduped.map((e) => '- [' + e.ts + '] ' + e.type + ': ' + JSON.stringify(e.payload).slice(0, 120)).join('\n')
    const section = '## 事件时间线\n\n' + tsList + '\n'
    const updated = 'updated: ' + nowIso() + '\n'
    let body = existing
    const mUpdate = body.match(/^(updated: .*\n)/m)
    if (mUpdate) body = body.replace(mUpdate[0], updated)
    else body = body.replace(/^(---\n)/, '$1' + updated)
    const mTimeline = body.match(/## 事件时间线[\s\S]*?(?=\n## |$)/)
    if (mTimeline) body = body.replace(mTimeline[0], section)
    else body = body + '\n' + section
    if (deps.length && !body.includes('deps:')) body = body.replace(/^(---\n)/, '$1deps: ' + deps.join(', ') + '\n')
    if (conflicts.length) body += '\n> ⚠ 冲突事件 ' + conflicts.length + ' 条（同时间戳+类型+内容重复，已去重保留首条）\n'
    writeFileSync(existingPath, body, 'utf8')
    return { ok: true, path: existingPath, merged: true, tags, conflicts: conflicts.length }
  }
  const tsList = deduped.map((e) => '- [' + e.ts + '] ' + e.type + ': ' + JSON.stringify(e.payload).slice(0, 120)).join('\n')
  const tagsStr = Object.entries(tags).map(([k, v]) => '- ' + k + ': ' + v).join('\n')
  const fmStr = '---\nname: ' + name + '\ndescription: ' + (summary || '经验沉淀').replace(/\n/g, ' ') + '\ntags: []\n' + (deps.length ? 'deps: ' + deps.join(', ') + '\n' : '') + 'created: ' + nowIso() + '\nupdated: ' + nowIso() + '\n---\n'
  const body = fmStr + '\n# ' + name + '\n\n## 问题\n\n' + (summary || '（无摘要）') + '\n\n## 方案\n\n（待补充）\n\n## 代码片段\n\n（待补充）\n\n## 适用场景\n\n（待补充）\n\n## 标签聚合\n\n' + tagsStr + '\n\n## 事件时间线\n\n' + tsList + '\n'
  const dir = join(SKILLS_DIR, name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(existingPath, body, 'utf8')
  return { ok: true, path: existingPath, merged: false, tags, conflicts: conflicts.length }
}

async function finalizeSkillSessionV2(opts                                                         )                                                                                                          {
  const evs = (typeof events !== 'undefined' ? events : []).slice(-50)
  let summary = ''
  try { summary = await summaryProvider(evs) } catch (err) { summary = '[provider 异常] ' + String(err) }
  const r = await mergeSkillDocV2(opts.name, evs, summary)
  lifecycle('skills', '会话经验落盘 V2（显式触发）: ' + opts.name + (r.merged ? '（合并）' : '（新建）') + ' tags=' + JSON.stringify(r.tags))
  recordEvent('skill_finalized', { skill: opts.name, merged: !!r.merged, tags: opts.tags })
  return { ...r, provider: skillSummaryProviderName() }
}

const suggestions = new Map                                                                                                             ()
let summaryProviderName = 'mock'
let summaryProvider                                                                                                          = mockSummaryProvider

/* 事件收集器：内存环形队列 + JSONL 落盘（best-effort，失败不影响主流程）
 * 保留策略：文件超过 EVENT_FILE_MAX_BYTES 时轮转——读回全量行、只保留最近
 * EVENT_KEEP_LINES 条重写（截断而非删除文件，避免磁盘膨胀；内存队列同步截断）。 */
const EVENT_FILE = join(EVENTS_DIR, 'events.jsonl')
const EVENT_FILE_MAX_BYTES = 1048576
const EVENT_KEEP_LINES = 300
function rotateEventsFile()       {
  try {
    const raw = readFileSync(EVENT_FILE, 'utf8')
    const all = raw.split('\n').filter(Boolean)
    if (all.length <= EVENT_KEEP_LINES) return
    const kept = all.slice(-EVENT_KEEP_LINES)
    writeFileSync(EVENT_FILE, kept.join('\n') + '\n', 'utf8')
    events.length = 0
    for (const line of kept) { try { events.push(JSON.parse(line)) } catch {} }
    lifecycle('skills', '事件文件轮转：保留最近 ' + kept.length + ' 条')
  } catch (err) { lifecycle('skills', '事件轮转失败: ' + String(err)) }
}
function recordEvent(type        , payload                          = {})                                  {
  const event = { ts: new Date().toISOString(), type, payload }
  events.push(event)
  if (events.length > SKILL_EVENT_CAP) events.shift()
  try {
    mkdirSync(EVENTS_DIR, { recursive: true })
    appendFileSync(EVENT_FILE, JSON.stringify(event) + '\n', 'utf8')
    if (statSync(EVENT_FILE).size > EVENT_FILE_MAX_BYTES) rotateEventsFile()
  } catch (err) { lifecycle('skills', '事件落盘失败: ' + String(err)) }
  lifecycle('skills', '事件[' + type + ']: ' + JSON.stringify(payload).slice(0, 120))
  return { ok: true, event }
}
/* 显式清空事件（API 调用，不自动触发） */
function clearEvents()                                   {
  const removed = events.length
  events.length = 0
  try { writeFileSync(EVENT_FILE, '', 'utf8') } catch (err) { lifecycle('skills', '清空事件失败: ' + String(err)) }
  lifecycle('skills', '事件已清空（' + removed + ' 条）')
  return { ok: true, removed }
}
/* 显式清空技能库（API 调用，不自动触发；保留 _events 目录） */
function clearSkills()                                   {
  let removed = 0
  try {
    for (const ent of readdirSync(SKILLS_DIR, { withFileTypes: true })) {
      if (!ent.isDirectory() || ent.name.startsWith('.') || ent.name === '_events') continue
      rmSync(join(SKILLS_DIR, ent.name), { recursive: true, force: true })
      removed++
    }
  } catch (err) { lifecycle('skills', '清空技能失败: ' + String(err)) }
  lifecycle('skills', '技能库已清空（' + removed + ' 个）')
  return { ok: true, removed }
}

/* mock provider：明确标注 mock，绝不伪造真实模型摘要 */
async function mockSummaryProvider(ev                                                                       )                  {
  const counts                         = {}
  for (const e of ev) counts[e.type] = (counts[e.type] ?? 0) + 1
  return '[mock-provider] 事件统计: ' + JSON.stringify(counts) + '\n[mock-provider] 解锁后由独立子 Agent/子会话替换本 provider，真实生成技能摘要。'
}

/* provider 注入接口：解锁后 host 侧 setSkillSummaryProvider(realFn) 接通真实摘要 */
function setSkillSummaryProvider(fn                                                                                                         )       {
  summaryProvider = fn
  summaryProviderName = fn === mockSummaryProvider ? 'mock' : 'injected'
}
function skillSummaryProviderName()         { return summaryProviderName }

/* 真实子 Agent 摘要 provider：宿主 agents/subagents 可用时自动接管，否则保留 mock。
 * 使用 spawn provider + outputSchema 结构化输出，根治子 Agent 推理过程泄漏到摘要。 */
function installRealSubagentProvider(ctx     )       {
  try {
    const agents = ctx.get('agents')
    const subs = ctx.get('subagents')
    if (!agents?.currentInitiator || !subs?.startActivation) return
    const schema      = { type: 'object', properties: { summary: { type: 'string' } }, required: ['summary'] }
    const realProvider = async (ev                                                                       ) => {
      if (!Array.isArray(ev) || ev.length === 0) return '[real-subagent] 无开发事件，摘要为空。'
      const parent = agents.currentInitiator()
      if (!parent) return '[real-subagent] 无可用父 Agent，摘要跳过。'
      const task = '你是技能文档摘要器。只根据给定插件开发事件输出一段中文摘要，不超过120字，包含关键动作与结果；禁止复述任务、禁止分析过程、禁止前后缀。事件：' + JSON.stringify(ev.slice(-50))
      const a = await subs.startActivation({ provider: 'spawn', parent, label: 'skill-summary-real', delivery: 'caller', signal: AbortSignal.timeout(180000), outputSchema: schema, prompt: [{ type: 'text', text: task }] })
      const r = await a.result
      const structured = r.structured && typeof (r.structured       ).summary === 'string' ? String((r.structured       ).summary).trim() : ''
      const text = structured || ((r.output || []).map((b     ) => typeof b === 'string' ? b : (b.text || '')).filter(Boolean).join('\n').trim())
      return '[real-subagent] ' + (text || r.diagnostic || '(empty)')
    }
    setSkillSummaryProvider(realProvider)
    lifecycle('workbench', '真实子 Agent 摘要 provider 已接管（spawn + outputSchema）')
  } catch (err) {
    lifecycle('workbench', '真实子 Agent 摘要 provider 不可用，保留 mock: ' + String(err))
  }
}


/* SKILL.md 生成器：模板渲染 + 落盘（生成器本身不调用模型） */
async function generateSkillDoc(input                                                                                                                                         )                                                          {
  const name = String(input?.name ?? '').trim()
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(name)) return { ok: false, error: '技能名非法（字母数字开头，可含 - _）' }
  const description = String(input?.description ?? '').trim() || '（待补充描述）'
  const tags = Array.isArray(input?.tags) ? input.tags.map((t) => String(t).trim()).filter(Boolean) : []
  const ev = Array.isArray(input?.events) ? input.events : events.slice(-50)
  let summary = ''
  try { summary = await summaryProvider(ev) } catch (err) { summary = '[provider 异常] ' + String(err) }
  const fm = [
    '---',
    'name: ' + name,
    'description: ' + description.replace(/\\n/g, ' '),
    'tags: [' + tags.map((t) => '"' + t + '"').join(', ') + ']',
    'created: ' + new Date().toISOString(),
    '---'
  ].join('\n')
  const body = [
    '# ' + name,
    '',
    description,
    '',
    '## 问题',
    ev.length ? '从 ' + ev.length + ' 条开发事件中提炼：' + ev.slice(-5).map((e) => '-' + ' ' + e.type + ' @' + e.ts).join('\n') : '（无事件输入）',
    '',
    '## 方案',
    String(summary).split('\n').join('\n') || '（空摘要）',
    '',
    '## 代码片段',
    '```ts',
    '// 占位：真实片段由 provider 摘要附带',
    '```',
    '',
    '## 适用场景',
    '- 同类插件开发重复踩坑时参考',
    '- 模板生成 / 热加载 / 版本快照相关经验',
    '',
  ].join('\n')
  try {
    const dir2 = join(SKILLS_DIR, name)
    mkdirSync(dir2, { recursive: true })
    writeFileSync(join(dir2, 'SKILL.md'), fm + '\n' + body, 'utf8')
    recordEvent('skill_generated', { name, tags: tags.join(',') })
    return { ok: true, path: join(dir2, 'SKILL.md') }
  } catch (err) { return { ok: false, error: String(err) } }
}

/* 技能库读取：扫描 .skills/，解析 frontmatter，返回列表 + 正文预览 */
function parseFrontmatter(md        )                         {
  const out                         = {}
  const m = md.match(/^---\n([\s\S]*?)\n---/)
  if (!m) return out
  for (const line of m[1].split('\n')) {
    const kv = line.match(/^([a-zA-Z_]+):\s*(.*)$/)
    if (kv) out[kv[1]] = kv[2].trim()
  }
  return out
}
function scanSkillLibrary()                                                                                                               {
  const list                                                                                                               = []
  let names           = []
  try { names = readdirSync(SKILLS_DIR, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('.') && d.name !== '_events').map((d) => d.name) } catch {}
  for (const name of names) {
    try {
      const md = readFileSync(join(SKILLS_DIR, name, 'SKILL.md'), 'utf8')
      const fm = parseFrontmatter(md)
      const body = md.replace(/^---[\\s\\S]*?---\\n/, '')
      list.push({
        name: fm.name ?? name,
        description: fm.description ?? '',
        tags: (fm.tags ?? '').replace(/[\[\]"']/g, '').split(',').map((t) => t.trim()).filter(Boolean),
        created: fm.created ?? '',
        preview: body.split('\n').filter((l) => l.trim() && !l.startsWith('#')).slice(0, 3).join(' ').slice(0, 160),
        path: join(SKILLS_DIR, name, 'SKILL.md'),
      })
    } catch (err) {}
  }
  return list
}

/* 自进化建议：从失败事件与回滚记录产出建议对象（pending），显式调用才采纳/忽略 */
function analyzeSuggestions()                                                                                                             {
  const failed = events.filter((e) => /reload_failed|install_failed|delete_failed/.test(e.type))
  const rollbacks = events.filter((e) => e.type === 'rollback')
  const out                                                                                                             = []
  const byPlugin                         = {}
  for (const f of failed) { const p = String(f.payload?.plugin ?? '?'); byPlugin[p] = (byPlugin[p] ?? 0) + 1 }
  for (const [plugin, n] of Object.entries(byPlugin)) {
    if (n >= 2) {
      const id = 'sug-fail-' + plugin
      if (!suggestions.has(id)) suggestions.set(id, { id, type: 'failure-pattern', suggestion: '插件 ' + plugin + ' 连续 ' + n + ' 次失败，建议回滚到最近快照后检查 stripTs 转译兼容性', evidence: 'events: ' + n + ' 条失败', status: 'pending', created: new Date().toISOString() })
      out.push(suggestions.get(id)                                                                                                       )
    }
  }
  for (const r of rollbacks) {
    const id = 'sug-rollback-' + String(r.payload?.plugin ?? 'x') + '-' + r.ts
    if (!suggestions.has(id)) suggestions.set(id, { id, type: 'rollback-frequent', suggestion: '插件近期发生回滚，若同一问题重复出现，考虑更新模板默认实现', evidence: r.ts, status: 'pending', created: new Date().toISOString() })
      out.push(suggestions.get(id)                                                                                                       )
  }
  return out
}
/* 采纳：显式调用才产出快照；保守闭环不自动改模板/插件源码 */
function adoptSuggestion(id        )                                                     {
  const s = suggestions.get(id)
  if (!s) return { ok: false, error: '建议不存在: ' + id }
  if (s.status !== 'pending') return { ok: false, error: '建议已处理: ' + s.status }
  s.status = 'adopted'
  if (s.type === 'failure-pattern' || s.type === 'rollback-frequent') {
    try {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      const snapDir = join(VERSIONS_DIR, 'templates', 'minimal', stamp)
      mkdirSync(snapDir, { recursive: true })
      const body = [
        '# 采纳建议快照',
        '',
        '- id: ' + id,
        '- type: ' + s.type,
        '- created: ' + s.created,
        '- source: conservative-selfevolution',
        '',
        '## 建议',
        '',
        String(s.suggestion ?? ''),
        '',
        '## 证据',
        '',
        String(s.evidence ?? ''),
        '',
        '> 仅记录建议与来源；不修改模板或插件源码。',
      ].join('\n')
      writeFileSync(join(snapDir, 'adopted-suggestion.md'), body, 'utf8')
      recordEvent('suggestion_adopted', { id, snapshot: snapDir, sourceFilesTouched: [] })
      return { ok: true, snapshot: snapDir }
    } catch (err) { s.status = 'pending'; return { ok: false, error: String(err) } }
  }
  recordEvent('suggestion_adopted', { id, sourceFilesTouched: [] })
  return { ok: true }
}
function ignoreSuggestion(id        )                                  {
  const s = suggestions.get(id)
  if (!s) return { ok: false, error: '建议不存在: ' + id }
  if (s.status !== 'pending') return { ok: false, error: '建议已处理: ' + s.status }
  s.status = 'ignored'
  recordEvent('suggestion_ignored', { id })
  return { ok: true }
}

/* ---------- SKILL.md 生成器（模板渲染，不调用模型） ---------- */
                                                                                         

/* 默认 provider：纯模板渲染，从事件集合归纳常见问题（不调用任何模型）。
   真实子 Agent provider 注入后替换本实现；接口隔离，不插入主会话 Agent Loop。 */
const templateSummaryProvider                       = {
  name: 'template',
  summarize(events) {
    const failed = events.filter((e     ) => /failed/.test(String(e?.type)))
    const rollbacks = events.filter((e     ) => e?.type === 'rollback')
    const lines           = ['## 归纳（模板 provider，无模型调用）']
    if (failed.length) lines.push('- 失败事件 ' + failed.length + ' 条：' + failed.slice(0, 3).map((e     ) => e.type + (e.payload?.plugin ? ':' + e.payload.plugin : '')).join('、'))
    if (rollbacks.length) lines.push('- 回滚 ' + rollbacks.length + ' 次：' + rollbacks.slice(0, 3).map((e     ) => String(e.payload?.plugin ?? '?')).join('、'))
    if (!failed.length && !rollbacks.length) lines.push('- 本批事件无失败/回滚，模板无增量建议')
    return lines.join('\n')
  },
}

export function renderSkillMd(name        , events           , summary        , tags           = [])         {
  const created = new Date().toISOString()
  const body = summary.split('\n').map((l) => l.trim()).filter(Boolean).join('\n')
  return [
    '---',
    'name: ' + name,
    'description: 由工作台事件归纳的插件开发经验（' + events.length + ' 条事件）',
    'tags: [' + tags.join(', ') + ']',
    'created: ' + created,
    '---',
    '',
    '# ' + name,
    '',
    '> 本文件由插件开发工作台自动渲染；摘要来源：' + (templateSummaryProvider.name) + ' provider（模板归纳，非模型生成）。',
    '',
    '## 问题',
    '',
    '- 热加载/安装失败模式（见下方归纳）',
    '- 回滚频繁时优先检查 stripTs 转译兼容性',
    '',
    '## 方案',
    '',
    body,
    '',
    '## 代码片段',
    '',
    '// 模板占位：引用具体插件时替换为实际修复 diff',
    '',
    '## 适用场景',
    '',
    '- 同类插件重复出现失败/回滚时参考',
    '- 新建插件前检查技能库同名条目',
    '',
  ].join('\n')
}

export function generateSkillSummary(events           , provider                       = templateSummaryProvider)                                                      {
  const summary = provider.summarize(events)
  return { name: 'skill-from-events-' + new Date().toISOString().replace(/[:.]/g, '-').slice(0, 14), content: summary, provider: provider.name }
}

export function writeSkill(name        , events           , provider                       )                                                 {
  try {
    const summary = provider ? provider.summarize(events) : templateSummaryProvider.summarize(events)
    const tags = ['auto', 'events']
    const md = renderSkillMd(name, events, summary, tags)
    const dir = join(SKILLS_DIR, name)
    mkdirSync(dir, { recursive: true })
    const mdPath = join(dir, 'SKILL.md')
    writeFileSync(mdPath, md, 'utf8')
    recordEvent('skill_generated', { name, provider: provider?.name ?? 'template' })
    return { ok: true, path: mdPath }
  } catch (err) { return { ok: false, error: String(err) } }
}

// 测试与外部消费的纯函数导出（不参与运行时装配）
export { recordEvent, events, scanSkillLibrary, analyzeSuggestions, adoptSuggestion, ignoreSuggestion, createPlugin, templateSummaryProvider, installLibrary, uninstallLibrary, hotReload, unloadPlugin, disposeFiber, rollbackTo }


/* ================= P3：远程/本地市场 + compose 编排 + 经验落盘合并 ================= */
const MARKET_DIR = resolve(dataRoot(), 'market')
function sha256Text(s        )         {
  return createHash('sha256').update(s, 'utf8').digest('hex')
}
function readMarketManifest(pkgDir        )                             {
  const mf = join(pkgDir, 'market.json')
  if (!existsSync(mf)) return null
  try { return JSON.parse(readFileSync(mf, 'utf8')) } catch { return null }
}
/* 本地文件市场：扫描 MARKET_DIR 下各插件的 market.json 清单
 * 清单格式：{ name, version, dependencies: {...}, entry: string, checksum: sha256(package.json 内容) }
 * 远程 URL 拉取留接口：fetchMarketIndex 尝试 fetch，失败/无网时标注「网络未验」，不伪造数据 */
function marketList()                                 {
  const out                                 = []
  try {
    for (const d of readdirSync(MARKET_DIR)) {
      const pkgDir = join(MARKET_DIR, d)
      if (!statSync(pkgDir).isDirectory() || d.startsWith('.')) continue
      const mf = readMarketManifest(pkgDir)
      if (!mf) continue
      out.push({ name: String(mf.name ?? d), version: String(mf.version ?? '0.0.0'),
        deps: Object.keys(mf.dependencies ?? {}), entry: String(mf.entry ?? ''),
        checksum: String(mf.checksum ?? ''), source: 'local-file-market' })
    }
  } catch {}
  return out
}
/* checksum 校验：重算清单指定文件（默认 package.json）内容 sha256，与清单不一致即拒绝
 * 远程安装的 entry 可能是 index.ts/index.js（清单用 entryFile 记录），故允许指定文件名。*/
function verifyChecksum(pkgDir        , expected        , fileName         )          {
  const pj = join(pkgDir, String(fileName || 'package.json'))
  if (!existsSync(pj)) return false
  const actual = sha256Text(readFileSync(pj, 'utf8'))
  return actual === String(expected ?? '').toLowerCase()
}

async function installMarket(ctx     , name        , remoteUrl         )                                                                                                                                                                     {
  if (!NAME_RE.test(String(name ?? ''))) { const e      = new Error('非法插件名'); e.status = 400; throw e }
  let entry = null                              
  let pkgDir = ''
  if (remoteUrl) {
    // 远程入口统一走 installFromMarket：同一索引、同一 checksum 口径，避免二次校验把原文重写成 412。
    const r = await installFromMarket(ctx, name, remoteUrl)
    return { ok: true, plugin: name, version: String(entry?.version ?? ''), checksumVerified: true, activated: !!r.activated, ...(r.skipped ? { skipped: r.skipped } : {}), ...(r.skippedReason ? { skippedReason: r.skippedReason } : {}), ...(r.error ? { error: r.error } : {}) }
  } else {
    pkgDir = join(MARKET_DIR, name)
    entry = readMarketManifest(pkgDir)
    if (!entry) { const e      = new Error('市场中无此插件: ' + name); e.status = 404; throw e }
  }
  if (!verifyChecksum(pkgDir || join(MARKET_DIR, name), String(entry.checksum ?? ''), String(entry.entryFile ?? '') || undefined)) {
    const e      = new Error('checksum 校验失败：清单与被校验文件内容不一致'); e.status = 412; throw e
  }
  const deps = Object.keys(entry.dependencies ?? {})
  const roots = [name]
  for (const d of deps) if (libraryList().includes(d) || existsSync(join(WORKSPACE, d))) roots.push(d)
  const topo = topoDeps(roots)
  if (topo.cycle.length) { const e      = new Error('安装被拒绝：依赖成环 ' + topo.cycle.join(' -> ')); e.status = 409; throw e }
  if (topo.missing.length) { const e      = new Error('安装被拒绝：缺少依赖 ' + topo.missing.join(', ')); e.status = 409; throw e }
  const destLib = join(LIBRARY, name)
  if (!existsSync(destLib)) {
    mkdirSync(destLib, { recursive: true })
    for (const ent of readdirSync(pkgDir)) {
      const sp = join(pkgDir, ent)
      if (ent === 'node_modules' || ent === '.versions' || ent === '.git') continue
      if (statSync(sp).isDirectory()) cpSync(sp, join(destLib, ent), { recursive: true })
      else copyFileSync(sp, join(destLib, ent))
    }
  }
  const r = await installLibrary(ctx, name)
  lifecycle('market', '市场安装 ' + name + '@' + String(entry.version ?? '0.0.0') + '（checksum 已校验）')
  recordEvent('market_installed', { plugin: name, version: String(entry.version ?? '0.0.0'), source: 'market' })
  return { ok: true, plugin: name, version: String(entry.version ?? '0.0.0'), checksumVerified: true, activated: !!r.activated, ...(r.skipped ? { skipped: r.skipped } : {}), ...(r.skippedReason ? { skippedReason: r.skippedReason } : {}), ...(r.error ? { error: r.error } : {}) }
}
/* compose 编排（加载期）：manifest 增加 compose: [{after: B, action: ...}]
 * 语义：B 必须先于本插件加载；action ∈ start|reload|exec（加载期只保证顺序，不触发运行时动作）
 * 循环/缺失拒绝；不做跨插件运行时事件总线 */
function composeOf(n        )                                                            {
  let m = null                              
  if (marketList().some((it) => it.name === n)) {
    try { m = JSON.parse(readFileSync(join(MARKET_DIR, n, 'package.json'), 'utf8')) } catch { m = null }
  } else if (libraryList().includes(n)) m = readMeta(LIBRARY, n)
  else m = readMeta(WORKSPACE, n)
  const c = m?.compose
  if (!Array.isArray(c)) return []
  const out                                                            = []
  for (const it of c) {
    if (!it || typeof it.after !== 'string' || typeof it.action !== 'string') continue
    out.push({ after: it.after, action: it.action, args: Array.isArray(it.args) ? it.args.map(String) : undefined })
  }
  return out
}
function composePlan(roots          )                                                          {
  const nodes = new Set        (roots)
  for (const n of roots) {
    for (const d of depsOf(n)) nodes.add(d)
    for (const c of composeOf(n)) nodes.add(c.after)
  }
  const deps = new Map                  ()
  for (const n of nodes) deps.set(n, depsOf(n).filter((d) => nodes.has(d)))
  const composeEdges = new Map                  ()
  for (const n of nodes) {
    const list           = []
    for (const c of composeOf(n)) if (nodes.has(c.after) && c.after !== n) list.push(c.after)
    composeEdges.set(n, list)
  }
  const indeg = new Map                (); const adj = new Map                  ()
  for (const n of nodes) { indeg.set(n, 0); adj.set(n, []) }
  for (const n of nodes) {
    for (const d of deps.get(n) ) { adj.get(d) .push(n); indeg.set(n, indeg.get(n)  + 1) }
    for (const a of composeEdges.get(n) ) { adj.get(a) .push(n); indeg.set(n, indeg.get(n)  + 1) }
  }
  const q = [...nodes].filter((n) => indeg.get(n) === 0)
  const order           = []; const seen = new Set(q)
  while (q.length) {
    const u = q.shift() 
    order.push(u)
    for (const v of adj.get(u) ) { if (!seen.has(v)) { indeg.set(v, indeg.get(v)  - 1); if (indeg.get(v) === 0) { seen.add(v); q.push(v) } } }
  }
  const finished = new Set(order)
  const missing = [...nodes].filter((n) => !roots.includes(n) && !libraryList().includes(n) && !existsSync(join(WORKSPACE, n)))
  const leftover = [...nodes].filter((n) => !finished.has(n))
  const cycleRoot = leftover.find((n) => roots.includes(n))
  let cycle           = []
  if (cycleRoot) {
    const p           = [cycleRoot]; const onPath = new Set([cycleRoot])
    const visit = (u        )                  => {
      const outs = deps.get(u) .concat(composeEdges.get(u) )
      for (const v of outs) {
        if (onPath.has(v)) return p.slice(p.indexOf(v)).concat(v)
        if (!p.includes(v)) { p.push(v); onPath.add(v); const r = visit(v); if (r) return r; p.pop(); onPath.delete(v) }
      }
      return null
    }
    cycle = visit(cycleRoot) ?? [cycleRoot, cycleRoot]
  }
  return { order, cycle, missing }
}

function dedupeEvents(ev                                     )                                      {
  const seen = new Set        ()
  const out                                      = []
  for (const e of ev) {
    const k = e.ts + '|' + e.type
    if (seen.has(k)) continue
    seen.add(k)
    out.push(e)
  }
  return out
}

function mergeSkillDoc(name        , extraEvents                                                                       , summary        )                                                                  {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(name)) return { ok: false, merged: false, error: '技能名非法' }
  const dir = join(SKILLS_DIR, name)
  const file = join(dir, 'SKILL.md')
  const existing = existsSync(file) ? readFileSync(file, 'utf8') : null
  const merged = !!existing
  const all = dedupeEvents((extraEvents || []).concat(events.slice(-50)))
  const fm = [
    '---',
    'name: ' + name,
    'description: ' + (existing ? (parseFrontmatter(existing).description || '（待补充描述）') : '（待补充描述）'),
    'tags: ' + (existing ? (parseFrontmatter(existing).tags || '[]') : '[]'),
    'created: ' + (existing ? (parseFrontmatter(existing).created || new Date().toISOString()) : new Date().toISOString()),
    'updated: ' + new Date().toISOString(),
    '---'
  ].join('\n')

  const body = [
    '# ' + name,
    merged ? '（已合并更新）' : '',
    '',
    '## 事件',
    all.slice(-8).map((e) => '- ' + e.type + ' @' + e.ts).join('\n') || '（无事件）',
    '',
    '## 摘要',
    String(summary || '（空摘要）'),
  ].join('\n')
  mkdirSync(dir, { recursive: true })
  writeFileSync(file, fm + '\n' + body + '\n', 'utf8')
  return { ok: true, path: file, merged }
}
/* 会话结束可选触发（保守：仅显式 API 调用，绝不自动） */
async function finalizeSkillSession(input                                                         )                                                                            {
  const name = String(input?.name ?? '').trim()
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(name)) return { ok: false, error: '技能名非法' }
  let summary = ''
  try { summary = await summaryProvider(events.slice(-50)) } catch (err) { summary = '[provider 异常] ' + String(err) }
  const r = mergeSkillDoc(name, events.slice(-50), summary)
  lifecycle('skills', '会话经验落盘（显式触发）: ' + name + (r.merged ? '（合并）' : '（新建）'))
  recordEvent('skill_finalized', { skill: name, merged: !!r.merged })
  return r
}
/* ================= P6: SKILL.md 路由 + CI/CD + 热重载自愈 ================= */

                             
              
                                                       
                     
 

export function scanPluginCaps(pluginName        )             {
  const dir = lock(pluginName, null)
  const skillPath = join(dir, '.skills', pluginName, 'SKILL.md')
  if (!existsSync(skillPath)) return { name: pluginName, capabilities: [], skills: [] }
  const raw = readFileSync(skillPath, 'utf8')
  const fm = parseSkillFrontmatter(raw)
  const rawCaps = fm.capabilities ?? []
  let caps          
  if (Array.isArray(rawCaps)) caps = rawCaps.map((x) => String(x).trim()).filter(Boolean)
  else {
    const s = String(rawCaps).trim()
    caps = s.startsWith('[') && s.endsWith(']') ? s.slice(1, -1).split(',').map((x) => x.trim()).filter(Boolean) : s ? [s] : []
  }
  return { name: pluginName, capabilities: caps, skills: scanSkillLibrary(pluginName) }
}

export function routeByCaps(pluginName        , action        )                                                   {
  const caps = scanPluginCaps(pluginName)
  if (!caps.capabilities.includes(action)) {
    return { ok: false, error: '插件 ' + pluginName + ' 未声明能力: ' + action + '（可用: ' + (caps.capabilities.join(',') || '无') + '）' }
  }
  return { ok: true, caps: caps.capabilities }
}

/* CI/CD 最小闭环：test → build → inject */
const libDir = typeof __dirname !== 'undefined' ? __dirname : (await import('node:url')).fileURLToPath(new URL('.', import.meta.url))

export async function ciCdLoop(ctx     , pluginName         )                                                                                    {
  const steps                                                   = []
  const { execSync } = await import('node:child_process')
  // 1. test
  try {
    execSync('node --check index.js', { cwd: libDir, encoding: 'utf8', shell: true, stdio: 'pipe' })
    execSync('node --check client.js', { cwd: libDir, encoding: 'utf8', shell: true, stdio: 'pipe' })
    steps.push({ name: 'test', ok: true })
  } catch (e     ) {
    steps.push({ name: 'test', ok: false, output: String(e.stdout || e.stderr || '').slice(-200) })
    return { ok: false, steps }
  }
  // 2. build
  try {
    execSync('node ../scripts/build.mjs', { cwd: libDir, encoding: 'utf8', shell: true, stdio: 'pipe' })
    steps.push({ name: 'build', ok: true })
  } catch (e     ) {
    steps.push({ name: 'build', ok: false, output: String(e.stdout || e.stderr || '').slice(-200) })
    return { ok: false, steps }
  }
  // 3. inject (if pluginName given)
  if (pluginName) {
    try {
      const helper = join(__dirname, '_ci-inject.mjs')
      const lines = [
        'import { execSync } from "node:child_process"',
        'try { execSync("npx cordis inject " + process.argv[1], { stdio: "inherit" }) } catch (e) { console.error(String(e.stderr || "")); process.exit(1) }',
        ''
      ]
      writeFileSync(helper, lines.join('\n'), 'utf8')
      execSync('node ' + helper + ' ' + pluginName, { cwd: __dirname, encoding: 'utf8', shell: true, stdio: 'pipe', timeout: 30000 })
      steps.push({ name: 'inject', ok: true })
    } catch (e     ) {
      steps.push({ name: 'inject', ok: false, output: String(e.stderr || '').slice(-200) })
      return { ok: false, steps }
    }
  }
  return { ok: true, steps }
}

/* 热重载自愈：watch lib/ 变化，自动重载，失败重试 */
let healAttempts = 0
const HEAL_MAX = 3
export function startHealWatch(ctx     , pluginName        )             {
  const dir = lock(pluginName, null)
  let prevFingerprint = fingerprintOf(join(dir, 'lib'))
  const timer = setInterval(async () => {
    const fp = fingerprintOf(join(dir, 'lib'))
    if (fp === prevFingerprint || fp === null) return
    prevFingerprint = fp
    healAttempts = 0
    while (healAttempts < HEAL_MAX) {
      healAttempts++
      try {
        const r = await hotReload(ctx, pluginName)
        if (r.ok) { healAttempts = 0; recordEvent('hot_reload', { plugin: pluginName, tags: 'heal' }); return }
      } catch {}
      await new Promise((r) => setTimeout(r, 1000))
    }
    recordEvent('reload_failed', { plugin: pluginName, tags: 'heal-exhausted' })
  }, 2000)
  return () => clearInterval(timer)
}

function fingerprintOf(dir        )                {
  try {
    const files = readdirSync(dir).filter((f) => f.endsWith('.js'))
    return files.map((f) => { const st = statSync(join(dir, f)); return f + ':' + st.mtimeMs + ':' + st.size }).join('|')
  } catch { return null }
}




//# sourceURL=D:\dsh-plugins\plugin-dev-workbench\src\index.ts