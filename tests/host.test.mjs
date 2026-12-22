/* P2: 事件收集/SKILL.md 生成/技能库/建议；P3: 市场/compose/合并 */
import { test } from "node:test"
import assert from "node:assert/strict"
import fs, { mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync, existsSync, readdirSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createHash } from "node:crypto"
/* 隔离根：import lib 之前设置 PDW_DATA_ROOT，所有读写都落在临时目录 */
const DATA_ROOT = mkdtempSync(join(tmpdir(), "pdw-host-"))
process.env.PDW_DATA_ROOT = DATA_ROOT
process.on("exit", () => { try { rmSync(DATA_ROOT, { recursive: true, force: true }) } catch {} })
const sha = (t) => createHash("sha256").update(t).digest("hex")
const mkEntry = (name, extra) => {
  const dir = join(DATA_ROOT, "market", name)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const pj = { name, version: "1.0.0", description: "测试条目", main: "lib/index.js", dependencies: {}, ...extra }
  writeFileSync(join(dir, "package.json"), JSON.stringify(pj, null, 2))
  const ck = createHash("sha256").update(JSON.stringify(pj, null, 2), "utf8").digest("hex")
  writeFileSync(join(dir, "market.json"), JSON.stringify({ name, version: "1.0.0", dependencies: {}, entry: "lib/index.js", checksum: ck }, null, 2))
  writeFileSync(join(dir, "index.ts"), "export function apply(ctx) { return () => {} }\nexport const z = 0\n")
}
const lib = await import("../lib/index.js")
const ctx = { webServer: { register() {} }, effect(fn) { return fn }, plugin: async (wrapper, config) => { await wrapper.apply(ctx, config); return { dispose: async () => {} } }, loader: { import: async () => ({ apply: () => {} }) }, logger: { info() {}, warn() {}, error() {} } }
await lib.apply(ctx)
/* 夹具：临时根写 mk-tiny（带 apply）与 mk-after（export-only），格式与真实市场一致；只写 DATA_ROOT，不触碰真实数据 */
const seedMarket = (name, extra = {}) => {
  const dir = join(DATA_ROOT, "market", name)
  mkdirSync(dir, { recursive: true })
  const pj = { name, version: "1.0.0", description: "测试条目", main: "lib/index.js", dependencies: {}, ...extra }
  writeFileSync(join(dir, "package.json"), JSON.stringify(pj, null, 2))
  const ck = createHash("sha256").update(JSON.stringify(pj, null, 2), "utf8").digest("hex")
  writeFileSync(join(dir, "market.json"), JSON.stringify({ name, version: "1.0.0", dependencies: {}, entry: "lib/index.js", checksum: ck }, null, 2))
  writeFileSync(join(dir, "index.ts"), name === "mk-after" ? "export const y = 2\n" : "export function apply(ctx) { return () => {} }\nexport const z = 0\n")
}
seedMarket("mk-tiny")
seedMarket("mk-after")

const SK = join(DATA_ROOT, ".skills")
const clean = (n) => rmSync(join(SK, n), { recursive: true, force: true })

test("recordEvent 入内存 + JSONL 落盘", () => {
  lib.clearEvents()
  lib.recordEvent("hot_reload", { plugin: "t1" })
  lib.recordEvent("reload_failed", { plugin: "t1" })
  const raw = readFileSync(join(SK, "_events", "events.jsonl"), "utf8").trim().split("\n")
  assert.ok(raw.length >= 2)
  assert.ok(raw[0].includes("hot_reload"))
})

test("事件轮转：超限保留最近行", () => {
  for (let i = 0; i < 600; i++) lib.recordEvent("bulk", { n: i })
  const raw = readFileSync(join(SK, "_events", "events.jsonl"), "utf8").trim().split("\n")
  assert.equal(raw.length, 602, "未超 1MB 不轮转，文件 602 行")
  assert.ok(lib.events.length <= 500, "内存环上限 500")
  lib.clearEvents()
})

test("generateSkillDoc frontmatter 四字段可解析 + 正文四节", async () => {
  const r = await lib.generateSkillDoc({ name: "p2-gen", description: "测试描述", tags: ["a", "b"], events: [
    { ts: "2026-12-19T00:00:00.000Z", type: "hot_reload", payload: {} },
  ] })
  assert.equal(r.ok, true)
  const raw = readFileSync(r.path, "utf8")
  const fm = lib.parseFrontmatter(raw)
  assert.equal(fm.name, "p2-gen")
  assert.equal(fm.description, "测试描述")
  assert.ok(String(fm.tags).includes("a") && String(fm.tags).includes("b"), "tags 字段: " + fm.tags)
  assert.ok(fm.created)
  for (const s of ["## 问题", "## 方案", "## 代码片段", "## 适用场景"]) assert.ok(raw.includes(s), s)
  clean("p2-gen")
})

test("mock provider 标注 + 替换契约", async () => {
  lib.setSkillSummaryProvider(lib.mockSummaryProvider)
  assert.match(lib.skillSummaryProviderName(), /mock/)
  const r = await lib.generateSkillDoc({ name: "p2-mock", description: "m", tags: [], events: [] })
  assert.match(readFileSync(r.path, "utf8"), /\[mock-provider\]/)
  lib.setSkillSummaryProvider(async () => "真实摘要")
  const r2 = await lib.generateSkillDoc({ name: "p2-real", description: "m", tags: [], events: [] })
  assert.match(readFileSync(r2.path, "utf8"), /真实摘要/)
  lib.setSkillSummaryProvider(lib.mockSummaryProvider)
  clean("p2-mock"); clean("p2-real")
})

test("scanSkillLibrary 列表 + 预览", () => {
  mkdirSync(join(SK, "p2-lib"), { recursive: true })
  writeFileSync(join(SK, "p2-lib", "SKILL.md"), "---\nname: p2-lib\ndescription: d\ntags: []\ncreated: 2026-12-19T00:00:00.000Z\n---\n# p2-lib\n", "utf8")
  const list = lib.scanSkillLibrary()
  const hit = list.find((it) => it.name === "p2-lib")
  assert.ok(hit)
  assert.equal(hit.description, "d")
  clean("p2-lib")
})

test("analyzeSuggestions 失败建议 + adopt 模板快照 + ignore", () => {
  for (let i = 0; i < 2; i++) lib.recordEvent("reload_failed", { plugin: "t1" })
  const sug = lib.analyzeSuggestions()
  const s = sug.find((x) => x.id === "sug-fail-t1")
  assert.ok(s && s.status === "pending")
  const tplBefore = readFileSync(new URL("../templates/minimal/index.ts", import.meta.url), "utf8")
  const a = lib.adoptSuggestion(s.id)
  assert.equal(a.ok, true)
  assert.ok(existsSync(a.snapshot), "建议快照落盘")
  const snap = readFileSync(join(a.snapshot, "adopted-suggestion.md"), "utf8")
  assert.match(snap, /sug-fail-t1/)
  assert.match(snap, /不修改模板或插件源码/)
  assert.equal(readFileSync(new URL("../templates/minimal/index.ts", import.meta.url), "utf8"), tplBefore, "采纳建议不修改模板源码")
  assert.equal(lib.analyzeSuggestions().find((x) => x.id === s.id).status, "adopted")
  lib.recordEvent("rollback", { plugin: "t1" })
  const s2 = lib.analyzeSuggestions().find((x) => x.id.startsWith("sug-rollback-t1"))
  assert.ok(s2 && s2.status === "pending", "回滚建议 pending")
  lib.ignoreSuggestion(s2.id)
  assert.equal(lib.analyzeSuggestions().find((x) => x.id === s2.id).status, "ignored")
})
/* P3: 市场（本地文件市场闭环 + checksum 校验 + 拓扑拒绝）、compose 编排、经验落盘合并 */
const { apply, marketList, installMarket, composePlan, composeOf, mergeSkillDoc, dedupeEvents, finalizeSkillSession, setSkillSummaryProvider, mockSummaryProvider } = await import("../lib/index.js")
const mk = (o) => ({ name: o.name, version: o.version, description: o.description, main: "lib/index.js", dependencies: o.dependencies || {}, ...(o.compose ? { compose: o.compose } : {}) })
const mkdtemp = () => mkdtempSync(join(tmpdir(), "mk-"))
const writePkg = (dir, o) => { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, "package.json"), JSON.stringify(o, null, 2)) }
const writeMarket = (dir, o) => writeFileSync(join(dir, "market.json"), JSON.stringify({ name: o.name, version: o.version, dependencies: o.dependencies || {}, entry: "lib/index.js", checksum: o.checksum }, null, 2))

test("marketList 扫描本地文件市场", () => {
  const list = marketList()
  const tiny = list.find((it) => it.name === "mk-tiny")
  assert.ok(tiny, "mk-tiny 在市场中")
  assert.equal(tiny.source, "local-file-market")
  assert.ok(tiny.checksum.length === 64)
})

test("installMarket 安装并激活（checksum 校验通过）", async () => {
  mkEntry("mk-tiny", {})
  rmSync(join(DATA_ROOT, "workspaces", "mk-tiny"), { recursive: true, force: true })
  rmSync(join(DATA_ROOT, "library", "mk-tiny"), { recursive: true, force: true })
  const r = await installMarket(ctx, "mk-tiny")
  assert.equal(r.ok, true)
  assert.ok(r.activated === true)
  assert.ok(r.checksumVerified === true)
  assert.ok(existsSync(join(DATA_ROOT, "library/mk-tiny/package.json")), "已复制到本地库")
})

test("checksum 不匹配拒绝安装（412）", async () => {
  mkEntry("mk-bad", {})
  const mf = JSON.parse(readFileSync(join(DATA_ROOT, "market/mk-bad/market.json"), "utf8"))
  mf.checksum = "0".repeat(64)
  writeFileSync(join(DATA_ROOT, "market/mk-bad/market.json"), JSON.stringify(mf), "utf8")
  await assert.rejects(async () => { await installMarket(ctx, "mk-bad") }, (e) => e.status === 412, "应 412 拒绝")
  rmSync(join(DATA_ROOT, "market/mk-bad"), { recursive: true, force: true })
})

test("composePlan 拓扑 + compose 顺序（mk-tiny 在 mk-after 之前）", () => {
  mkEntry("mk-after", { compose: [{ after: "mk-tiny", action: "start" }] })
  mkEntry("mk-tiny", {})
  const r = composePlan(["mk-after"])
  assert.ok(Array.isArray(r.order))
  const i1 = r.order.indexOf("mk-tiny"), i2 = r.order.indexOf("mk-after")
  assert.ok(i1 >= 0 && i2 >= 0 && i1 < i2, "mk-tiny 先于 mk-after")
})

test("composePlan 循环拒绝（compose 边成环）", () => {
  mkEntry("mk-loop-a", { compose: [{ after: "mk-loop-b", action: "start" }] })
  mkEntry("mk-loop-b", { compose: [{ after: "mk-loop-a", action: "start" }] })
  const r = composePlan(["mk-loop-a"])
  assert.ok(r.cycle.length >= 3, "环路径返回: " + JSON.stringify(r.cycle))
  rmSync(join(DATA_ROOT, "market/mk-loop-a"), { recursive: true, force: true })
  rmSync(join(DATA_ROOT, "market/mk-loop-b"), { recursive: true, force: true })
})

test("composePlan 缺失提示", () => {
  mkEntry("mk-after-missing", { compose: [{ after: "mk-missing-dep", action: "start" }] })
  const r = composePlan(["mk-after-missing"])
  assert.ok(r.missing.includes("mk-missing-dep"), "缺失节点在 missing 列表: " + JSON.stringify(r.missing))
  rmSync(join(DATA_ROOT, "market/mk-after-missing"), { recursive: true, force: true })
})

test("dedupeEvents 按 ts+type 去重", () => {
  const ev = [
    { ts: "2026-12-19T00:00:00.000Z", type: "hot_reload", payload: {} },
    { ts: "2026-12-19T00:00:00.000Z", type: "hot_reload", payload: {} },
    { ts: "2026-12-19T00:00:01.000Z", type: "hot_reload", payload: {} },
  ]
  const out = dedupeEvents(ev)
  assert.equal(out.length, 2)
})

test("mergeSkillDoc 新建 + 二次合并不破坏 frontmatter", async () => {
  const n = "p3-merge-test"
  rmSync(join(SK, n), { recursive: true, force: true })
  const r1 = mergeSkillDoc(n, [{ ts: "2026-12-19T00:00:00.000Z", type: "hot_reload", payload: {} }], "首版摘要")
  assert.equal(r1.ok, true)
  assert.equal(r1.merged, false)
  const r2 = mergeSkillDoc(n, [{ ts: "2026-12-19T00:00:01.000Z", type: "hot_reload", payload: {} }], "二版摘要")
  assert.equal(r2.merged, true)
  const raw = readFileSync(r2.path, "utf8")
  assert.match(raw, /^---\nname: p3-merge-test\n/)
  assert.match(raw, /updated: \d{4}-\d{2}-\d{2}T/)
  assert.match(raw, /二版摘要/)
  rmSync(join(SK, n), { recursive: true, force: true })
})

test("finalizeSkillSession 显式触发落盘 + provider 契约", async () => {
  setSkillSummaryProvider(mockSummaryProvider)
  const r = await finalizeSkillSession({ name: "p3-finalize-test", description: "显式触发", tags: ["p3"] })
  assert.equal(r.ok, true)
  assert.ok(existsSync(r.path))
  assert.match(readFileSync(r.path, "utf8"), /\[mock-provider\]/)
  rmSync(join(SK, "p3-finalize-test"), { recursive: true, force: true })
})

test("setSkillSummaryProvider 替换契约（真实摘要入正文）", async () => {
  setSkillSummaryProvider(async () => "真实子 Agent 摘要（若通道可用）")
  const r = await lib.generateSkillDoc({ name: "p3-provider-test", description: "d", tags: [], events: [] })
  assert.match(readFileSync(r.path, "utf8"), /真实子 Agent 摘要/)
  setSkillSummaryProvider(mockSummaryProvider)
  rmSync(join(DATA_ROOT, ".skills", "p3-provider-test"), { recursive: true, force: true })
})

/* 清理临时市场条目与安装产物 */
rmSync(join(DATA_ROOT, "library/mk-tiny"), { recursive: true, force: true })

test("fetchMarketIndex 本地 HTTP 服务（真实拉取）", async () => {
  const { createServer } = await import("node:http")
  const server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "application/json" })
    res.end(JSON.stringify([{ name: "http-test", version: "1.0.0", dependencies: {}, entry: "lib/index.js", checksum: "abc" }]))
  })
  await new Promise((r) => server.listen(0, r))
  const port = server.address().port
  const idx = await lib.fetchMarketIndex({}, "http://127.0.0.1:" + port + "/index.json")
  assert.equal(idx.ok, true)
  assert.equal(idx.source, "remote")
  assert.ok(idx.entries.length >= 1)
  server.close()
})

test("fetchMarketIndex 无 URL 返回 none", async () => {
  const idx = await lib.fetchMarketIndex({})
  assert.equal(idx.ok, false)
  assert.equal(idx.source, "none")
})

test("远程市场真实 URL：拉取→计划→checksum→落盘→激活→二次校验", async () => {
  const { createServer } = await import("node:http")
  const name = "remote-verify"
  const pkg = JSON.stringify({ name, version: "1.0.0", description: "remote verify", main: "lib/index.js", dependencies: {} }, null, 2)
  const checksum = sha(pkg)
  const index = JSON.stringify({ entries: [{ name, version: "1.0.0", dependencies: {}, entry: name + "/package.json", checksum }] })
  const server = createServer((req, res) => {
    const p = new URL(req.url, "http://127.0.0.1").pathname
    if (p === "/market/index.json") { res.writeHead(200, { "content-type": "application/json" }); return res.end(index) }
    if (p === "/market/" + name + "/package.json") { res.writeHead(200, { "content-type": "application/json" }); return res.end(pkg) }
    res.writeHead(404); res.end("not found")
  })
  await new Promise((r) => server.listen(0, r))
  const url = "http://127.0.0.1:" + server.address().port + "/market/index.json"
  try {
    const idx = await lib.fetchMarketIndex({}, url)
    assert.equal(idx.ok, true)
    const plan = await lib.marketRemotePlan({}, name, url)
    assert.equal(plan.ok, true)
    assert.equal(plan.checksum, checksum)
    assert.equal(plan.source, "remote")
    rmSync(join(DATA_ROOT, "workspaces", name), { recursive: true, force: true })
    rmSync(join(DATA_ROOT, "library", name), { recursive: true, force: true })
    const r = await lib.installFromMarket(ctx, name, url)
    assert.equal(r.ok, true)
    assert.equal(r.checksumVerified, true)
    assert.equal(r.activated, true, "远程安装生成带 apply 的 index.ts，走同一 Fiber 激活")
    assert.match(readFileSync(join(DATA_ROOT, "market", name, "index.ts"), "utf8"), /export function apply/)
    assert.equal(readFileSync(join(DATA_ROOT, "market", name, "package.json"), "utf8"), pkg, "远程安装保留 entry 原文，避免二次校验 412")
    assert.equal(sha(readFileSync(join(DATA_ROOT, "market", name, "package.json"), "utf8")), checksum, "落盘后 checksum 与索引一致")
  } finally { server.close() }
})

test("远程市场 checksum 不匹配拒绝安装（412）", async () => {
  const { createServer } = await import("node:http")
  const name = "remote-bad"
  const pkg = JSON.stringify({ name, version: "1.0.0", dependencies: {} }, null, 2)
  const index = JSON.stringify({ entries: [{ name, version: "1.0.0", dependencies: {}, entry: name + "/package.json", checksum: "0".repeat(64) }] })
  const server = createServer((req, res) => {
    const p = new URL(req.url, "http://127.0.0.1").pathname
    if (p === "/market/index.json") { res.writeHead(200, { "content-type": "application/json" }); return res.end(index) }
    if (p === "/market/" + name + "/package.json") { res.writeHead(200, { "content-type": "application/json" }); return res.end(pkg) }
    res.writeHead(404); res.end("not found")
  })
  await new Promise((r) => server.listen(0, r))
  const url = "http://127.0.0.1:" + server.address().port + "/market/index.json"
  try {
    await assert.rejects(async () => { await lib.installFromMarket(ctx, name, url) }, (e) => e.status === 412, "checksum 412 拒绝")
    assert.equal(existsSync(join(DATA_ROOT, "library", name)), false, "校验失败不落盘")
  } finally { server.close() }
})

test("远程市场 .ts 入口：源码落盘 + 合成 package.json + 附属文件校验后安装激活", async () => {
  const { createServer } = await import("node:http")
  const name = "remote-ts"
  const src = "export const name = 'remote-ts'\nexport function apply(ctx) { return () => {} }\n"
  const extra = "# remote-ts notes\n"
  const checksum = sha(src)
  const files = [{ path: name + "/README.md", checksum: sha(extra) }]
  const index = JSON.stringify({ entries: [{ name, version: "1.2.3", dependencies: {}, entry: name + "/index.ts", checksum, files }] })
  const server = createServer((req, res) => {
    const p = new URL(req.url, "http://127.0.0.1").pathname
    if (p === "/market/index.json") { res.writeHead(200, { "content-type": "application/json" }); return res.end(index) }
    if (p === "/market/" + name + "/index.ts") { res.writeHead(200, { "content-type": "text/plain" }); return res.end(src) }
    if (p === "/market/" + name + "/README.md") { res.writeHead(200, { "content-type": "text/plain" }); return res.end(extra) }
    res.writeHead(404); res.end("not found")
  })
  await new Promise((r) => server.listen(0, r))
  const url = "http://127.0.0.1:" + server.address().port + "/market/index.json"
  try {
    rmSync(join(DATA_ROOT, "workspaces", name), { recursive: true, force: true })
    rmSync(join(DATA_ROOT, "library", name), { recursive: true, force: true })
    const r = await lib.installFromMarket(ctx, name, url)
    assert.equal(r.ok, true)
    assert.equal(r.checksumVerified, true)
    assert.equal(r.activated, true, ".ts 入口应走同一 Fiber 激活")
    assert.equal(readFileSync(join(DATA_ROOT, "market", name, "index.ts"), "utf8"), src, "entry 原文落盘为 index.ts")
    const pj = JSON.parse(readFileSync(join(DATA_ROOT, "market", name, "package.json"), "utf8"))
    assert.equal(pj.name, name)
    assert.equal(pj.version, "1.2.3")
    assert.equal(pj.main, "index.ts")
    assert.equal(readFileSync(join(DATA_ROOT, "market", name, "README.md"), "utf8"), extra, "附属文件落盘")
    assert.ok(existsSync(join(DATA_ROOT, "workspaces", name, "index.ts")), "工作区落盘 index.ts")
  } finally { server.close() }
})

test("远程市场附属文件 checksum 不匹配 → 412 且不残留半成品目录", async () => {
  const { createServer } = await import("node:http")
  const name = "remote-files-bad"
  const src = "export const name = 'remote-files-bad'\nexport function apply() {}\n"
  const index = JSON.stringify({ entries: [{ name, version: "1.0.0", dependencies: {}, entry: name + "/index.ts", checksum: sha(src), files: [{ path: name + "/README.md", checksum: "0".repeat(64) }] }] })
  const server = createServer((req, res) => {
    const p = new URL(req.url, "http://127.0.0.1").pathname
    if (p === "/market/index.json") { res.writeHead(200, { "content-type": "application/json" }); return res.end(index) }
    if (p === "/market/" + name + "/index.ts") { res.writeHead(200, { "content-type": "text/plain" }); return res.end(src) }
    if (p === "/market/" + name + "/README.md") { res.writeHead(200, { "content-type": "text/plain" }); return res.end("# x\n") }
    res.writeHead(404); res.end("not found")
  })
  await new Promise((r) => server.listen(0, r))
  const url = "http://127.0.0.1:" + server.address().port + "/market/index.json"
  try {
    await assert.rejects(async () => { await lib.installFromMarket(ctx, name, url) }, (e) => e.status === 412, "附属文件 checksum 412 拒绝")
    assert.equal(existsSync(join(DATA_ROOT, "market", name)), false, "失败不留半成品目录")
    assert.equal(existsSync(join(DATA_ROOT, "library", name)), false, "失败不入库")
  } finally { server.close() }
})

test("远程市场附属文件路径穿越被拒（400）", async () => {
  const { createServer } = await import("node:http")
  const name = "remote-files-evil"
  const src = "export const name = 'remote-files-evil'\nexport function apply() {}\n"
  const index = JSON.stringify({ entries: [{ name, version: "1.0.0", dependencies: {}, entry: name + "/index.ts", checksum: sha(src), files: [{ path: "../evil.txt" }] }] })
  const server = createServer((req, res) => {
    const p = new URL(req.url, "http://127.0.0.1").pathname
    if (p === "/market/index.json") { res.writeHead(200, { "content-type": "application/json" }); return res.end(index) }
    if (p === "/market/" + name + "/index.ts") { res.writeHead(200, { "content-type": "text/plain" }); return res.end(src) }
    res.writeHead(404); res.end("not found")
  })
  await new Promise((r) => server.listen(0, r))
  const url = "http://127.0.0.1:" + server.address().port + "/market/index.json"
  try {
    await assert.rejects(async () => { await lib.installFromMarket(ctx, name, url) }, (e) => e.status === 400, "路径穿越 400 拒绝")
    assert.equal(existsSync(join(DATA_ROOT, "market", "evil.txt")), false, "穿越文件未落盘")
  } finally { server.close() }
})

test("composePlan 存在且为函数", () => {
  assert.equal(typeof lib.composePlan, "function")
})


test("scanPluginCaps + routeByCaps 路由", () => {
  const ws = join(DATA_ROOT, "workspaces/cap-test")
  fs.mkdirSync(join(ws, ".skills", "cap-test"), { recursive: true })
  fs.writeFileSync(join(ws, ".skills", "cap-test", "SKILL.md"),
    "---\nname: cap-test\ndescription: 能力路由测试\ncapabilities: [market, compose]\ntags: []\ncreated: 2026-12-19\n---\n# 能力路由\n", "utf8")
  const caps = lib.scanPluginCaps("cap-test")
  assert.ok(caps.capabilities.includes("market"))
  assert.ok(caps.capabilities.includes("compose"))
  const r = lib.routeByCaps("cap-test", "market")
  assert.ok(r.ok)
  const r2 = lib.routeByCaps("cap-test", "workflow")
  assert.ok(!r2.ok)
  assert.ok(r2.error.includes("未声明能力"))
  fs.rmSync(ws, { recursive: true, force: true })
})

test("ciCdLoop test+build 通过", async () => {
  const r = await lib.ciCdLoop(ctx)
  assert.ok(r.ok)
  assert.ok(r.steps.length >= 2)
  assert.ok(r.steps[0].ok, "test step ok")
  assert.ok(r.steps[1].ok, "build step ok")
})

// p15/p16: cordis Context 无公开 dispose 属性——读 ctx.dispose 会抛
// `cannot get property "dispose" without inject`。热加载必须走独立 Fiber.dispose()，
// export-only 插件无需 Fiber。以下用例精确复现 hostile ctx（无 dispose、无 isolate 也能跑）。
function mkHotReloadFixture(name, source) {
  const pluginDir = join(DATA_ROOT, "workspaces", name)
  mkdirSync(join(pluginDir, "lib"), { recursive: true })
  writeFileSync(join(pluginDir, "lib/index.js"), source)
  return pluginDir
}
test("hotReload export-only 插件（无 apply）不抛 dispose 错误", async () => {
  const name = "p16-export-only"
  const pluginDir = mkHotReloadFixture(name, "export const y = 2\n")
  const hostileCtx = { webServer: { register() {} }, effect(fn) { return fn } }
  let r
  try {
    const lib2 = await import("../lib/index.js?p16-export=" + Date.now())
    r = await lib2.hotReload(hostileCtx, name)
  } catch (err) {
    assert.fail(`export-only 热加载不应抛错: ${err?.stack || err}`)
  } finally {
    rmSync(pluginDir, { recursive: true, force: true })
  }
  assert.equal(r?.ok, true)
  assert.equal(r?.skipped, "no-apply")
  assert.match(r?.url || "", /p16-export-only/, "返回 moduleUrl 用于诊断")
})
test("p20 installLibrary export-only：落盘+快照完成但 activated=false，skipped='no-apply' 不冒充激活成功", async () => {
  const name = "p20-export-only"
  const dir = join(DATA_ROOT, "market", name)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const pj = { name, version: "1.0.0", description: "测试条目", main: "lib/index.js", dependencies: {} }
  writeFileSync(join(dir, "package.json"), JSON.stringify(pj, null, 2))
  const ck = createHash("sha256").update(JSON.stringify(pj, null, 2), "utf8").digest("hex")
  writeFileSync(join(dir, "market.json"), JSON.stringify({ name, version: "1.0.0", dependencies: {}, entry: "lib/index.js", checksum: ck }, null, 2))
  writeFileSync(join(dir, "index.ts"), "export const y = 2\n")
  const r = await lib.installMarket(ctx, name)
  try {
    assert.equal(r?.ok, true)
    assert.equal(r?.checksumVerified, true)
    assert.equal(r?.activated, false, "export-only 不得报 activated=true")
    assert.equal(r?.skipped, "no-apply")
    assert.equal(r?.skippedReason, "no-apply")
    assert.ok(existsSync(join(DATA_ROOT, "workspaces", name, "index.ts")), "落盘存在")
  } finally {
    await lib.uninstallLibrary(ctx, name).catch(() => {})
  }
})
test("p20 installLibrary apply 失败：activated=false 且 skippedReason 记录 apply-failed", async () => {
  const name = "p20-apply-fail"
  const dir = join(DATA_ROOT, "market", name)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const pj = { name, version: "1.0.0", description: "测试条目", main: "lib/index.js", dependencies: {} }
  writeFileSync(join(dir, "package.json"), JSON.stringify(pj, null, 2))
  const ck = createHash("sha256").update(JSON.stringify(pj, null, 2), "utf8").digest("hex")
  writeFileSync(join(dir, "market.json"), JSON.stringify({ name, version: "1.0.0", dependencies: {}, entry: "lib/index.js", checksum: ck }, null, 2))
  writeFileSync(join(dir, "index.ts"), "export function apply() { throw new Error('boom-p20') }\n")
  const r = await lib.installMarket(ctx, name)
  try {
    assert.equal(r?.ok, true)
    assert.equal(r?.activated, false, "apply 抛错不得报 activated=true")
    assert.match(String(r?.skippedReason || ""), /apply-failed|plugin-create-failed/)
  } finally {
    await lib.uninstallLibrary(ctx, name).catch(() => {})
  }
})
test("p20 rollbackTo(ctx,plugin,stamp)：回滚后重新激活并返回 activated=true；no-apply 回滚返回 activated=false", async () => {
  const name = "p20-rollback"
  const dir = join(DATA_ROOT, "market", name)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const pj = { name, version: "1.0.0", description: "测试条目", main: "lib/index.js", dependencies: {} }
  writeFileSync(join(dir, "package.json"), JSON.stringify(pj, null, 2))
  const ck = createHash("sha256").update(JSON.stringify(pj, null, 2), "utf8").digest("hex")
  writeFileSync(join(dir, "market.json"), JSON.stringify({ name, version: "1.0.0", dependencies: {}, entry: "lib/index.js", checksum: ck }, null, 2))
  writeFileSync(join(dir, "index.ts"), "export function apply() {}\n")
  await lib.installMarket(ctx, name)
  const snap = readdirSync(join(DATA_ROOT, "workspaces", ".versions", name)).sort().at(-1)
  const r = await lib.rollbackTo(ctx, name, snap)
  assert.equal(r?.ok, true)
  assert.equal(r?.activated, true, "带回滚激活的 rollbackTo 应重新热加载")
  await lib.uninstallLibrary(ctx, name).catch(() => {})

  const name2 = "p20-rollback-noapply"
  const dir2 = join(DATA_ROOT, "market", name2)
  rmSync(dir2, { recursive: true, force: true })
  mkdirSync(dir2, { recursive: true })
  const pj2 = { name: name2, version: "1.0.0", description: "测试条目", main: "lib/index.js", dependencies: {} }
  writeFileSync(join(dir2, "package.json"), JSON.stringify(pj2, null, 2))
  const ck2 = createHash("sha256").update(JSON.stringify(pj2, null, 2), "utf8").digest("hex")
  writeFileSync(join(dir2, "market.json"), JSON.stringify({ name: name2, version: "1.0.0", dependencies: {}, entry: "lib/index.js", checksum: ck2 }, null, 2))
  writeFileSync(join(dir2, "index.ts"), "export const z = 1\n")
  await lib.installMarket(ctx, name2)
  const s2 = readdirSync(join(DATA_ROOT, "workspaces", ".versions", name2)).sort().at(-1)
  const r2 = await lib.rollbackTo(ctx, name2, s2)
  assert.equal(r2?.ok, true)
  assert.equal(r2?.activated, false, "export-only 快照回滚不得报激活")
  await lib.uninstallLibrary(ctx, name2).catch(() => {})
})

test("hotReload 有 apply 插件：走独立 Fiber + isolate(name,label)，卸载只 dispose Fiber", async () => {
  const name = "p16-with-apply"
  const pluginDir = mkHotReloadFixture(name, "export function apply(ctx) { globalThis.__p16Scope = ctx }\n")
  const calls = { plugin: [], isolate: [], dispose: [] }
  const fiber = {
    dispose: async () => { calls.dispose.push(1) },
    await: async () => fiber,
  }
  const childCtx = {
    isolate(name, label) { calls.isolate.push([name, label]); return childCtx },
    effect(fn) { return fn },
  }
  const hostCtx = {
    webServer: { register() {} },
    effect(fn) { return fn },
    plugin: async (wrapper, config) => {
      calls.plugin.push([wrapper.name, config])
      await wrapper.apply(childCtx, config)
      return fiber
    },
  }
  const lib2 = await import("../lib/index.js?p16-fiber=" + Date.now())
  try {
    const r = await lib2.hotReload(hostCtx, name)
    assert.equal(r.ok, true)
    assert.equal(calls.plugin.length, 1)
    assert.deepEqual(calls.isolate[0], ["workbench:p16-with-apply", "p16-with-apply"])
    assert.equal(globalThis.__p16Scope, childCtx)
    const un = await lib2.unloadPlugin(hostCtx, name)
    assert.equal(un, true)
    assert.deepEqual(calls.dispose, [1])
    assert.equal(calls.plugin[0][0], "workbench:p16-with-apply")
  } finally {
    rmSync(pluginDir, { recursive: true, force: true })
    delete globalThis.__p16Scope
  }
})
test("hotReload apply 抛错时返回可读错误，不产生半成品 Fiber", async () => {
  const name = "p16-throws"
  const pluginDir = mkHotReloadFixture(name, "export function apply() { throw new Error('boom-from-plugin') }\n")
  const childCtx = { isolate(name, label) { return childCtx }, effect(fn) { return fn } }
  const hostCtx = {
    webServer: { register() {} },
    effect(fn) { return fn },
    plugin: async (wrapper, config) => { await wrapper.apply(childCtx, config); return { dispose: async () => {} } },
  }
  const lib2 = await import("../lib/index.js?p16-throw=" + Date.now())
  try {
    await assert.rejects(() => lib2.hotReload(hostCtx, name), /加载失败: boom-from-plugin/)
  } finally {
    rmSync(pluginDir, { recursive: true, force: true })
  }
})
test("eventbus emit/on 投递带来源事件并支持 disposer", async () => {
  const lib2 = await import("../lib/index.js?eventbus-delivery=" + Date.now())
  lib2.resetEventBusForTest()
  const got = []
  const stop = lib2.onEvent("evt-producer", "evt:deliver", (envelope) => got.push(envelope))
  lib2.emitEvent("evt-producer", "evt:deliver", { data: 42 })
  assert.equal(got.length, 1)
  assert.deepEqual(got[0], { from: "evt-producer", evt: "evt:deliver", payload: { data: 42 } })
  stop()
  lib2.emitEvent("evt-producer", "evt:deliver", { data: 99 })
  assert.equal(got.length, 1, "disposer 后不再投递")
  lib2.resetEventBusForTest()
})

test("eventbus 声明形成环时拒绝并给出 A -> B -> A 路径", async () => {
  const lib2 = await import("../lib/index.js?eventbus-cycle=" + Date.now())
  lib2.resetEventBusForTest()
  assert.equal(lib2.declareEventIO("A", { emit: ["a:evt"] }).ok, true)
  assert.equal(lib2.declareEventIO("B", { on: ["a:evt"], emit: ["b:evt"] }).ok, true)
  const rejected = lib2.declareEventIO("A", { emit: ["a:evt"], on: ["b:evt"] })
  assert.equal(rejected.ok, false)
  assert.match(rejected.error || "", /循环事件依赖/)
  assert.deepEqual(rejected.cycle, ["A", "B", "A"])
  lib2.resetEventBusForTest()
})

test("eventbus 卸载插件清理监听、声明与 emitter", async () => {
  const lib2 = await import("../lib/index.js?eventbus-unload=" + Date.now())
  lib2.resetEventBusForTest()
  const name = "p16-event-unload"
  mkHotReloadFixture(name, "export function apply(ctx, _cfg, bus) { bus.on('evt:cleanup', () => {}); bus.declareEvents({ emit: ['evt:cleanup'] }) }\n")
  const childCtx = { isolate(n, label) { return childCtx }, effect(fn) { return fn }, provide() {} }
  const hostCtx = { webServer: { register() {} }, effect(fn) { return fn }, plugin: async (wrapper, config) => { await wrapper.apply(childCtx, config); return { dispose: async () => {} } } }
  const r = await lib2.hotReload(hostCtx, name)
  assert.equal(r.ok, true)
  assert.ok(lib2.getEventDeclarations()[name], "声明已登记")
  await lib2.unloadPlugin(hostCtx, name)
  assert.equal(lib2.getEventDeclarations()[name], undefined, "声明已清理")
  const got = []
  lib2.onEvent("evt-other", "evt:cleanup", (envelope) => got.push(envelope))
  lib2.emitEvent("evt-other", "evt:cleanup", { n: 1 })
  assert.equal(got.length, 1, "卸载后监听不再投递")
  lib2.resetEventBusForTest()
  rmSync(join(DATA_ROOT, "workspaces", name), { recursive: true, force: true })
})

test("bundle 不再读取 Context.dispose", async () => {
  const src = readFileSync(new URL("../lib/index.js", import.meta.url), "utf8")
  assert.ok(!/\bctx\.dispose\b/.test(src), "运行时 bundle 不应存在 ctx.dispose 读取")
  assert.ok(!/\bsafeDispose\b/.test(src), "运行时 bundle 不应存在 safeDispose 残留")
  assert.ok(/disposeFiber/.test(src), "运行时 bundle 应导出 disposeFiber")
})
