/* P26：侧边对话「新建 / 打开」链路回归——对齐官方 sidechat 客户端实现
 *   ① 子会话必须由客户端 sessions.fork 建（客户端 manager 认识它，retain 才不抛 unknown session）
 *   ② 右侧栏开页必须给 openResourceIn 一个「已被 adopt 的会话 id」（不能传空串）
 *   ③ 打开后必须用 openTabs 快照校验标签真的出现，不允许无条件报成功
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

const src = readFileSync(new URL("../lib/client.js", import.meta.url), "utf8")

test("侧边对话 fork 走客户端 sessions.fork，不再回退宿主路由", () => {
  assert.ok(/ctx\.get\('sessions'\)/.test(src), "应从客户端 ctx 取 sessions 服务")
  assert.ok(/sessions\.fork\(\{/.test(src), "应调用客户端 sessions.fork")
  assert.ok(/origin:\s*'side'/.test(src), "fork 应带 origin:'side'，子会话不进左侧栏")
  assert.ok(/increaseTitle:\s*true/.test(src), "fork 应带 increaseTitle，与官方实现一致")
  assert.ok(!/api\('\/sidechat\/fork'/.test(src), "客户端不应再回退到宿主 /sidechat/fork（宿主侧子会话客户端不认识，打开必然失败）")
})

test("openResourceIn 不再传空会话 id", () => {
  assert.ok(!/openResourceIn\(\s*''/.test(src), "openResourceIn 首参不得为空串（actionsFor('') 为 undefined，控制器静默无动作）")
  assert.ok(/openResourceIn\(\s*host\s*,/.test(src), "应传入解析出的宿主会话 id")
  assert.ok(/mounted\?\.getSnapshot\?\.\(\)/.test(src), "宿主会话 id 应取自 sidebarRight.mounted 快照")
})

test("打开成功后校验右侧栏标签真的出现", () => {
  assert.ok(/openTabs\?\.getSnapshot\?\.\(\)/.test(src), "应读取 sidebarRight.openTabs 快照校验标签")
  assert.ok(/contentId\s*===\s*address/.test(src), "校验条件应是标签 contentId 与目标地址一致")
  const code = src.split("\n").filter((l) => !/^\s*(\/\/|\*)/.test(l)).join("\n")
  assert.ok(!/打开成功/.test(code), "运行时代码不应再出现无条件宣称「打开成功」的文案")
})

test("fork 失败按 fork-unavailable 给出可操作指引", () => {
  assert.ok(/rpcError\?\.code/.test(src), "应读取 fork 错误码 rpcError.code")
  assert.ok(/fork-unavailable/.test(src), "应识别 session/fork-unavailable")
  assert.ok(/还没有已完成的对话轮次/.test(src), "无已完成轮次时应给出先发一条消息的指引")
})
