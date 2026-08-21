import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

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
})
