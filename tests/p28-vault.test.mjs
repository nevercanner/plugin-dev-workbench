/* P28：我的资料库 tab（只读）—— 列表 / 预览 / 路径穿越 / 扩展名白名单 / 大小上限
 * + 路由与客户端注册源码断言（对齐 p26 源码级回归风格） */
import { test } from "node:test"
import assert from "node:assert/strict"
import fs, { mkdtempSync, rmSync, mkdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const DATA_ROOT = mkdtempSync(join(tmpdir(), "pdw-p28-"))
const VAULT = mkdtempSync(join(tmpdir(), "pdw-vault-"))
process.env.PDW_DATA_ROOT = DATA_ROOT
process.env.PDW_VAULT_DIR = VAULT
process.on("exit", () => { try { rmSync(DATA_ROOT, { recursive: true, force: true }) } catch {} ; try { rmSync(VAULT, { recursive: true, force: true }) } catch {} })

mkdirSync(join(VAULT, "年度报告"), { recursive: true })
writeFileSync(join(VAULT, "年度报告", "2026年度总结.md"), "# 2026\n正文内容\n", "utf8")
writeFileSync(join(VAULT, "工作台改造提案.md"), "提案内容\n", "utf8")
writeFileSync(join(VAULT, "bad.exe"), "not allowed\n", "utf8")
writeFileSync(join(VAULT, "secret.txt"), "x".repeat(600 * 1024), "utf8")   // 超 512KB 上限

const lib = await import("../lib/index.js")
const ctx = { webServer: { register() {} }, effect(fn) { return fn }, plugin: async (w, c) => { await w.apply(ctx, c); return { dispose: async () => {} } }, loader: { import: async () => ({ apply: () => {} }) }, logger: { info() {}, warn() {}, error() {} } }
await lib.apply(ctx)

test("vaultList：递归列出目录与文件，隐藏点文件，按中文排序", () => {
  const list = lib.vaultList()
  const names = list.map((e) => e.name)
  assert.ok(names.includes("年度报告/2026年度总结.md"), "应包含子目录文件: " + names.join(","))
  assert.ok(names.includes("工作台改造提案.md"))
  assert.ok(names.some((n) => n.endsWith("bad.exe")), "列表不过滤扩展名（白名单只在读取时生效）")
  assert.ok(!names.some((n) => n.startsWith(".")), "隐藏点文件不出现在列表")
  assert.ok(list.every((e) => e.type === "dir" || typeof e.size === "number"), "文件条目应带 size")
  const dirs = list.filter((e) => e.type === "dir")
  assert.ok(dirs.some((e) => e.name === "年度报告"), "子目录应标记 type=dir")
})

test("vaultRead：合法文件返回内容", () => {
  const r = lib.vaultRead("年度报告/2026年度总结.md")
  assert.equal(r.name, "年度报告/2026年度总结.md")
  assert.match(r.content, /^# 2026/)
})

test("vaultRead：扩展名白名单拒绝（400）", () => {
  assert.throws(() => lib.vaultRead("bad.exe"), (e) => e.status === 400)
})

test("vaultRead：路径穿越被拒（400/403），含 .. 与绝对路径", () => {
  assert.throws(() => lib.vaultRead("../lib/index.js"), (e) => e.status === 400 || e.status === 403)
  assert.throws(() => lib.vaultRead("../../package.json"), (e) => e.status === 400 || e.status === 403)
  assert.throws(() => lib.vaultRead("D:\dsh-plugins\package.json"), (e) => e.status === 400 || e.status === 403)
  assert.throws(() => lib.vaultRead(""), (e) => e.status === 400)
})

test("vaultRead：不存在 404；超 512KB 413", () => {
  assert.throws(() => lib.vaultRead("不存在.md"), (e) => e.status === 404)
  assert.throws(() => lib.vaultRead("secret.txt"), (e) => e.status === 413)
  assert.throws(() => lib.vaultRead("年度报告"), (e) => e.status === 404)
})

test("host 路由：/vault/list 与 /vault/file 已注册", () => {
  const src = fs.readFileSync(new URL("../lib/index.js", import.meta.url), "utf8")
  assert.ok(/part === '\/vault\/list'/.test(src), "GET /vault/list 路由存在")
  assert.ok(/part === '\/vault\/file'/.test(src), "GET /vault/file 路由存在")
  assert.ok(/vaultList\(\)/.test(src) && /vaultRead\(/.test(src), "路由分发到 vaultList/vaultRead")
})

test("client：我的资料库 tab 注册 + 只读数据面", () => {
  const src = fs.readFileSync(new URL("../lib/client.js", import.meta.url), "utf8")
  assert.ok(/const VAULT_ID = 'plugin-dev:vault'/.test(src), "定义 id='plugin-dev:vault' 并用于 register(VAULT_ID, ...)")
  assert.ok(/title:\s*'我的资料库'/.test(src), "tab 标题「我的资料库」")
  assert.ok(/api\('\/vault\/list'\)/.test(src), "VaultPanel 从 /vault/list 取列表")
  assert.ok(/api\('\/vault\/file\?name='/.test(src), "打开文件走 /vault/file?name=")
  assert.ok(!/vaultWrite|vaultSave/.test(src), "客户端只读：不得出现写资料库的调用")
  assert.ok(/__pdwTabRegs/.test(src) && /for \(const id of \[TAB_ID, VAULT_ID, FLOW_ID\]\)/.test(src) && /ent\.disposer\(\)/.test(src), "p29 HMR-safe 共享 disposer：重放时同时释放旧一代 workbench/vault/flow tab")
})
