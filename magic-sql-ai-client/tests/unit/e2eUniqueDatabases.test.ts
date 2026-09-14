import { describe, expect, it } from 'vitest'
import { uniqueByDbType } from '../../e2e/config/databases'
import type { DatabaseConfig } from '../../e2e/config/databases'

function db(dbType: string, name: string): DatabaseConfig {
  return {
    name,
    dbType,
    host: '127.0.0.1',
    port: 1,
    databaseName: 'test',
    username: 'u',
    password: 'p',
  } as DatabaseConfig
}

describe('uniqueByDbType (e2e 引擎去重)', () => {
  it('同一引擎的多实例配置只保留首个，防止 spec 用例标题重名', () => {
    // 复现 2026-09-09 套件加载失败：SQLServer-Test 与 SQLServer-Test-Clean
    // 同时激活时，02-workspace.spec.ts 的 slice(0, 4) 生成两条同名用例，
    // Playwright 报 duplicate test title 并拒绝运行全部测试。
    const input = [
      db('MySQL', 'MySQL-Test'),
      db('PostgreSQL', 'PostgreSQL-Test'),
      db('SQLServer', 'SQLServer-Test'),
      db('SQLServer', 'SQLServer-Test-Clean'),
    ]
    const result = uniqueByDbType(input)
    expect(result.map((d) => d.dbType)).toEqual(['MySQL', 'PostgreSQL', 'SQLServer'])
    expect(result[2].name).toBe('SQLServer-Test')
  })

  it('dbType 大小写差异视为同一引擎', () => {
    const result = uniqueByDbType([db('dm', 'a'), db('DM', 'b')])
    expect(result).toHaveLength(1)
    expect(result[0].name).toBe('a')
  })

  it('无重复时保持原顺序与数量', () => {
    const input = [db('MySQL', 'a'), db('Oracle', 'b'), db('TiDB', 'c')]
    expect(uniqueByDbType(input)).toEqual(input)
  })

  it('空列表返回空', () => {
    expect(uniqueByDbType([])).toEqual([])
  })
})
