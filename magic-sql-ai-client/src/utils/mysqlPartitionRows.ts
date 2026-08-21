import type { MySqlPartition, MySqlSubpartition } from '../types/mysqlPartition'

export interface MySqlPartitionGridRow {
  partition_name: string
  subpartition_name: string
  ordinal: number | null
  method: string
  expression: string
  description: string
  table_rows: number | null
  avg_row_length: number | null
  data_length: number | null
  index_length: number | null
  data_free: number | null
  comment: string
  tablespace: string
}

function rowFromPartition(partition: MySqlPartition): MySqlPartitionGridRow {
  return {
    partition_name: partition.partitionName,
    subpartition_name: '',
    ordinal: partition.ordinalPosition,
    method: partition.method || '',
    expression: partition.expression || '',
    description: partition.description || '',
    table_rows: partition.tableRows,
    avg_row_length: partition.avgRowLength,
    data_length: partition.dataLength,
    index_length: partition.indexLength,
    data_free: partition.dataFree,
    comment: partition.comment || '',
    tablespace: partition.tablespaceName || ''
  }
}

function rowFromSubpartition(partitionName: string, sub: MySqlSubpartition): MySqlPartitionGridRow {
  return {
    partition_name: partitionName,
    subpartition_name: sub.subpartitionName,
    ordinal: sub.ordinalPosition,
    method: sub.method || '',
    expression: sub.expression || '',
    description: sub.description || '',
    table_rows: sub.tableRows,
    avg_row_length: sub.avgRowLength,
    data_length: sub.dataLength,
    index_length: sub.indexLength,
    data_free: sub.dataFree,
    comment: sub.comment || '',
    tablespace: sub.tablespaceName || ''
  }
}

export function flattenMySqlPartitionRows(partitions: MySqlPartition[]): MySqlPartitionGridRow[] {
  return partitions.flatMap(partition => [
    rowFromPartition(partition),
    ...(partition.subpartitions || []).map(sub => rowFromSubpartition(partition.partitionName, sub))
  ])
}
