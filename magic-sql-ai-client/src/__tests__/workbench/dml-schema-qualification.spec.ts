import { describe, expect, it } from 'vitest'
import {
  generateDeleteSql,
  generateInsertSql,
  generateUpdateSql,
  generateUpdateSqlForRow,
  generateUpdateSqlsFromChanges,
  quoteTableRef,
} from '../../utils/dmlGenerator'

/**
 * 回归背景：SQLServer 后端只按连接池切库、不做 schema 切换，
 * 未限定的表名只会落到登录账号的默认 schema。
 * 因此工作台数据 tab 生成的 SELECT/DML 必须带上 schema 前缀。
 */
describe('quoteTableRef schema qualification', () => {
  it('qualifies SQLServer tables with bracket-quoted schema', () => {
    expect(quoteTableRef('trace_xe_action_map', 'SQLSERVER', 'sys'))
      .toBe('[sys].[trace_xe_action_map]')
  })

  it('qualifies Oracle tables with upper-cased double quotes', () => {
    expect(quoteTableRef('orders', 'ORACLE', 'hr')).toBe('"HR"."ORDERS"')
  })

  it('qualifies PostgreSQL tables preserving case', () => {
    expect(quoteTableRef('user', 'POSTGRESQL', 'public')).toBe('"public"."user"')
  })

  it('leaves the table unqualified when no schema is known (MySQL)', () => {
    expect(quoteTableRef('user', 'MYSQL')).toBe('`user`')
    expect(quoteTableRef('user', 'MYSQL', '')).toBe('`user`')
    expect(quoteTableRef('user', 'MYSQL', undefined)).toBe('`user`')
  })

  it('escapes closing brackets and quotes inside identifiers', () => {
    expect(quoteTableRef('we]ird', 'SQLSERVER', 'sc]hema')).toBe('[sc]]hema].[we]]ird]')
    expect(quoteTableRef('we"ird', 'POSTGRESQL', 'sc"hema')).toBe('"sc""hema"."we""ird"')
  })
})

describe('DML generators honour the schema argument', () => {
  const row = { id: 7, name: 'kiro' }

  it('INSERT qualifies the target table', () => {
    expect(generateInsertSql('user', row, 'SQLSERVER', 'sys'))
      .toBe("INSERT INTO [sys].[user] ([id], [name]) VALUES (7, N'kiro');")
  })

  it('DELETE qualifies the target table', () => {
    expect(generateDeleteSql('user', row, ['id'], 'SQLSERVER', 'sys'))
      .toBe('DELETE FROM [sys].[user] WHERE [id] = 7;')
  })

  it('UPDATE qualifies the target table', () => {
    const changes = [{ row, colKey: 'name', oldValue: 'old', newValue: 'kiro' }]
    expect(generateUpdateSql('user', row, changes, ['id'], 'SQLSERVER', 'sys'))
      .toBe("UPDATE [sys].[user] SET [name] = N'kiro' WHERE [id] = 7;")
  })

  it('UPDATE-for-row qualifies the target table', () => {
    expect(generateUpdateSqlForRow('user', row, ['id'], 'SQLSERVER', 'sys'))
      .toBe("UPDATE [sys].[user] SET [name] = N'kiro' WHERE [id] = 7;")
  })

  it('grouped UPDATE generation passes the schema through', () => {
    const changes = [{ row, colKey: 'name', oldValue: 'old', newValue: 'kiro' }]
    expect(generateUpdateSqlsFromChanges('user', changes, ['id'], 'SQLSERVER', 'sys'))
      .toEqual(["UPDATE [sys].[user] SET [name] = N'kiro' WHERE [id] = 7;"])
  })

  it('stays unqualified when no schema is supplied (existing callers unchanged)', () => {
    expect(generateInsertSql('user', row, 'MYSQL'))
      .toBe("INSERT INTO `user` (`id`, `name`) VALUES (7, 'kiro');")
    expect(generateDeleteSql('user', row, ['id'], 'MYSQL'))
      .toBe('DELETE FROM `user` WHERE `id` = 7;')
  })
})
