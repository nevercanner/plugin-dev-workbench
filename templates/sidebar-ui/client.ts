/**
 * __PLUGIN_NAME__ — 模板的 client 半（window.__ModuleLoader__.load 单文件产物）。
 * 注册 better-sidebar 原生 tab：id 带前缀 '__PLUGIN_NAME__:panel'，
 * 不用 nativeKind（不抢占 editor/terminal/git 等内置 kind）。
 * 装载由运行时注入；本例手工写与 tsdown 产物一致的 UMD 形态。
 */
window.__ModuleLoader__.load({
  id: '__PLUGIN_NAME__',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useRef, useState } = React

    const API = '/__PLUGIN_NAME__/api'
    const TAB_ID = '__PLUGIN_NAME__:panel'

    function WorkbenchPanel(_props) {
      const [status, setStatus] = useState('loading')
      useEffect(() => {
        fetch(API + '/ping', { cache: 'no-store' })
          .then((r) => r.json())
          .then((d) => setStatus(d.ok ? 'host ok: ' + d.plugin : 'no host'))
          .catch((e) => setStatus('error: ' + String(e?.message ?? e)))
      }, [])
      return h('div', {
        style: { padding: 14, fontFamily: 'ui-monospace, monospace', fontSize: 12, lineHeight: 1.6, color: 'var(--dsh-color-text, #ddd)' }
      },
        h('h3', { style: { margin: '0 0 8px', fontSize: 13 } }, '__PLUGIN_NAME__'),
        h('pre', { style: { margin: 0, whiteSpace: 'pre-wrap' } }, status),
        h('button', {
          onClick: () => fetch(API + '/echo', {
            method: 'POST', cache: 'no-store',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ text: '你好，__PLUGIN_NAME__' })
          }).then((r) => r.json()).then((d) => setStatus('echo: ' + (d?.echo ?? ''))).catch((e) => setStatus('err: ' + String(e)))
        }, 'Echo 测试'))
    }

    const inject = ['slots']

    function apply(ctx) {
      ctx.effect(() => {
        const sidebar = ctx.get('betterSidebar')
        if (!sidebar) { console.warn('[' + TAB_ID + '] betterSidebar 服务不可用') ; return }
        const off = sidebar.registerTab({
          id: TAB_ID,
          title: '__PLUGIN_NAME__',
          order: 120,
          icon: (size) => h('span', { 'aria-hidden': true, style: { fontSize: size ?? 16 } }, '🧩'),
          component: (props) => h(WorkbenchPanel, { ctx, ...props }),
        })
        console.log('[' + TAB_ID + '] registerTab ok, disposer:', typeof off)
        return off
      }, 'sidebar-ui: registerTab')
    }

    return { apply, inject }
  },
})
