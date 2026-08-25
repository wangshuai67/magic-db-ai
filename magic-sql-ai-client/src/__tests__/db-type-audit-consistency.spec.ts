import { describe, expect, it } from 'vitest'

import { getDbObjectCapabilities } from '../utils/dbObjectCapabilities'
import {
  getSchemaStrategy,
  needsDatabaseSelector,
  needsSchemaSelector,
  qualifiedNameParts,
} from '../utils/dbSchemaStrategy'
import { generateAlterTableSql, generateCreateTableSql } from '../utils/ddlGenerator'
import { sqlLanguageForDbType } from '../utils/sqlLanguageHelper'

// 数据库类型审计修复（2026-08）：clickhouse 方言接线、非 SQL 类型能力置空、
// schema 层级策略归类、Doris 禁用 DDL 口径对齐。
describe('database type audit consistency fixes', () => {
  describe('sql-formatter clickhouse 方言接线', () => {
    it('CLICKHOUSE / BYCONITY 使用 clickhouse 方言而非 ANSI 兜底', () => {
      expect(sqlLanguageForDbType('CLICKHOUSE')).toBe('clickhouse')
      expect(sqlLanguageForDbType('BYCONITY')).toBe('clickhouse')
      expect(sqlLanguageForDbType('ClickHouse')).toBe('clickhouse')
    })

    it('无方言的类型仍走 ANSI sql 兜底', () => {
      expect(sqlLanguageForDbType('YASHANDB')).toBe('sql')
      expect(sqlLanguageForDbType('SOME_NEW_DB')).toBe('sql')
    })
  })

  describe('非 SQL 类型能力置空', () => {
    const NEW_NO_SQL_TYPES = [
      'RABBITMQ', 'ROCKETMQ', 'PULSAR', 'ZOOKEEPER',
      'QDRANT', 'MILVUS', 'WEAVIATE', 'CHROMA',
    ] as const

    it.each(NEW_NO_SQL_TYPES)('%s 不开放任何目录', dbType => {
      const { folders } = getDbObjectCapabilities(dbType)
      for (const [folder, enabled] of Object.entries(folders)) {
        expect(enabled, `${dbType} folder ${folder}`).toBe(false)
      }
    })

    it.each(NEW_NO_SQL_TYPES)('%s 不开放任何对象动作（含查询页签）', dbType => {
      const { actions } = getDbObjectCapabilities(dbType)
      for (const [kind, actionMap] of Object.entries(actions)) {
        expect(actionMap, `${dbType} actions ${kind}`).toEqual({})
      }
    })

    it.each(NEW_NO_SQL_TYPES)('%s 能力矩阵与 MONGODB 完全一致', dbType => {
      expect(getDbObjectCapabilities(dbType)).toEqual(getDbObjectCapabilities('MONGODB'))
    })
  })

  describe('schema 层级策略归类', () => {
    it('YASHANDB / IRIS 为 SCHEMA_ONLY（schema 寻址，与后端 DbTypeEnum 对齐）', () => {
      for (const dbType of ['YASHANDB', 'IRIS']) {
        expect(getSchemaStrategy(dbType), dbType).toBe('SCHEMA_ONLY')
        expect(needsSchemaSelector(dbType), dbType).toBe(true)
        expect(needsDatabaseSelector(dbType), dbType).toBe(false)
      }
      expect(getSchemaStrategy('YashanDB')).toBe('SCHEMA_ONLY')
    })

    it('YASHANDB 限定名优先 schema，缺失时退化为"库"层（树上的库层就是 schema）', () => {
      expect(qualifiedNameParts('EMP', 'YASHANDB', 'SCOTT', 'HR')).toEqual(['HR', 'EMP'])
      expect(qualifiedNameParts('EMP', 'YASHANDB', 'SCOTT', undefined)).toEqual(['SCOTT', 'EMP'])
      expect(qualifiedNameParts('EMP', 'YASHANDB', '', '')).toEqual(['EMP'])
    })

    it('ACCESS / 向量库 / 消息队列 / ZooKeeper 为 FLAT，永不限定', () => {
      const flatTypes = [
        'ACCESS',
        'QDRANT', 'MILVUS', 'WEAVIATE', 'CHROMA',
        'RABBITMQ', 'ROCKETMQ', 'PULSAR', 'ZOOKEEPER',
      ]
      for (const dbType of flatTypes) {
        expect(getSchemaStrategy(dbType), dbType).toBe('FLAT')
        expect(needsDatabaseSelector(dbType), dbType).toBe(false)
        expect(needsSchemaSelector(dbType), dbType).toBe(false)
        expect(qualifiedNameParts('t1', dbType, 'db', 'schema'), dbType).toEqual(['t1'])
      }
    })

    it('CASSANDRA / DATABEND / DATABRICKS / ATHENA / ARANGODB 显式登记为 CATALOG_ONLY', () => {
      for (const dbType of ['CASSANDRA', 'DATABEND', 'DATABRICKS', 'ATHENA', 'ARANGODB']) {
        expect(getSchemaStrategy(dbType), dbType).toBe('CATALOG_ONLY')
        expect(needsDatabaseSelector(dbType), dbType).toBe(true)
      }
      expect(qualifiedNameParts('tbl', 'CASSANDRA', 'ks1', undefined)).toEqual(['ks1', 'tbl'])
    })
  })

  describe('Doris 禁用 DDL 口径对齐', () => {
    it('能力矩阵与设计器 DDL 一致：只读，不开放建表 / 改名 / 删除', () => {
      const capabilities = getDbObjectCapabilities('DORIS')
      expect(capabilities.actions.table.openData).toBe(true)
      expect(capabilities.actions.table.generateSelect).toBe(true)
      expect(capabilities.actions.table.create).not.toBe(true)
      expect(capabilities.actions.table.rename).not.toBe(true)
      expect(capabilities.actions.table.drop).not.toBe(true)
      expect(capabilities.actions.view.create).not.toBe(true)
      expect(capabilities.actions.view.viewDdl).not.toBe(true)
    })

    it('设计器 DDL 生成同样拒绝（DEDICATED_DDL_REQUIRED_TYPES）', () => {
      expect(() => generateCreateTableSql('t', '', [], [], 'DORIS'))
        .toThrow(/dedicated dialect adapter/i)
      expect(() => generateAlterTableSql('t', '', '', [], [], 'DORIS', [], []))
        .toThrow(/dedicated dialect adapter/i)
    })
  })
})
