import { beforeEach, describe, expect, it, vi } from 'vitest'
import { executeSelectWithFallback, isReadOnlyMisjudgement } from '../../utils/workbench/readOnlyFallback'
import { executeSelect, executeSql, type SqlResult } from '../../api/sql'

vi.mock('../../api/sql', () => ({
  executeSelect: vi.fn(),
  executeSql: vi.fn()
}))

const mockedSelect = vi.mocked(executeSelect)
const mockedGeneric = vi.mocked(executeSql)

function okResult(message: string): SqlResult {
  return {
    success: true,
    message,
    columns: ['a'],
    data: [{ a: 1 }],
    rowCount: 1,
    executionTime: 3,
    sqlType: 'QUERY'
  }
}

describe('只读接口误判后的回退判定', () => {
  it('只把"执行前误判"当成可回退的错误', () => {
    expect(isReadOnlyMisjudgement(new Error('只允许执行查询语句'))).toBe(true)
    expect(isReadOnlyMisjudgement(new Error('Only SELECT statements are allowed'))).toBe(true)
  })

  it('Safety Guard 的拒绝绝不回退（回退等于绕过用户自己开的开关）', () => {
    expect(isReadOnlyMisjudgement(new Error('[Safety Guard] DROP TABLE 属于高危操作'))).toBe(false)
    // 即使 Guard 文案里同时出现了"只允许执行查询语句"，也不能回退。
    expect(isReadOnlyMisjudgement(new Error('[Safety Guard] 只允许执行查询语句'))).toBe(false)
  })

  it('真实数据库错误不回退（重试只会拿到同一个报错，还多跑一次）', () => {
    expect(isReadOnlyMisjudgement(new Error("Table 'db.no_such' doesn't exist"))).toBe(false)
    expect(isReadOnlyMisjudgement(new Error('ORA-00942: table or view does not exist'))).toBe(false)
    expect(isReadOnlyMisjudgement(new Error('You have an error in your SQL syntax'))).toBe(false)
  })

  it('用户取消不回退', () => {
    const abort = Object.assign(new Error('canceled'), { name: 'AbortError' })
    expect(isReadOnlyMisjudgement(abort)).toBe(false)
    expect(isReadOnlyMisjudgement(Object.assign(new Error('x'), { code: 'ERR_CANCELED' }))).toBe(false)
    expect(isReadOnlyMisjudgement(null)).toBe(false)
    expect(isReadOnlyMisjudgement(new Error(''))).toBe(false)
  })

  it('也能从 axios 风格的 response.data.message 里取到文案', () => {
    expect(isReadOnlyMisjudgement({ response: { data: { message: '只允许执行查询语句' } } })).toBe(true)
  })
})

describe('executeSelectWithFallback', () => {
  beforeEach(() => vi.clearAllMocks())

  it('只读接口成功时不碰通用接口', async () => {
    mockedSelect.mockResolvedValueOnce(okResult('paged'))
    const out = await executeSelectWithFallback({ dataSourceId: 1, sql: 'SELECT 1', offset: 0, limit: 100 })
    expect(out.fellBack).toBe(false)
    expect(out.result.message).toBe('paged')
    expect(mockedGeneric).not.toHaveBeenCalled()
  })

  it('被误判时改走通用接口，并带上 stopOnError / transactional', async () => {
    mockedSelect.mockRejectedValueOnce(new Error('只允许执行查询语句'))
    mockedGeneric.mockResolvedValueOnce(okResult('generic'))

    const out = await executeSelectWithFallback(
      { dataSourceId: 7, sql: 'WITH t AS (SELECT 1) SELECT * FROM t', offset: 0, limit: 500 },
      undefined,
      { stopOnError: true, transactional: false },
    )

    expect(out.fellBack).toBe(true)
    expect(out.result.message).toBe('generic')
    expect(mockedGeneric).toHaveBeenCalledTimes(1)
    const sent = mockedGeneric.mock.calls[0][0]
    // 分页 offset 对通用接口没有意义，不该继续传；limit 作为行数上限保留。
    expect(sent).not.toHaveProperty('offset')
    expect(sent.limit).toBe(500)
    expect(sent.sql).toBe('WITH t AS (SELECT 1) SELECT * FROM t')
    expect(sent.stopOnError).toBe(true)
    expect(sent.transactional).toBe(false)
  })

  it('Safety Guard 拒绝直接抛出，绝不重试', async () => {
    mockedSelect.mockRejectedValueOnce(new Error('[Safety Guard] 高危操作'))
    await expect(executeSelectWithFallback({ dataSourceId: 1, sql: 'DROP TABLE t' }))
      .rejects.toThrow('[Safety Guard]')
    expect(mockedGeneric).not.toHaveBeenCalled()
  })

  it('真实 SQL 错误原样抛给用户，且只执行一次', async () => {
    mockedSelect.mockRejectedValueOnce(new Error('ORA-00942: table or view does not exist'))
    await expect(executeSelectWithFallback({ dataSourceId: 1, sql: 'SELECT * FROM nope' }))
      .rejects.toThrow('ORA-00942')
    expect(mockedSelect).toHaveBeenCalledTimes(1)
    expect(mockedGeneric).not.toHaveBeenCalled()
  })

  it('回退路径只重试一次；通用接口再失败就把它的错误抛出去', async () => {
    mockedSelect.mockRejectedValueOnce(new Error('只允许执行查询语句'))
    mockedGeneric.mockRejectedValueOnce(new Error('只允许执行查询语句'))
    await expect(executeSelectWithFallback({ dataSourceId: 1, sql: 'SET NOCOUNT ON; SELECT 1' }))
      .rejects.toThrow('只允许执行查询语句')
    expect(mockedGeneric).toHaveBeenCalledTimes(1)
  })
})
