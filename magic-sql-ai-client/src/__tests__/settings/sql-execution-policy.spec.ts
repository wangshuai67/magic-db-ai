/**
 * SQL 执行权限 / 资源限制默认口径回归。
 *
 * 这组用例锁的是「本地个人客户端不代替数据库做权限判断」这条产品口径，
 * 以及历史上真出过问题的两个静默失效点：
 *   1. 查询超时填 0（不超时）被当成越界值回落到默认值，于是「不超时」保存后自己失效；
 *   2. 结果行数上限的前端可填区间和后端 hard-max-rows 漂移，用户填 50000 被静默截断。
 * 区间常量因此必须由 settingsSchema 单点导出，任何一处改动都会在这里炸出来。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import {
  DEFAULT_SETTINGS,
  QUERY_TIMEOUT_SEC_MIN,
  QUERY_TIMEOUT_SEC_MAX,
  RESULT_ROW_LIMIT_MIN,
  RESULT_ROW_LIMIT_MAX
} from '../../settings/settingsSchema'

vi.mock('../../api/settings', () => ({
  getSettings: vi.fn(async () => ({})),
  updateSettings: vi.fn(async () => ({}))
}))

describe('SQL 执行策略默认值', () => {
  it('危险 SQL 确认默认 never —— 语句是用户自己敲的，不默认拦一道', () => {
    expect(DEFAULT_SETTINGS.dangerousSqlConfirm).toBe('never')
  })

  it('查询超时默认 0 = 不超时，由数据库和用户决定跑多久', () => {
    expect(DEFAULT_SETTINGS.queryTimeoutSec).toBe(0)
  })

  it('超时区间下限必须是 0，否则「不超时」这个选项无法保存', () => {
    expect(QUERY_TIMEOUT_SEC_MIN).toBe(0)
    expect(QUERY_TIMEOUT_SEC_MAX).toBeGreaterThanOrEqual(3600)
  })

  it('结果行数上限区间与后端 hard-max-rows(100000) 对齐', () => {
    expect(RESULT_ROW_LIMIT_MIN).toBeGreaterThan(0)
    expect(RESULT_ROW_LIMIT_MAX).toBe(100_000)
    expect(DEFAULT_SETTINGS.resultRowLimit).toBeGreaterThanOrEqual(RESULT_ROW_LIMIT_MIN)
    expect(DEFAULT_SETTINGS.resultRowLimit).toBeLessThanOrEqual(RESULT_ROW_LIMIT_MAX)
  })

  it('遇错停止是显式设置且默认开启（便于定位第一处错误）', () => {
    expect(DEFAULT_SETTINGS.sqlStopOnError).toBe(true)
  })
})

describe('ui store 持久化', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
  })

  it('localStorage 里存的 queryTimeoutSec=0 能被读回来，不被当成越界', async () => {
    localStorage.setItem('ui.queryTimeoutSec', '0')
    const { useUiStore } = await import('../../stores/ui')
    const ui = useUiStore()
    await ui.init()
    expect(ui.queryTimeoutSec).toBe(0)
  })

  it('真正越界的值仍然回落到默认值', async () => {
    localStorage.setItem('ui.queryTimeoutSec', String(QUERY_TIMEOUT_SEC_MAX + 1))
    localStorage.setItem('ui.resultRowLimit', '-5')
    const { useUiStore } = await import('../../stores/ui')
    const ui = useUiStore()
    await ui.init()
    expect(ui.queryTimeoutSec).toBe(DEFAULT_SETTINGS.queryTimeoutSec)
    expect(ui.resultRowLimit).toBe(DEFAULT_SETTINGS.resultRowLimit)
  })

  it('结果行数上限允许填到区间上限（不被旧的 2000 硬上限吃掉）', async () => {
    localStorage.setItem('ui.resultRowLimit', String(RESULT_ROW_LIMIT_MAX))
    const { useUiStore } = await import('../../stores/ui')
    const ui = useUiStore()
    await ui.init()
    expect(ui.resultRowLimit).toBe(RESULT_ROW_LIMIT_MAX)
  })

  it('sqlStopOnError 能从 localStorage 读回 false 并写回去', async () => {
    localStorage.setItem('ui.sqlStopOnError', 'false')
    const { useUiStore } = await import('../../stores/ui')
    const ui = useUiStore()
    await ui.init()
    expect(ui.sqlStopOnError).toBe(false)

    ui.sqlStopOnError = true
    await new Promise(r => setTimeout(r, 0))
    expect(localStorage.getItem('ui.sqlStopOnError')).toBe('true')
  })
})
