/* P31：流程工作台数据面 —— flow.json 指标、人工 done 写回、pitfalls 只读、task-ledger 只读解析 */
import { test } from "node:test"
import assert from "node:assert/strict"
import fs, { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const DATA_ROOT = mkdtempSync(join(tmpdir(), "pdw-p31-data-"))
const VAULT = mkdtempSync(join(tmpdir(), "pdw-p31-vault-"))
const PITFALLS = join(mkdtempSync(join(tmpdir(), "pdw-p31-pit-")), "pitfalls.jsonl")
process.env.PDW_DATA_ROOT = DATA_ROOT
process.env.PDW_VAULT_DIR = VAULT
process.env.PDW_PITFALL_FILE = PITFALLS
process.on("exit", () => { for (const d of [DATA_ROOT, VAULT, join(PITFALLS, "..")]) { try { rmSync(d, { recursive: true, force: true }) } catch {} } })

mkdirSync(join(VAULT, "台账"), { recursive: true })
writeFileSync(join(VAULT, "台账", "flow.json"), JSON.stringify({
  title: "测试流程", updated: "2026-01-01T00:00:00.000Z",
  mainlines: [{ id: "demo", name: "示例", metrics: [{ label: "指标", value: "1" }], tasks: [{ id: "t1", title: "任务一", done: false, note: "" }] }],
}), "utf8")
writeFileSync(PITFALLS, [
  JSON.stringify({ topic: "活跃坑", section: "测试", rootCause: "因", fix: "法" }),
  JSON.stringify({ topic: "已解决坑", status: "resolved" }),
].join("\n") + "\n", "utf8")

mkdirSync(join(DATA_ROOT, "ledger", "owners"), { recursive: true })
mkdirSync(join(DATA_ROOT, "ledger", "history"), { recursive: true })
// 真实 task-ledger 契约：tasks 以任务号为键，值里不带 id 字段（回归：曾误用 Object.values 导致在办全空）
writeFileSync(join(DATA_ROOT, "ledger", "pool.json"), JSON.stringify({ tasks: { a: { title: "池中任务", status: "doing", owner_name: "@YG", updated: "2026-12-31" } } }), "utf8")
writeFileSync(join(DATA_ROOT, "ledger", "owners.json"), JSON.stringify({ workers: { w: { file: "w.json" } } }), "utf8")
writeFileSync(join(DATA_ROOT, "ledger", "owners", "w.json"), JSON.stringify({ tasks: { b: { title: "名下任务", status: "open", owner_name: "@Aletes" } } }), "utf8")
const H = "Finished | Created | Title | Category | Tags | Owner | Owner Name | Creator | Creator Name | Summary | Result"
writeFileSync(join(DATA_ROOT, "ledger", "history", "202612.md"), `# 2026-12\n| ${H} |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |\n| 12-31 | 12-30 | 结案任务 | 开发 | 测试 | @YG | @YG | @YG | @YG | 摘要 | done |\n`, "utf8")

const lib = await import("../lib/index.js")

test("readLedger：只读合并 pool + owners，解析结案表", () => {
  const lg = lib.readLedger()
  const active = lg.active.map((t) => t.title)
  assert.ok(active.includes("池中任务") && active.includes("名下任务"), "应同时读到池和名下的在办任务: " + active.join(","))
  assert.equal(lg.active.length, 2, "同 id 去重")
  assert.deepEqual(lg.active.map((t) => t.id).sort(), ["a", "b"], "id 回退取 tasks 对象的键")
  assert.equal(lg.active.find((t) => t.id === "b").owner, "@Aletes", "owner_name 优先于 uuid")
  assert.equal(lg.history[0].title, "结案任务")
  assert.equal(lg.history[0].result, "done")
  assert.equal(lg.counts.active, 2)
  assert.ok(lg.counts.done >= 1)
  assert.match(lg.dir, /ledger$/)
})

test("vaultFlow：返回 flow 指标 + 活跃 pitfalls + ledger", () => {
  const r = lib.vaultFlow()
  assert.equal(r.title, "测试流程")
  assert.equal(r.mainlines[0].metrics[0].value, "1")
  assert.deepEqual(r.pitfalls.map((p) => p.topic), ["活跃坑"], "resolved 坑不显示")
  assert.equal(r.ledger.counts.active, 2)
})

test("vaultFlowToggle：done 写回 flow.json，保留指标/来源，不碰 ledger", () => {
  const r = lib.vaultFlowToggle({ lineId: "demo", taskId: "t1", done: true })
  assert.equal(r.ok, true)
  const disk = JSON.parse(readFileSync(join(VAULT, "台账", "flow.json"), "utf8"))
  const t = disk.mainlines[0].tasks[0]
  assert.equal(t.done, true)
  assert.equal(disk.mainlines[0].metrics[0].value, "1", "写回不得丢掉指标")
  assert.ok(disk.updated)
  const pool = JSON.parse(readFileSync(join(DATA_ROOT, "ledger", "pool.json"), "utf8"))
  assert.equal(pool.tasks.a.status, "doing", "不能绕过 CLI 改 ledger")
  const back = lib.vaultFlowToggle({ lineId: "demo", taskId: "t1", done: false })
  assert.equal(back.flow.mainlines[0].tasks[0].done, false)
})

test("vaultFlowToggle：未知主线/任务返回 404，不是静默成功", () => {
  assert.throws(() => lib.vaultFlowToggle({ lineId: "nope", taskId: "t1", done: true }), (e) => e.status === 404)
  assert.throws(() => lib.vaultFlowToggle({ lineId: "demo", taskId: "nope", done: true }), (e) => e.status === 404)
})

test("host 路由源码：/vault/flow 与 /vault/flow/task 注册并调用数据面", () => {
  const src = fs.readFileSync(new URL("../lib/index.js", import.meta.url), "utf8")
  assert.ok(/part === '\/vault\/flow'/.test(src))
  assert.ok(/part === '\/vault\/flow\/task'/.test(src))
  assert.ok(/vaultFlowToggle\(body\)/.test(src))
  assert.ok(/readLedger/.test(src))
})

test("client 源码：流程工作台 tab、台账视图、来源展示", () => {
  const src = fs.readFileSync(new URL("../lib/client.js", import.meta.url), "utf8")
  assert.ok(/const FLOW_ID = 'plugin-dev:flow'/.test(src), "流程工作台 tab 定义并注册")
  assert.ok(/api\('\/vault\/flow'\)/.test(src), "GET 流程数据")
  assert.ok(/api\('\/vault\/flow\/task'/.test(src), "POST 任务写回")
  assert.ok(/任务台账/.test(src) && /flow\.ledger/.test(src), "台账 chip 与数据")
  assert.ok(/l\.sources/.test(src) && /数据源/.test(src), "每条主线显示数据源")
  assert.ok(/view === 'ledger'/.test(src) && /最近结案/.test(src), "台账视图包含在办与结案")
})
