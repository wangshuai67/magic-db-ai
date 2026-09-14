import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const source = readFileSync('e2e/tests/30-three-tools-multi-engine.spec.ts', 'utf8').replace(/\r\n/g, '\n')

describe('30 号多引擎 DM 元数据上下文', () => {
  it('DM 使用库即 Schema 模型，不配置工具选择器的 ctxSchema', () => {
    const dmBlock = source.match(/\n  DM: \{([\s\S]*?)\n  \},\n  KingbaseES:/)?.[1]
    expect(dmBlock).toBeDefined()
    expect(dmBlock).toContain("execDb: 'MAGIC_TEST'")
    expect(dmBlock).not.toContain('ctxSchema')
  })
})
