export interface MySqlSubpartition {
  subpartitionName: string
  ordinalPosition: number | null
  method: string | null
  expression: string | null
  description: string | null
  tableRows: number | null
  avgRowLength: number | null
  dataLength: number | null
  maxDataLength: number | null
  indexLength: number | null
  dataFree: number | null
  createTime: string | null
  updateTime: string | null
  checkTime: string | null
  checksum: number | null
  comment: string | null
  nodegroup: string | null
  tablespaceName: string | null
}

export interface MySqlPartition {
  partitionName: string
  ordinalPosition: number | null
  method: string | null
  expression: string | null
  description: string | null
  tableRows: number | null
  avgRowLength: number | null
  dataLength: number | null
  maxDataLength: number | null
  indexLength: number | null
  dataFree: number | null
  createTime: string | null
  updateTime: string | null
  checkTime: string | null
  checksum: number | null
  comment: string | null
  nodegroup: string | null
  tablespaceName: string | null
  subpartitions: MySqlSubpartition[]
}
