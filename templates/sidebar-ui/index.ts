/**
 * __PLUGIN_NAME__ — sidebar UI 模板的 host 半。
 * 只提供一个 /__PLUGIN_NAME__/api 前缀路由（client 面板 fetch）。
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const name = '__PLUGIN_NAME__'
export const description = 'sidebar UI plugin from plugin-dev-workbench template'
export const inject = ['webServer']

const API = '/__PLUGIN_NAME__/api'

export function apply(ctx, config = {}) {
  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: API,
    handler: async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://localhost')
      const part = url.pathname.replace(API, '') || '/'
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      if (part === '/ping') return res.end(JSON.stringify({ ok: true, plugin: name }))
      if (part === '/echo') {
        const raw = await new Promise((r) => { const c = []; req.on('data', (x) => c.push(x)); req.on('end', () => r(Buffer.concat(c).toString('utf8'))) })
        let body = { }; try { body = JSON.parse(raw || '{}') } catch {}
        return res.end(JSON.stringify({ ok: true, echo: body?.text ?? '' }))
      }
      res.end(JSON.stringify({ ok: false, error: 'no route: ' + part }))
    },
  }), 'sidebar-ui: api')
  console.log('[' + name + '] host ready', API)
}
