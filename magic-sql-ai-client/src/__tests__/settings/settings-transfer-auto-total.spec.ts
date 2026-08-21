import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { DEFAULT_SETTINGS } from '../../settings/settingsSchema'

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

function lastBackendPayload(): Record<string, unknown> {
  const calls = (updateSettings.mock.calls as unknown as unknown[][]).filter(call => call[1] === 'global')
  expect(calls.length).toBeGreaterThan(0)
  return JSON.parse(calls[calls.length - 1][0] as string)
}

/**
 * 本用例只负责 autoCalculateTotalRows 这一项设置的导入导出链路。
 * maxResultRuns（结果运行上限）由 settings-transfer-result-runs.spec.ts 覆盖，
 * 两者是并列的设置项，这里不再断言对方不存在。
 */
describe('设置导入导出 - 自动统计总数', () => {
  beforeEach(() => {
    localStorage.clear()
    updateSettings.mockClear()
    setActivePinia(createPinia())
  })

  it('保留自动统计默认值', () => {
    expect(DEFAULT_SETTINGS.autoCalculateTotalRows).toBe(true)
  })

  it('导出快照包含自动统计', async () => {
    const { transfer } = await setup()
    const snapshot = await transfer.exportSettingsSnapshot()

    expect(snapshot).toHaveProperty('ui.autoCalculateTotalRows')
  })

  it('写回后端时同步自动统计', async () => {
    const { ui, transfer } = await setup()
    ui.autoCalculateTotalRows = true

    await transfer.applyAndPersistImportedSettings({})

    const payload = lastBackendPayload()
    expect(payload.autoCalculateTotalRows).toBe(true)
  })

  it('导出后可还原自动统计', async () => {
    const { ui, transfer } = await setup()
    ui.autoCalculateTotalRows = true
    const snapshot = await transfer.exportSettingsSnapshot()
    ui.autoCalculateTotalRows = false

    await transfer.applyAndPersistImportedSettings(snapshot)

    expect(ui.autoCalculateTotalRows).toBe(true)
  })

  it('导入非法自动统计值时保留原值', async () => {
    const { ui, transfer } = await setup()
    ui.autoCalculateTotalRows = false

    await transfer.applyAndPersistImportedSettings({ 'ui.autoCalculateTotalRows': 'not-a-bool' })

    expect(ui.autoCalculateTotalRows).toBe(false)
  })

  it('恢复默认会写回自动统计', async () => {
    const { ui, transfer } = await setup()
    ui.autoCalculateTotalRows = !DEFAULT_SETTINGS.autoCalculateTotalRows

    await transfer.resetToDefaultsAndPersist()

    expect(ui.autoCalculateTotalRows).toBe(DEFAULT_SETTINGS.autoCalculateTotalRows)
    expect(localStorage.getItem('ui.autoCalculateTotalRows')).toBe(String(DEFAULT_SETTINGS.autoCalculateTotalRows))
  })
})
