/**
 * plugin-dev-workbench — host 半（纯 ESM，cordis loader 直接加载 lib/index.js）。
 * 职责与冲突规避见 README：
 *   1. /plugin-dev/api 前缀路由（webServer）——工作台唯一数据面。
 *   2. 工作区沙箱：所有文件操作锁定在 D:\dsh-plugins\workspaces 内。
 *   3. 命令执行：白名单 [npm, pnpm, node]，cwd 锁定插件目录。
 *   4. 热加载：版本快照 → 轻量 TS→JS → ctx.isolate 子上下文装载 → 卸载整体 dispose。
 *   5. 调试日志：环形缓冲。
 * 硬性规则：inject 只声明 ['webServer']；前缀唯一；副作用都在 effect disposer 清理。
 *
 * 本文件是 src 源（TypeScript）。构建脚本 scripts/build.mjs 会擦除类型注解后
 * 输出到 lib/index.js（运行时直接装载的 ESM 产物）。逻辑与事务保持与基线一致。
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync, readdirSync, rmSync, copyFileSync, cpSync } from 'node:fs'
import { join, resolve, sep, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import { spawn } from 'node:child_process'

export const name = 'dsh-plugin-dev-workbench'
export const description = '插件开发工作台：模板生成 / 文件读写 / 白名单命令 / 热加载 / 调试日志 / 版本快照（better-sidebar 原生 tab）'
export const inject = ['webServer']

const API_PREFIX = '/plugin-dev/api'
const WORKSPACE = resolve('D:\\dsh-plugins\\workspaces')
const VERSIONS_DIR = join(WORKSPACE, '.versions')
const TEMPLATES = resolve('D:\\dsh-plugins\\plugin-dev-workbench\\templates')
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
async function hotReload(ctx     , plugin        , opts                          = {})                                                        {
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
  const child = ctx.isolate()
  const moduleUrl = pathToFileURL(outJs).href + '?t=' + Date.now()
  const mod      = await import(moduleUrl)
  const apply = mod?.apply ?? mod?.default?.apply
  if (typeof apply !== 'function') {
    child.dispose()
    const e      = new Error('插件未导出 apply 函数'); e.status = 400; throw e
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
  Object.assign(console, interceptor)
  let disposed = false
  try {
    await apply(child, cfg)
    lifecycle(plugin, '热加载成功')
  } catch (err     ) {
    for (const level of Object.keys(original)) (console       )[level] = original[level]
    try { child.dispose() } catch {}
    const e      = new Error('加载失败: ' + String(err?.message ?? err)); e.status = 500
    lifecycle(plugin, '加载失败: ' + String(err?.message ?? err))
    throw e
  }
  loaded.set(plugin, { child, consoleOff: () => { for (const l of Object.keys(original)) (console       )[l] = original[l] }, moduleUrl })
  return { ok: true, plugin, url: moduleUrl }
}
async function unloadPlugin(ctx     , plugin        )                   {
  const rec = loaded.get(plugin)
  if (!rec) return false
  try { rec.consoleOff?.() } catch {}
  try { rec.child?.dispose() } catch {}
  loaded.delete(plugin)
  lifecycle(plugin, '已卸载（旧 fiber 副作用已 dispose）')
  return true
}

/* ---------- 本地库 / 依赖拓扑 / 工作流 / 回滚 / 依赖图（P1） ---------- */
const LIBRARY = resolve('D:\\dsh-plugins\\library')
const WORKFLOWS = resolve('D:\\dsh-plugins\\workflows')
let _yaml      = null
async function loadYaml(raw        )               {
  if (!_yaml) _yaml = await import('file:///D:/dsh-plugins/plugin-dev-workbench/src/vendor/js-yaml.mjs')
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
async function installLibrary(ctx     , name        )                                                                                                {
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
  try { if (existsSync(join(dest, 'index.ts')) || existsSync(join(dest, 'lib', 'index.js'))) { await hotReload(ctx, name); activated = true } } catch (err) { lifecycle(name, '安装完成但热加载失败: ' + String(err?.message ?? err)) }
  lifecycle(name, '已从库安装' + (deps.length ? '（依赖 ' + deps.join(',') + '）' : '（无依赖）') + (activated ? ' 并已激活' : ''))
  return { ok: true, plugin: name, files: treeOf(name), deps, activated }
}
function uninstallLibrary(ctx     , name        )                                  {
  const { pdir } = lockPluginRel(name, null)
  if (loaded.has(name)) unloadPlugin(ctx, name)
  try { snapshot(name) } catch {}
  for (const ent of readdirSync(pdir)) {
    if (ent === '.versions') continue
    rmSync(join(pdir, ent), { recursive: true, force: true })
  }
  lifecycle(name, '已卸装（保留 .versions 快照）')
  return { ok: true, plugin: name }
}
function versionsOf(plugin        )           {
  const vd = join(VERSIONS_DIR, plugin)
  if (!existsSync(vd)) return []
  return readdirSync(vd).sort().reverse()
}
function rollbackTo(plugin        , stamp        )                                                 {
  const { pdir } = lockPluginRel(plugin, null)
  const src = join(VERSIONS_DIR, plugin, stamp)
  if (!existsSync(src) || !statSync(src).isDirectory()) { const e      = new Error('快照不存在: ' + stamp); e.status = 404; throw e }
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
  lifecycle(plugin, '已回滚到快照 ' + stamp)
  return { ok: true, plugin, stamp }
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
function createPlugin(plugin        , template        )                                                   {
  const tpl = String(template ?? 'minimal')
  if (!NAME_RE.test(plugin) || !listTemplates().includes(tpl)) { const e      = new Error('非法插件名或模板'); e.status = 400; throw e }
  const dest = lock(plugin)
  if (existsSync(dest)) { const e      = new Error('插件已存在'); e.status = 409; throw e }
  mkdirSync(dest, { recursive: true })
  const srcTpl = join(TEMPLATES, tpl)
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
  lifecycle(plugin, '已生成（模板 ' + tpl + '）')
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

/* ---------- Host apply ---------- */
export function apply(ctx     , config                          = {})       {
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

        return send(404, { ok: false, error: { code: 'E_404', message: 'no such get route: ' + part } })
      }
      if (method === 'POST') {
        const body      = safeJsonParse(await readBody(req))
        if (part === '/plugins/create') return send(200, createPlugin(body?.name, body?.template))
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
        if (part === '/library/uninstall') { const r = uninstallLibrary(ctx, body?.name); return send(200, r) }
        if (part === '/rollback') { const r = rollbackTo(body?.plugin, body?.stamp); return send(200, r) }
        if (part === '/workflow') { const r = await workflowExec(ctx, body?.file); return send(200, r) }

        return send(404, { ok: false, error: { code: 'E_404', message: 'no such post route: ' + part } })
      }
      return send(405, { ok: false, error: { code: 'E_405', message: 'method not allowed' } })
    } catch (err) { return fail(err) }
  }
  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix', path: API_PREFIX, handler: dispatch,
  }), 'plugin-dev-workbench: api')
  ctx.effect(() => () => {
    for (const [p, rec] of [...loaded.entries()]) {
      try { rec.consoleOff?.() } catch {}
      try { rec.child?.dispose() } catch {}
      loaded.delete(p)
    }
  }, 'plugin-dev-workbench: shutdown')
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
                                                                                 
                                                                                                
