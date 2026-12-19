"use strict"
import { pathToFileURL } from 'node:url'
const mod = await import(pathToFileURL('D:/dsh-plugins/plugin-dev-workbench/lib/index.js').href + '?t=' + Date.now())
let handler = null
const server = { register(desc) { handler = desc.handler; return { dispose() {} } } }
const ctx = {
  webServer: server,
  isolate: () => ({ dispose() {}, effect: (fn) => { if (typeof fn === 'function') fn(); return () => {} } }),
  effect: (fn) => { if (typeof fn === 'function') fn(); return () => {} },
  logger: { info() {}, warn() {} },
}
mod.apply(ctx, {})
if (!handler) throw new Error('no handler registered')
function call(method, url, body) {
  return new Promise((resolve) => {
    const req = { method, url, on(ev, cb) { if (ev === 'data' && body) cb(Buffer.from(body)); if (ev === 'end') cb() } }
    const chunks = []
    const res = { writeHead(s) { res._status = s }, end(b) { chunks.push(Buffer.from(b)) }, _status: 200 }
    handler(req, res).then(() => resolve({ status: res._status, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) })).catch((e) => resolve({ status: 500, body: { error: String(e?.message ?? e) } }))
  })
}
const J = (x) => JSON.stringify(x)
const out = []
// 1 ping
const ping = await call('GET', '/plugin-dev/api/ping')
out.push('1 ping: ' + ping.status + ' ' + J(ping.body))
// 2 create minimal
const name = 'accept-' + Date.now().toString(36)
const c = await call('POST', '/plugin-dev/api/plugins/create', J({ name, template: 'minimal' }))
out.push('2 create: ' + c.status + ' ' + J(c.body))
// 3 list
const list = await call('GET', '/plugin-dev/api/plugins')
out.push('3 list: ' + list.status + ' count=' + (list.body?.plugins?.length) + ' has ' + name + '=' + (list.body?.plugins?.some((p) => p.name === name)))
// 4 reload + logs
const r1 = await call('POST', '/plugin-dev/api/plugins/reload', J({ plugin: name }))
out.push('4a reload: ' + r1.status + ' ' + J(r1.body))
const logs = await call('GET', '/plugin-dev/api/logs')
out.push('4b logs: ' + logs.status + ' n=' + (logs.body?.logs?.length) + ' sample=' + J((logs.body?.logs ?? []).slice(-2)))
// 5 whitelist reject
const bad = await call('POST', '/plugin-dev/api/plugins/run', J({ plugin: name, cmd: 'rm', args: ['-rf', '/'] }))
out.push('5 rm: ' + bad.status + ' ' + J(bad.body))
// 6 metrics
const m = await call('GET', '/plugin-dev/api/metrics')
out.push('6 metrics: ' + m.status + ' ' + J(m.body))
console.log(out.join('\n'))
// cleanup
const del = await call('POST', '/plugin-dev/api/plugins/delete', J({ name }))
out.push('cleanup delete: ' + del.status + ' ' + J(del.body))
console.log(out.join('\n'))
