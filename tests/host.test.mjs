import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const root = "D:\\dsh-plugins\\plugin-dev-workbench"
const WORKSPACE = 'D:\\dsh-plugins\\workspaces'
const SKILLS_DIR = 'D:\\dsh-plugins\\.skills'
const modUrl = 'file:///' + path.join(root, 'lib', 'index.js').replace(/\\/g, '/')
const mod = await import(modUrl)
const { recordEvent, events, scanSkillLibrary, analyzeSuggestions, adoptSuggestion, ignoreSuggestion, createPlugin, installLibrary, uninstallLibrary } = mod

test('事件收集：写入数组并按时间倒序返回，上限 500', () => {
  const before = events.length
  recordEvent('test_event', { detail: 'unit-test' })
  assert.equal(events.length, before + 1)
  assert.equal(events[0].type, 'test_event')
  assert.equal(events[0].payload.detail, 'unit-test')
  assert.ok(events[0].ts)
  assert.ok(events[events.length - 1].ts <= events[0].ts)
})

test('技能库：frontmatter 解析 name/description/tags/created', () => {
  const dir = path.join(SKILLS_DIR, 'unit-test-skill')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'SKILL.md'), [
    '---',
    'name: unit-test-skill',
    'description: 单测用技能 fixture',
    'tags: [test, fixture]',
    'created: 2026-12-19T00:00:00.000Z',
    '---',
    '',
    '# 单测技能',
    '正文内容',
  ].join('\n'), 'utf8')
  try {
    const lib = scanSkillLibrary()
    const hit = lib.find((s) => s.name === 'unit-test-skill')
    assert.ok(hit, '技能应出现在列表')
    assert.equal(hit.description, '单测用技能 fixture')
    assert.deepEqual(hit.tags, ['test', 'fixture'])
    assert.ok(hit.preview.length > 0)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('建议生成：连续失败事件产出 pending 建议', () => {
  recordEvent('reload_failed', { plugin: 'unit-plugin', error: 'boom-1' })
  recordEvent('reload_failed', { plugin: 'unit-plugin', error: 'boom-2' })
  const sugg = analyzeSuggestions()
  const hit = sugg.find((s) => s.id === 'sug-fail-unit-plugin')
  assert.ok(hit, '连续失败应有建议')
  assert.equal(hit.type, 'failure-pattern')
  assert.equal(hit.status, 'pending')
  assert.ok(hit.evidence)
})

test('建议忽略：标记 ignored', () => {
  const id = 'sug-fail-unit-plugin'
  const res = ignoreSuggestion(id)
  assert.equal(res.ok, true)
  assert.equal(analyzeSuggestions().find((s) => s.id === id).status, 'ignored')
})

test('建议采纳：模板快照落盘', () => {
  recordEvent('reload_failed', { plugin: 'unit-plugin-2', error: 'boom' })
  recordEvent('reload_failed', { plugin: 'unit-plugin-2', error: 'boom' })
  analyzeSuggestions()
  const id = 'sug-fail-unit-plugin-2'
  const res = adoptSuggestion(id)
  assert.equal(res.ok, true)
  const snap = res.snapshot
  assert.ok(fs.existsSync(snap), '快照目录应存在: ' + snap)
  assert.ok(fs.existsSync(path.join(snap, 'index.ts')), '快照应含 index.ts')
  const tplIdx = fs.readFileSync(path.join(root, 'templates', 'minimal', 'index.ts'), 'utf8')
  assert.ok(tplIdx.includes('[adopted ' + id + ']'), '模板应带采纳标记')
  // 还原模板，避免污染仓库
  fs.copyFileSync(path.join(snap, 'index.ts'), path.join(root, 'templates', 'minimal', 'index.ts'))
  fs.rmSync(res.snapshot, { recursive: true, force: true })
})

test('SKILL.md 生成器：模板渲染 frontmatter 可解析，provider 可注入', () => {
  const { renderSkillMd, generateSkillSummary, writeSkill } = mod
  recordEvent('reload_failed', { plugin: 'gen-plugin', error: 'e1' })
  recordEvent('rollback', { plugin: 'gen-plugin' })
  const evs = events.slice(-2)
  const gen = generateSkillSummary(evs)
  assert.equal(gen.provider, 'template')
  assert.ok(gen.content.includes('失败事件 1 条'))
  const md = renderSkillMd('gen-test-skill', evs, gen.content, ['t1', 't2'])
  assert.ok(md.startsWith('---\nname: gen-test-skill'))
  assert.ok(md.includes('tags: [t1, t2]'))
  assert.ok(md.includes('created: '))
  assert.ok(md.includes('## 问题'))
  assert.ok(md.includes('## 方案'))
  assert.ok(md.includes('## 代码片段'))
  assert.ok(md.includes('## 适用场景'))
  // 可注入 provider：mock 返回固定摘要
  const mockProvider = { name: 'mock-agent', summarize: () => 'mock 摘要：检查 stripTs' }
  const gen2 = generateSkillSummary(evs, mockProvider)
  assert.equal(gen2.provider, 'mock-agent')
  assert.ok(gen2.content.includes('mock 摘要'))
  // 落盘
  const res = writeSkill('gen-write-skill', evs)
  assert.equal(res.ok, true)
  const onDisk = fs.readFileSync(res.path, 'utf8')
  assert.ok(onDisk.includes('name: gen-write-skill'))
  fs.rmSync(path.join(SKILLS_DIR, 'gen-write-skill'), { recursive: true, force: true })
})

test('创建插件：引用技能注入 SKILL.md 头部注释', () => {
  const dir = path.join(SKILLS_DIR, 'unit-ref-skill')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'SKILL.md'), '---\nname: unit-ref-skill\ndescription: 引用 fixture\n---\n\n# 引用正文\n', 'utf8')
  try {
    createPlugin('unit-ref-plugin', 'minimal', ['unit-ref-skill'])
    const idx = fs.readFileSync(path.join(WORKSPACE, 'unit-ref-plugin', 'index.ts'), 'utf8')
    assert.ok(idx.includes('/* 引用技能：unit-ref-skill */'), 'index.ts 应有引用技能头')
    assert.ok(idx.includes('# 引用正文'), '应注入技能正文头部')
    assert.ok(idx.includes('console.log('), '原模板代码应保留')
  } finally {
    fs.rmSync(path.join(WORKSPACE, 'unit-ref-plugin'), { recursive: true, force: true })
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('install → uninstall → install roundtrip (uninstall removes dir)', async () => {
  const stubCtx = { isolate: () => ({}), effect: () => () => {}, logger: { info() {}, error() {} } }
  // 清理前置状态（工作区可能已有同名目录，install 对已存在目录是 409 保护行为；目录可能不存在则跳过）
  if (fs.existsSync(path.join(WORKSPACE, 'lib-core'))) uninstallLibrary(stubCtx, 'lib-core')
  const r1 = await installLibrary(stubCtx, 'lib-core')
  assert.equal(r1.ok, true, 'install #1 ok')
  const u = uninstallLibrary(stubCtx, 'lib-core')
  assert.equal(u.ok, true, 'uninstall ok')
  assert.equal(fs.existsSync(path.join(WORKSPACE, 'lib-core')), false, 'workspace dir removed by uninstall')
  const r2 = await installLibrary(stubCtx, 'lib-core')
  assert.equal(r2.ok, true, 'reinstall after uninstall ok')
  assert.ok(r2.files.length > 0, 'reinstall brings files')
  if (fs.existsSync(path.join(WORKSPACE, 'lib-core'))) uninstallLibrary(stubCtx, 'lib-core')
})
