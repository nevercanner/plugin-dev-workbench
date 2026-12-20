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

                                                           

                              
              
                 
                 
                    
                                    
 

                             
              
                 
                 
                 
 

                                
              
                   
                    
 

                                   
          
                      
                            
                 
 

                                                     
                     
                    
                   
 

                                  
          
                         
                           
                    
 

                             
            
                
                     
                      
                  
                 
                 
                    
                        
 

                                 
          
              
                  
                   
                 
                
 

                                
                            
                            
                       
                            
 

                                
            
                       
                       
                            
 

                                   
                         
                                                                   
                                  
                    
                                    
                                 
                           
                              
                    
 

const TRIGGERS                     = ['manual', 'sessionEndOptIn']

function normalizeText(value         )         {
  return String(value ?? '').replace(/\r\n?/g, '\n').trim()
}

function normalizeKey(value         )         {
  return normalizeText(value).replace(/\s+/g, ' ').toLowerCase()
}

function normalizeContent(value         )         {
  const text = normalizeText(value)
  return text.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n')
}

function normalizeTimestamp(value         )         {
  const text = normalizeText(value)
  if (!text) return ''
  const ms = Date.parse(text)
  return Number.isFinite(ms) ? new Date(ms).toISOString() : text
}

function compareStrings(a        , b        )         {
  return a < b ? -1 : a > b ? 1 : 0
}

function safeRecord(value         )                          {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value                           
  return {}
}

function factBaseKey(fact             )         {
  return JSON.stringify([
    normalizeKey(fact.type),
    normalizeKey(fact.content),
    normalizeText(fact.metadata ?? ''),
  ])
}

function factSignature(fact             )         {
  return createHash('sha256').update(factBaseKey(fact)).digest('hex')
}

function suggestionText(item            )         {
  for (const key of ['suggestion', 'title', 'description', 'content']         ) {
    const text = normalizeText(item?.[key])
    if (text) return text
  }
  return JSON.stringify(item ?? {})
}

function suggestionSource(item            )         {
  return normalizeText(item?.source ?? item?.origin ?? 'unknown')
}

function normalizeSuggestion(item            )             {
  const clone             = { ...safeRecord(item) }
  const text = suggestionText(item)
  clone.suggestion = text
  delete clone.title
  delete clone.description
  delete clone.content
  clone.source = suggestionSource(item)
  delete clone.origin
  return clone
}

function suggestionKey(item            )         {
  return JSON.stringify([normalizeKey(suggestionText(item)), normalizeKey(suggestionSource(item))])
}

/** 会话结束可选触发：未显式触发时返回 no-op 决策，不产生写操作。 */
export function sediment(input                = {})                   {
  const trigger = TRIGGERS.includes(input.trigger                    )
    ? input.trigger                    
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
export function mergeSkills(input              )                   {
  const byName = new Map                      ()
  for (const item of Array.isArray(input) ? input : []) {
    const name = normalizeText(item?.name)
    if (!name) continue
    const entry             = {
      name,
      content: normalizeContent(item?.content),
      source: normalizeText(item?.source) || undefined,
      tags: Array.isArray(item?.tags) ? item.tags.map(t => normalizeText(t)).filter(Boolean) : [],
    }
    const arr = byName.get(name) ?? []
    arr.push(entry)
    byName.set(name, arr)
  }

  const skills               = []
  const conflicts                  = []
  let deduped = 0
  const names = [...byName.keys()].sort(compareStrings)
  for (const name of names) {
    const arr = byName.get(name) 
    const byContent = new Map                                                     ()
    const tags = new Set        ()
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
export function aggregateCrossSessions(sessions                 )                  {
  const list = Array.isArray(sessions) ? sessions : []
  const sessionIds = [...new Set(list.map(s => normalizeText(s?.id)).filter(Boolean))].sort(compareStrings)
  const groups = new Map                        ()
  let duplicatesRemoved = 0

  for (const session of list) {
    const sid = normalizeText(session?.id)
    if (!sid) continue
    const facts = Array.isArray(session?.facts) ? session.facts : []
    const seenInSession = new Set        ()
    for (const rawFact of facts) {
      const fact              = {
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
  suggestion            ,
  directory        ,
  now       = new Date(),
)                 {
  if (!directory || typeof directory !== 'string') throw new Error('snapshot directory is required')
  const item = normalizeSuggestion(suggestion)
  const stamp = now.toISOString().replace(/[:.]/g, '-')
  const filename = 'adopted-' + stamp + '-' + createHash('sha256').update(suggestionKey(item)).digest('hex').slice(0, 8) + '.md'
  const root = resolve(directory)
  const dest = join(root, filename)
  if (dest !== root && !dest.startsWith(root + sep)) throw new Error('snapshot path escaped target directory')
  mkdirSync(root, { recursive: true })

  const lines           = [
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


//# sourceURL=D:\dsh-plugins\plugin-dev-workbench\src\selfevolution.ts