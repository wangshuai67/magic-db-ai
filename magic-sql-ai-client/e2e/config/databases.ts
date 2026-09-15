import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { fileURLToPath } from 'url'

/**
 * E2E 数据库连接配置。
 *
 * 环境变量加载优先级：
 * 1. shell/CI 已存在的 process.env
 * 2. 仓库内 config/e2e.env（唯一权威明文口径，实验环境经负责人批准入库）
 * 3. MAGIC_DB_PRIVATE_ROOT/config/e2e.env
 * 4. 仓库同级 magic-db-ai-private/config/e2e.env
 * 5. magic-sql-ai-client/.env.local
 * 6. magic-sql-ai-client/.env
 * 7. 本文件中的安全默认值
 *
 * 环境文件只补充尚未定义的变量，绝不会覆盖 shell/CI 已有值；
 * 权威文件（第 2 级）先加载，因此私有副本只能补充权威文件未定义的变量，
 * 不能再制造第二套口径。连接总表见仓库根 TEST-CONNECTIONS.md。
 */

const CLIENT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

type Environment = NodeJS.ProcessEnv

export interface EnvironmentLoadOptions {
  clientRoot?: string
  repositoryRoot?: string
}

export interface EnvironmentLoadResult {
  privateRoot?: string
  loadedFiles: string[]
}

function parseEnvFile(content: string): Array<[string, string]> {
  const entries: Array<[string, string]> = []
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const normalizedLine = line.startsWith('export ') ? line.slice(7).trim() : line
    const separatorIndex = normalizedLine.indexOf('=')
    if (separatorIndex === -1) continue

    const key = normalizedLine.slice(0, separatorIndex).trim()
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue

    let value = normalizedLine.slice(separatorIndex + 1).trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    entries.push([key, value])
  }
  return entries
}

/** 依优先级加载 E2E 环境文件，已有环境变量永不被覆盖。 */
export function loadLocalEnvFiles(
  environment: Environment = process.env,
  options: EnvironmentLoadOptions = {},
): EnvironmentLoadResult {
  const clientRoot = options.clientRoot || CLIENT_ROOT
  const repositoryRoot = options.repositoryRoot || path.dirname(clientRoot)
  const explicitPrivateRoot = environment.MAGIC_DB_PRIVATE_ROOT?.trim()
  const siblingPrivateRoot = path.resolve(repositoryRoot, '..', 'magic-db-ai-private')
  const candidates: Array<{ file: string; privateRoot?: string }> = []

  // 仓库内权威明文配置优先于所有私有副本：私有文件只能补充未定义变量，
  // 防止 magic-db-ai-private 里的旧副本覆盖已提交的统一口径。
  candidates.push({ file: path.join(repositoryRoot, 'config', 'e2e.env') })
  if (explicitPrivateRoot) {
    candidates.push({
      file: path.join(explicitPrivateRoot, 'config', 'e2e.env'),
      privateRoot: explicitPrivateRoot,
    })
  }
  candidates.push({
    file: path.join(siblingPrivateRoot, 'config', 'e2e.env'),
    privateRoot: siblingPrivateRoot,
  })
  candidates.push({ file: path.join(clientRoot, '.env.local') })
  candidates.push({ file: path.join(clientRoot, '.env') })

  const loadedFiles: string[] = []
  let loadedPrivateRoot: string | undefined
  const seen = new Set<string>()

  for (const candidate of candidates) {
    const normalizedPath = path.resolve(candidate.file)
    const dedupeKey = process.platform === 'win32' ? normalizedPath.toLowerCase() : normalizedPath
    if (seen.has(dedupeKey)) continue
    seen.add(dedupeKey)

    try {
      const content = fs.readFileSync(normalizedPath, 'utf-8')
      for (const [key, value] of parseEnvFile(content)) {
        if (environment[key] === undefined) {
          environment[key] = value
        }
      }
      loadedFiles.push(normalizedPath)
      if (!loadedPrivateRoot && candidate.privateRoot) {
        loadedPrivateRoot = candidate.privateRoot
      }
    } catch {
      // 文件不存在或不可读时静默跳过。
    }
  }

  return {
    privateRoot: loadedPrivateRoot || explicitPrivateRoot,
    loadedFiles,
  }
}

const { privateRoot: ACTIVE_PRIVATE_ROOT } = loadLocalEnvFiles()

export interface DatabaseConfig {
  name: string // 连接显示名称
  dbType: string // 前端使用的数据库类型标识
  host: string
  port: number
  databaseName: string // 默认数据库名
  username: string
  password: string
  driverClass?: string
  url?: string // 自定义 JDBC URL（某些数据库需要）
  properties?: string
  skip?: boolean // 标记跳过（未部署、不可用或配置不完整）
  skipReason?: string
}

const ENV_TYPE_ALIASES: Record<string, string> = {
  'MongoDB Native': 'MONGODB',
  KingbaseES: 'KINGBASE',
}

function envPrefix(dbType: string): string {
  const normalizedType = ENV_TYPE_ALIASES[dbType] || dbType.toUpperCase().replace(/[^A-Z0-9]+/g, '_')
  return `TEST_DB_${normalizedType}`
}

function envOr(environment: Environment, defaultValue: string, key: string): string {
  const value = environment[key]
  return value === undefined ? defaultValue : value
}

function envOrNumber(environment: Environment, defaultValue: number, key: string): number {
  const value = environment[key]
  if (value === undefined || value === '') return defaultValue
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : defaultValue
}

function envOrBoolean(environment: Environment, defaultValue: boolean | undefined, key: string): boolean | undefined {
  const value = environment[key]
  if (value === undefined || value === '') return defaultValue
  const normalized = value.trim().toLowerCase()
  if (['1', 'true', 'yes', 'y', 'on'].includes(normalized)) return true
  if (['0', 'false', 'no', 'n', 'off'].includes(normalized)) return false
  return defaultValue
}

function mysqlUrl(host: string, port: number, databaseName: string): string {
  return `jdbc:mysql://${host}:${port}/${databaseName}?useSSL=false&serverTimezone=UTC&allowPublicKeyRetrieval=true`
}

function oracleUrl(host: string, port: number, databaseName: string): string {
  return `jdbc:oracle:thin:@//${host}:${port}/${databaseName}`
}

function sqliteUrl(databaseName: string): string {
  return `jdbc:sqlite:${databaseName.replace(/\\/g, '/')}`
}

function resolveDefaultSqliteDatabase(privateRoot?: string): string {
  if (privateRoot) {
    return path.join(privateRoot, 'data', 'e2e-sqlite-test.db')
  }
  return path.join(os.tmpdir(), 'magic-db-ai', 'e2e-sqlite-test.db')
}

function isPlaceholder(value: string): boolean {
  const normalized = value.trim().toLowerCase()
  return (
    normalized === 'replace-me' ||
    normalized === 'change-me' ||
    normalized === 'changeme' ||
    normalized.endsWith('.invalid') ||
    (normalized.startsWith('<') && normalized.endsWith('>'))
  )
}

function hasExplicitValue(environment: Environment, key: string, allowEmpty: boolean): boolean {
  const value = environment[key]
  if (value === undefined) return false
  if (isPlaceholder(value)) return false
  return allowEmpty || value.trim() !== ''
}

/** 将安全默认值与 TEST_DB_* 环境变量合成为最终 DatabaseConfig。 */
export function buildDbConfig(defaults: DatabaseConfig, environment: Environment = process.env): DatabaseConfig {
  const prefix = envPrefix(defaults.dbType)
  const hostKey = `${prefix}_HOST`
  const portKey = `${prefix}_PORT`
  const databaseKey = `${prefix}_DATABASE`
  const userKey = `${prefix}_USER`
  const passwordKey = `${prefix}_PASSWORD`
  const isSqlite = defaults.dbType === 'SQLite'
  const host = envOr(environment, defaults.host, hostKey)
  const port = envOrNumber(environment, defaults.port, portKey)
  const configuredDatabaseName = envOr(environment, defaults.databaseName, databaseKey)
  const databaseName = isSqlite && (!configuredDatabaseName.trim() || isPlaceholder(configuredDatabaseName))
    ? defaults.databaseName
    : configuredDatabaseName
  const username = envOr(environment, defaults.username, userKey)
  const password = envOr(environment, defaults.password, passwordKey)
  const isComplete =
    isSqlite ||
    (hasExplicitValue(environment, hostKey, false) &&
      hasExplicitValue(environment, databaseKey, false) &&
      hasExplicitValue(environment, userKey, true) &&
      hasExplicitValue(environment, passwordKey, true) &&
      Number.isFinite(port) &&
      port > 0)

  const requestedSkip = envOrBoolean(environment, defaults.skip, `${prefix}_SKIP`)
  const skip = isSqlite ? requestedSkip : !isComplete || requestedSkip === true
  const configuredSkipReason = envOr(environment, defaults.skipReason || '', `${prefix}_SKIP_REASON`) || undefined
  const skipReason = !isComplete
    ? `未提供完整的 ${prefix}_HOST、_DATABASE、_USER、_PASSWORD 配置`
    : skip
      ? configuredSkipReason || `${prefix}_SKIP 已启用`
      : undefined

  let url = defaults.url
  const urlEnv = environment[`${prefix}_URL`]
  if (urlEnv !== undefined) {
    url = urlEnv
  } else if (isSqlite) {
    url = sqliteUrl(databaseName)
  } else if (defaults.dbType === 'MySQL' && isComplete) {
    url = mysqlUrl(host, port, databaseName)
  } else if (defaults.dbType === 'Oracle' && isComplete) {
    url = oracleUrl(host, port, databaseName)
  }

  return { ...defaults, host, port, databaseName, username, password, url, skip, skipReason }
}

function remoteDatabase(
  config: Omit<DatabaseConfig, 'host' | 'username' | 'password'>,
): DatabaseConfig {
  return {
    ...config,
    host: '',
    username: '',
    password: '',
  }
}

const DEFAULT_SQLITE_DATABASE = resolveDefaultSqliteDatabase(ACTIVE_PRIVATE_ROOT)

const CONFIRMED_DATABASE_DEFAULTS: DatabaseConfig[] = [
  remoteDatabase({ name: 'MySQL-Test', dbType: 'MySQL', port: 3306, databaseName: 'test' }),
  remoteDatabase({ name: 'PostgreSQL-Test', dbType: 'PostgreSQL', port: 5432, databaseName: 'postgres' }),
  remoteDatabase({ name: 'MariaDB-Test', dbType: 'MariaDB', port: 3306, databaseName: 'mysql' }),
  remoteDatabase({ name: 'ClickHouse-Test', dbType: 'ClickHouse', port: 8123, databaseName: 'default' }),
  remoteDatabase({ name: 'SQLServer-Test', dbType: 'SQLServer', port: 1433, databaseName: 'master' }),
  remoteDatabase({ name: 'SQLServer-Test-Clean', dbType: 'SQLServer', port: 1433, databaseName: 'E2E_TEST' }),
  remoteDatabase({
    name: 'Oracle-Test',
    dbType: 'Oracle',
    port: 1521,
    databaseName: 'XE',
    properties: '{"serviceName":"XE"}',
  }),
  remoteDatabase({
    name: 'Oracle-Test-Clean',
    dbType: 'Oracle',
    port: 1521,
    databaseName: 'XE',
    properties: '{"serviceName":"XE"}',
  }),
  remoteDatabase({
    name: 'TiDB-Test',
    dbType: 'TiDB',
    port: 4000,
    databaseName: 'test',
    skip: true,
    skipReason: '该数据库默认关闭，完成连通性确认后设置 TEST_DB_TIDB_SKIP=false',
  }),
  remoteDatabase({
    name: 'OpenGauss-Test',
    dbType: 'openGauss',
    port: 5432,
    databaseName: 'postgres',
    skip: true,
    skipReason: '该数据库默认关闭，完成连通性确认后设置 TEST_DB_OPENGAUSS_SKIP=false',
  }),
  {
    name: 'SQLite-Test',
    dbType: 'SQLite',
    host: '',
    port: 0,
    databaseName: DEFAULT_SQLITE_DATABASE,
    username: '',
    password: '',
    driverClass: 'org.sqlite.JDBC',
    url: sqliteUrl(DEFAULT_SQLITE_DATABASE),
  },
]

export const CONFIRMED_DATABASES: DatabaseConfig[] = CONFIRMED_DATABASE_DEFAULTS.map((config) => buildDbConfig(config))

const NOSQL_DATABASE_DEFAULTS: DatabaseConfig[] = [
  remoteDatabase({
    name: 'Redis-Test',
    dbType: 'Redis',
    port: 6379,
    databaseName: '0',
    properties: '{"allowWrite":true}',
  }),
  remoteDatabase({
    name: 'MongoDB-Test',
    dbType: 'MongoDB Native',
    port: 27017,
    databaseName: 'admin',
    properties: '{"authDatabase":"admin","allowWrite":true}',
  }),
]

export const NOSQL_DATABASES: DatabaseConfig[] = NOSQL_DATABASE_DEFAULTS.map((config) => buildDbConfig(config))

const DOCKER_DATABASE_DEFAULTS: DatabaseConfig[] = [
  remoteDatabase({
    name: 'DM8-Test',
    dbType: 'DM',
    port: 5236,
    databaseName: 'DAMENG',
    skip: true,
    skipReason: '该数据库默认关闭，完成连通性确认后设置 TEST_DB_DM_SKIP=false',
  }),
  remoteDatabase({
    name: 'KingbaseES-Test',
    dbType: 'KingbaseES',
    port: 54321,
    databaseName: 'TEST',
    skip: true,
    skipReason: '该数据库默认关闭，完成连通性确认后设置 TEST_DB_KINGBASE_SKIP=false',
  }),
  remoteDatabase({
    name: 'GBase8s-Test',
    dbType: 'GBase8s',
    port: 9088,
    databaseName: 'testdb',
    skip: true,
    skipReason: '该数据库默认关闭，完成驱动和连通性确认后设置 TEST_DB_GBASE8S_SKIP=false',
  }),
  remoteDatabase({
    name: 'Oscar-Test',
    dbType: 'Oscar',
    port: 2003,
    databaseName: 'OSRDB',
    skip: true,
    skipReason: '该数据库默认关闭，完成连通性确认后设置 TEST_DB_OSCAR_SKIP=false',
  }),
  remoteDatabase({
    name: 'HighGo-Test',
    dbType: 'HighGo',
    port: 5866,
    databaseName: 'highgo',
    skip: true,
    skipReason: '该数据库默认关闭，完成连通性确认后设置 TEST_DB_HIGHGO_SKIP=false',
  }),
]

export const DOCKER_DATABASES: DatabaseConfig[] = DOCKER_DATABASE_DEFAULTS.map((config) => buildDbConfig(config))

export const ALL_DATABASES: DatabaseConfig[] = [...CONFIRMED_DATABASES, ...NOSQL_DATABASES, ...DOCKER_DATABASES]

/** 获取可用的数据库（未标记 skip） */
export function getActiveDatabases(): DatabaseConfig[] {
  return ALL_DATABASES.filter((db) => !db.skip)
}

/**
 * 按 dbType 去重：同一引擎存在多个实例配置（如 SQLServer-Test 与 SQLServer-Test-Clean）
 * 且凭据同时配齐时会全部激活，spec 里 `for (const db of activeDbs.slice(0, N))` 生成的
 * 用例标题 `[${db.dbType}] ...` 会重名，Playwright 直接拒绝加载整个套件。
 */
export function uniqueByDbType(dbs: DatabaseConfig[]): DatabaseConfig[] {
  const seen = new Set<string>()
  return dbs.filter((db) => {
    const key = db.dbType.toUpperCase()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** 获取关系型数据库（排除 NoSQL） */
export function getRelationalDatabases(): DatabaseConfig[] {
  return getActiveDatabases().filter((db) => db.dbType !== 'Redis' && db.dbType !== 'MongoDB' && db.dbType !== 'MongoDB Native')
}

/** 获取 NoSQL 数据库 */
export function getNoSqlDatabases(): DatabaseConfig[] {
  return getActiveDatabases().filter((db) => db.dbType === 'Redis' || db.dbType === 'MongoDB' || db.dbType === 'MongoDB Native')
}

/** 获取有用户名/密码配置的数据库 */
export function getDatabasesWithAuth(): DatabaseConfig[] {
  return getActiveDatabases().filter((db) => db.username && db.password)
}

/** 获取指定类型的数据库配置 */
export function getDatabaseByType(dbType: string): DatabaseConfig | undefined {
  return getActiveDatabases().find((db) => db.dbType === dbType)
}

/** 获取指定类型的所有数据库配置 */
export function getDatabasesByType(dbType: string): DatabaseConfig[] {
  return getActiveDatabases().filter((db) => db.dbType === dbType)
}
