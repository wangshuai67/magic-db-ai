import { qualifyObjectName, quoteIdentifier } from '../../utils/workbenchHelpers'

/** Build a read-only query for one MySQL partition. */
export function buildMySqlPartitionSelectSql(
  tableName: string,
  partitionName: string,
  databaseName?: string,
  schemaName?: string
): string {
  const qualifiedTable = qualifyObjectName(tableName, 'MYSQL', databaseName, schemaName)
  return `SELECT * FROM ${qualifiedTable} PARTITION (${quoteIdentifier(partitionName, 'MYSQL')})`
}
