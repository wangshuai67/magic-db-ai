import { describe, it, expect } from 'vitest'
import {
  formatDdlFileSize,
  formatSqlLiteral,
  isMockInsertRequest,
  normalizeSavedQueryName,
  normalizeAiSqlText,
  extractSqlFromAiText,
  buildSelect,
  sampleSqlValue,
  filterSavedQueries,
  resolveQueryTimeoutSecs
} from './workbenchHelpers'

describe('workbenchHelpers - 格式化函数', () => {
  it('formatDdlFileSize - 字节格式化', () => {
    expect(formatDdlFileSize(500)).toBe('500 B')
    expect(formatDdlFileSize(1024)).toBe('1.0 KB')
    expect(formatDdlFileSize(1536)).toBe('1.5 KB')
    expect(formatDdlFileSize(1024 * 1024)).toBe('1.0 MB')
    expect(formatDdlFileSize(1024 * 1024 * 2.5)).toBe('2.5 MB')
  })

  it('formatSqlLiteral - SQL 字面量格式化', () => {
    expect(formatSqlLiteral(null)).toBe('NULL')
    expect(formatSqlLiteral(undefined)).toBe('NULL')
    expect(formatSqlLiteral(123)).toBe('123')
    expect(formatSqlLiteral(true)).toBe('1')
    expect(formatSqlLiteral(false)).toBe('0')
    expect(formatSqlLiteral('hello')).toBe("'hello'")
    expect(formatSqlLiteral("it's")).toBe("'it''s'")
    expect(formatSqlLiteral({ raw: 'NOW()' })).toBe('NOW()')
  })
})

describe('workbenchHelpers - 验证函数', () => {
  it('isMockInsertRequest - 识别模拟数据请求', () => {
    expect(isMockInsertRequest('生成 10 条测试数据')).toBe(true)
    expect(isMockInsertRequest('插入 5 条模拟订单')).toBe(true)
    expect(isMockInsertRequest('mock 数据 insert')).toBe(true)
    expect(isMockInsertRequest('vehicle 里面模拟一些数据')).toBe(true)
    expect(isMockInsertRequest('SELECT * FROM users')).toBe(false)
    expect(isMockInsertRequest('更新用户信息')).toBe(false)
  })
})

describe('workbenchHelpers - 转换函数', () => {
  it('normalizeSavedQueryName - 标准化查询名称', () => {
    expect(normalizeSavedQueryName('  My Query  ')).toBe('My Query')
    expect(normalizeSavedQueryName('')).toBe('SQL Query')
    expect(normalizeSavedQueryName('   ')).toBe('SQL Query')
  })

  it('normalizeAiSqlText - 移除 markdown 代码块', () => {
    expect(normalizeAiSqlText('```sql\nSELECT * FROM users\n```')).toBe('SELECT * FROM users')
    expect(normalizeAiSqlText('```mysql\nSELECT 1\n```')).toBe('SELECT 1')
    expect(normalizeAiSqlText('SELECT * FROM users')).toBe('SELECT * FROM users')
    expect(normalizeAiSqlText('  ```sql  \n  SELECT 1  \n  ```  ')).toBe('SELECT 1')
  })

  it('extractSqlFromAiText - 提取 SQL', () => {
    const text = 'Here is the query:\n```sql\nSELECT * FROM users\n```'
    expect(extractSqlFromAiText(text)).toBe('SELECT * FROM users')

    const plain = 'SELECT * FROM users'
    expect(extractSqlFromAiText(plain)).toBe('SELECT * FROM users')
  })
})

describe('workbenchHelpers - 生成函数', () => {
  // 不断言 LIMIT：真实实现不追加行数限制（SQLServer / Oracle 不支持 LIMIT，
  // 行数上限由后端 maxRows 控制）。断言口径与 WorkbenchView 原实现一致。
  it('buildSelect - MySQL 用库名限定（CATALOG_ONLY）', () => {
    expect(buildSelect('users', 'MYSQL', 'mydb')).toBe('SELECT *\nFROM `mydb`.`users`;')
  })

  it('buildSelect - PostgreSQL 用 schema 限定，不用库名', () => {
    expect(buildSelect('users', 'POSTGRESQL', 'mydb', 'public')).toBe('SELECT *\nFROM "public"."users";')
  })

  it('buildSelect - SQL Server 用 schema 限定，不用库名', () => {
    expect(buildSelect('users', 'SQLSERVER', 'mydb', 'dbo')).toBe('SELECT *\nFROM [dbo].[users];')
  })

  it('buildSelect - 无 schema 的 PG 不回退到库名', () => {
    // 兜底成 "mydb"."users" 会让 PG 报 relation does not exist
    expect(buildSelect('pg_stat_activity', 'POSTGRESQL', 'mydb')).not.toContain('mydb')
  })

  it('sampleSqlValue - 生成样本数据', () => {
    expect(sampleSqlValue('users', 'id', 'int', 0)).toBe(1)
    expect(sampleSqlValue('users', 'email', 'varchar', 0)).toBe('user1@example.com')
    expect(sampleSqlValue('users', 'name', 'varchar', 0)).toBe('张三')
    expect(sampleSqlValue('users', 'age', 'int', 0)).toBe(1)
    expect(sampleSqlValue('orders', 'amount', 'decimal', 0)).toBe(109.5)
    expect(sampleSqlValue('users', 'is_active', 'boolean', 0)).toBe(1)
  })
})

describe('workbenchHelpers - 集合操作', () => {
  it('filterSavedQueries - 过滤保存的查询', () => {
    const queries = [
      { id: 1, name: 'Q1', sql: 'SELECT 1', connectionId: 1, database: 'db1', updatedAt: 100 },
      { id: 2, name: 'Q2', sql: 'SELECT 2', connectionId: 1, database: 'db1', updatedAt: 200 },
      { id: 3, name: 'Q3', sql: 'SELECT 3', connectionId: 2, database: 'db1', updatedAt: 150 },
      { id: 4, name: 'Q4', sql: 'SELECT 4', connectionId: 1, database: 'db2', updatedAt: 120 }
    ]

    const filtered = filterSavedQueries(queries, 1, 'db1')
    expect(filtered).toHaveLength(2)
    expect(filtered[0].id).toBe(2) // 按 updatedAt 降序
    expect(filtered[1].id).toBe(1)
  })

  it('resolveQueryTimeoutSecs - 解析超时配置', () => {
    expect(resolveQueryTimeoutSecs(30)).toBe(30)
    expect(resolveQueryTimeoutSecs('60')).toBe(60)
    expect(resolveQueryTimeoutSecs(0)).toBeUndefined()
    expect(resolveQueryTimeoutSecs(-10)).toBeUndefined()
    expect(resolveQueryTimeoutSecs(undefined)).toBeUndefined()
    expect(resolveQueryTimeoutSecs(45.9)).toBe(45)
  })
})
