/**
 * P34：年度回顾告警通道（零依赖，宿主与离线计划任务共用）。
 *
 * 为什么单独成模块：archive 触发、宿主 refresh 调度、Windows 计划任务离线入口
 * 三处都会失败；如果各自写文件/弹 toast，既会互相覆盖 alerts.jsonl，也容易出现
 * 「toast 失败再告警」的递归。这里统一负责：
 *   1. 追加写 alerts.jsonl（读-改-写，避免多实例各持一份旧数组互相覆盖）；
 *   2. 同步重写同目录 告警.md（给人和 FlowPanel 看的表格）；
 *   3. 调 toast-alert.ps1 或注入的 toastFn，记录 delivered.toast 的真实结果；
 *   4. recovered 记录 + 按 tag 计算未恢复条数（archive 恢复不会清掉 refresh 的未恢复）。
 *
 * 递归告警防护：showToast 的任何失败只写进 delivered.toast，绝不再次 raise。
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { spawnSync } from 'node:child_process'

export const ALERT_KINDS = ['spawn-failed', 'spawn-error', 'nonzero-exit', 'signal-exit']

export function parseAlerts(text        )        {
  const out        = []
  for (const l of String(text ?? '').split(/\r?\n/)) {
    if (!l.trim()) continue
    try { const a = JSON.parse(l); if (a && typeof a === 'object') out.push(a) } catch (err) {}
  }
  return out
}

/** 按 tag 统计未恢复告警：失败 +1，recovered 只清自己 tag 的计数。 */
export function openAlertCount(alerts       )         {
  const open = new Map                ()
  for (const a of alerts || []) {
    const tag = String(a?.tag ?? 'archive')
    if (a?.kind === 'recovered') open.set(tag, 0)
    else if (ALERT_KINDS.includes(String(a?.kind ?? ''))) open.set(tag, Number(open.get(tag) ?? 0) + 1)
  }
  let total = 0
  for (const n of open.values()) total += n
  return total
}

export function createAlertChannel(deps      = {})      {
  const alertsFile = deps.alertsFile === undefined ? '' : String(deps.alertsFile)
  const toastFn = deps.toastFn ?? null
  const toastScript = String(deps.toastScript ?? 'D:/桌面/我的资料库/工具/年度回顾/toast-alert.ps1')
  const toastTimeoutMs = Number(deps.toastTimeoutMs ?? 15000)
  const now = deps.now ?? (() => Date.now())
  const lifecycle = typeof deps.lifecycle === 'function' ? deps.lifecycle : () => {}
  let seq = 0

  function readAll()        {
    if (!alertsFile || !existsSync(alertsFile)) return []
    try { return parseAlerts(readFileSync(alertsFile, 'utf8')) } catch (err) { return [] }
  }
  function writeAll(list       )          {
    if (!alertsFile) return false
    try {
      mkdirSync(dirname(alertsFile), { recursive: true })
      writeFileSync(alertsFile, list.slice(-200).map((a) => JSON.stringify(a)).join('\n') + '\n', 'utf8')
      const open = openAlertCount(list)
      const md = ['# 年度回顾告警记录', '', '- 最近更新：' + new Date(now()).toISOString(), '- 当前未恢复告警：' + open + ' 条；累计记录：' + list.length + ' 条', '- 机器可读：同目录 alerts.jsonl', '', '| 时间 | 类型 | 任务 | 触发源 | 退出码/信号 | 投递结果 | 摘要 |', '| --- | --- | --- | --- | --- | --- | --- |', ...list.slice(-40).map((a) => '| ' + [a.at, a.kind, a.tag, a.reason, a.kind === 'recovered' ? '—' : String(a.exitCode ?? a.signal ?? '—'), a.kind === 'recovered' ? '—' : (a.delivered?.toast?.ok ? 'toast 已调用' : 'toast 未送达（文件已落盘）'), String(a.message ?? '').replace(/\|/g, '/').slice(0, 120)].join(' | ') + ' |'), ''].join('\n')
      writeFileSync(join(dirname(alertsFile), '告警.md'), md, 'utf8')
      return true
    } catch (err) { return false }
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
  function raise(rec     , kind        , message        )      {
    if (rec && rec.alerted) return null
    if (rec) rec.alerted = true
    seq++
    const a      = { id: String(now()) + '-' + process.pid + '-' + seq, at: new Date(now()).toISOString(), kind, tag: rec?.tag ?? 'archive', reason: rec?.reason ?? '', message: String(message ?? '').slice(0, 500), pid: rec?.pid ?? null, exitCode: rec?.exitCode ?? null, signal: rec?.signal ?? null, delivered: { file: false, toast: { ok: false, pending: true } } }
    a.delivered.file = writeAll([...readAll(), a])
    a.delivered.toast = showToast('DSH 年度回顾告警：' + a.tag + ' 失败', kind + '（' + a.reason + '）' + a.message.slice(0, 160))
    const cur = readAll()
    const idx = cur.findIndex((x) => x.id === a.id)
    if (idx >= 0) cur[idx] = a
    else cur.push(a)
    a.delivered.file = writeAll(cur) || a.delivered.file
    lifecycle('alert-channel', 'ALERT ' + kind + ' ' + a.tag + ' (' + a.reason + '): ' + a.message.slice(0, 200) + ' | toast=' + (a.delivered.toast?.ok ? 'ok' : 'failed'))
    return a
  }
  function recover(rec     , message        )      {
    seq++
    const a      = { id: String(now()) + '-r' + process.pid + '-' + seq, at: new Date(now()).toISOString(), kind: 'recovered', tag: rec?.tag ?? 'archive', reason: rec?.reason ?? '', message: String(message ?? '恢复：后续运行 exit code 0'), pid: rec?.pid ?? null, exitCode: 0, signal: null, delivered: { file: true, toast: { ok: false, skipped: true } } }
    a.delivered.file = writeAll([...readAll(), a])
    lifecycle('alert-channel', 'RECOVERED ' + a.tag + ' (' + a.reason + ')')
    return a
  }
  function hasOpen(tag        )          {
    let n = 0
    for (const a of readAll()) {
      if (String(a?.tag ?? 'archive') !== tag) continue
      if (a.kind === 'recovered') n = 0
      else if (ALERT_KINDS.includes(String(a?.kind ?? ''))) n++
    }
    return n > 0
  }
  return { alertsFile, raise, recover, hasOpen, list: readAll, showToast }
}


//# sourceURL=D:\dsh-plugins\plugin-dev-workbench\src\alerts.ts