import { describe, expect, it } from 'vitest'
import { isSupportedAskDataSourceType, normalizeAskDataSourceType } from '../utils/askDataSourceTypes'

describe('ask-data 数据源类型判定（与后端 AiController.isAskDataSqlType 同口径）', () => {
  it('四核心库与常见 SQL 类型放行', () => {
    for (const type of ['MySQL', 'POSTGRESQL', 'oracle', 'SQLServer', 'sqlite', 'H2', 'TiDB', 'Kingbase', 'DM']) {
      expect(isSupportedAskDataSourceType(type), type).toBe(true)
    }
  })

  it('Percona 家族：规范码与显示名（含大小写、空格）都放行', () => {
    expect(isSupportedAskDataSourceType('PERCONA')).toBe(true)
    expect(isSupportedAskDataSourceType('percona')).toBe(true)
    expect(isSupportedAskDataSourceType('Percona Server for MySQL')).toBe(true)
    expect(isSupportedAskDataSourceType('  Percona Server for MySQL  ')).toBe(true)
  })

  it('非 SQL 数据源被拒绝', () => {
    for (const type of ['MONGODB', 'MongoDB Native', 'REDIS', 'KAFKA', 'ORIENTDB']) {
      expect(isSupportedAskDataSourceType(type), type).toBe(false)
    }
  })

  it('空值与空白返回 false，不抛错', () => {
    expect(isSupportedAskDataSourceType(undefined)).toBe(false)
    expect(isSupportedAskDataSourceType('')).toBe(false)
    expect(isSupportedAskDataSourceType('   ')).toBe(false)
  })

  it('normalize 去空白、连字符、下划线并转大写', () => {
    expect(normalizeAskDataSourceType('Percona Server for MySQL')).toBe('PERCONASERVERFORMYSQL')
    expect(normalizeAskDataSourceType('open-gauss_db')).toBe('OPENGAUSSDB')
  })
})
