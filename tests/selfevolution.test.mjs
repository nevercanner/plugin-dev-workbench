import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { stripTypeScriptTypes } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const SRC = new URL('../src/selfevolution.ts', import.meta.url)
const MODULE_DIR = mkdtempSync(join(tmpdir(), 'selfevo-module-'))
const OUT = join(MODULE_DIR, 'selfevolution.mjs')

function loadSelfEvolution() {
  const ts = readFileSync(SRC, 'utf8')
  const js = stripTypeScriptTypes(ts, { mode: 'strip', sourceUrl: SRC.href })
  writeFileSync(OUT, js, 'utf8')
  return import(pathToFileURL(OUT).href + '?t=' + Date.now())
}

const mod = await loadSelfEvolution()

process.on('exit', () => rmSync(MODULE_DIR, { recursive: true, force: true }))

test('默认不沉淀，显式 opt-in 才沉淀', () => {
  const input = {
    sessions: [{ id: 's1', facts: [{ type: 'fix', content: '修复热加载' }] }],
    skills: [{ name: 'skill-a', content: 'v1', source: 's1' }],
  }

  const off = mod.sediment(input)
  assert.equal(off.shouldSediment, false)
  assert.equal(off.reason, 'explicit-trigger-required')
  assert.equal(off.aggregated, null)
  assert.equal(off.skills, null)
  assert.deepEqual(off.sourceFilesTouched, [])
  assert.equal(off.modelCalls, 0)

  for (const trigger of ['manual', 'sessionEndOptIn']) {
    const on = mod.sediment({ ...input, trigger })
    assert.equal(on.shouldSediment, true)
    assert.equal(on.reason, 'explicit-trigger-accepted')
    assert.equal(on.trigger, trigger)
    assert.equal(on.aggregated.facts.length, 1)
    assert.equal(on.skills.skills.length, 1)
    assert.deepEqual(on.sourceFilesTouched, [])
    assert.equal(on.modelCalls, 0)
  }
})

test('skills 去重与合并：同一内容归一，冲突保留来源', () => {
  const r = mod.mergeSkills([
    { name: 'hotfix', content: '同一方案\n', source: 'session-a', tags: ['reload'] },
    { name: 'hotfix', content: '同一方案', source: 'session-b' },
    { name: 'hotfix', content: '另一方案', source: 'session-c' },
  ])

  assert.equal(r.ok, true)
  assert.equal(r.deduped, 1)
  assert.ok(r.skills.some(s => s.content === '同一方案' && s.source.includes('session-a') && s.source.includes('session-b')))
  assert.ok(r.skills.some(s => s.content === '另一方案' && s.source === 'session-c'))
  assert.equal(r.conflicts.length, 1)
  assert.deepEqual(r.conflicts[0].sources, ['session-a', 'session-b', 'session-c'])
  assert.deepEqual(r.conflicts[0].contents, ['另一方案', '同一方案'])
})

test('跨会话聚合：facts 去重且输出可复现排序', () => {
  const sessions = [
    { id: 's2', facts: [{ type: 'fix', content: '修复 A', timestamp: '2026-12-20' }] },
    { id: 's1', facts: [
      { type: 'fix', content: '修复 A', timestamp: '2026-12-20' },
      { type: 'note', content: '注意 B' },
      { type: 'note', content: '注意 B' },
    ] },
  ]

  const a = mod.aggregateCrossSessions(sessions)
  const b = mod.aggregateCrossSessions([...sessions].reverse())

  assert.equal(a.ok, true)
  assert.deepEqual(a.sessions, ['s1', 's2'])
  assert.equal(a.facts.length, 2)
  assert.equal(a.duplicatesRemoved, 2)
  assert.deepEqual(a, b)
  const fix = a.facts.find(f => f.content === '修复 A')
  assert.equal(fix.occurrences, 2)
  assert.deepEqual(fix.sessions, ['s1', 's2'])
  assert.equal(fix.timestamp, '2026-12-20T00:00:00.000Z')
})

test('建议采纳后写快照到自己目录，不改插件源码', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'selfevo-'))
  const snapshotDir = join(tmp, 'snapshots')
  const sourceCode = 'export const name = "do-not-touch"\n'
  const sourceFile = join(tmp, 'index.ts')
  writeFileSync(sourceFile, sourceCode, 'utf8')

  try {
    const suggestion = {
      id: 'sug-fail-workbench',
      suggestion: '回滚到最近快照后检查转译兼容性',
      source: 'failure-pattern-analysis',
      evidence: { failures: 2 },
    }
    const now = new Date('2026-12-20T08:30:00.000Z')
    const r = mod.snapshotAdoptedSuggestion(suggestion, snapshotDir, now)

    assert.equal(r.ok, true)
    assert.match(r.filename, /^adopted-2026-12-20T08-30-00-000Z-.*\.md$/)
    assert.equal(readFileSync(sourceFile, 'utf8'), sourceCode)
    assert.deepEqual(readdirSync(tmp).sort(), ['index.ts', 'snapshots'])

    const files = readdirSync(snapshotDir)
    assert.equal(files.length, 1)
    assert.equal(files[0], r.filename)
    const content = readFileSync(r.path, 'utf8')
    assert.match(content, /回滚到最近快照后检查转译兼容性/)
    assert.match(content, /source: failure-pattern-analysis/)
    assert.match(content, /"failures": 2/)
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})
