import type { SqlLanguage } from 'sql-formatter'

export function sqlLanguageForDbType(dbType: string | undefined): SqlLanguage {
  switch (dbType) {
    case 'MySQL':
    case 'Mariadb':
    case 'TiDB':
    case 'OceanBase':
    case 'Doris':
    case 'StarRocks':
      return 'mysql'
    case 'PostgreSQL':
    case 'GaussDB':
    case 'Kingbase':
    case 'openGauss':
    case 'SUNDB':
    case 'CockroachDB':
    case 'Redshift':
      return 'postgresql'
    case 'Oracle':
    case 'OceanBase Oracle':
      return 'plsql'
    case 'SQL Server':
      return 'transactsql'
    case 'SQLite':
      return 'sqlite'
    case 'DB2':
      return 'db2'
    case 'Hive':
      return 'hive'
    case 'BigQuery':
      return 'bigquery'
    case 'Snowflake':
      return 'snowflake'
    case 'Presto':
      return 'trino'
    case 'DuckDB':
      return 'duckdb'
    default:
      return 'sql'
  }
}
