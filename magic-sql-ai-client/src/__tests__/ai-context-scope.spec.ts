import { describe, expect, it } from 'vitest'
import { scopeNodeToExecutionContext } from '../utils/aiContextScope'

describe('scopeNodeToExecutionContext · AI 上下文节点按执行上下文隔离', () => {
  const pgNode = { id: 'db-2-postgres', name: 'postgres', nodeKind: 'database' as const, connId: 2, dbName: 'postgres' }

  it('同一连接同一库：保留节点', () => {
    expect(scopeNodeToExecutionContext(pgNode, 2, 'postgres')).toBe(pgNode)
  })

  it('跨连接：丢弃，防止旧连接节点名混入 AI 摘要与 selectedObject', () => {
    expect(scopeNodeToExecutionContext(pgNode, 1, 'testdb')).toBeNull()
  })

  it('同连接但库已切换：丢弃', () => {
    expect(scopeNodeToExecutionContext(pgNode, 2, 'otherdb')).toBeNull()
  })

  it('当前上下文未选库：同连接节点仍可用', () => {
    expect(scopeNodeToExecutionContext(pgNode, 2, '')).toBe(pgNode)
  })

  it('空节点 / 无连接：返回 null', () => {
    expect(scopeNodeToExecutionContext(null, 2, 'postgres')).toBeNull()
    expect(scopeNodeToExecutionContext(pgNode, null, 'postgres')).toBeNull()
  })
})
