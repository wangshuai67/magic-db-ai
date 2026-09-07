import { describe, expect, it, vi } from 'vitest'
import {
  recordHarnessFailureAndRecover,
  runRecoverableHarnessChecks,
} from '../../e2e/helpers/recoverable-harness-checks'

type Connection = { dbType: string; outcome: 'harness-failure' | 'business-failure' | 'success' }

const CONNECTIONS: Connection[] = [
  { dbType: 'MySQL', outcome: 'harness-failure' },
  { dbType: 'PostgreSQL', outcome: 'business-failure' },
  { dbType: 'Oracle', outcome: 'success' },
]

describe('recoverable harness checks', () => {
  it('首个类型 harness 异常后仍执行后续类型，并保留 harness 与业务失败', async () => {
    const executed: string[] = []
    const failures: string[] = []
    const recover = vi.fn(async () => {})

    await runRecoverableHarnessChecks(
      CONNECTIONS,
      '打开工作台',
      async (connection, setStage) => {
        executed.push(connection.dbType)
        setStage('选择数据库')
        if (connection.outcome === 'harness-failure') throw new Error('selector detached')
        if (connection.outcome === 'business-failure') {
          failures.push(`${connection.dbType}: 工作台只读查询失败`)
        }
      },
      async (connection, stage, error) => {
        await recordHarnessFailureAndRecover(
          failures,
          connection.dbType,
          stage,
          error,
          recover,
        )
      },
    )

    expect(executed).toEqual(['MySQL', 'PostgreSQL', 'Oracle'])
    expect(failures).toEqual([
      'harness MySQL: 选择数据库失败（selector detached）',
      'PostgreSQL: 工作台只读查询失败',
    ])
    expect(recover).toHaveBeenCalledTimes(1)
  })

  it('全部成功时不触发恢复', async () => {
    const recover = vi.fn(async () => {})

    await runRecoverableHarnessChecks(
      CONNECTIONS.map(connection => ({ ...connection, outcome: 'success' as const })),
      '打开工作台',
      async () => {},
      async (connection, stage, error) => {
        await recordHarnessFailureAndRecover(
          [],
          connection.dbType,
          stage,
          error,
          recover,
        )
      },
    )

    expect(recover).not.toHaveBeenCalled()
  })

  it('恢复失败会被聚合记录且不阻断下一类型', async () => {
    const executed: string[] = []
    const failures: string[] = []

    await runRecoverableHarnessChecks(
      CONNECTIONS.slice(0, 2),
      '打开工作台',
      async (connection) => {
        executed.push(connection.dbType)
        if (connection.dbType === 'MySQL') throw new Error('workspace crashed')
      },
      async (connection, stage, error) => {
        await recordHarnessFailureAndRecover(
          failures,
          connection.dbType,
          stage,
          error,
          async () => { throw new Error('navigation failed') },
        )
      },
    )

    expect(executed).toEqual(['MySQL', 'PostgreSQL'])
    expect(failures).toEqual([
      'harness MySQL: 打开工作台失败（workspace crashed）',
      'harness MySQL: 页面恢复失败（navigation failed）',
    ])
  })
})
