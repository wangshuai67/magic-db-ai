/**
 * 设置导入 / 导出 / 恢复默认对阶段 2-3 新增字段的覆盖：
 *   - ui.autoCalculateTotalRows（阶段 2：COUNT 解耦；默认开启，统计在后台独立请求里跑，不阻塞首屏）
 *   - ui.maxResultRuns（阶段 3：结果运行标签上限，默认 5，范围 1-50）
 *
 * 这两个字段完整经过 settingsSchema → stores/ui → useSettingsTransfer → SettingsView，
 * 任何一环漏接，用户导出再导入（或换机同步）后该字段就会静默回默认值。
 * 本 spec 只走 composable 公开出口，与 settings-transfer-execution-policy.spec.ts 同一套路。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import {
  DEFAULT_SETTINGS,
  MAX_RESULT_RUNS_MIN,
  MAX_RESULT_RUNS_MAX
} from '../../settings/settingsSchema'
import { DEFAULT_MAX_RESULT_RUNS } from '../../utils/workbench/resultRuns'

const updateSettings = vi.fn(async () => ({}))
vi.mock('../../api/settings', () => ({
  getSettings: vi.fn(async () => ({})),
  updateSettings: (...args: unknown[]) => updateSettings(...(args as [])),
}))

async function setup() {
  const { useUiStore } = await import('../../stores/ui')
  const { useSettingsTransfer } = await import('../../composables/useSettingsTransfer')
  return { ui: useUiStore(), transfer: useSettingsTransfer() }
}

/** 取最近一次写入 global scope 的设置 JSON（跳过 shortcuts scope 的覆盖写）。 */
function lastBackendPayload(): Record<string, unknown> {
  const calls = (updateSettings.mock.calls as unknown as unknown[][]).filter(c => c[1] === 'global')
  expect(calls.length).toBeGreaterThan(0)
  return JSON.parse(calls[calls.length - 1][0] as string)
}

describe('设置导入导出 - 总数统计与结果运行标签字段', () => {
  beforeEach(() => {
    localStorage.clear()
    updateSettings.mockClear()
    setActivePinia(createPinia())
  })

  it('默认值：自动统计开启（后台统计不阻塞首屏），结果标签上限 5', () => {
    // 这两个默认值是阶段 2/3 的产品决策，被无意改动时这里先红
    expect(DEFAULT_SETTINGS.autoCalculateTotalRows).toBe(true)
    expect(DEFAULT_SETTINGS.maxResultRuns).toBe(DEFAULT_MAX_RESULT_RUNS)
    expect(MAX_RESULT_RUNS_MIN).toBe(1)
    expect(MAX_RESULT_RUNS_MAX).toBe(50)
  })

  it('导出快照包含 autoCalculateTotalRows 与 maxResultRuns', async () => {
    const { transfer } = await setup()
    const snap = await transfer.exportSettingsSnapshot()
    expect(snap).toHaveProperty('ui.autoCalculateTotalRows')
    expect(snap).toHaveProperty('ui.maxResultRuns')
  })

  it('写回后端的快照带上两个字段，否则跨机同步会丢', async () => {
    const { ui, transfer } = await setup()
    ui.autoCalculateTotalRows = true
    ui.maxResultRuns = 3
    await transfer.applyAndPersistImportedSettings({})
    const payload = lastBackendPayload()
    expect(payload.autoCalculateTotalRows).toBe(true)
    expect(payload.maxResultRuns).toBe(3)
  })

  it('导出 → 修改 → 导入能原样还原', async () => {
    const { ui, transfer } = await setup()
    ui.autoCalculateTotalRows = true
    ui.maxResultRuns = 8
    const snap = await transfer.exportSettingsSnapshot()

    ui.autoCalculateTotalRows = false
    ui.maxResultRuns = 2

    await transfer.applyAndPersistImportedSettings(snap)
    expect(ui.autoCalculateTotalRows).toBe(true)
    expect(ui.maxResultRuns).toBe(8)
  })

  it('导入越界的 maxResultRuns 被拒绝，保留导入前的值', async () => {
    const { ui, transfer } = await setup()
    ui.maxResultRuns = 7
    await transfer.applyAndPersistImportedSettings({ 'ui.maxResultRuns': String(MAX_RESULT_RUNS_MAX + 1) })
    expect(ui.maxResultRuns).toBe(7)
    await transfer.applyAndPersistImportedSettings({ 'ui.maxResultRuns': String(MAX_RESULT_RUNS_MIN - 1) })
    expect(ui.maxResultRuns).toBe(7)
  })

  it('导入边界值 1 与 50 均被接受', async () => {
    const { ui, transfer } = await setup()
    await transfer.applyAndPersistImportedSettings({ 'ui.maxResultRuns': String(MAX_RESULT_RUNS_MIN) })
    expect(ui.maxResultRuns).toBe(MAX_RESULT_RUNS_MIN)
    await transfer.applyAndPersistImportedSettings({ 'ui.maxResultRuns': String(MAX_RESULT_RUNS_MAX) })
    expect(ui.maxResultRuns).toBe(MAX_RESULT_RUNS_MAX)
  })

  it('导入非法的 autoCalculateTotalRows 被拒绝，保留导入前的值', async () => {
    const { ui, transfer } = await setup()
    ui.autoCalculateTotalRows = false
    await transfer.applyAndPersistImportedSettings({ 'ui.autoCalculateTotalRows': 'not-a-bool' })
    expect(ui.autoCalculateTotalRows).toBe(false)
  })

  it('恢复默认把两个字段一起还原（阶段 2 曾漏恢复 autoCalculateTotalRows）', async () => {
    const { ui, transfer } = await setup()
    ui.autoCalculateTotalRows = true
    ui.maxResultRuns = 20

    await transfer.resetToDefaultsAndPersist()

    expect(ui.autoCalculateTotalRows).toBe(DEFAULT_SETTINGS.autoCalculateTotalRows)
    expect(ui.maxResultRuns).toBe(DEFAULT_SETTINGS.maxResultRuns)
    expect(localStorage.getItem('ui.autoCalculateTotalRows')).toBe(String(DEFAULT_SETTINGS.autoCalculateTotalRows))
    expect(localStorage.getItem('ui.maxResultRuns')).toBe(String(DEFAULT_SETTINGS.maxResultRuns))
  })
})
