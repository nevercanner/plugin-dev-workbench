/* P32：年度回顾自动归档触发器 —— turn/end、compaction/* 触发、防抖、节流、每日刷新、dispose、禁用开关、源码接线断言 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"

const HERE = dirname(fileURLToPath(import.meta.url))
const mod = await import("../lib/index.js")
const { createArchiveTrigger } = mod

function harness(extra = {}) {
  const calls = []
  const clock = { t: 1_000_000 }
  const spawn = (bin, args, opts) => {
    calls.push({ bin, args, opts })
    return { on() {}, unref() {} }
  }
  const tr = createArchiveTrigger({ spawn, now: () => clock.t, debounceMs: 5, minIntervalMs: 30000, refreshEveryMs: 86400000, nodeBin: "NODE", archiveScript: "A.mjs", refreshScript: "R.mjs", toastFn: () => ({ ok: false, error: "test-stub" }), alertsFile: "", ...extra })
  return { calls, clock, tr }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const archives = (calls) => calls.filter((c) => c.args[0] === "A.mjs")
const refreshes = (calls) => calls.filter((c) => c.args[0] === "R.mjs")

test("turn/end 防抖后只起一个 archive 子进程（detached + ELECTRON_RUN_AS_NODE）", async () => {
  const { calls, tr } = harness()
  tr.onEvent({}, { type: "assistant/message" })
  tr.onEvent({}, { type: "turn/start" })
  await sleep(30)
  assert.equal(calls.length, 0, "无关事件不触发")
  tr.onEvent({}, { type: "turn/end" })
  tr.onEvent({}, { type: "turn/end" })
  await sleep(40)
  assert.equal(archives(calls).length, 1, "连续 turn/end 防抖合并为一次")
  const a = archives(calls)[0]
  assert.deepEqual(a.args, ["A.mjs", "--quiet"])
  assert.equal(a.opts.detached, true)
  assert.equal(a.opts.env.ELECTRON_RUN_AS_NODE, "1")
  assert.equal(a.bin, "NODE")
})

test("compaction/* 也触发归档；p33 起 runNow 不再启动 refresh（刷新已解耦到独立调度器）", async () => {
  const { calls, tr, clock } = harness()
  tr.onEvent({}, { type: "compaction/summary" })
  await sleep(40)
  assert.equal(archives(calls).length, 1)
  assert.equal(refreshes(calls).length, 0, "归档触发链不得再顺带启动 refresh")
  clock.t += 31000
  tr.onEvent({}, { type: "turn/end" })
  await sleep(40)
  assert.equal(archives(calls).length, 2, "过节流窗口后再次归档")
  assert.equal(refreshes(calls).length, 0)
  clock.t += 86400000
  tr.onEvent({}, { type: "turn/end" })
  await sleep(40)
  assert.equal(archives(calls).length, 3)
  assert.equal(refreshes(calls).length, 0, "跨过 24h 后归档链仍不启动 refresh")
  assert.equal(tr.stats.refreshes, undefined, "触发器 stats 不再有 refreshes 计数")
})

test("节流窗口内跳过；窗口过后恢复", async () => {
  const { calls, tr, clock } = harness()
  tr.onEvent({}, { type: "turn/end" })
  await sleep(40)
  assert.equal(archives(calls).length, 1)
  clock.t += 10000
  tr.onEvent({}, { type: "turn/end" })
  await sleep(40)
  assert.equal(archives(calls).length, 1, "10s < 30s 节流窗口")
  assert.ok(tr.stats.skipped >= 1)
  clock.t += 25000
  tr.onEvent({}, { type: "turn/end" })
  await sleep(40)
  assert.equal(archives(calls).length, 2)
})

test("dispose 取消待触发的防抖定时器", async () => {
  const { calls, tr } = harness({ debounceMs: 60 })
  tr.onEvent({}, { type: "turn/end" })
  tr.dispose()
  await sleep(120)
  assert.equal(calls.length, 0)
})

test("PDW_ARCHIVE_DISABLE 语义：disabled 时事件与 runNow 都不起进程", async () => {
  const { calls, tr } = harness({ disabled: true })
  tr.onEvent({}, { type: "turn/end" })
  await sleep(30)
  assert.equal(tr.runNow("manual"), false)
  assert.equal(calls.length, 0)
  assert.equal(tr.stats.skipped, 2)
})

test("宿主源码接线：apply 内 ctx.on('session/event') 且启动补偿 runNow('host-start')", () => {
  const src = readFileSync(join(HERE, "..", "src", "index.ts"), "utf8")
  assert.ok(/ctx\.on\('session\/event',\s*\(session: any, event: any\) => trigger\.onEvent\(session, event\)\)/.test(src), "apply 订阅 session/event")
  assert.ok(/trigger\.runNow\('host-start'\)/.test(src), "宿主启动补偿归档")
  assert.ok(/D:\/桌面\/我的资料库\/工具\/年度回顾\/archive\.mjs/.test(src), "默认归档脚本路径")
  assert.ok(/D:\/桌面\/我的资料库\/工具\/年度回顾\/refresh\.mjs/.test(src), "默认刷新脚本路径")
  assert.ok(/PDW_ARCHIVE_DISABLE/.test(src) && /ELECTRON_RUN_AS_NODE: '1'/.test(src), "开关与 Electron 子进程 env")
  assert.ok(/if \(typeof off === 'function'\) off\(\)/.test(src), "disposer 注销监听")
})

test("spawn 失败与子进程 exit/error 都有日志与状态落盘，不静默吞错", async () => {
  const { EventEmitter } = await import("node:events")
  const { mkdtempSync, readFileSync: rf, existsSync } = await import("node:fs")
  const { tmpdir } = await import("node:os")
  const dir = mkdtempSync(join(tmpdir(), "pdw-p32-status-"))
  const statusFile = join(dir, "status.json")
  // 1) spawn 同步抛错：计入 errors/lastError 并写状态文件；只起 archive 一个子进程
  const bad = createArchiveTrigger({ spawn: () => { throw new Error("ENOENT boom") }, now: () => 5000, nodeBin: "NODE", archiveScript: "A.mjs", statusFile, toastFn: () => ({ ok: false, error: "test-stub" }) })
  assert.equal(bad.runNow("host-start"), true)
  assert.equal(bad.stats.errors, 1, "archive spawn 抛错计入 errors（不再有顺带 refresh）")
  assert.match(String(bad.stats.lastError?.message), /ENOENT boom/)
  const s1 = JSON.parse(rf(statusFile, "utf8"))
  assert.equal(s1.stats.lastError.tag, "archive")
  assert.ok(s1.stats.lastError.at === 5000)
  assert.equal(bad.alerts.length, 1, "spawn 抛错必须产生一条告警记录")
  assert.equal(bad.alerts[0].kind, "spawn-failed")
  assert.equal(bad.alerts[0].delivered.toast.ok, false, "toast 失败如实记录且不递归告警")
  // 2) 子进程异步 error + exit：记录退出码并回写
  const kids = []
  const spawn = () => { const e = new EventEmitter(); e.pid = 4242; kids.push(e); return e }
  const tr = createArchiveTrigger({ spawn, now: () => 9000, nodeBin: "NODE", archiveScript: "A.mjs", statusFile, toastFn: () => ({ ok: false, error: "test-stub" }) })
  tr.runNow("turn/end")
  assert.equal(kids.length, 1, "只有 archive 一个子进程")
  kids[0].emit("error", new Error("EACCES spawn"))
  kids[0].emit("exit", 0, null)
  assert.equal(tr.stats.errors, 1)
  assert.equal(tr.stats.lastExit.tag, "archive")
  assert.equal(tr.stats.lastExit.code, 0)
  const s2 = JSON.parse(rf(statusFile, "utf8"))
  const a = s2.runs.find((r) => r.tag === "archive")
  assert.equal(a.exitCode, 0)
  assert.equal(a.pid, 4242)
  assert.ok(existsSync(statusFile))
  assert.equal(tr.alerts.filter((x) => x.kind === "spawn-error").length, 1, "child error 告警一次")
})
