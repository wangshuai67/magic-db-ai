import { describe, it, expect } from 'vitest'
import { mkdtempSync, writeFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
// @ts-expect-error CommonJS 模块无类型声明
import { selectBootJar, findBootJar, BOOT_JAR_PATTERN } from '../../electron/jarLocator.cjs'

describe('selectBootJar', () => {
  it('恰好一个 boot jar → 返回它', () => {
    const chosen = selectBootJar(
      ['magic-sql-ai-server-1.0.0-boot.jar', 'magic-sql-ai-server-1.0.0.jar'],
      '/target'
    )
    expect(chosen).toBe('magic-sql-ai-server-1.0.0-boot.jar')
  })

  it('版本升级后仍能发现（不拼死 1.0.0）', () => {
    const chosen = selectBootJar(['magic-sql-ai-server-2.3.4-boot.jar'], '/target')
    expect(chosen).toBe('magic-sql-ai-server-2.3.4-boot.jar')
  })

  it('无 boot jar → 抛错（明确提示先构建）', () => {
    expect(() =>
      selectBootJar(['magic-sql-ai-server-1.0.0.jar', 'other.jar'], '/target')
    ).toThrow(/未找到后端 boot jar/)
  })

  it('空目录 → 抛错', () => {
    expect(() => selectBootJar([], '/target')).toThrow(/未找到后端 boot jar/)
  })

  it('多个 boot jar → 抛错（绝不静默选错版本）', () => {
    expect(() =>
      selectBootJar(
        ['magic-sql-ai-server-1.0.0-boot.jar', 'magic-sql-ai-server-1.0.1-boot.jar'],
        '/target'
      )
    ).toThrow(/发现多个后端 boot jar/)
  })

  it('非数组入参不崩溃，按无候选处理', () => {
    // @ts-expect-error 故意传非法值
    expect(() => selectBootJar(null, '/target')).toThrow(/未找到后端 boot jar/)
  })

  it('BOOT_JAR_PATTERN 只匹配 -boot.jar', () => {
    expect(BOOT_JAR_PATTERN.test('magic-sql-ai-server-1.0.0-boot.jar')).toBe(true)
    expect(BOOT_JAR_PATTERN.test('magic-sql-ai-server-1.0.0.jar')).toBe(false)
    expect(BOOT_JAR_PATTERN.test('magic-sql-ai-server-1.0.0-boot.jar.original')).toBe(false)
  })
})

describe('findBootJar (文件系统)', () => {
  it('从真实目录发现唯一 boot jar', () => {
    const dir = mkdtempSync(join(tmpdir(), 'jarlocator-'))
    try {
      writeFileSync(join(dir, 'magic-sql-ai-server-9.9.9-boot.jar'), 'x')
      writeFileSync(join(dir, 'magic-sql-ai-server-9.9.9.jar'), 'x')
      const found = findBootJar(dir)
      expect(found).toContain('magic-sql-ai-server-9.9.9-boot.jar')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('目录不存在 → 抛错', () => {
    expect(() => findBootJar(join(tmpdir(), 'no-such-dir-xyz-123'))).toThrow(/无法读取后端构建目录/)
  })
})
