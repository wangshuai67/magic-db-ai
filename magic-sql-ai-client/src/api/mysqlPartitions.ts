import request from '../utils/request'
import type { MySqlPartition } from '../types/mysqlPartition'

export function getMySqlPartitions(dataSourceId: number, databaseName: string, tableName: string) {
  return request.get<MySqlPartition[]>('/mysql/partitions', {
    params: { dataSourceId, databaseName, tableName }
  })
}
