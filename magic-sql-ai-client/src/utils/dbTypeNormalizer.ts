/**
 * 数据库类型归一化工具
 *
 * 统一处理数据库类型字符串的归一化，避免因空格、下划线、连字符导致的匹配失败。
 *
 * 问题背景：
 * - 用户输入可能是 "SQL Server" (空格)
 * - 后端返回可能是 "SQL_SERVER" (下划线)
 * - 代码硬编码可能是 "SQLSERVER" (无分隔符)
 *
 * 解决方案：统一归一化为大写无分隔符格式
 */

/**
 * 归一化数据库类型字符串
 *
 * @param dbType - 原始数据库类型字符串
 * @returns 归一化后的数据库类型（大写，无空格/下划线/连字符）
 *
 * @example
 * normalizeDbType('SQL Server')     // 'SQLSERVER'
 * normalizeDbType('SQL_SERVER')     // 'SQLSERVER'
 * normalizeDbType('sql-server')     // 'SQLSERVER'
 * normalizeDbType('KINGBASE_ES')    // 'KINGBASEES'
 * normalizeDbType('OCEANBASE_ORACLE') // 'OCEANBASEORACLE'
 */
export function normalizeDbType(dbType?: string | null): string {
  if (!dbType) return 'MYSQL'
  return dbType.toUpperCase().replace(/[\s_-]/g, '')
}

/**
 * 数据库类型别名映射
 * 将常见的别名统一到标准名称
 */
const DB_TYPE_ALIASES: Record<string, string> = {
  'MSSQL': 'SQLSERVER',
  'POSTGRES': 'POSTGRESQL',
  'PGSQL': 'POSTGRESQL',
  'DAMENG': 'DM',
  'XUGU': 'XUGUDB',
  'APACHEIOTDB': 'IOTDB',
  'APACHECLOUDBERRY': 'CLOUDBERRY',
  'MANTICORESEARCH': 'MANTICORE',
  'APACHESPARK': 'SPARK',
  'NEO4JJDBC': 'NEO4J',
  'ORIENT': 'ORIENTDB',
  'ORIENTDBJDBC': 'ORIENTDB',
  'PERCONASERVER': 'PERCONA',
  'PERCONASERVERFORMYSQL': 'PERCONA',
  'AMAZONAURORAMYSQL': 'AURORAMYSQL',
  'AMAZONAURORAPOSTGRESQL': 'AURORAPOSTGRESQL',
  'AZURESQLDATABASE': 'AZURESQL',
  'AZURESYNAPSEANALYTICS': 'AZURESYNAPSE',
  'ORACLEAUTONOMOUSDATABASE': 'ORACLEAUTONOMOUS',
  'EDBPOSTGRES': 'EDB',
  'EDBPOSTGRESADVANCEDSERVER': 'EDB',
  'APACHEKYUUBI': 'KYUUBI',
  'STARBURSTENTERPRISE': 'STARBURST',
  'BABELFISHFORAURORAPOSTGRESQL': 'BABELFISH',
}

/**
 * 获取数据库类型的标准名称（处理别名）
 *
 * @param dbType - 原始数据库类型
 * @returns 标准名称
 *
 * @example
 * getStandardDbType('MSSQL')      // 'SQLSERVER'
 * getStandardDbType('POSTGRES')   // 'POSTGRESQL'
 */
export function getStandardDbType(dbType?: string | null): string {
  const normalized = normalizeDbType(dbType)
  return DB_TYPE_ALIASES[normalized] || normalized
}

/**
 * 比较两个数据库类型是否相同（归一化后比较，处理别名）
 *
 * @param actual - 实际的数据库类型
 * @param expected - 期望的数据库类型
 * @returns 是否相同
 *
 * @example
 * isDbType('SQL SERVER', 'SQLSERVER')     // true
 * isDbType('MSSQL', 'SQL SERVER')         // true (MSSQL 是 SQLSERVER 的别名)
 * isDbType('KINGBASE_ES', 'KINGBASEES')   // true
 * isDbType('MySQL', 'POSTGRESQL')         // false
 */
export function isDbType(actual?: string | null, expected?: string | null): boolean {
  return getStandardDbType(actual) === getStandardDbType(expected)
}

/**
 * 检查数据库类型是否在给定的列表中（归一化后比较，处理别名）
 *
 * @param dbType - 要检查的数据库类型
 * @param targets - 目标数据库类型列表
 * @returns 是否在列表中
 *
 * @example
 * isDbTypeIn('SQL SERVER', ['SQLSERVER', 'MSSQL'])  // true
 * isDbTypeIn('MSSQL', ['SQLSERVER'])                // true (别名匹配)
 * isDbTypeIn('KINGBASE_ES', ['POSTGRESQL', 'KINGBASEES'])  // true
 */
export function isDbTypeIn(dbType?: string | null, targets?: (string | null)[]): boolean {
  if (!targets || targets.length === 0) return false
  const standard = getStandardDbType(dbType)
  return targets.some(t => getStandardDbType(t) === standard)
}

/**
 * 常用数据库类型族判断
 */

export function isMySQLFamily(dbType?: string | null): boolean {
  return isDbTypeIn(dbType, [
    'MYSQL', 'MARIADB', 'OCEANBASE', 'TIDB', 'DORIS', 'STARROCKS', 'SELECTDB',
    'GOLDENDB', 'TDSQL', 'POLARDB', 'GREATSQL', 'SINGLESTORE',
    'PERCONA', 'MATRIXONE', 'GREPTIMEDB', 'AURORA_MYSQL',
  ])
}

export function isPostgreSQLFamily(dbType?: string | null): boolean {
  return isDbTypeIn(dbType, [
    'POSTGRESQL', 'POSTGRES', 'PGSQL',
    'GREENPLUM', 'OPENGAUSS', 'GAUSSDB',
    'KINGBASE', 'KINGBASEES', 'KINGBASE_ES',
    'SUNDB', 'COCKROACHDB', 'REDSHIFT', 'DUCKDB', 'CLOUDBERRY', 'KWDB',
    'YUGABYTEDB', 'ALLOYDB', 'HIGHGO', 'VASTBASE',
    'TIMESCALEDB', 'EDB', 'NEON', 'SUPABASE',
    'RISINGWAVE', 'MATERIALIZE', 'CRATEDB', 'AURORA_POSTGRESQL',
  ])
}

export function isOracleFamily(dbType?: string | null): boolean {
  return isDbTypeIn(dbType, [
    'ORACLE', 'OCEANBASEORACLE', 'OCEANBASE_ORACLE', 'DM', 'DAMENG', 'ORACLE_AUTONOMOUS',
  ])
}

/** Sybase ASE speaks T-SQL through jTDS, so it shares SQL Server's bracket identifiers. */
export function isSQLServerFamily(dbType?: string | null): boolean {
  return isDbTypeIn(dbType, [
    'SQLSERVER', 'SQL_SERVER', 'SQL SERVER', 'MSSQL', 'SYBASE',
    'AZURE_SQL', 'AZURE_SYNAPSE', 'BABELFISH',
  ])
}

/**
 * 检查数据库类型是否需要大写标识符
 * Oracle/DB2/DM 等数据库默认将未引号标识符存储为 UPPERCASE
 */
export function needsUpperCaseIdentifier(dbType?: string | null): boolean {
  return isDbTypeIn(dbType, [
    'ORACLE', 'DM', 'DAMENG', 'DB2', 'H2', 'OCEANBASEORACLE', 'XUGUDB', 'XUGU',
    'SNOWFLAKE', 'SAPHANA', 'SAP_HANA', 'FIREBIRD', 'TERADATA', 'EXASOL',
    'ORACLE_AUTONOMOUS',
  ])
}

/**
 * 检查数据库类型是否使用双引号。QuestDB 只共享 PostgreSQL 的标识符规则，
 * 不加入完整 PostgreSQL 语法家族；Trino 同样使用 ANSI 双引号。
 */
export function usesDoubleQuotes(dbType?: string | null): boolean {
  return isPostgreSQLFamily(dbType) || isOracleFamily(dbType) ||
         isDbTypeIn(dbType, [
           'DB2', 'H2', 'BIGQUERY', 'SQLITE', 'GBASE8S', 'INFORMIX', 'XUGUDB',
           'QUESTDB', 'TRINO', 'SNOWFLAKE', 'SAPHANA', 'SAP_HANA', 'FIREBIRD',
           'VERTICA', 'TERADATA', 'EXASOL',
           'STARBURST', 'SCYLLADB',
         ])
}

/**
 * 检查数据库类型是否使用方括号
 */
export function usesSquareBrackets(dbType?: string | null): boolean {
  return isSQLServerFamily(dbType)
}
