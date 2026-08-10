/**
 * 设置导入 / 导出 / 恢复默认对「执行策略」类字段的覆盖。
 *
 * 每次往 settingsSchema 加一个执行策略字段，都得同时改四个地方：
 * exportSettingsSnapshot / backendSettingsSnapshot / applyImportedSettings / resetToDefaultsAndPersist。
 * 漏掉任何一个，用户导出再导入之后那个字段就会静默回默认值。这组用例就是拦这个的。
 * 只走 composable 的公开出口（导出快照 / 导入并持久化 / 恢复默认），
 * 后端快照通过 updateSettings 的实际入参断言，不去碰私有函数。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { DEFAULT_SETTINGS, QUERY_TIMEOUT_SEC_MAX } from '../../settings/settingsSchema'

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

/**
 * 取最近一次写入 global scope 的设置 JSON。
 * persistCurrentSettings 会同时写 global 和 shortcuts 两个 scope，
 * 直接取最后一次调用会拿到快捷键覆盖（通常是 {}）。
 */
function lastBackendPayload(): Record<string, unknown> {
  const calls = (updateSettings.mock.calls as unknown as unknown[][]).filter(c => c[1] === 'global')
  expect(calls.length).toBeGreaterThan(0)
  return JSON.parse(calls[calls.length - 1][0] as string)
}

describe('设置导入导出 - 执行策略字段', () => {
  beforeEach(() => {
    localStorage.clear()
    updateSettings.mockClear()
    setActivePinia(createPinia())
  })

  it('导出快照包含超时 / 行数上限 / 遇错停止 / 危险确认 / 生产保护', async () => {
    const { transfer } = await setup()
    const snap = await transfer.exportSettingsSnapshot()
    expect(snap).toHaveProperty('ui.queryTimeoutSec')
    expect(snap).toHaveProperty('ui.resultRowLimit')
    expect(snap).toHaveProperty('ui.sqlStopOnError')
    expect(snap).toHaveProperty('ui.dangerousSqlConfirm')
    expect(snap).toHaveProperty('ui.prodProtection')
  })

  it('写回后端的快照带上 sqlStopOnError，否则跨机同步会丢这个字段', async () => {
    const { ui, transfer } = await setup()
    ui.sqlStopOnError = false
    await transfer.applyAndPersistImportedSettings({})
    const payload = lastBackendPayload()
    expect(payload).toHaveProperty('sqlStopOnError')
    expect(payload.sqlStopOnError).toBe(false)
  })

  it('导出 → 修改 → 导入能原样还原（含超时 0 = 不超时）', async () => {
    const { ui, transfer } = await setup()
    ui.queryTimeoutSec = 0
    ui.resultRowLimit = 50_000
    ui.sqlStopOnError = false
    const snap = await transfer.exportSettingsSnapshot()

    ui.queryTimeoutSec = 30
    ui.resultRowLimit = 500
    ui.sqlStopOnError = true

    await transfer.applyAndPersistImportedSettings(snap)
    expect(ui.queryTimeoutSec).toBe(0)
    expect(ui.resultRowLimit).toBe(50_000)
    expect(ui.sqlStopOnError).toBe(false)
  })

  it('导入的越界超时值被拒绝，保留导入前的值', async () => {
    const { ui, transfer } = await setup()
    ui.queryTimeoutSec = 10
    await transfer.applyAndPersistImportedSettings({
      'ui.queryTimeoutSec': String(QUERY_TIMEOUT_SEC_MAX + 1)
    })
    expect(ui.queryTimeoutSec).toBe(10)
  })

  it('恢复默认把执行策略字段一起还原', async () => {
    const { ui, transfer } = await setup()
    ui.queryTimeoutSec = 45
    ui.resultRowLimit = 200
    ui.sqlStopOnError = false
    ui.dangerousSqlConfirm = 'always'

    await transfer.resetToDefaultsAndPersist()

    expect(ui.queryTimeoutSec).toBe(DEFAULT_SETTINGS.queryTimeoutSec)
    expect(ui.resultRowLimit).toBe(DEFAULT_SETTINGS.resultRowLimit)
    expect(ui.sqlStopOnError).toBe(DEFAULT_SETTINGS.sqlStopOnError)
    expect(ui.dangerousSqlConfirm).toBe(DEFAULT_SETTINGS.dangerousSqlConfirm)
    expect(localStorage.getItem('ui.sqlStopOnError')).toBe(String(DEFAULT_SETTINGS.sqlStopOnError))
  })
})
