import type { SqlLanguage } from 'sql-formatter'

export function sqlLanguageForDbType(dbType: string | undefined): SqlLanguage {
  const normalized = String(dbType || '').trim().toUpperCase().replace(/[\s_-]+/g, '')
  switch (normalized) {
    case 'MYSQL':
    case 'MARIADB':
    case 'TIDB':
    case 'OCEANBASE':
    case 'DORIS':
    case 'STARROCKS':
    case 'SELECTDB':
    case 'GOLDENDB':
    case 'TDSQL':
    case 'POLARDB':
    case 'GREATSQL':
    case 'SINGLESTORE':
    case 'PERCONA':
    case 'MATRIXONE':
    case 'GREPTIMEDB':
    case 'AURORAMYSQL':
      return 'mysql'
    case 'POSTGRESQL':
    case 'GAUSSDB':
    case 'KINGBASE':
    case 'KINGBASEES':
    case 'OPENGAUSS':
    case 'SUNDB':
    case 'COCKROACHDB':
    case 'REDSHIFT':
    case 'CLOUDBERRY':
    case 'APACHECLOUDBERRY':
    case 'KWDB':
    case 'YUGABYTEDB':
    case 'ALLOYDB':
    case 'HIGHGO':
    case 'VASTBASE':
    case 'TIMESCALEDB':
    case 'EDB':
    case 'NEON':
    case 'SUPABASE':
    case 'RISINGWAVE':
    case 'MATERIALIZE':
    case 'CRATEDB':
    case 'AURORAPOSTGRESQL':
      return 'postgresql'
    case 'ORACLE':
    case 'OCEANBASEORACLE':
    case 'ORACLEAUTONOMOUS':
      return 'plsql'
    case 'SQLSERVER':
    // Sybase ASE is T-SQL; sql-formatter has no dedicated ASE dialect.
    case 'SYBASE':
    case 'AZURESQL':
    case 'AZURESYNAPSE':
    case 'BABELFISH':
      return 'transactsql'
    case 'SQLITE':
      return 'sqlite'
    case 'DB2':
      return 'db2'
    case 'HIVE':
    case 'KYUUBI':
      return 'hive'
    case 'BIGQUERY':
      return 'bigquery'
    case 'SNOWFLAKE':
      return 'snowflake'
    case 'PRESTO':
    case 'TRINO':
    case 'STARBURST':
      return 'trino'
    case 'SPARK':
    case 'APACHESPARK':
      return 'spark'
    case 'CLICKHOUSE':
    case 'BYCONITY':
      return 'clickhouse'
    case 'DUCKDB':
      return 'duckdb'
    default:
      // IoTDB / QuestDB / Manticore / SAP HANA / Firebird / ScyllaDB deliberately
      // stay on conservative ANSI formatting — sql-formatter has no dialect for them.
      return 'sql'
  }
}
