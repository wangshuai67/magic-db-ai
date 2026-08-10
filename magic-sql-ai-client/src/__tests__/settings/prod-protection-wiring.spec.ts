/**
 * 生产环境保护开关的实际接线。
 *
 * 这个开关一度是纯装饰：confirmDangerousSql 只看连接的 environment，
 * 用户在设置页把「生产环境保护」关掉，PROD 连接照样要求手打 EXECUTE。
 * 现在语义是「PROD 连接 且 开关打开」才升级为手打确认，两个条件缺一不可。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { analyzeBatch, confirmDangerousSql } from '../../utils/sqlAnalysis'

const prompt = vi.fn(async () => ({ value: 'EXECUTE' }))
const confirm = vi.fn(async () => 'confirm')

vi.mock('element-plus', () => ({
  ElMessageBox: {
    prompt: (...a: unknown[]) => prompt(...(a as [])),
    confirm: (...a: unknown[]) => confirm(...(a as []))
  }
}))

/**
 * WorkbenchView.shouldRequireExecuteTyping 的逻辑复刻。
 * 组件里那份是同一个表达式，这里独立断言真值表，避免整页挂载。
 */
function shouldRequireExecuteTyping(prodProtection: boolean, environment?: string): boolean {
  return prodProtection && environment === 'PROD'
}

describe('shouldRequireExecuteTyping 真值表', () => {
  it('PROD + 保护开启 → 手打 EXECUTE', () => {
    expect(shouldRequireExecuteTyping(true, 'PROD')).toBe(true)
  })
  it('PROD + 保护关闭 → 普通确认（开关必须真的能关掉）', () => {
    expect(shouldRequireExecuteTyping(false, 'PROD')).toBe(false)
  })
  it('非 PROD + 保护开启 → 普通确认', () => {
    expect(shouldRequireExecuteTyping(true, 'DEV')).toBe(false)
  })
  it('连接没标环境 → 普通确认', () => {
    expect(shouldRequireExecuteTyping(true, undefined)).toBe(false)
  })
})

describe('WorkbenchView 源码接线', () => {
  const src = readFileSync(
    resolve(__dirname, '../../views/WorkbenchView.vue'),
    'utf-8'
  )

  it('shouldRequireExecuteTyping 同时看 prodProtection 和 PROD 环境', () => {
    expect(src).toContain('function shouldRequireExecuteTyping')
    expect(src).toMatch(/ui\.prodProtection\s*&&\s*wb\.activeConnection\?\.environment\s*===\s*'PROD'/)
  })

  it('confirmDangerousSql 的第二个参数走 shouldRequireExecuteTyping()，不再直接传环境判断', () => {
    expect(src).toMatch(/confirmDangerousSql\([^)]*shouldRequireExecuteTyping\(\)/s)
  })

  it('执行请求里的 stopOnError 取持久化设置，不是硬编码 true', () => {
    expect(src).toMatch(/stopOnError:\s*ui\.sqlStopOnError/)
    expect(src).not.toMatch(/stopOnError:\s*true/)
  })
})

describe('confirmDangerousSql 按 requireExecuteTyping 选确认形态', () => {
  beforeEach(() => {
    prompt.mockClear()
    confirm.mockClear()
  })

  it('true → 走 prompt（要求输入 EXECUTE）', async () => {
    const batch = analyzeBatch('DROP TABLE users;')
    const ok = await confirmDangerousSql(batch, true)
    expect(ok).toBe(true)
    expect(prompt).toHaveBeenCalledTimes(1)
    expect(confirm).not.toHaveBeenCalled()
  })

  it('false → 走普通 confirm', async () => {
    const batch = analyzeBatch('DROP TABLE users;')
    const ok = await confirmDangerousSql(batch, false)
    expect(ok).toBe(true)
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(prompt).not.toHaveBeenCalled()
  })

  it('用户取消 → 返回 false，不执行', async () => {
    confirm.mockRejectedValueOnce(new Error('cancel'))
    const batch = analyzeBatch('DELETE FROM users;')
    expect(await confirmDangerousSql(batch, false)).toBe(false)
  })
})
