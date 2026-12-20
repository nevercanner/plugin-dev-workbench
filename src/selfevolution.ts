/**
 * selfevolution — 自进化闭环（保守）独立模块
 *
 * 设计边界：
 * - 只有显式触发（manual / sessionEndOptIn）才生成沉淀计划；默认不沉淀。
 * - 全过程不修改插件源码、不调用模型；只产出可序列化的计划/快照内容。
 * - .skills 合并复用已有去重思想，补充跨会话 facts 聚合的可复现排序。
 * - 建议采纳后只写“模板快照”到指定目录，文件名带时间戳，内容含建议与来源。
 *
 * Node 22 可运行的纯 JS/TS 子集：仅使用 node:fs / node:path。
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { createHash } from 'node:crypto'

export type EvolutionTrigger = 'manual' | 'sessionEndOptIn'

export interface SessionFact {
  type: string
  content: string
  source?: string
  timestamp?: string
  metadata?: Record<string, unknown>
}

export interface SkillEntry {
  name: string
  content: string
  source?: string
  tags?: string[]
}

export interface SkillConflict {
  name: string
  sources: string[]
  contents: string[]
}

export interface SkillMergeResult {
  ok: true
  skills: SkillEntry[]
  conflicts: SkillConflict[]
  deduped: number
}

export interface AggregatedFact extends SessionFact {
  occurrences: number
  sessions: string[]
  sources: string[]
}

export interface AggregateResult {
  ok: true
  facts: AggregatedFact[]
  duplicatesRemoved: number
  sessions: string[]
}

export interface Suggestion {
  id: string
  title?: string
  suggestion?: string
  description?: string
  content?: string
  source?: string
  origin?: string
  evidence?: unknown
  [key: string]: unknown
}

export interface SnapshotResult {
  ok: true
  path: string
  filename: string
  timestamp: string
  content: string
  source: string
}

export interface SedimentInput {
  trigger?: EvolutionTrigger
  sessions?: SessionRecord[]
  skills?: SkillEntry[]
  suggestions?: Suggestion[]
}

export interface SessionRecord {
  id: string
  facts?: SessionFact[]
  skills?: SkillEntry[]
  suggestions?: Suggestion[]
}

export interface SedimentDecision {
  shouldSediment: boolean
  reason: 'explicit-trigger-required' | 'explicit-trigger-accepted'
  trigger: EvolutionTrigger | null
  sessions: string[]
  aggregated: AggregateResult | null
  skills: SkillMergeResult | null
  suggestions: Suggestion[]
  sourceFilesTouched: string[]
  modelCalls: number
}

const TRIGGERS: EvolutionTrigger[] = ['manual', 'sessionEndOptIn']

function normalizeText(value: unknown): string {
  return String(value ?? '').replace(/\r\n?/g, '\n').trim()
}

function normalizeKey(value: unknown): string {
  return normalizeText(value).replace(/\s+/g, ' ').toLowerCase()
}

function normalizeContent(value: unknown): string {
  const text = normalizeText(value)
  return text.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n')
}

function normalizeTimestamp(value: unknown): string {
  const text = normalizeText(value)
  if (!text) return ''
  const ms = Date.parse(text)
  return Number.isFinite(ms) ? new Date(ms).toISOString() : text
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function safeRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  return {}
}

function factBaseKey(fact: SessionFact): string {
  return JSON.stringify([
    normalizeKey(fact.type),
    normalizeKey(fact.content),
    normalizeText(fact.metadata ?? ''),
  ])
}

function factSignature(fact: SessionFact): string {
  return createHash('sha256').update(factBaseKey(fact)).digest('hex')
}

function suggestionText(item: Suggestion): string {
  for (const key of ['suggestion', 'title', 'description', 'content'] as const) {
    const text = normalizeText(item?.[key])
    if (text) return text
  }
  return JSON.stringify(item ?? {})
}

function suggestionSource(item: Suggestion): string {
  return normalizeText(item?.source ?? item?.origin ?? 'unknown')
}

function normalizeSuggestion(item: Suggestion): Suggestion {
  const clone: Suggestion = { ...safeRecord(item) }
  const text = suggestionText(item)
  clone.suggestion = text
  delete clone.title
  delete clone.description
  delete clone.content
  clone.source = suggestionSource(item)
  delete clone.origin
  return clone
}

function suggestionKey(item: Suggestion): string {
  return JSON.stringify([normalizeKey(suggestionText(item)), normalizeKey(suggestionSource(item))])
}

/** 会话结束可选触发：未显式触发时返回 no-op 决策，不产生写操作。 */
export function sediment(input: SedimentInput = {}): SedimentDecision {
  const trigger = TRIGGERS.includes(input.trigger as EvolutionTrigger)
    ? input.trigger as EvolutionTrigger
    : null
  const sessions = Array.isArray(input.sessions) ? input.sessions.map(s => normalizeText(s?.id)).filter(Boolean) : []
  if (!trigger) {
    return {
      shouldSediment: false,
      reason: 'explicit-trigger-required',
      trigger: null,
      sessions,
      aggregated: null,
      skills: null,
      suggestions: [],
      sourceFilesTouched: [],
      modelCalls: 0,
    }
  }
  return {
    shouldSediment: true,
    reason: 'explicit-trigger-accepted',
    trigger,
    sessions,
    aggregated: aggregateCrossSessions(input.sessions ?? []),
    skills: mergeSkills(input.skills ?? []),
    suggestions: (input.suggestions ?? []).map(normalizeSuggestion).sort((a, b) =>
      compareStrings(suggestionKey(a), suggestionKey(b))),
    sourceFilesTouched: [],
    modelCalls: 0,
  }
}

/** 同一 name 归一内容；内容冲突时保留全部不同内容及其来源。 */
export function mergeSkills(input: SkillEntry[]): SkillMergeResult {
  const byName = new Map<string, SkillEntry[]>()
  for (const item of Array.isArray(input) ? input : []) {
    const name = normalizeText(item?.name)
    if (!name) continue
    const entry: SkillEntry = {
      name,
      content: normalizeContent(item?.content),
      source: normalizeText(item?.source) || undefined,
      tags: Array.isArray(item?.tags) ? item.tags.map(t => normalizeText(t)).filter(Boolean) : [],
    }
    const arr = byName.get(name) ?? []
    arr.push(entry)
    byName.set(name, arr)
  }

  const skills: SkillEntry[] = []
  const conflicts: SkillConflict[] = []
  let deduped = 0
  const names = [...byName.keys()].sort(compareStrings)
  for (const name of names) {
    const arr = byName.get(name)!
    const byContent = new Map<string, { entry: SkillEntry; sources: Set<string> }>()
    const tags = new Set<string>()
    for (const entry of arr) {
      for (const tag of entry.tags ?? []) tags.add(tag)
      const key = normalizeContent(entry.content)
      const bucket = byContent.get(key)
      if (bucket) {
        if (entry.source) bucket.sources.add(entry.source)
        deduped += 1
      } else {
        byContent.set(key, { entry: { ...entry }, sources: new Set(entry.source ? [entry.source] : []) })
      }
    }
    const variants = [...byContent.entries()]
      .sort((a, b) => compareStrings(a[0], b[0]))
      .map(([content, value]) => ({ ...value, content }))
    if (variants.length === 1) {
      const only = variants[0]
      skills.push({
        name,
        content: only.entry.content,
        source: [...only.sources].sort(compareStrings).join(', ') || only.entry.source,
        tags: [...tags].sort(compareStrings),
      })
      continue
    }
    for (const variant of variants) {
      skills.push({
        name,
        content: variant.content,
        source: [...variant.sources].sort(compareStrings).join(', ') || variant.entry.source,
        tags: [...tags].sort(compareStrings),
      })
    }
    conflicts.push({
      name,
      sources: variants.flatMap(v => [...v.sources]).sort(compareStrings),
      contents: variants.map(v => v.content).sort(compareStrings),
    })
  }

  skills.sort((a, b) => compareStrings(a.name, b.name) || compareStrings(a.content, b.content))
  conflicts.sort((a, b) => compareStrings(a.name, b.name))
  return { ok: true, skills, conflicts, deduped }
}

/** 跨会话 facts 合并去重；输出按 session/fact 键稳定排序，保证可复现。 */
export function aggregateCrossSessions(sessions: SessionRecord[]): AggregateResult {
  const list = Array.isArray(sessions) ? sessions : []
  const sessionIds = [...new Set(list.map(s => normalizeText(s?.id)).filter(Boolean))].sort(compareStrings)
  const groups = new Map<string, AggregatedFact>()
  let duplicatesRemoved = 0

  for (const session of list) {
    const sid = normalizeText(session?.id)
    if (!sid) continue
    const facts = Array.isArray(session?.facts) ? session.facts : []
    const seenInSession = new Set<string>()
    for (const rawFact of facts) {
      const fact: SessionFact = {
        type: normalizeText(rawFact?.type) || 'fact',
        content: normalizeContent(rawFact?.content),
        source: normalizeText(rawFact?.source) || undefined,
        timestamp: normalizeTimestamp(rawFact?.timestamp) || undefined,
        metadata: safeRecord(rawFact?.metadata),
      }
      const key = factSignature(fact)
      if (seenInSession.has(key)) {
        duplicatesRemoved += 1
        continue
      }
      seenInSession.add(key)
      const existing = groups.get(key)
      if (existing) {
        existing.occurrences += 1
        if (!existing.sessions.includes(sid)) existing.sessions.push(sid)
        const source = fact.source ?? sid
        if (source && !existing.sources.includes(source)) existing.sources.push(source)
        duplicatesRemoved += 1
        continue
      }
      groups.set(key, {
        ...fact,
        occurrences: 1,
        sessions: [sid],
        sources: fact.source ? [fact.source] : [sid],
      })
    }
  }

  const facts = [...groups.values()]
    .map(f => ({
      ...f,
      sessions: [...f.sessions].sort(compareStrings),
      sources: [...f.sources].sort(compareStrings),
    }))
    .sort((a, b) =>
      compareStrings(factBaseKey(a), factBaseKey(b)) ||
      compareStrings(a.sessions.join(','), b.sessions.join(',')) ||
      compareStrings(a.sources.join(','), b.sources.join(',')))

  return { ok: true, facts, duplicatesRemoved, sessions: sessionIds }
}

/**
 * 建议采纳后写模板快照：只写指定 directory，不改插件源码、不调用模型。
 * filename 含 UTC 时间戳，content 含建议正文与来源。
 */
export function snapshotAdoptedSuggestion(
  suggestion: Suggestion,
  directory: string,
  now: Date = new Date(),
): SnapshotResult {
  if (!directory || typeof directory !== 'string') throw new Error('snapshot directory is required')
  const item = normalizeSuggestion(suggestion)
  const stamp = now.toISOString().replace(/[:.]/g, '-')
  const filename = 'adopted-' + stamp + '-' + createHash('sha256').update(suggestionKey(item)).digest('hex').slice(0, 8) + '.md'
  const root = resolve(directory)
  const dest = join(root, filename)
  if (dest !== root && !dest.startsWith(root + sep)) throw new Error('snapshot path escaped target directory')
  mkdirSync(root, { recursive: true })

  const lines: string[] = [
    '# Adopted Suggestion Snapshot',
    '',
    '- timestamp: ' + now.toISOString(),
    '- suggestion-id: ' + (normalizeText(item.id) || 'unknown'),
    '- source: ' + suggestionSource(item),
    '',
    '## Suggestion',
    '',
    suggestionText(item),
    '',
  ]
  const evidence = item.evidence
  if (evidence !== undefined) {
    lines.push('## Evidence', '', typeof evidence === 'string' ? evidence : JSON.stringify(evidence, null, 2), '')
  }
  const content = lines.join('\n')
  writeFileSync(dest, content, 'utf8')
  return { ok: true, path: dest, filename, timestamp: now.toISOString(), content, source: suggestionSource(item) }
}
