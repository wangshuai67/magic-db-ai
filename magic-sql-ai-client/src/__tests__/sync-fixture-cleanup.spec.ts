import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { runToolCleanupLifo } from '../../e2e/helpers/tools-helpers'

const source = readFileSync('e2e/tests/05-tool-real-data-sync.spec.ts', 'utf8')

describe('同步测试资源清理', () => {
  it('源连接最后删除，目标连接先于目标库删除', async () => {
    const events: string[] = []
    const resources = ['source-connection', 'target-database', 'target-connection', 'source-table', 'dialog']
    await runToolCleanupLifo(resources.map(label => ({
      label,
      run: async () => { events.push(label) },
    })))
    expect(events).toEqual(['dialog', 'source-table', 'target-connection', 'target-database', 'source-connection'])
  })

  it('清理失败可见，后续资源仍会清理', async () => {
    const events: string[] = []
    await expect(runToolCleanupLifo([
      { label: 'source', run: async () => { events.push('source') } },
      { label: 'target', run: async () => { throw new Error('database busy') } },
    ], new Error('comparison failed'))).rejects.toThrow(/comparison failed.*database busy/)
    expect(events).toEqual(['source'])
  })

  it('同步用例不预先删除同名库，也不吞清理错误', () => {
    expect(source).toContain("randomUUID().replaceAll('-', '')")
    expect(source).toContain('`e2e_sync_${runId}`')
    expect(source).not.toContain('DROP DATABASE IF EXISTS')
    expect(source).not.toContain('cleanupActions.unshift')
    expect(source).not.toContain('.catch(() => undefined)')
    expect(source).toContain('expect(dropped.success, dropped.message).toBe(true)')
  })
})
