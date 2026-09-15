import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { supportsMySqlPartitions } from '../utils/dbObjectCapabilities'

const view = readFileSync('src/views/WorkbenchView.vue', 'utf-8')

describe('MySQL 分区对象树接线', () => {
  it('分区元数据节点懒加载父分区与子分区', () => {
    expect(view).toContain("data.nodeKind === 'meta' && data.metaKey === 'partitions'")
    expect(view).toContain('getMySqlPartitions(')
    expect(view).toContain('buildMySqlPartitionNodes(data, partitions)')
    expect(view).toContain('subpartitionName: subpartition.subpartitionName')
  })

  it('分区节点生成安全查询并复用现有结果分页链路', () => {
    expect(view).toContain("data.nodeKind === 'key' && data.partitionName")
    expect(view).toContain('buildMySqlPartitionSelectSql(')
    expect(view).toContain("void runSql(sql, 'all', { targetTabId: tab.id })")
  })

  it('分区元节点与分区查询守卫按 MySQL 家族谓词放行 Percona', () => {
    expect(view).toContain('...(supportsMySqlPartitions(dbType) ? [\'partitions\' as const] : [])')
    expect(view).toContain('if (!supportsMySqlPartitions(data.dbType) || !tableName || !partitionName) return')
    expect(view).not.toContain("normalizeDbTypeName(dbType) === 'MYSQL' ? ['partitions']")
  })

  it('supportsMySqlPartitions 覆盖 MySQL 家族并排除未实测方言', () => {
    expect(supportsMySqlPartitions('MYSQL')).toBe(true)
    expect(supportsMySqlPartitions('mysql')).toBe(true)
    expect(supportsMySqlPartitions('Percona Server for MySQL')).toBe(true)
    expect(supportsMySqlPartitions('PERCONA')).toBe(true)
    expect(supportsMySqlPartitions('POSTGRESQL')).toBe(false)
    expect(supportsMySqlPartitions('MARIADB')).toBe(false)
    expect(supportsMySqlPartitions('TIDB')).toBe(false)
    expect(supportsMySqlPartitions(undefined)).toBe(false)
  })
})
