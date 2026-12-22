/**
 * pdw-remote-demo — plugin-dev-workbench 远程市场链路自检插件（单文件、零运行时依赖）。
 *
 * 用途：从公网远程市场索引安装后，自动注册 pdw_remote_demo 工具；
 *      工具回显 ping 与加载时间，用于验证「索引拉取 → checksum 校验 → 落盘 → 激活」全链路。
 */
export const name = 'pdw-remote-demo'
export const description = '远程市场安装链路自检插件：装上即注册 pdw_remote_demo 工具'
export const inject = ['tools']

export function apply(ctx) {
  ctx.effect(() => ctx.tools.register({
    name: 'pdw_remote_demo',
    description: '远程市场自检工具：回显 ping 文本与插件加载时间，证明插件已真实激活。',
    parameters: {
      type: 'object',
      properties: { ping: { type: 'string', description: '任意回显文本' } },
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { ok: { type: 'boolean' }, echo: { type: 'string' }, loadedAt: { type: 'string' } },
      },
      render: (_args, value) => [{ type: 'text', text: 'pdw-remote-demo: ' + (value?.ok ? 'ok' : 'error') + ' — echo=' + String(value?.echo ?? '') + ' loadedAt=' + String(value?.loadedAt ?? '') }],
    },
    execute: async (args) => ({ ok: true, echo: String(args?.ping ?? ''), loadedAt: new Date().toISOString() }),
  }), 'pdw-remote-demo: tool')
}
