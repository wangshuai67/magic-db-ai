/**
 * JDBC / 原生连接 URL 解析
 *
 * 覆盖 ConnectionsView 的 buildJdbcUrl() 能生成的全部数据库类型，
 * 保证「导出 URL → 重新导入」是可往返的（round-trip）。
 *
 * 同时接受少量非 jdbc: 前缀的原生 URL（mongodb://、redis://、kafka://），
 * 因为 buildJdbcUrl 对 MongoDB Native / Redis / Kafka 就是生成这些格式。
 */

export interface ParsedJdbc {
  dbType: string
  host?: string
  port?: number
  databaseName?: string
  filePath?: string
  extraParams?: string
  username?: string
  password?: string
  serviceName?: string
  sid?: string
  schema?: string
  authDatabase?: string
  /** Oracle 驱动类型：thin / oci */
  oracleDriver?: string
  /** SQL Server 命名实例 */
  instanceName?: string
  /** H2 运行模式 */
  h2Mode?: 'server' | 'file' | 'memory'
  /** ClickHouse 协议 */
  clickhouseProtocol?: string
  /** Redis 部署模式 */
  redisMode?: 'standalone' | 'sentinel' | 'cluster'
  redisDatabase?: number
  redisSentinelMaster?: string
  redisSentinelNodes?: string
  redisClusterNodes?: string
  /** Kafka bootstrap servers */
  kafkaBootstrapServers?: string
  /** BigQuery 默认 dataset */
  bigQueryDataset?: string
  /** BigQuery 认证模式 */
  bigQueryAuthMode?: 'adc' | 'service-account'
  /** BigQuery 服务账号私钥文件路径 */
  bigQueryServiceAccountKeyPath?: string
  /** JDBC 子协议无法唯一确定厂商时的候选类型 */
  ambiguousDbTypes?: string[]
  ssl?: boolean
}

/**
 * 子协议 → dbType。
 *
 * 注意：多个 dbType 可能共用同一个子协议（jdbc:mysql 既可能是 MySQL 也可能是
 * TiDB / Doris / StarRocks / OceanBase；jdbc:postgresql 同理覆盖 GaussDB /
 * openGauss / CockroachDB 等）。URL 本身无法区分，这里返回最常见的那个，
 * 由用户在表单里改。SUB_PROTOCOL_AMBIGUOUS 记录了这些歧义，供 UI 提示。
 */
const SUB_PROTOCOL_MAP: Record<string, string> = {
  mysql: 'MySQL',
  mariadb: 'MariaDB',
  postgresql: 'PostgreSQL',
  postgres: 'PostgreSQL',
  oracle: 'Oracle',
  sqlserver: 'SQL Server',
  microsoft: 'SQL Server',
  jtds: 'SQL Server',
  clickhouse: 'ClickHouse',
  ch: 'ClickHouse',
  sqlite: 'SQLite',
  duckdb: 'DuckDB',
  h2: 'H2',
  db2: 'DB2',
  hive2: 'Hive',
  hive: 'Hive',
  mongodb: 'MongoDB',
  neo4j: 'Neo4j',
  orient: 'OrientDB',
  presto: 'Presto',
  trino: 'Trino',
  redshift: 'Redshift',
  snowflake: 'Snowflake',
  iotdb: 'Apache IoTDB',
  kaiwudb: 'KWDB',
  'taos-rs': 'TDengine',
  taos: 'TDengine',
  es: 'Elasticsearch',
  elasticsearch: 'Elasticsearch',
  dm: 'DM',
  kingbase8: 'Kingbase',
  kingbase: 'Kingbase',
  gbase: 'GBase8a',
  'gbasedbt-sqli': 'GBase8s',
  xugu: 'xuguDB',
  informix: 'Informix',
  'informix-sqli': 'Informix',
  kylin: 'Apache Kylin',
  bigquery: 'BigQuery',
  redis: 'Redis',
  'redis-sentinel': 'Redis',
  'redis-cluster': 'Redis',
  kafka: 'Kafka',
  greenplum: 'Greenplum',
  cockroachdb: 'CockroachDB'
}

/** 同一子协议下可能的其它 dbType，仅用于 UI 提示，不影响解析结果 */
export const SUB_PROTOCOL_AMBIGUOUS: Record<string, string[]> = {
  mysql: ['MySQL', 'TiDB', 'OceanBase', 'Doris', 'StarRocks', 'SelectDB', 'GoldenDB', 'TDSQL', 'PolarDB', 'GreatSQL', 'Manticore Search', 'Percona Server for MySQL', 'MatrixOne', 'GreptimeDB', 'Amazon Aurora MySQL'],
  postgresql: ['PostgreSQL', 'GaussDB', 'openGauss', 'SUNDB', 'CockroachDB', 'Greenplum', 'Apache Cloudberry', 'QuestDB', 'TimescaleDB', 'EDB Postgres Advanced Server', 'Neon', 'Supabase', 'RisingWave', 'Materialize', 'CrateDB', 'Amazon Aurora PostgreSQL'],
  postgres: ['PostgreSQL', 'GaussDB', 'openGauss', 'SUNDB', 'CockroachDB', 'Greenplum', 'Apache Cloudberry', 'QuestDB', 'TimescaleDB', 'EDB Postgres Advanced Server', 'Neon', 'Supabase', 'RisingWave', 'Materialize', 'CrateDB', 'Amazon Aurora PostgreSQL'],
  sqlserver: ['SQL Server', 'Azure SQL Database', 'Azure Synapse Analytics', 'Babelfish for Aurora PostgreSQL'],
  microsoft: ['SQL Server', 'Azure SQL Database', 'Azure Synapse Analytics', 'Babelfish for Aurora PostgreSQL'],
  jtds: ['SQL Server', 'Azure SQL Database', 'Azure Synapse Analytics', 'Babelfish for Aurora PostgreSQL'],
  oracle: ['Oracle', 'OceanBase Oracle', 'Oracle Autonomous Database'],
  kingbase8: ['Kingbase', 'KingbaseES'],
  hive2: ['Hive', 'Apache Spark', 'Apache Kyuubi'],
  trino: ['Trino', 'Starburst Enterprise'],
  clickhouse: ['ClickHouse', 'ByConity'],
  mongodb: ['MongoDB', 'MongoDB Native']
}

/** 文件型数据库，解析结果落在 filePath 而不是 host/port */
const FILE_SUB_PROTOCOLS = new Set(['sqlite', 'duckdb'])

/** 允许的非 jdbc: 前缀原生 scheme */
const NATIVE_SCHEMES = new Set(['mongodb', 'redis', 'redis-sentinel', 'redis-cluster', 'kafka'])

/**
 * 拆出 host / port，兼容 IPv6 字面量（[::1]:5432）。
 * 返回剩余未消费的字符串。
 */
function splitHostPort(input: string): { host?: string; port?: number; rest: string } {
  // IPv6：[addr]:port
  const v6 = input.match(/^(\[[0-9a-fA-F:.]+\])(?::(\d+))?(.*)$/)
  if (v6) {
    return {
      host: v6[1],
      port: v6[2] ? Number(v6[2]) : undefined,
      rest: v6[3] || ''
    }
  }
  const v4 = input.match(/^([^:/?#;\\]+)(?::(\d+))?(.*)$/)
  if (v4) {
    return {
      host: v4[1],
      port: v4[2] ? Number(v4[2]) : undefined,
      rest: v4[3] || ''
    }
  }
  return { rest: input }
}

/** 解析 ?a=b&c=d 形式的查询串，识别通用键，其余原样放回 extraParams */
function applyQueryParams(result: ParsedJdbc, query: string): void {
  if (!query) return
  const extra: string[] = []
  // 手工切分而不是 URLSearchParams：后者会把 + 解码成空格，破坏密码等原文
  for (const pair of query.split('&')) {
    if (!pair) continue
    const idx = pair.indexOf('=')
    const k = idx >= 0 ? pair.slice(0, idx) : pair
    const v = idx >= 0 ? pair.slice(idx + 1) : ''
    const lk = k.toLowerCase()
    if (lk === 'user' || lk === 'username') result.username = v
    else if (lk === 'password') result.password = v
    else if (lk === 'authsource') result.authDatabase = v
    else if (lk === 'currentschema' || lk === 'schema') result.schema = v
    else if (lk === 'ssl' || lk === 'usessl') result.ssl = v.toLowerCase() === 'true'
    else if (lk === 'protocol') result.clickhouseProtocol = v
    else if (lk === 'db' && result.dbType === 'Redis') result.redisDatabase = Number(v) || 0
    else extra.push(`${k}=${v}`)
  }
  if (extra.length) result.extraParams = extra.join('&')
}

/** 解析 ;a=b;c=d 形式（SQL Server / BigQuery / HiveServer2 session） */
function applySemicolonParams(result: ParsedJdbc, props: string[]): void {
  const extra: string[] = []
  for (const p of props) {
    if (!p) continue
    const idx = p.indexOf('=')
    if (idx < 0) {
      extra.push(p)
      continue
    }
    const k = p.slice(0, idx)
    const v = p.slice(idx + 1)
    const lk = k.toLowerCase()
    if (lk === 'databasename' || lk === 'database') result.databaseName = v
    else if (lk === 'user' || lk === 'username') result.username = v
    else if (lk === 'password') result.password = v
    else if (lk === 'encrypt' || lk === 'ssl' || lk === 'usessl') result.ssl = v.toLowerCase() === 'true'
    else if (lk === 'projectid') result.databaseName = v
    else if (lk === 'defaultdataset') result.bigQueryDataset = v
    else if (result.dbType === 'BigQuery' && lk === 'oauthtype' && v === '3') result.bigQueryAuthMode = 'adc'
    else if (result.dbType === 'BigQuery' && lk === 'oauthtype' && v === '0') result.bigQueryAuthMode = 'service-account'
    else if (result.dbType === 'BigQuery' && lk === 'oauthpvtkeypath') result.bigQueryServiceAccountKeyPath = v
    else if (lk === 'informixserver') result.extraParams = p
    else extra.push(p)
  }
  if (extra.length) {
    result.extraParams = result.extraParams
      ? `${result.extraParams};${extra.join(';')}`
      : extra.join(';')
  }
}

function parseOracle(body: string, driver: string): ParsedJdbc {
  const result: ParsedJdbc = { dbType: 'Oracle' }
  if (driver === 'thin' || driver === 'oci') result.oracleDriver = driver

  // @//host:port/service
  const service = body.match(/^@\/\/(.+?)\/([^?#]+)$/)
  if (service) {
    const hp = splitHostPort(service[1])
    result.host = hp.host
    result.port = hp.port
    result.serviceName = service[2]
    return result
  }
  // @host:port:sid   （IPv6 会与 sid 分隔符冲突，故先试括号形式）
  const v6Sid = body.match(/^@(\[[0-9a-fA-F:.]+\]):(\d+):([^?#]+)$/)
  if (v6Sid) {
    result.host = v6Sid[1]
    result.port = Number(v6Sid[2])
    result.sid = v6Sid[3]
    return result
  }
  const sid = body.match(/^@([^:/?#[\]]+):(\d+):([^?#]+)$/)
  if (sid) {
    result.host = sid[1]
    result.port = Number(sid[2])
    result.sid = sid[3]
    return result
  }
  // @host:port
  const hostOnly = body.match(/^@(.+)$/)
  if (hostOnly) {
    const hp = splitHostPort(hostOnly[1])
    result.host = hp.host
    result.port = hp.port
  }
  return result
}

function parseH2(body: string): ParsedJdbc {
  const result: ParsedJdbc = { dbType: 'H2' }
  if (body.startsWith('tcp://') || body.startsWith('ssl://')) {
    result.h2Mode = 'server'
    result.ssl = body.startsWith('ssl://')
    const hp = splitHostPort(body.replace(/^(tcp|ssl):\/\//, ''))
    result.host = hp.host
    result.port = hp.port
    const dbPart = hp.rest.replace(/^\//, '')
    const qIdx = dbPart.indexOf('?')
    result.databaseName = qIdx >= 0 ? dbPart.slice(0, qIdx) : dbPart
    if (qIdx >= 0) applyQueryParams(result, dbPart.slice(qIdx + 1))
    return result
  }
  if (body.startsWith('mem:')) {
    result.h2Mode = 'memory'
    // jdbc:h2:mem:test;DB_CLOSE_DELAY=-1 —— 分号后是 H2 参数
    const [name, ...props] = body.slice(4).split(';')
    result.databaseName = name
    if (props.length) result.extraParams = props.join(';')
    return result
  }
  result.h2Mode = 'file'
  const [path, ...props] = body.replace(/^file:/, '').split(';')
  result.filePath = path.trim()
  if (props.length) result.extraParams = props.join(';')
  return result
}

function parseSqlServer(body: string): ParsedJdbc {
  const result: ParsedJdbc = { dbType: 'SQL Server' }
  const stripped = body.replace(/^\/\//, '')
  const segments = stripped.split(';')
  const hostPart = segments[0] || ''
  // 命名实例：host\INSTANCE:port  或  host\INSTANCE
  const instance = hostPart.match(/^([^\\]+)\\+([^:]+)(?::(\d+))?$/)
  if (instance) {
    result.host = instance[1]
    result.instanceName = instance[2]
    if (instance[3]) result.port = Number(instance[3])
  } else {
    const hp = splitHostPort(hostPart)
    result.host = hp.host
    result.port = hp.port
  }
  applySemicolonParams(result, segments.slice(1))
  return result
}

function parseInformixLike(body: string, dbType: string): ParsedJdbc {
  const result: ParsedJdbc = { dbType }
  const stripped = body.replace(/^\/\//, '')
  const hp = splitHostPort(stripped)
  result.host = hp.host
  result.port = hp.port
  // /db:INFORMIXSERVER=xxx
  const tail = hp.rest.replace(/^\//, '')
  if (tail) {
    const [db, ...props] = tail.split(':')
    if (db) result.databaseName = db
    if (props.length) result.extraParams = props.join(':')
  }
  return result
}

function parseRedis(body: string, scheme: string): ParsedJdbc {
  const result: ParsedJdbc = { dbType: 'Redis' }
  const stripped = body.replace(/^\/\//, '')
  const [main, query] = splitQuery(stripped)

  if (scheme === 'redis-cluster') {
    result.redisMode = 'cluster'
    result.redisClusterNodes = main
    const first = main.split(',')[0] || ''
    const hp = splitHostPort(first)
    result.host = hp.host
    result.port = hp.port
  } else if (scheme === 'redis-sentinel') {
    result.redisMode = 'sentinel'
    // master@node1:port,node2:port
    const at = main.indexOf('@')
    if (at >= 0) {
      result.redisSentinelMaster = main.slice(0, at)
      result.redisSentinelNodes = main.slice(at + 1)
    } else {
      result.redisSentinelNodes = main
    }
    const first = (result.redisSentinelNodes || '').split(',')[0] || ''
    const hp = splitHostPort(first)
    result.host = hp.host
    result.port = hp.port
  } else {
    result.redisMode = 'standalone'
    const hp = splitHostPort(main)
    result.host = hp.host
    result.port = hp.port
    const dbPart = hp.rest.replace(/^\//, '')
    if (dbPart) result.redisDatabase = Number(dbPart) || 0
  }
  applyQueryParams(result, query)
  return result
}

function splitQuery(input: string): [string, string] {
  const idx = input.indexOf('?')
  if (idx < 0) return [input, '']
  return [input.slice(0, idx), input.slice(idx + 1)]
}

function attachAmbiguity(result: ParsedJdbc, scheme: string): ParsedJdbc {
  const candidates = SUB_PROTOCOL_AMBIGUOUS[scheme]
  if (candidates?.length) result.ambiguousDbTypes = [...candidates]
  return result
}

/**
 * 解析 JDBC 或原生连接 URL。无法识别返回 null；
 * 能识别 scheme 但抽不出 host 时，返回带 dbType 的部分结果。
 */
export function parseJdbcUrl(raw: string): ParsedJdbc | null {
  const url = String(raw || '').trim()
  if (!url) return null

  const lower = url.toLowerCase()
  let scheme = ''
  let variant = ''
  let body = ''

  if (lower.startsWith('jdbc:')) {
    const rest = url.slice(5)
    // 只切第一个冒号：后面的内容一律交给各子协议自己解析。
    // 不能用非贪婪正则去"顺手"抓一个 variant —— 那会把 jdbc:h2:tcp:// 的 tcp、
    // jdbc:h2:mem: 的 mem、jdbc:duckdb:C:/... 的盘符 C 误当成 variant。
    const colon = rest.indexOf(':')
    if (colon <= 0) return null
    const rawScheme = rest.slice(0, colon)
    body = rest.slice(colon + 1)
    // mongodb+srv 形式的 variant 在 scheme 内部
    const plus = rawScheme.indexOf('+')
    if (plus > 0) {
      scheme = rawScheme.slice(0, plus).toLowerCase()
      variant = rawScheme.slice(plus + 1).toLowerCase()
    } else {
      scheme = rawScheme.toLowerCase()
    }
    // Oracle 的驱动类型确实是独立的一段：jdbc:oracle:thin:@...
    if (scheme === 'oracle') {
      const drv = body.match(/^(thin|oci|oci8|kprb):(.*)$/i)
      if (drv) {
        variant = drv[1].toLowerCase()
        body = drv[2]
      }
    }
    // jtds 的真实子协议在第二段：jdbc:jtds:sqlserver://...
    if (scheme === 'jtds') {
      const inner = body.match(/^([a-zA-Z0-9_-]+):(.*)$/)
      if (inner) body = inner[2]
    }
  } else {
    // 原生 scheme：mongodb:// redis:// kafka:// …
    const m = url.match(/^([a-zA-Z0-9_-]+)(?:\+([a-zA-Z0-9_]+))?:\/\/(.*)$/)
    if (!m) return null
    scheme = m[1].toLowerCase()
    variant = (m[2] || '').toLowerCase()
    body = `//${m[3]}`
    if (!NATIVE_SCHEMES.has(scheme)) return null
  }

  const dbType = SUB_PROTOCOL_MAP[scheme] || ''
  if (!dbType) return null

  // 文件型
  if (FILE_SUB_PROTOCOLS.has(scheme)) {
    return { dbType, filePath: body.trim() }
  }
  if (scheme === 'h2') return parseH2(body)
  if (scheme === 'oracle') return attachAmbiguity(parseOracle(body, variant), scheme)
  if (scheme === 'sqlserver' || scheme === 'microsoft' || scheme === 'jtds') {
    return attachAmbiguity(parseSqlServer(body), scheme)
  }
  if (scheme === 'gbasedbt-sqli') return parseInformixLike(body, 'GBase8s')
  if (scheme === 'informix' || scheme === 'informix-sqli') {
    return parseInformixLike(body, 'Informix')
  }
  if (scheme === 'redis' || scheme === 'redis-sentinel' || scheme === 'redis-cluster') {
    return parseRedis(body, scheme)
  }
  if (scheme === 'kafka') {
    const servers = body.replace(/^\/\//, '')
    const [main] = splitQuery(servers)
    const hp = splitHostPort(main.split(',')[0] || '')
    return {
      dbType: 'Kafka',
      kafkaBootstrapServers: main,
      host: hp.host,
      port: hp.port
    }
  }
  if (scheme === 'bigquery') {
    const result: ParsedJdbc = { dbType: 'BigQuery' }
    const segments = body.split(';')
    applySemicolonParams(result, segments.slice(1))
    return result
  }

  // MongoDB 原生带认证信息：mongodb://user:pass@host:port/db
  // 通用 URL：<scheme>://host:port/dbName?params
  const result: ParsedJdbc = { dbType }
  // OrientDB JDBC 使用 `jdbc:orient:remote:host:port/database`，不是常见的 `://` 形式。
  let stripped = scheme === 'orient'
    ? body.replace(/^remote:/i, '')
    : body.replace(/^\/\//, '')

  // userinfo@host
  const atIdx = stripped.lastIndexOf('@')
  if (atIdx > 0 && !stripped.slice(0, atIdx).includes('/')) {
    const userinfo = stripped.slice(0, atIdx)
    stripped = stripped.slice(atIdx + 1)
    const colon = userinfo.indexOf(':')
    if (colon >= 0) {
      result.username = decodeURIComponent(userinfo.slice(0, colon))
      result.password = decodeURIComponent(userinfo.slice(colon + 1))
    } else {
      result.username = decodeURIComponent(userinfo)
    }
  }

  const [main, query] = splitQuery(stripped)
  const hp = splitHostPort(main)
  if (hp.host) result.host = hp.host
  if (hp.port !== undefined) result.port = hp.port

  const pathPart = hp.rest.replace(/^\//, '')
  if (pathPart) {
    const [databasePath, ...sessionProps] = pathPart.split(';')
    // Presto/Trino: /catalog/schema
    if ((scheme === 'presto' || scheme === 'trino') && databasePath.includes('/')) {
      const [catalog, schema] = databasePath.split('/')
      result.databaseName = catalog
      if (schema) result.schema = schema
    } else {
      result.databaseName = databasePath
    }
    if (sessionProps.length) applySemicolonParams(result, sessionProps)
  }
  applyQueryParams(result, query)

  if (scheme === 'mongodb') {
    if (variant === 'srv') {
      result.extraParams = (result.extraParams ? result.extraParams + '&' : '') + 'srv=true'
    }
    // 原生 mongodb:// 对应 dbType "MongoDB Native"
    if (!lower.startsWith('jdbc:')) result.dbType = 'MongoDB Native'
  }

  return attachAmbiguity(result, scheme)
}
