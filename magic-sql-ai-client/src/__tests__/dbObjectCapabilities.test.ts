import { describe, expect, it } from 'vitest'
import {
  getDbObjectCapabilities,
  isDbObjectActionSupported,
  isDbObjectFolderSupported,
} from '../utils/dbObjectCapabilities'

describe('dbObjectCapabilities', () => {
  it('enables full routine object folders for MySQL family databases', () => {
    const capabilities = getDbObjectCapabilities('MYSQL')

    expect(capabilities.folders).toMatchObject({
      tables: true,
      views: true,
      functions: true,
      procedures: true,
      triggers: true,
      queries: true,
    })
    expect(isDbObjectActionSupported('MYSQL', 'view', 'openData')).toBe(true)
    expect(isDbObjectActionSupported('MYSQL', 'procedure', 'invoke')).toBe(true)
    expect(isDbObjectActionSupported('MYSQL', 'trigger', 'toggle')).toBe(false)
  })

  it('keeps analytic and embedded engines on implemented SQL object folders', () => {
    expect(isDbObjectFolderSupported('CLICKHOUSE', 'views')).toBe(true)
    expect(isDbObjectFolderSupported('CLICKHOUSE', 'procedures')).toBe(false)
    expect(isDbObjectActionSupported('CLICKHOUSE', 'view', 'viewDdl')).toBe(false)
    expect(isDbObjectFolderSupported('SQLITE', 'views')).toBe(true)
    expect(isDbObjectFolderSupported('SQLITE', 'triggers')).toBe(false)
    expect(isDbObjectActionSupported('SQLITE', 'view', 'viewDdl')).toBe(true)
    expect(isDbObjectActionSupported('SQLITE', 'table', 'create')).toBe(true)
    expect(isDbObjectActionSupported('SQLITE', 'table', 'openData')).toBe(true)
  })

  it('matches the backend manifest families for P1 databases', () => {
    expect(getDbObjectCapabilities('CLOUDBERRY')).toEqual(getDbObjectCapabilities('GREENPLUM'))
    expect(getDbObjectCapabilities('Apache Cloudberry')).toEqual(getDbObjectCapabilities('GREENPLUM'))

    for (const dbType of ['GOLDENDB', 'TDSQL', 'POLARDB', 'GREATSQL']) {
      expect(getDbObjectCapabilities(dbType), dbType).toEqual(getDbObjectCapabilities('MYSQL'))
    }

    // Percona 已晋升为 MySQL 全量家族（真实闭环 spec 验证），规范码与显示名归一形态都必须命中。
    for (const dbType of ['PERCONA', 'Percona Server for MySQL']) {
      expect(getDbObjectCapabilities(dbType), dbType).toEqual(getDbObjectCapabilities('MYSQL'))
      expect(isDbObjectFolderSupported(dbType, 'procedures'), dbType).toBe(true)
      expect(isDbObjectFolderSupported(dbType, 'functions'), dbType).toBe(true)
      expect(isDbObjectFolderSupported(dbType, 'triggers'), dbType).toBe(true)
      expect(isDbObjectActionSupported(dbType, 'procedure', 'invoke'), dbType).toBe(true)
    }

    for (const dbType of ['SELECTDB', 'KWDB', 'QUESTDB', 'TRINO', 'SPARK']) {
      expect(isDbObjectActionSupported(dbType, 'table', 'openData'), dbType).toBe(true)
      expect(isDbObjectActionSupported(dbType, 'table', 'create'), dbType).toBe(false)
      expect(isDbObjectActionSupported(dbType, 'table', 'generateInsert'), dbType).toBe(false)
      expect(isDbObjectActionSupported(dbType, 'table', 'generateUpdate'), dbType).toBe(false)
    }
    for (const dbType of ['IOTDB', 'MANTICORE']) {
      expect(isDbObjectFolderSupported(dbType, 'views'), dbType).toBe(false)
      expect(isDbObjectActionSupported(dbType, 'table', 'openData'), dbType).toBe(true)
      expect(isDbObjectActionSupported(dbType, 'table', 'create'), dbType).toBe(false)
    }
  })

  it('exposes OrientDB tables as read-only SQL objects', () => {
    const capabilities = getDbObjectCapabilities('OrientDB')

    expect(capabilities.folders).toMatchObject({
      tables: true,
      views: false,
      functions: false,
      procedures: false,
    })
    expect(capabilities.actions.table).toMatchObject({
      openData: true,
      openSql: true,
      generateSelect: true,
    })
    for (const action of ['create', 'generateInsert', 'generateUpdate', 'rename', 'drop'] as const) {
      expect(isDbObjectActionSupported('OrientDB', 'table', action), action).toBe(false)
    }
  })

  it('does not expose SQL object folders for native NoSQL connections', () => {
    expect(getDbObjectCapabilities('REDIS').folders.tables).toBe(false)
    expect(getDbObjectCapabilities('KAFKA').folders.queries).toBe(false)
    expect(isDbObjectActionSupported('MONGODB_NATIVE', 'view', 'openData')).toBe(false)
  })

  it('hides object DDL actions when backend support is not available', () => {
    expect(isDbObjectFolderSupported('SQLSERVER', 'views')).toBe(true)
    expect(isDbObjectActionSupported('SQLSERVER', 'view', 'viewDdl')).toBe(false)
    expect(isDbObjectActionSupported('SQLSERVER', 'table', 'viewDdl')).toBe(true)
  })

  it('仅 Oracle 系出现「程序包」目录，其他 SQL 数据库不得出现空目录', () => {
    expect(isDbObjectFolderSupported('ORACLE', 'packages')).toBe(true)
    expect(isDbObjectFolderSupported('DM', 'packages')).toBe(true)
    expect(isDbObjectFolderSupported('OceanBase Oracle', 'packages')).toBe(true)
    expect(isDbObjectFolderSupported('MYSQL', 'packages')).toBe(false)
    expect(isDbObjectFolderSupported('POSTGRESQL', 'packages')).toBe(false)
    expect(isDbObjectFolderSupported('SQLSERVER', 'packages')).toBe(false)
    expect(isDbObjectFolderSupported('CLICKHOUSE', 'packages')).toBe(false)
  })

  it('P0 阶段程序包只开放查看 DDL，不开放调用与创建', () => {
    expect(isDbObjectActionSupported('ORACLE', 'package', 'viewDdl')).toBe(true)
    expect(isDbObjectActionSupported('ORACLE', 'package_body', 'viewDdl')).toBe(true)
    expect(isDbObjectActionSupported('ORACLE', 'package', 'invoke')).toBe(false)
    expect(isDbObjectActionSupported('ORACLE', 'package', 'create')).toBe(false)
    expect(isDbObjectActionSupported('ORACLE', 'package', 'drop')).toBe(false)
    // 未开放程序包目录的方言，package 动作全部关闭
    expect(isDbObjectActionSupported('MYSQL', 'package', 'viewDdl')).toBe(false)
    // DM / OceanBase Oracle 没有验证过对象 DDL 导出，viewDdl 保持关闭
    expect(isDbObjectActionSupported('DM', 'package', 'viewDdl')).toBe(false)
  })

  it('仅 Oracle 系开放触发器启用/禁用（ALTER TRIGGER name 语法无需表名）', () => {
    // Oracle 系：名-only 语法可用 → 开放
    expect(isDbObjectActionSupported('ORACLE', 'trigger', 'toggle')).toBe(true)
    expect(isDbObjectActionSupported('DM', 'trigger', 'toggle')).toBe(true)
    expect(isDbObjectActionSupported('OceanBase Oracle', 'trigger', 'toggle')).toBe(true)
    // SQL Server / PostgreSQL：语法需要所属表名，元数据未提供 → 关闭
    expect(isDbObjectActionSupported('SQLSERVER', 'trigger', 'toggle')).toBe(false)
    expect(isDbObjectActionSupported('POSTGRESQL', 'trigger', 'toggle')).toBe(false)
    // MySQL 系：不支持触发器启停 → 关闭
    expect(isDbObjectActionSupported('MYSQL', 'trigger', 'toggle')).toBe(false)
    expect(isDbObjectActionSupported('MariaDB', 'trigger', 'toggle')).toBe(false)
  })
})
