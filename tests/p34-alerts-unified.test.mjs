/* P34：告警通道统一覆盖 refresh 调度与离线 scheduled-run；跨 tag 未恢复计数；共享 helper 不递归 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { EventEmitter } from "node:events"
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, dirname } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { spawnSync } from "node:child_process"

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, "..")
const mod = await import("../lib/index.js")
const alertsMod = await import("../lib/alerts.js")
const { createArchiveTrigger, createRefreshScheduler } = mod
const { createAlertChannel, openAlertCount } = alertsMod
const readLines = (f) => readFileSync(f, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l))

test("P34 refresh 调度：spawn 抛错 / child error / 非零退出 / 信号退出全部落盘+toast，成功后 recovered", () => {
  const dir = mkdtempSync(join(tmpdir(), "pdw-p34-refresh-"))
  const alertsFile = join(dir, "告警", "alerts.jsonl")
  const statusFile = join(dir, "refresh-status.json")
  const clock = { t: 10_000_000 }
  let mode = "throw"
  const kids = []
  const toastCalls = []
  const spawn = () => {
    if (mode === "throw") throw new Error("P34 spawn 同步失败")
    const e = new EventEmitter(); e.pid = 800 + kids.length; kids.push(e); return e
  }
  const rs = createRefreshScheduler({
    spawn, now: () => clock.t, intervalMs: 1000, checkMs: 100, nodeBin: "N", refreshScript: "R.mjs",
    statusFile, alertsFile, disabled: false, toastFn: (title, msg) => { toastCalls.push({ title, msg }); return { ok: true, exitCode: 0 } },
  })
  // 1) spawn 同步抛错
  rs.tick()
  assert.equal(rs.alerts?.length ?? readLines(alertsFile).length, 1)
  let lines = readLines(alertsFile)
  assert.equal(lines.at(-1).kind, "spawn-failed")
  assert.equal(lines.at(-1).tag, "refresh")
  assert.equal(lines.at(-1).reason, "initial-due")
  assert.equal(lines.at(-1).delivered.file, true)
  assert.equal(lines.at(-1).delivered.toast.ok, true)
  assert.equal(rs.stats.alerts, 1)
  // 2) child error
  mode = "child"
  clock.t += 2000; rs.tick(); kids.at(-1).emit("error", new Error("P34 EACCES child error"))
  assert.equal(readLines(alertsFile).at(-1).kind, "spawn-error")
  assert.match(readLines(alertsFile).at(-1).message, /EACCES/)
  // 3) 非零退出
  clock.t += 2000; rs.tick(); kids.at(-1).emit("exit", 7, null)
  assert.equal(readLines(alertsFile).at(-1).kind, "nonzero-exit")
  assert.equal(readLines(alertsFile).at(-1).exitCode, 7)
  // 4) 信号退出
  clock.t += 2000; rs.tick(); kids.at(-1).emit("exit", null, "SIGTERM")
  assert.equal(readLines(alertsFile).at(-1).kind, "signal-exit")
  assert.equal(readLines(alertsFile).at(-1).signal, "SIGTERM")
  assert.equal(openAlertCount(readLines(alertsFile)), 4, "同一 tag 四次失败 → 未恢复 4 条")
  // 5) 恢复：exit 0 → recovered，未恢复归零
  clock.t += 2000; rs.tick(); kids.at(-1).emit("exit", 0, null)
  lines = readLines(alertsFile)
  assert.deepEqual(lines.map((x) => x.kind), ["spawn-failed", "spawn-error", "nonzero-exit", "signal-exit", "recovered"])
  assert.ok(lines.every((x) => x.tag === "refresh"))
  assert.equal(openAlertCount(lines), 0)
  assert.equal(rs.stats.alerts, 4)
  assert.equal(rs.stats.recoveries, 1)
  assert.equal(rs.stats.errors, 4)
  assert.equal(toastCalls.length, 4, "每次失败尝试一次 toast；恢复不打扰")
  assert.ok(toastCalls.every((c) => /refresh/.test(c.title) && /DSH 年度回顾告警/.test(c.title)))
  assert.ok(existsSync(join(dir, "告警", "告警.md")))
  const md = readFileSync(join(dir, "告警", "告警.md"), "utf8")
  assert.match(md, /当前未恢复告警：0 条/)
  assert.match(md, /\| spawn-failed \| refresh \| initial-due \|/)
  rmSync(dir, { recursive: true, force: true })
})

test("P34 跨路径隔离：archive 恢复不清 refresh 未恢复；toast 抛错只记录不递归", () => {
  const dir = mkdtempSync(join(tmpdir(), "pdw-p34-cross-"))
  const alertsFile = join(dir, "alerts.jsonl")
  const toastCalls = []
  const toastFn = (title, msg) => { toastCalls.push(title); if (/refresh/.test(title)) throw new Error("toast exploded for refresh"); return { ok: true } }
  const clock = { t: 20_000_000 }
  // archive 先失败（toast 正常），再 refresh 失败（toast 抛错只记录），然后 archive 恢复
  const kidsA = []
  let modeA = "throw"
  const spawnA = () => { if (modeA === "throw") throw new Error("archive boom"); const e = new EventEmitter(); e.pid = 1; kidsA.push(e); return e }
  const tr = createArchiveTrigger({ spawn: spawnA, now: () => clock.t, minIntervalMs: 0, nodeBin: "N", archiveScript: "A.mjs", alertsFile, toastFn })
  tr.runNow("host-start")
  assert.equal(tr.alerts.at(-1).kind, "spawn-failed")
  modeA = "ok"; clock.t += 10; tr.runNow("turn/end"); kidsA.at(-1).emit("exit", 0, null)
  assert.equal(tr.alerts.at(-1).kind, "recovered")
  assert.equal(openAlertCount(readLines(alertsFile)), 0)
  // refresh 失败：spawn 抛错，toastFn 抛错 → delivered.toast.ok=false 且有 error，无递归新增
  const rs = createRefreshScheduler({ spawn: () => { throw new Error("refresh boom") }, now: () => clock.t, intervalMs: 1000, checkMs: 100, nodeBin: "N", refreshScript: "R.mjs", alertsFile, disabled: false, toastFn })
  rs.tick()
  const lines = readLines(alertsFile)
  const last = lines.at(-1)
  assert.equal(last.kind, "spawn-failed")
  assert.equal(last.tag, "refresh")
  assert.equal(last.delivered.file, true)
  assert.equal(last.delivered.toast.ok, false)
  assert.match(last.delivered.toast.error, /toast exploded/)
  assert.equal(openAlertCount(lines), 1, "refresh 未恢复 1 条")
  // archive 再失败再恢复：只清 archive 自己，refresh 仍未恢复
  modeA = "throw"; clock.t += 10; tr.runNow("turn/end")
  assert.equal(openAlertCount(readLines(alertsFile)), 2)
  modeA = "ok"; clock.t += 10; tr.runNow("turn/end"); kidsA.at(-1).emit("exit", 0, null)
  assert.equal(openAlertCount(readLines(alertsFile)), 1, "archive recovered 不影响 refresh 未恢复")
  assert.equal(readLines(alertsFile).at(-1).tag, "archive")
  assert.equal(readLines(alertsFile).at(-1).kind, "recovered")
  rmSync(dir, { recursive: true, force: true })
})

test("P34 离线 scheduled-run：archive 失败 exit1 + 告警落盘/toast，成功 recovered；refresh 失败同样告警", () => {
  const dir = mkdtempSync(join(tmpdir(), "pdw-p34-offline-"))
  const statusFile = join(dir, "scheduler-status.json")
  const alertsFile = join(dir, "告警", "alerts.jsonl")
  const toastPs1 = join(dir, "fake-toast.ps1")
  writeFileSync(toastPs1, "param([string]$Title='',[string]$Message='')\nWrite-Output 'toast-ok'\nexit 0\n", "utf8")
  const script = join(dir, "fake-job.mjs")
  writeFileSync(script, "process.exit(Number(process.env.PDW_TEST_EXIT_CODE || 0))\n", "utf8")
  const runner = "D:/桌面/我的资料库/工具/年度回顾/scheduled-run.mjs"
  assert.ok(existsSync(runner), "离线入口存在")
  const envBase = { ...process.env, PDW_SCHEDULER_STATUS: statusFile, PDW_ALERTS_FILE: alertsFile, PDW_TOAST_SCRIPT: toastPs1, PDW_ALERT_MODULE: pathToFileURL(join(ROOT, "lib", "alerts.js")).href, PDW_TOAST_TIMEOUT_MS: "15000" }
  // archive 失败：exit 3 → runner exit 1，alerts 一条 nonzero-exit tag scheduled-archive
  let r = spawnSync(process.execPath, [runner, "archive"], { env: { ...envBase, PDW_ARCHIVE_SCRIPT: script, PDW_TEST_EXIT_CODE: "3" }, encoding: "utf8", timeout: 30000 })
  assert.equal(r.status, 1, "失败时离线入口 exit 1: " + r.stderr)
  let lines = readLines(alertsFile)
  assert.equal(lines.length, 1)
  assert.equal(lines[0].kind, "nonzero-exit")
  assert.equal(lines[0].tag, "scheduled-archive")
  assert.equal(lines[0].reason, "windows-task-scheduler/archive")
  assert.equal(lines[0].exitCode, 3)
  assert.equal(lines[0].delivered.file, true)
  assert.equal(lines[0].delivered.toast.ok, true, "toast 脚本调用成功: " + JSON.stringify(lines[0].delivered))
  assert.equal(openAlertCount(lines), 1)
  let st = JSON.parse(readFileSync(statusFile, "utf8"))
  assert.equal(st.lastArchive.exitCode, 3)
  assert.equal(st.stats.errors, 1)
  // archive 成功：runner exit 0，补 recovered，未恢复归零
  r = spawnSync(process.execPath, [runner, "archive"], { env: { ...envBase, PDW_ARCHIVE_SCRIPT: script, PDW_TEST_EXIT_CODE: "0" }, encoding: "utf8", timeout: 30000 })
  assert.equal(r.status, 0, r.stderr)
  lines = readLines(alertsFile)
  assert.deepEqual(lines.map((x) => x.kind), ["nonzero-exit", "recovered"])
  assert.equal(lines.at(-1).tag, "scheduled-archive")
  assert.equal(openAlertCount(lines), 0)
  st = JSON.parse(readFileSync(statusFile, "utf8"))
  assert.equal(st.lastArchive.exitCode, 0)
  assert.equal(st.stats.archiveRuns, 1)
  // refresh 离线失败：exit 5 → tag scheduled-refresh，独立未恢复
  r = spawnSync(process.execPath, [runner, "refresh"], { env: { ...envBase, PDW_REFRESH_SCRIPT: script, PDW_TEST_EXIT_CODE: "5" }, encoding: "utf8", timeout: 30000 })
  assert.equal(r.status, 1, r.stderr)
  lines = readLines(alertsFile)
  assert.equal(lines.at(-1).tag, "scheduled-refresh")
  assert.equal(lines.at(-1).kind, "nonzero-exit")
  assert.equal(lines.at(-1).exitCode, 5)
  assert.equal(openAlertCount(lines), 1)
  assert.match(readFileSync(join(dir, "告警", "告警.md"), "utf8"), /\| scheduled-refresh \| windows-task-scheduler\/refresh \| 5 \|/)
  rmSync(dir, { recursive: true, force: true })
})

test("P34 共享通道源码：宿主/离线入口都 import 同一 alerts 模块；UI 文案覆盖三条路径", () => {
  const host = readFileSync(join(ROOT, "src", "index.ts"), "utf8")
  const offline = readFileSync("D:/桌面/我的资料库/工具/年度回顾/scheduled-run.mjs", "utf8")
  const client = readFileSync(join(ROOT, "src", "client", "index.ts"), "utf8")
  assert.ok(/from '\.\/alerts\.js'/.test(host) && /createAlertChannel\(\{ alertsFile, toastFn, toastScript, toastTimeoutMs, now, lifecycle \}\)/.test(host), "宿主 archive/refresh 共用 createAlertChannel")
  assert.ok(/createRefreshScheduler\(\{ statusFile: REFRESH_STATUS, alertsFile: ALERTS_FILE, toastScript: TOAST_SCRIPT \}\)/.test(host), "宿主刷新调度接入告警")
  assert.ok(/raiseAlert\(rec, 'spawn-failed'/.test(host) && /raiseAlert\(rec, 'spawn-error'/.test(host) && /raiseAlert\(rec, 'signal-exit'/.test(host) && /raiseAlert\(rec, 'nonzero-exit'/.test(host), "refresh 四类失败都 raise")
  assert.ok(/createAlertChannel\(\{ alertsFile, toastScript, toastTimeoutMs \}\)/.test(offline) && /channel\.raise\(/.test(offline) && /channel\.recover\(/.test(offline), "离线 scheduled-run 走同一通道")
  assert.ok(/archive 触发、宿主 refresh 调度、离线计划任务三条路径/.test(client), "告警视图说明三条路径")
})
