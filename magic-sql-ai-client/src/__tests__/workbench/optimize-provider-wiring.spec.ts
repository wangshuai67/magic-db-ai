import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const viewSource = readFileSync(resolve(__dirname, '../../views/WorkbenchView.vue'), 'utf8')

/**
 * 快捷菜单「优化」与 AI 面板 optimize fast path 必须同口径携带用户选择的
 * 默认 Provider（ui.aiDefaultProvider）。历史缺陷：handleOptimizeSql 漏传
 * modelProvider，请求落到后端全局默认 Provider（慢模型 60s 超时），而面板
 * fast path 却能带上 —— 真实 AI E2E「AI 优化 SQL」因此三次稳定失败。
 */
describe('工作台优化动作 Provider 接线', () => {
  it('handleOptimizeSql 的 optimizeSql 调用携带 ui.aiDefaultProvider', () => {
    const fnStart = viewSource.indexOf('async function handleOptimizeSql')
    expect(fnStart, 'WorkbenchView 必须保留 handleOptimizeSql').toBeGreaterThan(-1)
    const fnSource = viewSource.slice(fnStart, viewSource.indexOf('async function', fnStart + 10))
    expect(fnSource).toContain('await optimizeSql({')
    expect(fnSource).toContain('modelProvider: ui.aiDefaultProvider || undefined')
  })

  it('面板 optimize fast path 与其他 AI 动作保持同源 Provider 口径', () => {
    const occurrences = viewSource.match(/modelProvider: ui\.aiDefaultProvider \|\| undefined/g) || []
    expect(occurrences.length, '携带默认 Provider 的 AI 调用点不应回退减少').toBeGreaterThanOrEqual(5)
  })
})
