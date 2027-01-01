/**
 * plugin-dev-workbench — client 半（window.__ModuleLoader__.load 单文件产物）。
 * 本文件是 src 源（TypeScript）。scripts/build.mjs 只做类型擦除（strip-only），
 * 输出 lib/client.js —— 运行时形态与下方 ModuleLoader.load 骨架逐字一致。
 *
 * 作为 better-sidebar 的「原生 tab」运行：
 *   - 不另起侧边栏体系，不接管/覆盖 better-sidebar 的 builtin tab kind。
 *   - id 带包前缀：plugin-dev:workbench（TAB_ID）。
 *   - 通过 ctx.get('betterSidebar') 运行时探测服务（不放进 inject ——
 *     inject 是前置条件，服务解析失败会让 apply 永不执行）。
 *   - 注册必包 ctx.effect；返回的 disposer 由 fiber dispose 自动调用 → HMR-safe。
 *
 * 数据面：只 fetch /plugin-dev/api/*（host 半 BFF），不直接读写文件、不自己 spawn。
 * 运行时契约：本模块以 window.__ModuleLoader__.load 单文件注入（经典脚本加载，
 * 顶层不可写 export——那是 CJS 语法错误）。factory 返回 { apply, inject } 向 loader
 * 暴露注入声明，语义等价于 export const inject = ['slots', 'remote']（apply 用 ctx.slots 必须声明）。

 */
window.__ModuleLoader__.load({
  id: 'dsh-plugin-dev-workbench',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useCallback, useRef } = React

    const TAB_ID = 'plugin-dev:workbench'
    const VAULT_ID = 'plugin-dev:vault'
    const RELOAD_KEY = '__pdw_tab_reload_v1'
    const FLOW_ID = 'plugin-dev:flow'

    const API = '/plugin-dev/api'
    const TEMPLATES = ['minimal', 'sidebar-ui']

    /* ---------- 小工具 ---------- */
    async function api(path, init, opts) {
      const res = await fetch(API + path, { cache: 'no-store', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, ...init })
      let body = null
      try { body = await res.json() } catch { body = null }
      if (!res.ok || (body?.ok === false && !opts?.rawOk)) {
        const msg = body?.error?.message ?? body?.message ?? body?.error ?? ('HTTP ' + res.status)
        throw new Error(msg)
      }
      return body
    }

    /* ---------- 主题化样式 ---------- */
    const css = `
.pdw{font-family:ui-monospace,SFMono-Regular,monospace;font-size:12px;line-height:1.6;padding:14px 16px;color:var(--theme-text,#ddd)}
.pdw h3{margin:0 0 10px;font-size:13px;font-weight:600}
.pdw .row{display:flex;gap:6px;margin-bottom:8px}
.pdw input,.pdw select,.pdw textarea{background:var(--theme-input-bg,#111);color:var(--theme-text,#ddd);border:1px solid var(--theme-border,#333);border-radius:6px;padding:6px 8px;font-size:12px}
.pdw input,.pdw select{flex:1}
.pdw textarea{width:100%;box-sizing:border-box;font-family:inherit}
.pdw button{background:var(--theme-input-bg,#1a1a1a);color:var(--theme-text,#ddd);border:1px solid var(--theme-border,#444);border-radius:6px;padding:5px 10px;font-size:11px;cursor:pointer}
.pdw button:hover{border-color:var(--theme-accent,#4a9eff)}
.pdw button:disabled{opacity:.45;cursor:not-allowed}
.pdw button.ok{background:rgba(46,204,113,.12);border-color:rgba(46,204,113,.4)}
.pdw button.danger{background:rgba(231,76,60,.12);border-color:rgba(231,76,60,.45)}
.pdw .list{border:1px solid var(--theme-border,#333);border-radius:8px;overflow:hidden;margin-bottom:10px}
.pdw .item{display:flex;align-items:center;gap:8px;padding:7px 10px;border-bottom:1px solid var(--theme-border,#2a2a2a)}
.pdw .item:last-child{border-bottom:none}
.pdw .item .nm{flex:1;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pdw .st{font-size:10px;padding:2px 7px;border-radius:10px;flex:0 0 auto}
.pdw .st.on{background:rgba(46,204,113,.15);color:#2ecc71}
.pdw .st.off{background:rgba(255,193,7,.12);color:#f1c40f}
.pdw .st.none{background:rgba(128,128,128,.14);color:#999}
.pdw .filelist{max-height:200px;overflow:auto;border:1px solid var(--theme-border,#333);border-radius:8px;margin:8px 0}
.pdw .file{display:block;width:100%;text-align:left;background:none;border:none;color:var(--theme-text,#ccc);padding:4px 10px;font-size:11px;cursor:pointer;border-radius:0}
.pdw .file:hover{background:rgba(74,158,255,.08);color:var(--theme-accent,#4a9eff)}
.pdw .logs{max-height:260px;overflow:auto;background:var(--theme-input-bg,#0c0c0c);border:1px solid var(--theme-border,#333);border-radius:8px;padding:8px 10px;margin-top:8px;white-space:pre-wrap;word-break:break-all}
.pdw .log-ln{color:var(--theme-text-tertiary,#777);margin-right:6px}
.pdw .log-lifecycle{color:#e0c46a}
.pdw .log-cmd{color:#7ec8e3}
.pdw .log-error{color:#e26d5a}
.pdw .log-info{color:#9bbf88}
.pdw .msg{margin:6px 0;padding:6px 10px;border-radius:6px;font-size:11px;white-space:pre-wrap;word-break:break-all}
.pdw .msg.err{background:rgba(231,76,60,.1);border:1px solid rgba(231,76,60,.35)}
.pdw .msg.ok{background:rgba(46,204,113,.08);border:1px solid rgba(46,204,113,.28)}
.pdw .logcls{color:var(--theme-text-tertiary,#777);font-size:10px;cursor:pointer;text-align:right;margin-top:4px}
.pdw .vault-cards{display:flex;flex-direction:column;gap:8px;margin:8px 0}
.pdw .vault-card{border:1px solid var(--theme-border,#333);border-radius:8px;padding:10px 12px;cursor:pointer;background:var(--theme-input-bg,#111)}
.pdw .vault-card:hover{border-color:var(--theme-accent,#4a9eff)}
.pdw .vault-card .vc-name{font-weight:600;font-size:12px;word-break:break-all}
.pdw .vault-card .vc-meta{color:var(--theme-text-tertiary,#888);font-size:10px;margin-top:3px}
.pdw .vault-view pre{background:var(--theme-input-bg,#0c0c0c);border:1px solid var(--theme-border,#333);border-radius:8px;padding:10px 12px;white-space:pre-wrap;word-break:break-word;max-height:420px;overflow:auto;font-size:11px;line-height:1.6}
.pdw .flow-view{padding:2px 4px}.pdw .flow-cards{display:flex;flex-direction:column;gap:8px;margin:8px 0}.pdw .flow-card{border:1px solid var(--theme-border,#333);border-radius:8px;padding:10px 12px;cursor:pointer;background:var(--theme-input-bg,#111)}.pdw .flow-card:hover{border-color:var(--theme-accent,#4a9eff)}.pdw .flow-progress{height:6px;border-radius:3px;background:var(--theme-border,#333);overflow:hidden;margin-top:6px}.pdw .flow-progress>i{display:block;height:100%;background:#4a9eff}.pdw .flow-task{display:flex;align-items:flex-start;gap:8px;padding:6px 8px;border:1px solid var(--theme-border,#333);border-radius:6px;margin:5px 0;cursor:pointer;background:transparent;color:inherit;text-align:left;width:100%;font-size:12px}.pdw .flow-task.done{opacity:.6;text-decoration:line-through}.pdw .flow-kpi{display:inline-block;margin:4px 10px 4px 0;font-size:11px;color:var(--theme-text-secondary,#bbb)}.pdw .flow-tabs{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}.pdw .flow-chip{padding:4px 10px;border-radius:14px;border:1px solid var(--theme-border,#333);background:transparent;color:inherit;cursor:pointer;font-size:12px}.pdw .flow-chip.on{border-color:#4a9eff;color:#4a9eff}.pdw .flow-pit{border-left:3px solid #d9822b;margin:6px 0;padding:6px 10px;font-size:11px;line-height:1.6}.pdw .flow-input{width:100%;box-sizing:border-box;margin:6px 0}
`;

    /* ---------- 面板主体 ---------- */
    function WorkbenchPanel(props) {
      const ctx = props.ctx
      const sessionId = props.scope?.sessionId ?? props.scope?.session?.id ?? ''
      const [plugins, setPlugins] = useState([])
      const [selected, setSelected] = useState(null)   // {name, files}
      const [openFile, setOpenFile] = useState(null)   // rel path
      const [content, setContent] = useState('')
      const [logs, setLogs] = useState([])
      const [msg, setMsg] = useState(null)             // {type, text}
      const [busy, setBusy] = useState(false)
      const [newName, setNewName] = useState('')
      const [tpl, setTpl] = useState('minimal')
      const [cmdInput, setCmdInput] = useState('npm --version')
      const [output, setOutput] = useState('')
      /* ---- P1：本地库 / 工作流 / 版本回滚 / 日志过滤 ---- */
      const [view, setView] = useState('')      // '' | lib | wf | roll
      const [lib, setLib] = useState([])
      const [graph, setGraph] = useState('')
      const [wfFiles, setWfFiles] = useState([])
      const [wfSel, setWfSel] = useState('')
      const [wfRes, setWfRes] = useState(null)
      const [verPlugin, setVerPlugin] = useState('')
      const [versions, setVersions] = useState([])
      const [logFilter, setLogFilter] = useState('')
      const [logLevel, setLogLevel] = useState('')
      /* ---- P2：技能库 / 引用技能 / 改进建议 ---- */
      const [view2, setView2] = useState('')   // '' | skills | sugg
      const [skills, setSkills] = useState([])
      const [skillSel, setSkillSel] = useState('')
      const [skillPreview, setSkillPreview] = useState('')
      const [refSkills, setRefSkills] = useState([])   // 新建时勾选的技能
      const [refOpen, setRefOpen] = useState(false)
      const [sugg, setSugg] = useState([])
      /* ---- P4：远程市场 / 组合编排 / 经验合并 ---- */
      const [marketEntries, setMarketEntries] = useState([])
      const [localMarketEntries, setLocalMarketEntries] = useState([])
      const [marketSource, setMarketSource] = useState('')
      const [marketStatus, setMarketStatus] = useState('')
      const [marketMsg, setMarketMsg] = useState('')
      const [marketPlan, setMarketPlan] = useState(null)
      const [marketConfirmName, setMarketConfirmName] = useState('')
      const [marketPlanSource, setMarketPlanSource] = useState('remote')
      const [composeRoots, setComposeRoots] = useState('')
      const [composeRes, setComposeRes] = useState(null)
      const [mergeName, setMergeName] = useState('')
      const [mergeResult, setMergeResult] = useState(null)
    const [sidechatChildren, setSidechatChildren] = useState([])
    const [sidechatOpen, setSidechatOpen] = useState(false)
    const [sidechatMsg, setSidechatMsg] = useState(null)
    const sidechatChildrenRef = useRef(null)

      const refresh = useCallback(async () => {
        try {
          const p = await api('/plugins')
          setPlugins(p.plugins ?? [])
          setOpenFile((cur) => {
            if (!cur) return cur
            const still = (p.plugins ?? []).some((x) => x.name === selected?.name)
            return still ? cur : null
          })
        } catch (e) { setMsg({ type: 'err', text: '列表加载失败: ' + String(e?.message ?? e) }) }
      }, [selected?.name])
      const refreshLogs = useCallback(async () => {
        try { const l = await api('/logs'); setLogs(l.logs ?? []) } catch {}
      }, [])
      const refreshLib = useCallback(async () => {
        try { const r = await api('/library'); setLib(r.library ?? []); const g = await api('/graph'); setGraph(g.svg ?? '') } catch {}
      }, [])
      const refreshWf = useCallback(async () => {
        try { const r = await api('/workflows'); setWfFiles(r.files ?? []) } catch {}
      }, [])
      const refreshSkills = useCallback(async () => {
        try { const r = await api('/skills'); setSkills(r.skills ?? []) } catch {}
      }, [])
      const refreshSugg = useCallback(async () => {
        try { const r = await api('/suggestions'); setSugg(r.suggestions ?? []) } catch {}
      }, [])
      const refreshMarket = useCallback(async () => {
        try {
          const r = await api('/market/remote')
          setMarketEntries(r.entries ?? [])
          setMarketSource(r.source ?? '')
          setMarketStatus(r.ok ? 'ok' : (r.source === 'none' ? 'unconfigured' : /超时/.test(r.error ?? '') ? 'timeout' : 'error'))
          setMarketMsg(r.ok ? '' : (r.error ?? '拉取失败'))
        } catch (e) { setMarketStatus('error'); setMarketMsg('拉取失败: ' + String(e?.message ?? e)) }
      }, [])
      const refreshLocalMarket = useCallback(async () => {
        try { const r = await api('/market'); setLocalMarketEntries(r.market ?? []) } catch {}
      }, [])
      const doInstallMarket = async (name, source = 'remote') => {
        try {
          const plan = await api('/market/plan?name=' + encodeURIComponent(name) + (source === 'remote' ? '&source=remote' : ''))
          setMarketPlan(plan)
          setMarketConfirmName(name)
          setMarketPlanSource(source)
        } catch (e) {
          flash(String(e?.message ?? e), 'err')
        }
      }
      const doConfirmInstall = async () => {
        const name = marketConfirmName
        const source = marketPlanSource
        setBusy(true)
        setMarketPlan(null)
        try {
          const r = source === 'local'
            ? await api('/market/install', { method: 'POST', body: JSON.stringify({ name }) })
            : await api('/market/remote/install', { method: 'POST', body: JSON.stringify({ name }) })
          flash('已安装: ' + name + (r.activated ? '（已热加载）' : ''))
          await refreshLib()
          await refreshMarket()
          await refreshLocalMarket()
        } catch (e) {
          flash(String(e?.message ?? e), 'err')
        } finally { setBusy(false) }
        setMarketConfirmName('')
      }
      const doCancelInstall = () => { setMarketPlan(null); setMarketConfirmName(''); setMarketPlanSource('remote') }

      // p26：侧边对话走官方链路——① 客户端 sessions.fork 建子会话（客户端 manager 认识它，
      // 官方 sidechat resource provider 的 sessions.retain(childId) 才不会抛
      // 「sessions.retain: unknown session」）；② sidebarRight.openResourceIn(已挂载会话, 地址)
      // 在右侧栏开页。宿主路由 /sidechat/fork 建的是宿主侧子会话、客户端不认识，
      // 打开必然失败，故不再回退到它。
      const forkSidechatChild = async (sid) => {
        const sessions = (() => { try { return ctx.get('sessions') } catch { return undefined } })()
        if (!sessions?.fork) throw new Error('客户端会话服务不可用（ctx.get("sessions") 无 fork），无法新建侧边对话')
        let created
        const childId = await sessions.fork({ sessionId: sid, origin: 'side', increaseTitle: true, onCreated: (id) => { created = id } })
        const id = childId ?? created
        if (!id) throw new Error('侧边对话 fork 未返回子会话标识')
        return String(id)
      }
      const doForkSidechat = async () => {
        if (!sessionId) return flash('当前无会话上下文，无法新建侧边对话', 'err')
        setBusy(true)
        try {
          const childId = await forkSidechatChild(sessionId)
          setSidechatChildren((cs) => [{ id: childId, title: '侧边对话', content: '新会话已创建，点「打开」进入右侧栏对话。' }, ...cs])
          setSidechatMsg(null)
          flash('已新建侧边对话: ' + childId)
        } catch (e) {
          const raw = String(e?.message ?? e)
          const code = String(e?.rpcError?.code ?? e?.code ?? '')
          // fork 依赖主会话已有已完成轮次；无轮次时给清晰指引，不暴露原始报错
          const noTurn = code.includes('fork-unavailable') || /fork-unavailable|completed turn|no completed|已完成轮次/i.test(raw)
          flash(noTurn
            ? '主会话还没有已完成的对话轮次：请先在主会话发一条消息，再点「侧边对话」'
            : raw, 'err')
        }
        finally { setBusy(false) }
      }
      const doRunCompose = async () => {
        setBusy(true)
        try { const roots = composeRoots.split(',').map((s) => s.trim()).filter(Boolean); const r = await api('/compose/runtime', { method: 'POST', body: JSON.stringify({ roots }) }, { rawOk: true }); setComposeRes(r); flash(r.ok ? '编排完成' : '编排被拒绝', r.ok ? 'ok' : 'err') } catch (e) { flash(String(e?.message ?? e), 'err') }
        finally { setBusy(false) }
      }
      const doFinalizeMerge = async () => {
        setBusy(true)
        try { const r = await api('/skills/finalize-v2', { method: 'POST', body: JSON.stringify({ name: mergeName || undefined }) }); setMergeResult(r); flash('经验合并完成' + (r.provider ? '（provider: ' + r.provider + '）' : '')) } catch (e) { flash(String(e?.message ?? e), 'err') }
        finally { setBusy(false) }
      }
      // p26：openResourceIn 的首参必须是「已被 adopt 的会话」（右侧栏宿主会话）。
      // 此前传空串 → actionsFor('') 为 undefined → 控制器静默什么都不做，
      // 面板却照旧显示「打开成功」。这里改用当前挂载会话 id（回退到面板所属会话），
      // 并用 openTabs 快照校验标签是否真的出现，不再无条件报成功。
      const waitFor = async (predicate, timeoutMs = 2000, stepMs = 120) => {
        const deadline = Date.now() + timeoutMs
        for (;;) {
          let ok = false
          try { ok = predicate() } catch { ok = false }
          if (ok) return true
          if (Date.now() >= deadline) return false
          await new Promise((r) => setTimeout(r, stepMs))
        }
      }
      const doOpenSidechat = async (childId) => {
        let right
        try { right = ctx.get('sidebarRight') } catch { right = undefined }
        if (!right?.openResourceIn) {
          flash('右侧栏服务不可用，无法打开侧边对话', 'err')
          return
        }
        const address = 'dsh-resource://sidechat/session/' + encodeURIComponent(childId)
        const mounted = right.mounted?.getSnapshot?.()
        const host = (typeof mounted === 'string' && mounted !== '') ? mounted : sessionId
        if (!host) {
          flash('当前没有可用的会话界面，无法打开侧边对话', 'err')
          return
        }
        try {
          right.openResourceIn(host, address)
        } catch (e) {
          flash('打开失败: ' + String(e?.message ?? e), 'err')
          return
        }
        const appeared = await waitFor(() => {
          const tabs = right.openTabs?.getSnapshot?.()
          return Array.isArray(tabs) && tabs.some((t) => t.contentId === address)
        })
        if (!appeared) {
          flash('打开失败：右侧栏没有出现该对话（会话面板未挂载或地址未被认领）', 'err')
          return
        }
        setSidechatOpen(true)
        setSidechatChildren((cs) => cs.map((c) => c.id === childId ? { ...c, content: '已在右侧栏打开，可直接继续对话。' } : c))
        flash('已在右侧栏打开侧边对话')
      }
      const openSkill = async (name) => {
        try { const r = await api('/skills/' + encodeURIComponent(name)); setSkillSel(name); setSkillPreview(r.preview ?? '') }
        catch (e) { flash(String(e?.message ?? e), 'err') }
      }

      useEffect(() => {
        refresh()
        refreshLocalMarket()
        const t = setInterval(() => {
          refresh()
          refreshLogs()
          refreshLib()
          refreshWf()
          refreshSkills()
          refreshSugg()
          refreshLocalMarket()
        }, 5000)
        return () => clearInterval(t)
      }, [refresh, refreshLogs, refreshLocalMarket])

      useEffect(() => { refreshLogs() }, [refreshLogs])

      const flash = (text, type = 'ok') => {
        setMsg({ type, text: String(text) })
        setTimeout(() => setMsg(null), 6000)
      }

      const doCreate = async () => {
        if (!newName.trim()) return flash('请输入插件名', 'err')
        setBusy(true)
        try { const r = await api('/plugins/create', { method: 'POST', body: JSON.stringify({ name: newName.trim(), template: tpl, skills: refSkills }) }); flash('已生成 ' + newName.trim() + '（' + (r.files?.length ?? 0) + ' 个文件）' + (refSkills.length ? '，引用技能 ' + refSkills.join(', ') : '')); setNewName(''); setRefSkills([]); setRefOpen(false); setSelected({ name: newName.trim(), files: r.files ?? [] }); refresh() }
        catch (e) { flash(String(e?.message ?? e), 'err') }
        finally { setBusy(false) }
      }

      const pickPlugin = async (name) => {
        try {
          setSelected({ name, files: [] })
          const r = await api('/plugins/tree?plugin=' + encodeURIComponent(name))
          setSelected({ name, files: r.files ?? [] })
          setOpenFile(null); setContent('')
        } catch (e) { flash(String(e?.message ?? e), 'err') }
      }

      const open = async (name, rel) => {
        try { const r = await api('/plugins/file?plugin=' + encodeURIComponent(name) + '&file=' + encodeURIComponent(rel)); setOpenFile(rel); setContent(r.content ?? '') }
        catch (e) { flash(String(e?.message ?? e), 'err') }
      }

      const save = async () => {
        if (!selected || !openFile) return
        setBusy(true)
        try { await api('/plugins/file', { method: 'POST', body: JSON.stringify({ plugin: selected.name, file: openFile, content }) }); flash('已保存 ' + openFile) }
        catch (e) { flash(String(e?.message ?? e), 'err') }
        finally { setBusy(false) }
      }

      const doRun = async () => {
        if (!selected) return flash('先选一个插件', 'err')
        const parts = cmdInput.trim().split(/\s+/)
        const cmd = parts.shift()
        if (!cmd) return flash('命令不能为空', 'err')
        setBusy(true); setOutput('')
        try { const r = await api('/plugins/run', { method: 'POST', body: JSON.stringify({ plugin: selected.name, cmd, args: parts }) }); setOutput(r.output || '(无输出)'); if (!r.ok) flash('命令退出码 ' + r.exitCode, 'err'); refreshLogs() }
        catch (e) { setOutput(String(e?.message ?? e)); flash(String(e?.message ?? e), 'err') }
        finally { setBusy(false) }
      }

      const doReload = async () => {
        if (!selected) return flash('先选一个插件', 'err')
        setBusy(true)
        try { const r = await api('/plugins/reload', { method: 'POST', body: JSON.stringify({ plugin: selected.name }) }); flash('热加载完成（快照已备份）'); refreshLogs(); setOpenFile(null) }
        catch (e) { flash('热加载失败：' + String(e?.message ?? e) + '（可从 .versions 回滚）', 'err') }
        finally { setBusy(false) }
      }

      const doDelete = async () => {
        if (!selected) return
        if (!confirm('确定删除 ' + selected.name + ' ？')) return
        setBusy(true)
        try { await api('/plugins/delete', { method: 'POST', body: JSON.stringify({ name: selected.name }) }); flash('已删除 ' + selected.name); setSelected(null); setOpenFile(null); setContent(''); refresh() }
        catch (e) { flash(String(e?.message ?? e), 'err') }
        finally { setBusy(false) }
      }

      const doInstallLib = async (name) => {
        setBusy(true)
        try { const r = await api('/library/install', { method: 'POST', body: JSON.stringify({ name }) }); flash('已安装 ' + r.plugin); refreshLib() }
        catch (e) { flash(String(e?.message ?? e), 'err'); refreshLib() }
        finally { setBusy(false) }
      }
      const doUninstallLib = async (name) => {
        if (!confirm('确定从工作区移除 ' + name + ' ？（快照保留在 .versions）')) return
        setBusy(true)
        try { await api('/library/uninstall', { method: 'POST', body: JSON.stringify({ name }) }); flash('已移除 ' + name); refreshLib(); refresh() }
        catch (e) { flash(String(e?.message ?? e), 'err') }
        finally { setBusy(false) }
      }
      const doRunWf = async () => {
        if (!wfSel) return flash('请选择工作流文件', 'err')
        setBusy(true); setWfRes(null)
        try { const r = await api('/workflow', { method: 'POST', body: JSON.stringify({ file: wfSel }) }); setWfRes(r); refreshLogs(); refresh() }
        catch (e) { flash(String(e?.message ?? e), 'err') }
        finally { setBusy(false) }
      }
      const doLoadVersions = async () => {
        if (!verPlugin.trim()) return flash('请输入插件名', 'err')
        try { const r = await api('/versions?plugin=' + encodeURIComponent(verPlugin.trim())); setVersions((r.versions ?? {})[verPlugin.trim()] ?? []) }
        catch (e) { flash(String(e?.message ?? e), 'err') }
      }
      const doRollback = async (stamp) => {
        if (!confirm('回滚 ' + verPlugin + ' 到 ' + stamp + ' ？（回滚前自动快照当前态）')) return
        setBusy(true)
        try { const r = await api('/rollback', { method: 'POST', body: JSON.stringify({ plugin: verPlugin.trim(), stamp }) }); flash(r?.error ? ('已回滚到 ' + stamp + '，但重新激活失败: ' + r.error) : (r?.activated ? ('已回滚到 ' + stamp + ' 并已重新激活') : ('已回滚到 ' + stamp + '（未激活）'))); refreshLogs() }
        catch (e) { flash(String(e?.message ?? e), 'err') }
        finally { setBusy(false) }
      }

      const doAdoptSugg = async (id) => {
        setBusy(true)
        try { const r = await api('/suggestions/adopt', { method: 'POST', body: JSON.stringify({ id }) }); flash('已采纳：' + (r.suggestion?.suggestion ?? id)); refreshSugg() }
        catch (e) { flash(String(e?.message ?? e), 'err') }
        finally { setBusy(false) }
      }
      const doIgnoreSugg = async (id) => {
        try { const r = await api('/suggestions/ignore', { method: 'POST', body: JSON.stringify({ id }) }); flash('已忽略：' + (r.suggestion?.suggestion ?? id)); refreshSugg() }
        catch (e) { flash(String(e?.message ?? e), 'err') }
      }

      // ---- 渲染 ----
      const rows = (plugins ?? []).map((p) =>
        h('div', { key: p.name, className: 'pdw item', onClick: () => pickPlugin(p.name) },
          h('span', { className: 'pdw nm' }, p.name),
          h('span', { className: 'pdw st ' + (p.active ? 'on' : p.hasIndex ? 'off' : 'none') }, p.active ? '● 已加载' : p.hasIndex ? '○ 未加载' : '—'),
        ))
      const sidechatItems = (() => {
        const all = sidechatChildrenRef.current ?? sidechatChildren
        return all.length === 0
          ? h('div', { className: 'pdw sidechat-empty' },
              h('div', null, '暂无侧边对话。选择一个会话后点「侧边对话」按钮，从该会话开启新的 AI 对话。'))
          : all.map((c) =>
              h('div', { key: c.id, className: 'pdw sidechat-item' },
                h('div', { className: 'pdw sidechat-item-row' },
                  h('span', { className: 'pdw sidechat-item-title' }, c.title),
                  h('button', { className: 'pdw btn', onClick: () => doOpenSidechat(c.id) }, '打开')
                )
              ))
      })()

            return h('div', { className: 'pdw' },
        h('style', null, css),
        h('h3', null, '🧩 插件开发工作台'),
        msg ? h('div', { className: 'pdw msg ' + msg.type }, msg.text) : null,
        composeRes && view === 'compose' ? h('div', { className: 'pdw msg ' + (composeRes.ok ? 'ok' : 'err') },
          composeRes.ok ? '✓ 编排成功: ' + (composeRes.order ?? []).join(' → ') : '⊘ 编排被拒绝: ' + (composeRes.error ?? '未知错误'),
        ) : null,
        h('div', { className: 'pdw row' },
          h('input', { value: newName, placeholder: '新插件名 (a-z0-9_-)', onChange: (e) => setNewName(e.target.value) }),
          h('select', { value: tpl, onChange: (e) => setTpl(e.target.value) }, TEMPLATES.map((t2) => h('option', { key: t2, value: t2 }, t2))),
          h('button', { className: 'ok', disabled: busy, onClick: doCreate }, '生成'),
          h('button', { onClick: () => setRefOpen((v) => !v) }, refOpen ? '收起技能引用' : '引用技能'),
          h('button', { className: 'ok', disabled: busy, onClick: doForkSidechat }, '侧边对话'),
        ),
        refOpen ? h('div', { className: 'pdw list', style: { maxHeight: 130, marginTop: 6 } },
          skills.length ? skills.map((s) => h('label', { key: s.name, className: 'pdw item', style: { display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer' } },
            h('input', { type: 'checkbox', checked: refSkills.includes(s.name), onChange: () => setRefSkills((v) => v.includes(s.name) ? v.filter((n) => n !== s.name) : v.concat(s.name)) }),
            h('span', { className: 'pdw nm' }, s.name),
            h('span', { style: { fontSize: 10, color: 'var(--theme-text-tertiary,#777)' } }, String(s.description ?? '').slice(0, 40)),
          )) : h('div', { className: 'pdw item' }, h('span', { className: 'pdw nm' }, '（技能库为空，先沉淀一条经验）')),
        ) : null,
        h('div', { className: 'pdw list', style: { maxHeight: 180, overflow: 'auto' } }, rows.length ? rows : h('div', { className: 'pdw item' }, h('span', { className: 'pdw nm' }, '（空工作区）'))),
        selected ? h('div', null,
          h('div', { className: 'pdw row' },
            h('span', { style: { fontWeight: 600, fontSize: 12, flex: 1 } }, '▸ ' + selected.name),
            h('button', { className: 'ok', disabled: busy, onClick: doReload }, '热加载'),
            h('button', { className: 'danger', disabled: busy, onClick: doDelete }, '删除'),
          ),
          h('div', { className: 'pdw filelist' },
            (selected.files ?? []).map((f) => h('button', { key: f, className: 'pdw file', onClick: () => open(selected.name, f) }, f.endsWith('/') ? '📁 ' + f : '📄 ' + f)),
          ),
          openFile ? h('div', null,
            h('div', { className: 'pdw row' },
              h('span', { style: { flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 11 } }, openFile),
              h('button', { className: 'ok', disabled: busy, onClick: save }, '保存'),
            ),
            h('textarea', { rows: 10, value: content, onChange: (e) => setContent(e.target.value), spellCheck: false, style: { fontSize: 11 } }),
          ) : null,
          h('div', { className: 'pdw row' },
            h('input', { value: cmdInput, placeholder: 'npm / pnpm / node …（白名单）', onChange: (e) => setCmdInput(e.target.value), onKeyDown: (e) => { if (e.key === 'Enter') doRun() } }),
            h('button', { disabled: busy, onClick: doRun }, '执行'),
          ),
          output ? h('pre', { className: 'pdw logs', style: { maxHeight: 140, marginTop: 4 } }, output) : null,
        ) : h('div', { className: 'pdw' }, '（点选上方插件进入编辑器 / 执行 / 热加载）'),
        h('div', { className: 'pdw logcls', onClick: () => setLogs([]) }, '清空日志窗口（仅本地 UI）'),
        h('div', { className: 'pdw row' },
          h('input', { value: logFilter, placeholder: '日志关键词过滤', onChange: (e) => setLogFilter(e.target.value), style: { flex: 1 } }),
          h('select', { value: logLevel, onChange: (e) => setLogLevel(e.target.value) },
            ['', 'info', 'warn', 'error', 'debug'].map((lv) => h('option', { value: lv }, lv || '全部级别'))),
        ),
        h('div', { className: 'pdw logs' },
          logs.filter((l) => (logLevel ? l.level === logLevel : true) && (!logFilter || String(l.message).includes(logFilter))).length ? logs.filter((l) => (logLevel ? l.level === logLevel : true) && (!logFilter || String(l.message).includes(logFilter))).map((l, i2) =>
            h('div', { key: i2 },
              h('span', { className: 'pdw log-ln' }, new Date(l.ts).toLocaleTimeString()),
              h('span', { className: 'pdw log-' + l.level }, ('[' + l.level + ':' + l.source + '] ')),
              l.message,
            )) : '（无日志）',
        ),
        /* ---- P1 副面板 ---- */
        view === 'lib' ? h('div', null,
          h('div', { className: 'pdw row', style: { marginTop: 10 } },
            h('span', { style: { fontWeight: 600, fontSize: 12, flex: 1 } }, '📚 本地库（一键安装 / 卸载不污染快照）'),
            h('button', { onClick: refreshLib, disabled: busy }, '刷新'),
          ),
          h('div', { className: 'pdw list', style: { maxHeight: 260, overflow: 'auto' } },
            lib.length ? lib.map((x) => h('div', { key: x.name, className: 'pdw item' },
              h('span', { className: 'pdw nm' }, x.name),
              h('span', { className: 'pdw st ' + (x.installed ? 'on' : 'off') }, x.installed ? '● 已装' : '○ 可用'),
              h('span', { className: 'pdw st none' }, (x.deps ?? []).join(',') || '无依赖'),
              h('button', { disabled: busy, onClick: () => doInstallLib(x.name) }, x.installed ? '重装' : '安装'),
              h('button', { disabled: busy, className: 'danger', onClick: () => doUninstallLib(x.name) }, '移除'),
            )) : h('div', { className: 'pdw item' }, h('span', { className: 'pdw nm' }, '（本地库为空）')),
          ),
          graph ? h('div', { className: 'pdw', style: { marginTop: 10 } },
            h('div', { className: 'pdw logcls' }, '依赖图（Kahn 分层：独立包在左，依赖在右）'),
            h('div', { dangerouslySetInnerHTML: { __html: graph }, style: { overflow: 'auto', border: '1px solid var(--theme-border,#333)', borderRadius: 6, background: 'var(--theme-input-bg,#111)' } }),
          ) : null,
        ) : null,
        view === 'wf' ? h('div', null,
          h('div', { className: 'pdw row', style: { marginTop: 10 } },
            h('span', { style: { fontWeight: 600, fontSize: 12, flex: 1 } }, '⚙️ 工作流（逐步执行，失败即停）'),
            h('button', { onClick: refreshWf, disabled: busy }, '刷新'),
          ),
          h('div', { className: 'pdw row' },
            h('select', { value: wfSel, onChange: (e) => setWfSel(e.target.value) },
              [h('option', { key: '', value: '' }, '选择工作流文件')].concat(wfFiles.map((f) => h('option', { key: f, value: f }, f)))),
            h('button', { className: 'ok', disabled: busy, onClick: doRunWf }, '运行'),
          ),
          wfRes ? h('div', { className: 'pdw list', style: { marginTop: 8 } },
            (wfRes.steps ?? []).map((s) => h('div', { key: s.idx, className: 'pdw item' },
              h('span', { className: 'pdw nm' }, s.idx + '. ' + s.action + (s.plugin ? ' @' + s.plugin : '')),
              h('span', { className: 'pdw st ' + (s.status === 'ok' ? 'on' : s.status === 'failed' ? 'off' : 'none') }, s.status),
              s.error ? h('span', { style: { color: 'var(--theme-danger,#e74c3c)', fontSize: 11 } }, ' ' + s.error) : null,
            ))) : null,
        ) : null,
        view === 'roll' ? h('div', null,
          h('div', { className: 'pdw row', style: { marginTop: 10 } },
            h('input', { value: verPlugin, placeholder: '插件名', onChange: (e) => setVerPlugin(e.target.value), style: { flex: 1 } }),
            h('button', { onClick: doLoadVersions, disabled: busy }, '快照列表'),
          ),
          h('div', { className: 'pdw list', style: { maxHeight: 260, overflow: 'auto' } },
            versions.length ? versions.map((v) => h('div', { key: v, className: 'pdw item' },
              h('span', { className: 'pdw nm' }, v),
              h('button', { disabled: busy, onClick: () => doRollback(v) }, '回滚'),
            )) : h('div', { className: 'pdw item' }, h('span', { className: 'pdw nm' }, '（无快照）')),
          ),
        ) : null,
        /* ---- P2 副面板：技能库 / 改进建议 ---- */
        view2 === 'skills' ? h('div', null,
          h('div', { className: 'pdw row', style: { marginTop: 10 } },
            h('span', { style: { fontWeight: 600, fontSize: 12, flex: 1 } }, '📚 技能库（沉淀经验，SKILL.md）'),
            h('button', { onClick: refreshSkills, disabled: busy }, '刷新'),
          ),
          h('div', { className: 'pdw list', style: { maxHeight: 200, overflow: 'auto' } },
            skills.length ? skills.map((s) => h('div', { key: s.name, className: 'pdw item' },
              h('button', { className: 'pdw file', onClick: () => openSkill(s.name), style: { flex: 1, textAlign: 'left' } }, s.name),
              h('span', { style: { fontSize: 10, color: 'var(--theme-text-tertiary,#777)', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, String(s.description ?? '').slice(0, 50)),
            )) : h('div', { className: 'pdw item' }, h('span', { className: 'pdw nm' }, '（技能库为空）')),
          ),
          skillSel ? h('div', null,
            h('div', { className: 'pdw logcls' }, 'SKILL.md 预览：' + skillSel),
            h('pre', { className: 'pdw logs', style: { maxHeight: 220, whiteSpace: 'pre-wrap' } }, skillPreview || '（无正文）'),
          ) : null,
        ) : null,
        view2 === 'sugg' ? h('div', null,
          h('div', { className: 'pdw row', style: { marginTop: 10 } },
            h('span', { style: { fontWeight: 600, fontSize: 12, flex: 1 } }, '💡 改进建议（人工确认才改，不自动动插件/模板）'),
            h('button', { onClick: refreshSugg, disabled: busy }, '刷新'),
          ),
          h('div', { className: 'pdw list', style: { maxHeight: 260, overflow: 'auto' } },
            sugg.length ? sugg.map((s) => h('div', { key: s.id, className: 'pdw item' },
              h('span', { className: 'pdw nm' }, s.type + '：' + s.suggestion),
              h('span', { style: { fontSize: 10, color: 'var(--theme-text-tertiary,#777)' } }, s.status),
              s.status === 'pending' ? h('button', { disabled: busy, onClick: () => doAdoptSugg(s.id) }, '采纳') : null,
              s.status === 'pending' ? h('button', { disabled: busy, className: 'danger', onClick: () => doIgnoreSugg(s.id) }, '忽略') : null,
            )) : h('div', { className: 'pdw item' }, h('span', { className: 'pdw nm' }, '（暂无建议）')),
          ),
        ) : null,
        /* ---- P4 副面板：远程市场 / 组合编排 ---- */
        view === 'market' ? h('div', null,
          h('div', { className: 'pdw row', style: { marginTop: 10 } },
            h('span', { style: { fontWeight: 600, fontSize: 12, flex: 1 } }, '🌐 远程市场（索引拉取 + checksum 校验）'),
            h('button', { onClick: refreshMarket, disabled: busy }, '刷新'),
          ),
          h('div', { className: 'pdw row', style: { marginTop: 6 } },
            h('span', { style: { fontWeight: 600, fontSize: 12, flex: 1 } }, '📦 本地市场（checksum 来自 manifest）'),
            h('button', { onClick: refreshLocalMarket, disabled: busy }, '刷新'),
          ),
          h('div', { className: 'pdw list', style: { maxHeight: 160, overflow: 'auto' } },
            localMarketEntries.length ? localMarketEntries.map((e) => h('div', { key: e.name, className: 'pdw item' },
              h('span', { className: 'pdw nm' }, e.name + '@' + e.version),
              h('span', { style: { fontSize: 10, color: 'var(--theme-text-tertiary,#777)' } }, String(e.checksum ?? '').slice(0, 12) + '…'),
              h('button', { disabled: busy, onClick: () => doInstallMarket(e.name, 'local') }, '计划安装'),
            )) : h('div', { className: 'pdw item' }, h('span', { className: 'pdw nm' }, '（本地市场为空）')),
          ),
          h('div', { className: 'pdw row', style: { marginTop: 6 } },
            marketStatus === 'unconfigured' ? h('span', { className: 'pdw st off', style: { fontSize: 11 } }, '○ 未配置索引')
              : marketStatus === 'timeout' ? h('span', { className: 'pdw st off', style: { fontSize: 11 } }, '● 索引超时')
              : marketStatus === 'error' ? h('span', { className: 'pdw st off', style: { fontSize: 11 } }, '● 索引不可用')
              : marketEntries.length > 0 ? h('span', { className: 'pdw st on', style: { fontSize: 11 } }, '● 可用 ' + marketEntries.length + ' 项')
              : h('span', { className: 'pdw st', style: { fontSize: 11 } }, '○ 拉取中或为空'),
            marketSource ? h('span', { style: { fontSize: 10, color: 'var(--theme-text-tertiary,#777)', marginLeft: 8 } }, '来源: ' + marketSource) : null,
          ),
          marketMsg ? h('div', { className: 'pdw msg err' }, marketMsg) : null,
          marketPlan ? h('div', { className: 'pdw list', style: { maxHeight: 200, overflow: 'auto', border: '1px solid var(--theme-accent,#4a9eff)' } },
            h('div', { className: 'pdw item' },
              h('span', { className: 'pdw nm' }, '安装确认: ' + marketPlan.name + '@' + marketPlan.version),
              h('div', { style: { fontSize: 10, color: 'var(--theme-text-tertiary,#777)', marginTop: 4 } },
                'checksum: ' + (marketPlan.checksum || 'N/A').slice(0, 16) + '...'),
              h('div', { style: { fontSize: 10, color: 'var(--theme-text-tertiary,#777)' } },
                '来源: ' + (marketPlan.source === 'remote' ? '远程索引' : '本地市场') + '  |  依赖: ' + (marketPlan.deps || []).join(', ') + '  |  compose: ' + (marketPlan.composePlan || []).join(' → ')),
              marketPlan.entry ? h('div', { style: { fontSize: 10, color: 'var(--theme-text-tertiary,#777)' } }, 'entry: ' + marketPlan.entry) : null,
              h('div', { className: 'pdw row', style: { marginTop: 6 } },
                h('button', { className: 'ok', disabled: busy, onClick: doConfirmInstall }, marketPlanSource === 'local' ? '确认安装（本地）' : '确认安装'),
                h('button', { disabled: busy, onClick: doCancelInstall }, '取消'),
              ),
            ),
          ) : null,
          h('div', { className: 'pdw list', style: { maxHeight: 260, overflow: 'auto' } },
            marketEntries.length ? marketEntries.map((e) => h('div', { key: e.name, className: 'pdw item' },
              h('span', { className: 'pdw nm' }, e.name + '@' + e.version),
              h('span', { style: { fontSize: 10, color: 'var(--theme-text-tertiary,#777)' } },
                String(e.checksum ?? '').slice(0, 12) + '… | ' + ((e.dependencies && typeof e.dependencies === 'object' ? Object.keys(e.dependencies) : (e.deps ?? [])).join(',') || '无依赖')),
              h('button', { disabled: busy, onClick: () => doInstallMarket(e.name, 'remote') }, '安装'),
            )) : h('div', { className: 'pdw item' }, h('span', { className: 'pdw nm' }, marketMsg || '（拉取中或为空）')),
          ),
        ) : null,
        view === 'compose' ? h('div', null,
          h('div', { className: 'pdw row', style: { marginTop: 10 } },
            h('span', { style: { fontWeight: 600, fontSize: 12, flex: 1 } }, '🔗 组合编排（拓扑 + compose 声明顺序）'),
          ),
          h('div', { className: 'pdw row' },
            h('input', { value: composeRoots, placeholder: 'roots（逗号分隔，如 mk-tiny,mk-after）', onChange: (e) => setComposeRoots(e.target.value), style: { flex: 1 } }),
            h('button', { className: 'ok', disabled: busy, onClick: doRunCompose }, '编排'),
          ),
          composeRes ? h('div', { className: 'pdw list', style: { marginTop: 8 } },
            composeRes.ok ? h('div', { className: 'pdw item' }, h('span', { className: 'pdw st on' }, '✓ 编排成功: ' + (composeRes.order ?? []).join(' → '))) : null,
            !composeRes.ok ? h('div', { className: 'pdw item' }, h('span', { className: 'pdw st off' }, '⊘ 编排被拒绝: ' + (composeRes.error ?? '未知错误'))) : null,
            (composeRes.cycle ?? []).length ? h('div', { className: 'pdw item' }, h('span', { className: 'pdw st off' }, '环: ' + composeRes.cycle.join(' → '))) : null,
            (composeRes.missing ?? []).length ? h('div', { className: 'pdw item' }, h('span', { className: 'pdw st none' }, '缺失: ' + composeRes.missing.join(', '))) : null,
            (composeRes.steps ?? []).map((s, i2) => h('div', { key: i2, className: 'pdw item' },
              h('span', { className: 'pdw nm' }, (i2 + 1) + '. ' + s.plugin),
              h('span', { className: 'pdw st ' + (s.status === 'ok' ? 'on' : s.status === 'failed' ? 'off' : 'none') }, s.status),
              (s.detail ?? s.error) ? h('span', { style: { color: 'var(--theme-danger,#e74c3c)', fontSize: 11 } }, ' ' + (s.detail ?? s.error)) : null,
            )),
          ) : null,        ) : null,
        /* ---- P4 副面板：经验合并 ---- */
        view2 === 'merge' ? h('div', null,
          h('div', { className: 'pdw row', style: { marginTop: 10 } },
            h('span', { style: { fontWeight: 600, fontSize: 12, flex: 1 } }, '📝 经验合并（去重 + 标签聚合 + 追加经验段）'),
          ),
          h('div', { className: 'pdw row' },
            h('input', { value: mergeName, placeholder: '技能名（留空用最近事件）', onChange: (e) => setMergeName(e.target.value), style: { flex: 1 } }),
            h('button', { className: 'ok', disabled: busy, onClick: doFinalizeMerge }, '合并'),
          ),
          mergeResult ? h('div', { className: 'pdw list', style: { marginTop: 8 } },
            h('div', { className: 'pdw item' }, h('span', { className: 'pdw st on' }, '✓ provider: ' + (mergeResult.provider ?? 'mock'))),
            h('div', { className: 'pdw item' }, h('span', { className: 'pdw nm' }, 'tags: ' + JSON.stringify(mergeResult.tags ?? {}))),
            mergeResult.tags ? Object.entries(mergeResult.tags).map(([k, v]) => h('div', { key: k, className: 'pdw item' }, h('span', { style: { fontSize: 11 } }, k + ': ' + v + ' 条')) ) : null,
          ) : null,
        ) : null,
        (sidechatChildren.length > 0 || sidechatMsg) ? h('div', { className: 'pdw sidechat-panel' },
          h('div', { className: 'pdw row' },
            h('span', { style: { fontWeight: 600, fontSize: 12, flex: 1 } }, '💬 侧边对话（sub-conversation）'),
            h('button', { onClick: () => setSidechatChildren([]) }, '关闭')
          ),
          h('div', { className: 'pdw list', style: { maxHeight: 200, overflow: 'auto' } },
            sidechatChildren.map((c) =>
              h('div', { key: c.id, className: 'pdw item' },
                h('span', { className: 'pdw nm' }, c.title),
                h('button', { className: 'pdw btn', onClick: () => doOpenSidechat(c.id) }, '打开')
              )
            )
          ),
          sidechatMsg ? h('div', { className: 'pdw msg err' }, sidechatMsg) : null,
        ) : null,
                view ? h('div', { className: 'pdw row', style: { marginTop: 8 } },
          h('button', { onClick: () => setView('') }, '← 返回主面板'),
        ) : h('div', { className: 'pdw row', style: { marginTop: 8 } },
          h('button', { onClick: () => setView('lib') }, '📚 本地库'),
          h('button', { onClick: () => setView('wf') }, '⚙️ 工作流'),
          h('button', { onClick: () => setView('roll') }, '🕘 版本回滚'),
          h('button', { onClick: () => setView('market') }, '🌐 远程市场'),
          h('button', { onClick: () => setView('compose') }, '🔗 组合编排'),
        ),
        view ? h('div', { className: 'pdw row', style: { marginTop: 6 } },
          h('button', { onClick: () => setView2('skills') }, '📚 技能库'),
          h('button', { onClick: () => setView2('sugg') }, '💡 改进建议'),
          h('button', { onClick: () => setView2('merge') }, '📝 经验合并'),
          h('button', { onClick: () => setView2('') }, '收起'),
        ) : null,
      )
    }

    /* ---------- 我的资料库（只读浏览） ---------- */
    function VaultPanel(props) {
      const [entries, setEntries] = useState(null)
      const [err, setErr] = useState('')
      const [open, setOpen] = useState(null)   // { name, content }
      const [loading, setLoading] = useState(false)
      useEffect(() => {
        api('/vault/list').then((r) => setEntries(r.entries ?? [])).catch((e) => setErr(String(e?.message ?? e)))
      }, [])
      const openFile = async (name) => {
        setLoading(true); setErr('')
        try { const r = await api('/vault/file?name=' + encodeURIComponent(name)); setOpen({ name: r.name, content: r.content }) }
        catch (e) { setErr(String(e?.message ?? e)) }
        finally { setLoading(false) }
      }
      const openInBrowser = () => {
        const blob = new Blob([open?.content ?? ''], { type: 'text/html' })
        window.open(URL.createObjectURL(blob), '_blank')
      }
      if (err) return h('div', { className: 'pdw msg err' }, '资料库读取失败：' + err)
      if (!entries) return h('div', { className: 'pdw' }, '加载中…')
      return h('div', { className: 'pdw vault-view' },
        open ? [
          h('div', { className: 'row' },
            h('button', { onClick: () => setOpen(null) }, '← 返回列表'),
            h('span', { className: 'vc-name', style: { flex: 1 } }, open.name),
            /\.html?$/i.test(open.name) ? h('button', { onClick: openInBrowser }, '🌐 浏览器打开') : null),
          h('pre', null, open.content),
        ] : [
          h('h3', null, '🗂 我的资料库'),
          h('div', { className: 'msg ok' }, '年度报告 / 提案 / 台账 —— 只读浏览；文档本体在 D:\\桌面\\我的资料库'),
          h('div', { className: 'vault-cards' },
            entries.map((e) => h('div', { key: e.name, className: 'vault-card', onClick: () => e.type === 'file' && openFile(e.name) },
              h('div', { className: 'vc-name' }, e.type === 'dir' ? '📁 ' : '📄 ', e.name),
              h('div', { className: 'vc-meta' }, e.type === 'dir' ? '目录' : (Math.max(1, Math.round((e.size ?? 0) / 1024)) + ' KB · ' + String(e.updated ?? '').slice(0, 10))))),
            entries.length === 0 ? h('div', { className: 'msg' }, '资料库为空') : null,
            loading ? h('div', { className: 'msg' }, '读取文件中…') : null,
          ),
        ],
      )
    }

    /* ---------- 流程工作台（总览 / 四条主线 / 已知坑） ---------- */
    function FlowPanel(props) {
      const [flow, setFlow] = useState(null)
      const [err, setErr] = useState('')
      const [view, setView] = useState('overview')
      const [q, setQ] = useState('')
      const [busy, setBusy] = useState('')
      const load = () => { setErr(''); api('/vault/flow').then((r) => setFlow(r)).catch((e) => setErr(String(e?.message ?? e))) }
      useEffect(() => { load() }, [])
      const toggle = async (lineId, t) => {
        setBusy(t.id)
        try { const r = await api('/vault/flow/task', { method: 'POST', body: JSON.stringify({ lineId, taskId: t.id, done: !t.done }) }); setFlow(r.flow) }
        catch (e) { setErr(String(e?.message ?? e)) }
        finally { setBusy('') }
      }
      if (err) return h('div', { className: 'pdw msg err' }, h('span', null, '流程数据读取失败：' + err + ' '), h('button', { onClick: load }, '重试'))
      if (!flow) return h('div', { className: 'pdw' }, '加载流程工作台…')
      const lines = flow.mainlines || []
      let total = 0, done = 0
      for (const l of lines) for (const t of (l.tasks || [])) { total++; if (t.done) done++ }
      const pct = total ? Math.round(done * 100 / total) : 0
      const bar = (d, t) => h('div', { className: 'flow-progress' }, h('i', { style: { width: (t ? Math.round(d * 100 / t) : 0) + '%' } }))
      const head = h('div', null,
        h('div', { className: 'row' }, h('h3', { style: { flex: 1, margin: 0 } }, '🧭 ' + (flow.title || '我的流程工作台')),
          h('button', { onClick: load }, '刷新')),
        h('div', { className: 'msg ok' }, '年度主线 · 任务进度 · 已知坑　｜　' + done + '/' + total + ' 完成（' + pct + '%）'),
        bar(done, total),
        h('div', { className: 'flow-tabs' },
          h('button', { className: 'flow-chip' + (view === 'overview' ? ' on' : ''), onClick: () => setView('overview') }, '总览'),
          lines.map((l) => h('button', { key: l.id, className: 'flow-chip' + (view === l.id ? ' on' : ''), onClick: () => setView(l.id) }, (l.icon || '•') + ' ' + l.name)),
          h('button', { className: 'flow-chip' + (view === 'pitfalls' ? ' on' : ''), onClick: () => setView('pitfalls') }, '⚠ 已知坑 ' + (flow.pitfalls || []).length),
          h('button', { className: 'flow-chip' + (view === 'ledger' ? ' on' : ''), onClick: () => setView('ledger') }, '📒 任务台账 ' + Number(flow.ledger?.counts?.active ?? 0)),
          h('button', { className: 'flow-chip' + (view === 'alerts' ? ' on' : ''), onClick: () => setView('alerts') }, '⚠ 告警 ' + Number(flow.openAlerts ?? 0)),
        ))
      let body
      if (view === 'overview') {
        body = h('div', { className: 'flow-cards' }, lines.map((l) => {
          const ts = l.tasks || []; const d = ts.filter((t) => t.done).length
          return h('div', { key: l.id, className: 'flow-card', onClick: () => setView(l.id) },
            h('div', { className: 'vc-name' }, (l.icon || '•') + ' ' + l.name),
            h('div', { className: 'vc-meta' }, l.summary || ''),
            h('div', { className: 'vc-meta' }, '任务 ' + d + '/' + ts.length),
            bar(d, ts.length))
        }))
      } else if (view === 'pitfalls') {
        const kw = q.trim().toLowerCase()
        const list = (flow.pitfalls || []).filter((p) => !kw || [p.topic, p.section, p.rootCause, p.fix].some((x) => String(x || '').toLowerCase().includes(kw)))
        body = h('div', null,
          h('input', { className: 'flow-input', placeholder: '搜索坑：标题 / 分类 / 病灶 / 改法', value: q, onChange: (e) => setQ(e.target.value) }),
          h('div', { className: 'vc-meta' }, '来源：nebula pitfalls.jsonl（active），命中 ' + list.length + ' 条；干活前先搜这里。'),
          list.map((p, i) => h('div', { key: i, className: 'flow-pit' },
            h('div', { className: 'vc-name' }, '⚠ ' + p.topic),
            h('div', { className: 'vc-meta' }, (p.section || '未分类') + (p.since ? ' · ' + p.since : '')),
            h('div', null, '病灶：' + (p.rootCause || '—')),
            h('div', null, '改法：' + (p.fix || '—')))))
      } else if (view === 'ledger') {
        const lg = flow.ledger || { active: [], history: [], counts: {} }
        body = h('div', null,
          h('div', { className: 'vc-meta' }, '来源：' + (lg.dir || 'ledger') + '（只读，写入请走 task-ledger 命令）；在办 ' + Number(lg.counts?.active ?? 0) + ' 条，已结案 done ' + Number(lg.counts?.done ?? 0) + ' 条。'),
          h('div', { style: { marginTop: 8, fontWeight: 600, fontSize: 12 } }, '在办'),
          (lg.active || []).length ? (lg.active || []).map((t) => h('div', { key: t.id, className: 'flow-task' },
            h('span', null, '● '),
            h('span', null, t.title + '　— ' + t.status + (t.owner ? ' · @' + t.owner : '') + (t.updated ? ' · ' + t.updated : '')))) : h('div', { className: 'vc-meta' }, '暂无在办任务'),
          h('div', { style: { marginTop: 10, fontWeight: 600, fontSize: 12 } }, '最近结案'),
          (lg.history || []).length ? (lg.history || []).map((t, i) => h('div', { key: i, className: 'flow-task done' },
            h('span', null, t.result === 'done' ? '☑ ' : '⊘ '),
            h('span', null, String(t.finished || '') + ' · ' + t.title + (t.summary ? '　— ' + t.summary : '')))) : h('div', { className: 'vc-meta' }, '暂无结案记录'))
      } else if (view === 'alerts') {
        const list = (flow.alerts || []).slice().reverse()
        body = h('div', null,
          h('div', { className: 'vc-meta' }, '来源：台账/告警/alerts.jsonl 与 告警.md（只读回读）；当前未恢复告警 ' + Number(flow.openAlerts ?? 0) + ' 条，最近记录 ' + list.length + ' 条。失败由 archive 触发、宿主 refresh 调度、离线计划任务三条路径统一写入并尝试 Windows toast；文件是可回读的兜底通道。'),
          list.length ? list.map((a, i) => h('div', { key: a.id || i, className: 'flow-task' + (a.kind === 'recovered' ? ' done' : '') },
            h('span', null, (a.kind === 'recovered' ? '☑ ' : '⚠ ') + String(a.at || '').slice(0, 19).replace('T', ' ') + ' · ' + a.kind + ' · ' + (a.tag || 'archive') + ' · 触发源 ' + (a.reason || '—')),
            h('div', { className: 'vc-meta' }, String(a.message || '') + '　｜ 退出码 ' + String(a.exitCode ?? '—') + ' · 信号 ' + String(a.signal ?? '—') + ' · toast ' + (a.delivered?.toast?.ok ? '已调用' : '未送达') + (a.delivered?.toast?.error ? '（' + a.delivered.toast.error + '）' : '')))) : h('div', { className: 'vc-meta' }, '暂无告警记录'))
      } else {
        const l = lines.find((x) => x.id === view)
        body = l ? h('div', null,
          h('div', { className: 'vc-name', style: { fontSize: 14 } }, (l.icon || '•') + ' ' + l.name),
          h('div', { className: 'msg' }, l.summary || ''),
          (l.metrics || []).map((m, i) => h('span', { key: i, className: 'flow-kpi' }, '● ' + m.label + '：' + m.value)),
          (l.sources || []).length ? h('div', { className: 'vc-meta' }, '数据源：' + l.sources.map((s) => s.label + '（' + s.updated + '）').join('；')) : null,
          (l.docs || []).length ? h('div', { className: 'vc-meta' }, '📄 关联文档（在「我的资料库」查看）：' + l.docs.join('、')) : null,
          h('div', { style: { marginTop: 8, fontWeight: 600, fontSize: 12 } }, '任务清单（点击切换完成状态，写回资料库 flow.json）'),
          (l.tasks || []).map((t) => h('button', { key: t.id, className: 'flow-task' + (t.done ? ' done' : ''), disabled: busy === t.id, onClick: () => toggle(l.id, t) },
            h('span', null, t.done ? '☑' : '☐'),
            h('span', null, t.title + (t.note ? '　— ' + t.note : '')))))
          : h('div', { className: 'msg' }, '未找到该主线')
      }
      return h('div', { className: 'pdw flow-view' }, head, body,
        h('div', { className: 'vc-meta', style: { marginTop: 8 } }, '最近更新：' + String(flow.updated || '—').slice(0, 19).replace('T', ' ')))
    }

    const inject = ['slots']

    function apply(ctx) {
      ctx.effect(() => {
        let cancelled = false
        let timer = null
        // p27 修复：宿主 0.4.0-rc.1 移除 @deepseek-ai/dsh-client-runtime 后，
        // 本插件 inject 里没有任何能保证 better-sidebar 先到的依赖，
        // apply 一次性执行时 ctx.get('betterSidebar') 常为空 → tab 永不注册。
        // 这里改为轮询重试（最多 8 次 × 250ms），兜底任何到达顺序竞态。
        const tryRegister = (attempt) => {
          if (cancelled) return
          const sidebar = ctx.get('betterSidebar')
          if (!sidebar) {
            if (attempt < 8) {
              timer = setTimeout(() => tryRegister(attempt + 1), 250)
              return
            }
            console.warn('[plugin-dev:workbench] betterSidebar 服务不可用，tab 未注册')
            return
          }
          // p29 HMR-safe 注册：better-sidebar 的 registerTab 对重复 id 直接抛错，
          // 且没有按 id 反注册的 API。HMR 重放 apply 时上一代模块的注册仍在
          // tabs registry 里（disposer 只有原注册者持有）→ 必须在 window 上共享
          // disposer：新一代先释放旧一代，再重新注册。
          const G = typeof window !== 'undefined' ? window : globalThis
          const regStore = G.__pdwTabRegs || (G.__pdwTabRegs = {})
          const token = {}
          const releaseOthers = () => {
            for (const id of [TAB_ID, VAULT_ID, FLOW_ID]) {
              const ent = regStore[id]
              if (ent && ent.token !== token) {
                try { typeof ent.disposer === 'function' && ent.disposer() } catch {}
                delete regStore[id]
              }
            }
          }
          releaseOthers()
          let duplicate = false
          const register = (id, desc) => {
            try {
              regStore[id] = { token, disposer: sidebar.registerTab(desc) }
              console.log('[plugin-dev:workbench] registerTab ok: ' + id)
            } catch (e) {
              const msg = String(e?.message ?? e)
              console.warn('[plugin-dev:workbench] registerTab failed ' + id + ': ' + msg)
              if (/already registered/.test(msg)) duplicate = true
            }
          }
          register(TAB_ID, {
            id: TAB_ID,
            title: '插件开发',
            order: 99,
            description: '插件模板 / 文件编辑 / 白名单命令 / 热加载 / 调试日志',
            icon: (size) => h('span', { 'aria-hidden': true, style: { fontSize: size ?? 16 } }, '🧩'),
            component: (props) => h(WorkbenchPanel, { ctx, ...props }),
          })
          // p28：资料库 tab（只读浏览年度报告 / 提案 / 台账）
          register(VAULT_ID, {
            id: VAULT_ID,
            title: '我的资料库',
            order: 98,
            description: '年度报告 / 提案 / 台账 —— 只读浏览',
            icon: (size) => h('span', { 'aria-hidden': true, style: { fontSize: size ?? 16 } }, '🗂'),
            component: (props) => h(VaultPanel, { ctx, ...props }),
          })
          register(FLOW_ID, {
            id: FLOW_ID,
            title: '流程工作台',
            order: 97,
            description: '年度主线 / 任务进度 / 已知坑',
            icon: (size) => h('span', { 'aria-hidden': true, style: { fontSize: size ?? 16 } }, '🧭'),
            component: (props) => h(FlowPanel, { ctx, ...props }),
          })
          if (duplicate) {
            // 兜底：registry 里存在本代不持有的陈旧注册（例如升级前旧代码实例
            // 残留）。整页刷新会重建 JS 堆；用 sessionStorage 限频避免刷新环。
            try {
              const now = Date.now()
              const last = Number(sessionStorage.getItem(RELOAD_KEY) || 0)
              if (now - last > 5000) {
                sessionStorage.setItem(RELOAD_KEY, String(now))
                setTimeout(() => { try { location.reload() } catch {} }, 80)
              } else {
                console.warn('[plugin-dev:workbench] stale tab registration persists after reload; giving up')
              }
            } catch {}
          }
          // p30：better-sidebar 的 strip 只显示“已打开的 tab 实例”。注册成功后在本次页面
          // 生命周期内各拉起一次（先查 hasTab，已开则不动），之后依赖 better-sidebar 持久化。
          G.__pdwOpenTimers = G.__pdwOpenTimers || []
          const launchIds = [TAB_ID, VAULT_ID, FLOW_ID]
          for (const lid of launchIds) {
            ;(function launch(id, attempt) {
              try {
                const snap = typeof sidebar.getSnapshot === 'function' ? sidebar.getSnapshot() : null
                const sid = snap && snap.sessionId
                const opened = typeof sidebar.hasTab === 'function' && sid ? sidebar.hasTab(id, sid) : false
                if (opened) {
                  if (attempt > 0) console.log('[plugin-dev:workbench] tab open confirmed: ' + id)
                  return
                }
                if (typeof sidebar.openTab !== 'function') return
                if (typeof sidebar.getTab === 'function' && !sidebar.getTab(id)) {
                  if (attempt < 12) { const t = setTimeout(() => launch(id, attempt + 1), 400); G.__pdwOpenTimers.push(t) }
                  return
                }
                // 是否已打开：hasTab 对 native 标签不可靠（sid/ id 口径不一致），
                // 再查 sidebarRight.openTabs 的 native 行，最后用 DOM 标签文案兜底。
                const tabTitle = id === TAB_ID ? '插件开发' : id === VAULT_ID ? '我的资料库' : '流程工作台'
                const isOpen = () => {
                  try { if (typeof sidebar.hasTab === 'function' && sid && sidebar.hasTab(id, sid)) return true } catch {}
                  try {
                    const right = typeof ctx.get === 'function' ? ctx.get('sidebarRight') : undefined
                    const rows = right?.openTabs?.getSnapshot?.() ?? []
                    if (rows.some((r     ) => r && r.kind === id && (!sid || r.sessionId === sid))) return true
                  } catch {}
                  try {
                    if (typeof document !== 'undefined') {
                      const labels = [...document.querySelectorAll('[role="tab"]')].map((el) => el.textContent || '')
                      if (labels.some((t) => t.includes(tabTitle))) return true
                    }
                  } catch {}
                  return false
                }
                G.__pdwOpened = G.__pdwOpened || {}
                // registerTab 之后 native surface 异步同步 tab 类型；类型未注册前 openTab
                // 静默失败。所以等 1s 再拉，之后每 2s 复查并重试，最多 30 次。
                if (!G.__pdwOpened[id] && attempt >= 2 && (attempt - 2) % 4 === 0) {
                  let enabled      = 'n/a'
                  try { enabled = typeof sidebar.isTabEnabled === 'function' ? sidebar.isTabEnabled(id) : 'no-api' } catch (e) { enabled = 'err:' + String((e       )?.message ?? e) }
                  let rv     
                  try { rv = sidebar.openTab({ type: id, reveal: true }) } catch (e) { rv = 'throw:' + String((e       )?.message ?? e) }
                  console.log('[plugin-dev:workbench] openTab attempt: ' + id + ' attempt=' + attempt + ' enabled=' + enabled + ' rv=' + rv)
                }
                if (isOpen()) {
                  G.__pdwOpened[id] = true
                  console.log('[plugin-dev:workbench] tab open confirmed: ' + id + ' attempt=' + attempt)
                  return
                }
                if (attempt < 30) { const t = setTimeout(() => launch(id, attempt + 1), 500); G.__pdwOpenTimers.push(t) }
              } catch (e) {
                if (attempt < 30) { const t = setTimeout(() => launch(id, attempt + 1), 500); G.__pdwOpenTimers.push(t) }
              }
            })(lid, 0)
          }
          return () => {
            for (const id of [TAB_ID, VAULT_ID, FLOW_ID]) {
              const ent = regStore[id]
              if (ent && ent.token === token) {
                try { typeof ent.disposer === 'function' && ent.disposer() } catch {}
                delete regStore[id]
              }
            }
            G.__pdwOpened = {}
            try { for (const t of (G.__pdwOpenTimers || [])) clearTimeout(t) } catch {}
            G.__pdwOpenTimers = []
          }
        }
        tryRegister(0)
        return () => {
          cancelled = true
          if (timer) clearTimeout(timer)
        }
      }, 'plugin-dev-workbench: register tab')
      // 设置页入口（同时满足注入器骨架校验：client 需含一个已知 slot 的 register 调用）
      ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section',
        id: 'plugin-dev-workbench',
        order: 999,
        label: () => '插件开发工作台',
        value: 'plugin-dev-workbench'
      }, () => React.createElement('div', { className: 'pdw' }, '插件开发工作台：模板 / 文件 / 命令 / 热加载 / 日志通行于右侧栏 tab。')))
    }

    return { apply, inject }
  },
})


//# sourceURL=D:\dsh-plugins\plugin-dev-workbench\src\client\index.ts