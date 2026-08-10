import { describe, it, expect } from 'vitest'
// @ts-expect-error CommonJS 模块无类型声明
import { generateStartupToken, matchesStartupToken } from '../../electron/startupToken.cjs'

describe('generateStartupToken', () => {
  it('生成非空的十六进制字符串', () => {
    const token: string = generateStartupToken()
    expect(typeof token).toBe('string')
    expect(token.length).toBeGreaterThan(0)
    expect(/^[0-9a-f]+$/.test(token)).toBe(true)
  })

  it('每次生成的令牌不同', () => {
    const a: string = generateStartupToken()
    const b: string = generateStartupToken()
    expect(a).not.toBe(b)
  })
})

describe('matchesStartupToken', () => {
  it('expectedToken 为空时始终放行（开发模式复用场景）', () => {
    expect(matchesStartupToken(null, undefined)).toBe(true)
    expect(matchesStartupToken({ startupToken: 'anything' }, undefined)).toBe(true)
    expect(matchesStartupToken({ startupToken: 'anything' }, '')).toBe(true)
  })

  it('令牌匹配时返回 true', () => {
    expect(matchesStartupToken({ startupToken: 'abc123' }, 'abc123')).toBe(true)
  })

  it('令牌不匹配时返回 false', () => {
    expect(matchesStartupToken({ startupToken: 'other' }, 'abc123')).toBe(false)
  })

  it('响应缺少 startupToken 字段时返回 false', () => {
    expect(matchesStartupToken({}, 'abc123')).toBe(false)
    expect(matchesStartupToken(null, 'abc123')).toBe(false)
  })
})
