import { describe, expect, it } from 'vitest'
import { flattenMySqlPartitionRows } from '../utils/mysqlPartitionRows'

const basePartition = {
  partitionName: 'p2026',
  ordinalPosition: 1,
  method: 'RANGE COLUMNS',
  expression: 'created_at',
  description: "('2027-01-01')",
  tableRows: 12,
  avgRowLength: 20,
  dataLength: 240,
  maxDataLength: null,
  indexLength: 80,
  dataFree: 0,
  createTime: null,
  updateTime: null,
  checkTime: null,
  checksum: null,
  comment: 'current year',
  nodegroup: null,
  tablespaceName: null,
  subpartitions: [{
    subpartitionName: 'sp0',
    ordinalPosition: 1,
    method: 'HASH',
    expression: 'tenant_id',
    description: "('2027-01-01')",
    tableRows: 12,
    avgRowLength: 20,
    dataLength: 240,
    maxDataLength: null,
    indexLength: 80,
    dataFree: 0,
    createTime: null,
    updateTime: null,
    checkTime: null,
    checksum: null,
    comment: 'subpartition',
    nodegroup: null,
    tablespaceName: null
  }]
}

describe('flattenMySqlPartitionRows', () => {
  it('keeps parent before child and preserves server metadata', () => {
    const rows = flattenMySqlPartitionRows([basePartition])

    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({
      partition_name: 'p2026',
      subpartition_name: '',
      method: 'RANGE COLUMNS',
      description: "('2027-01-01')",
      table_rows: 12
    })
    expect(rows[1]).toMatchObject({
      partition_name: 'p2026',
      subpartition_name: 'sp0',
      method: 'HASH',
      expression: 'tenant_id'
    })
  })

  it('returns an empty list for an unpartitioned table response', () => {
    expect(flattenMySqlPartitionRows([])).toEqual([])
  })
})
