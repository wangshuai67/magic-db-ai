/**
 * AI 问数（AskData）支持的数据源类型判定。
 *
 * 后端 AiController.isAskDataSqlType 维护同一份口径：MySQL 家族变体需同时放行
 * 规范码（PERCONA）与显示名（Percona Server for MySQL，规范化后为
 * PERCONASERVERFORMYSQL）——测试服务器严格清单的持久化数据源按显示名存储身份。
 */

const SQL_DATA_SOURCE_TYPES = new Set([
  'MYSQL',
  'MARIADB',
  'POSTGRESQL',
  'POSTGRES',
  'SQLITE',
  'H2',
  'ORACLE',
  'SQLSERVER',
  'MSSQL',
  'DB2',
  'CLICKHOUSE',
  'HIVE',
  'DORIS',
  'STARROCKS',
  'DUCKDB',
  'OCEANBASE',
  'OPENGAUSS',
  'GAUSSDB',
  'KINGBASE',
  'DM',
  'DAMENG',
  'GBASE',
  'TIDB',
  'REDSHIFT',
  'PRESTO',
  'TRINO',
  'BIGQUERY',
  'KYLIN',
  'TDENGINE',
  'INFORMIX',
  'COCKROACH',
  // MySQL 家族变体：规范码 + 显示名规范化形态
  'PERCONA',
  'PERCONASERVERFORMYSQL',
])

export function normalizeAskDataSourceType(dbType?: string): string {
  return String(dbType || '').trim().toUpperCase().replace(/[\s_-]+/g, '')
}

export function isSupportedAskDataSourceType(dbType?: string): boolean {
  const type = normalizeAskDataSourceType(dbType)
  return Boolean(type) && SQL_DATA_SOURCE_TYPES.has(type)
}
