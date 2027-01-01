/* P33：事件类型计数、独立刷新调度器、失败告警三类路径 + 恢复 + toast 失败不递归 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { EventEmitter } from "node:events"
import { mkdtempSync, readFileSync, existsSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"
const HERE = dirname(fileURLToPath(import.meta.url))
const mod = await import("../lib/index.js")
const { createArchiveTrigger, createRefreshScheduler } = mod
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const tmp = () => mkdtempSync(join(tmpdir(), "pdw-p33-"))

test("eventsByType 记录精确事件名；compactionEvents 聚合；无关事件不触发归档", async () => {
  const calls = []
  const spawn = (bin, args) => { calls.push(args); return { on() {}, unref() {} } }
  const tr = createArchiveTrigger({ spawn, now: () => 1000, debounceMs: 5, minIntervalMs: 0, nodeBin: "N", archiveScript: "A.mjs", toastFn: () => ({ ok: true }), alertsFile: "" })
  tr.onEvent({}, { type: "assistant/message" })
  tr.onEvent({}, { type: "assistant/message" })
  tr.onEvent({}, { type: "compaction/start" })
  await sleep(30)
  tr.onEvent({}, { type: "compaction/end" })
  await sleep(30)
  assert.equal(tr.stats.eventsByType["assistant/message"], 2)
  assert.equal(tr.stats.eventsByType["compaction/start"], 1)
  assert.equal(tr.stats.eventsByType["compaction/end"], 1)
  assert.equal(tr.stats.eventsByType["compaction/*"], undefined, "不得用字面量 compaction/* 做键")
  assert.equal(tr.stats.compactionEvents, 2)
  assert.equal(tr.stats.lastEvent, "compaction/end")
  assert.ok(tr.stats.lastEventAt === 1000)
  assert.equal(calls.length, 2, "两次 compaction 事件各触发一次归档；无关事件不触发")
})

test("refresh 调度器：假时钟下按间隔独立运行，与 archive 触发器无关；dispose 清理定时器", async () => {
  const calls = []
  const kids = []
  const spawn = (bin, args, opts) => { calls.push({ args, opts }); const e = new EventEmitter(); e.pid = 100 + calls.length; kids.push(e); return e }
  const clock = { t: 5_000_000 }
  const dir = tmp()
  const statusFile = join(dir, "refresh-status.json")
  const rs = createRefreshScheduler({ spawn, now: () => clock.t, intervalMs: 1000, checkMs: 100, nodeBin: "N", refreshScript: "R.mjs", statusFile, disabled: false })
  rs.tick()
  assert.equal(calls.length, 1, "首次 tick 到期即启动")
  assert.equal(rs.stats.runs, 1)
  clock.t += 500
  rs.tick()
  assert.equal(calls.length, 1, "未到间隔不重复启动")
  clock.t += 600
  rs.tick()
  assert.equal(calls.length, 1, "上一轮仍在运行：到间隔也不并发起第二个子进程")
  assert.equal(rs.stats.busySkips, 1)
  assert.equal(rs.stats.runs, 1)
  kids[0].emit("exit", 0, null)
  assert.equal(rs.runs[0].exitCode, 0)
  rs.tick()
  assert.equal(calls.length, 2, "上一轮退出后，下一次到期检查补跑")
  assert.equal(rs.stats.runs, 2)
  assert.equal(rs.runs[1].reason, "interval-due")
  kids[1].emit("exit", 0, null)
  assert.deepEqual(calls[0].args, ["R.mjs", "--quiet"])
  assert.equal(calls[0].opts.env.ELECTRON_RUN_AS_NODE, "1")
  const s = JSON.parse(readFileSync(statusFile, "utf8"))
  assert.equal(s.intervalMs, 1000)
  assert.equal(s.stats.checks, 4)
  assert.equal(s.stats.runs, 2)
  // 真实短间隔定时器（子进程 2ms 后退出，避免 in-flight 闸挡住后续 tick）
  const realSpawn = (bin, args) => { const e = new EventEmitter(); e.pid = 900 + calls.length; setTimeout(() => e.emit("exit", 0, null), 2); return e }
  const real = createRefreshScheduler({ spawn: realSpawn, intervalMs: 25, checkMs: 10, nodeBin: "N", refreshScript: "R.mjs", disabled: false })
  real.start()
  // P34：不再用固定 90ms 墙钟赌机器速度——轮询等到「至少 3 次 tick 且至少 2 次运行」再 dispose，超时 2s 判失败
  const deadline = Date.now() + 2000
  while (Date.now() < deadline && !(real.stats.checks >= 3 && real.stats.runs >= 2)) await sleep(5)
  real.dispose()
  const checksAtDispose = real.stats.checks
  assert.ok(checksAtDispose >= 3, "setInterval 持续 tick（2s 内等到 ≥3 次）：" + checksAtDispose)
  assert.ok(real.stats.runs >= 2, "短间隔下真实重复运行（2s 内等到 ≥2 次）：" + real.stats.runs)
  await sleep(80)
  assert.equal(real.stats.checks, checksAtDispose, "dispose 后定时器不再 tick")
  // 禁用语义
  const off = createRefreshScheduler({ spawn, intervalMs: 1, checkMs: 10, disabled: true, nodeBin: "N", refreshScript: "R.mjs" })
  off.tick(); off.tick()
  assert.equal(off.stats.runs, 0)
  assert.equal(off.stats.skipped, 2)
  rmSync(dir, { recursive: true, force: true })
})

test("告警：spawn 同步抛错 / child error / 非零退出与信号 三类路径落盘并记录 toast 投递；恢复后写 recovered", async () => {
  const dir = tmp()
  const alertsFile = join(dir, "告警", "alerts.jsonl")
  const toastCalls = []
  const clock = { t: 1_000_000 }
  let mode = "throw"
  const kids = []
  const spawn = () => {
    if (mode === "throw") throw new Error("ENOENT: 无效脚本路径")
    const e = new EventEmitter(); e.pid = 700 + kids.length; kids.push(e); return e
  }
  const tr = createArchiveTrigger({ spawn, now: () => clock.t, minIntervalMs: 0, debounceMs: 1, nodeBin: "N", archiveScript: "bad.mjs", alertsFile, toastFn: (title, msg) => { toastCalls.push({ title, msg }); return { ok: true, exitCode: 0 } } })
  // 1) spawn 同步抛错
  tr.runNow("host-start")
  assert.equal(tr.alerts.at(-1).kind, "spawn-failed")
  assert.equal(tr.alerts.at(-1).delivered.file, true)
  assert.equal(tr.alerts.at(-1).delivered.toast.ok, true)
  // 2) child error 事件
  mode = "child"
  clock.t += 10
  tr.runNow("turn/end")
  kids.at(-1).emit("error", new Error("EACCES spawn 失败"))
  assert.equal(tr.alerts.at(-1).kind, "spawn-error")
  assert.match(tr.alerts.at(-1).message, /EACCES/)
  // 3) 非零退出
  clock.t += 10
  tr.runNow("turn/end")
  kids.at(-1).emit("exit", 3, null)
  assert.equal(tr.alerts.at(-1).kind, "nonzero-exit")
  assert.equal(tr.alerts.at(-1).exitCode, 3)
  // 4) 信号退出
  clock.t += 10
  tr.runNow("turn/end")
  kids.at(-1).emit("exit", null, "SIGTERM")
  assert.equal(tr.alerts.at(-1).kind, "signal-exit")
  assert.equal(tr.alerts.at(-1).signal, "SIGTERM")
  // 5) 恢复：exit 0 → recovered 记录
  clock.t += 10
  tr.runNow("turn/end")
  kids.at(-1).emit("exit", 0, null)
  assert.equal(tr.alerts.at(-1).kind, "recovered")
  assert.equal(tr.stats.recoveries, 1)
  assert.equal(tr.stats.errors, 4)
  const lines = readFileSync(alertsFile, "utf8").trim().split("\n").map((l) => JSON.parse(l))
  assert.equal(lines.length, 5)
  assert.deepEqual(lines.map((x) => x.kind), ["spawn-failed", "spawn-error", "nonzero-exit", "signal-exit", "recovered"])
  for (const x of lines.slice(0, 4)) { assert.ok(x.reason && x.at && x.tag === "archive"); assert.equal(x.delivered.toast.ok, true) }
  assert.ok(existsSync(join(dir, "告警", "告警.md")))
  assert.match(readFileSync(join(dir, "告警", "告警.md"), "utf8"), /当前未恢复告警：0 条/)
  assert.equal(toastCalls.length, 4, "每次失败告警尝试一次 toast；恢复不打扰")
  rmSync(dir, { recursive: true, force: true })
})

test("toast 自身失败（返回失败或抛错）不递归告警、不崩溃，文件兜底仍在", () => {
  const dir = tmp()
  const alertsFile = join(dir, "alerts.jsonl")
  const tr = createArchiveTrigger({ spawn: () => { throw new Error("boom") }, now: () => 42, minIntervalMs: 0, nodeBin: "N", archiveScript: "x.mjs", alertsFile, toastFn: () => { throw new Error("toast exploded") } })
  assert.doesNotThrow(() => tr.runNow("manual"))
  assert.equal(tr.alerts.length, 1)
  assert.equal(tr.alerts[0].kind, "spawn-failed")
  assert.equal(tr.alerts[0].delivered.file, true)
  assert.equal(tr.alerts[0].delivered.toast.ok, false)
  assert.match(tr.alerts[0].delivered.toast.error, /toast exploded/)
  assert.ok(existsSync(alertsFile))
  rmSync(dir, { recursive: true, force: true })
})

test("宿主源码接线：独立刷新 effect、告警常量、runNow 不再启动 refresh", () => {
  const src = readFileSync(join(HERE, "..", "src", "index.ts"), "utf8")
  assert.ok(/annual-refresh-scheduler/.test(src) && /createRefreshScheduler\(\{ statusFile: REFRESH_STATUS, alertsFile: ALERTS_FILE, toastScript: TOAST_SCRIPT \}\)/.test(src), "apply 挂独立刷新调度器并接统一告警通道")
  assert.ok(/refreshScheduler\.dispose\(\)/.test(src), "dispose 清理刷新定时器")
  assert.ok(/alertsFile: ALERTS_FILE, toastScript: TOAST_SCRIPT/.test(src), "归档触发器接告警文件与 toast 脚本")
  assert.ok(/PDW_REFRESH_INTERVAL_MS/.test(src) && /PDW_REFRESH_DISABLE/.test(src), "刷新间隔与禁用开关可配置")
  assert.ok(/D:\/桌面\/我的资料库\/台账\/告警\/alerts\.jsonl/.test(src), "默认告警落盘路径")
  assert.ok(!/launch\(refreshScript, 'refresh', reason\)/.test(src), "runNow 不再顺带启动 refresh")
  assert.ok(/alerts, openAlerts: openAlertCount\(alerts\)/.test(src), "vaultFlow 返回告警供 UI 回读")
})

test("FlowPanel 告警视图：⚠ 告警 chip、view === 'alerts'、展示投递结果与恢复记录", () => {
  const client = readFileSync(join(HERE, "..", "src", "client", "index.ts"), "utf8")
  assert.ok(/view === 'alerts'/.test(client) && /⚠ 告警 ' \+ Number\(flow\.openAlerts/.test(client), "告警 chip 显示未恢复数量")
  assert.ok(/flow\.alerts \|\| \[\]/.test(client) && /delivered\?\.toast\?\.ok/.test(client), "告警视图回读 alerts 与 toast 投递结果")
  assert.ok(/a\.kind === 'recovered'/.test(client), "恢复记录在 UI 中有区分")
})
