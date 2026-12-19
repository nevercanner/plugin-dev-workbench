// [adopted sug-fail-t1] 插件 t1 连续 2 次失败，建议回滚到最近快照后检查 stripTs 转译兼容性
/**
 * __PLUGIN_NAME__ — minimal DSH host plugin（由 plugin-dev-workbench 模板生成）。
 * 装载方式：工作台热加载 → 转译 → ctx.isolate 子上下文。
 * 直接把这个模板的 lib 同步到 profile node_modules 后，也会被官方 loader 装配。
 */
export const name = '__PLUGIN_NAME__'
export const description = 'minimal plugin from plugin-dev-workbench'

export function apply(ctx) {
  const label = '[' + name + ']'
  console.log(label, 'loaded at', new Date().toISOString())
  console.info(label, 'config example: 修改这段文本后点热加载，日志面板会看到更新')
  ctx.effect(() => () => console.log(label, 'disposed'), 'minimal: disposer')
}
