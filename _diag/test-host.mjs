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
    const res = {
      writeHead(s) { res._status = s },
      end(b) { chunks.push(Buffer.from(b)) },
      _status: 200,
    }
    handler(req, res).then(() => resolve({ status: res._status, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) })).catch((e) => resolve({ status: 500, body: { error: String(e?.message ?? e) } }))
  })
}
const J = (x) => JSON.stringify(x)
const out = []
const lib = await call('GET', '/plugin-dev/api/library')
out.push('library: ' + J(lib.body?.library?.map((x) => x.name + (x.installed ? '*' : ''))))
const graph = await call('GET', '/plugin-dev/api/graph')
out.push('graph svg: ' + (graph.body?.svg?.length ?? 0) + 'B contains<svg>=' + String((graph.body?.svg ?? '').includes('<svg')))
const ver = await call('GET', '/plugin-dev/api/versions?plugin=test-plugin')
out.push('versions(test-plugin): ' + J((ver.body?.versions ?? {})['test-plugin'] ?? []))
const inst = await call('POST', '/plugin-dev/api/library/install', JSON.stringify({ name: 'lib-core' }))
out.push('install lib-core: ' + J(inst.body))
const instB = await call('POST', '/plugin-dev/api/library/install', JSON.stringify({ name: 'lib-feature-b' }))
out.push('install feature-b (missing dep): ' + J(instB.body))
const instA = await call('POST', '/plugin-dev/api/library/install', JSON.stringify({ name: 'lib-bad-cycle-a' }))
out.push('install cycle-a: ' + J(instA.body))
const wf = await call('POST', '/plugin-dev/api/workflow', JSON.stringify({ file: 'demo.yaml' }))
out.push('workflow demo: ' + J({ ok: wf.body?.ok, steps: (wf.body?.steps ?? []).map((s) => s.action + ':' + s.status + (s.error ? '(' + s.error + ')' : '') + (s.detail ? '|'+String(s.detail).slice(0,40) : '')) }))
const wfBad = await call('POST', '/plugin-dev/api/workflow', JSON.stringify({ file: 'fail-early.yaml' }))
out.push('workflow fail-early: ' + J({ ok: wfBad.body?.ok, steps: (wfBad.body?.steps ?? []).map((s) => s.action + ':' + s.status + (s.error ? '(' + s.error + ')' : '')) }))
const uni = await call('POST', '/plugin-dev/api/library/uninstall', JSON.stringify({ name: 'lib-core' }))
out.push('uninstall lib-core: ' + J(uni.body))
const ver2 = await call('GET', '/plugin-dev/api/versions?plugin=lib-core')
out.push('versions(lib-core): ' + J((ver2.body?.versions ?? {})['lib-core'] ?? []))
console.log(out.join('\n'))
