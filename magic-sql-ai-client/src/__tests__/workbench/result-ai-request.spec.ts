import { describe, expect, it } from 'vitest'
import {
  createResultAiRequestRegistry,
  freezeResultAiContext
} from '../../utils/resultAiRequest'

describe('结果集 AI 请求归属', () => {
  it('切到 B 后 A 的迟到响应只写回 A，切回 A 仍可读取', () => {
    const registry = createResultAiRequestRegistry()
    const requestA = registry.start('tab:A', {
      dataSourceId: 1,
      databaseName: 'sales',
      schemaName: 'public',
      executedSql: 'SELECT * FROM orders'
    })
    const requestB = registry.start('tab:B', {
      dataSourceId: 2,
      databaseName: 'analytics',
      executedSql: 'SELECT * FROM events'
    })

    expect(registry.resolve(requestA, 'A answer')).toBe(true)
    expect(registry.get('tab:A')).toMatchObject({ answer: 'A answer', loading: false })
    expect(registry.get('tab:B')).toMatchObject({ answer: '', loading: true })

    registry.resolve(requestB, 'B answer')
    expect(registry.get('tab:A').answer).toBe('A answer')
    expect(registry.get('tab:B').answer).toBe('B answer')
  })

  it('同一目标的新请求使旧响应失效，旧 finally 不能清理新 loading', () => {
    const registry = createResultAiRequestRegistry()
    const first = registry.start('tab:A', { dataSourceId: 1, databaseName: 'old' })
    const second = registry.start('tab:A', { dataSourceId: 1, databaseName: 'new' })

    expect(registry.resolve(first, 'stale')).toBe(false)
    expect(registry.get('tab:A')).toMatchObject({ answer: '', loading: true })

    expect(registry.reject(second, '网关超时')).toBe(true)
    expect(registry.get('tab:A')).toMatchObject({ answer: '', error: '网关超时', loading: false })
  })

  it('冻结列、样例行和 SQL 作用域，提交后原上下文变化不影响请求与打开 SQL', () => {
    const source = {
      dataSourceId: 7,
      databaseName: 'sales',
      schemaName: 'reporting',
      executedSql: 'SELECT id FROM orders',
      columns: [{ name: 'id', dataType: 'number' }],
      sampleRows: [{ id: 1, nested: { label: 'original' } }]
    }
    const frozen = freezeResultAiContext(source)

    source.databaseName = 'other'
    source.schemaName = 'public'
    source.executedSql = 'SELECT * FROM events'
    source.columns[0].name = 'changed'
    source.sampleRows[0].id = 99
    source.sampleRows[0].nested.label = 'changed'

    expect(Object.isFrozen(frozen)).toBe(true)
    expect(Object.isFrozen(frozen.columns?.[0])).toBe(true)
    expect(Object.isFrozen(frozen.sampleRows?.[0])).toBe(true)
    expect(frozen).toMatchObject({
      dataSourceId: 7,
      databaseName: 'sales',
      schemaName: 'reporting',
      executedSql: 'SELECT id FROM orders',
      columns: [{ name: 'id', dataType: 'number' }],
      sampleRows: [{ id: 1, nested: { label: 'original' } }]
    })
  })
})
