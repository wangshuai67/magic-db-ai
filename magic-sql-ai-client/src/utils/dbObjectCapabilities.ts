export type DbObjectFolderKind =
  | 'tables'
  | 'views'
  | 'functions'
  | 'procedures'
  | 'packages'
  | 'triggers'
  | 'queries'

export type DbObjectKind =
  | 'table'
  | 'view'
  | 'function'
  | 'procedure'
  | 'package'
  | 'package_body'
  | 'trigger'
  | 'query'

export type DbObjectAction =
  | 'create'
  | 'openData'
  | 'openSql'
  | 'generateSelect'
  | 'generateInsert'
  | 'generateUpdate'
  | 'viewDdl'
  | 'rename'
  | 'drop'
  | 'invoke'
  | 'toggle'

type ActionMap = Record<DbObjectKind, Partial<Record<DbObjectAction, boolean>>>

export interface DbObjectCapabilities {
  folders: Record<DbObjectFolderKind, boolean>
  actions: ActionMap
}

const SQL_FOLDERS: Record<DbObjectFolderKind, boolean> = {
  tables: true,
  views: true,
  functions: false,
  procedures: false,
  packages: false,
  triggers: false,
  queries: true,
}

const EMPTY_FOLDERS: Record<DbObjectFolderKind, boolean> = {
  tables: false,
  views: false,
  functions: false,
  procedures: false,
  packages: false,
  triggers: false,
  queries: false,
}

const BASE_ACTIONS: ActionMap = {
  table: {
    create: true,
    openData: true,
    openSql: true,
    generateSelect: true,
    generateInsert: true,
    generateUpdate: true,
    viewDdl: true,
    rename: true,
    drop: true,
  },
  view: {
    create: true,
    openData: true,
    openSql: true,
    generateSelect: true,
    viewDdl: true,
    rename: true,
    drop: true,
  },
  function: {
    create: true,
    viewDdl: true,
    invoke: true,
    drop: true,
  },
  procedure: {
    create: true,
    viewDdl: true,
    invoke: true,
    drop: true,
  },
  // 包规范 / 包体：P0 只开放查看 DDL，成员枚举与调用留到 P1-D
  package: {
    viewDdl: true,
  },
  package_body: {
    viewDdl: true,
  },
  trigger: {
    create: true,
    viewDdl: true,
    drop: true,
    toggle: false,
  },
  query: {
    create: true,
    openSql: true,
    rename: true,
    drop: true,
  },
}

const NO_SQL_ACTIONS: ActionMap = {
  table: {},
  view: {},
  function: {},
  procedure: {},
  package: {},
  package_body: {},
  trigger: {},
  query: {},
}

const MYSQL_ROUTINE_TYPES = new Set([
  'MYSQL', 'MARIADB', 'TIDB', 'OCEANBASE', 'GOLDENDB', 'TDSQL', 'POLARDB', 'GREATSQL',
  'SINGLESTORE',
  // Percona Server for MySQL 与 MySQL 完全同构，52/53/54 真实闭环 spec 在常驻实例验证；
  // 显示名与规范码两种归一形态都要命中。
  'PERCONA', 'PERCONASERVERFORMYSQL',
])
const MYSQL_VIEW_ONLY_TYPES = new Set(['STARROCKS'])
const PG_ROUTINE_TYPES = new Set([
  'POSTGRESQL', 'GREENPLUM', 'CLOUDBERRY', 'APACHECLOUDBERRY',
  'OPENGAUSS', 'GAUSSDB', 'KINGBASE', 'KINGBASEES',
  'YUGABYTEDB', 'ALLOYDB',
])
const PG_VIEW_ONLY_TYPES = new Set(['COCKROACHDB', 'REDSHIFT', 'SUNDB'])
const ORACLE_ROUTINE_TYPES = new Set(['ORACLE', 'DM', 'OCEANBASEORACLE'])
// Sybase ASE exposes the same sysobjects-backed routine surface as SQL Server.
const SQLSERVER_TYPES = new Set(['SQLSERVER', 'SYBASE'])
const P1_CONSERVATIVE_TYPES = new Set([
  'DORIS', 'SELECTDB', 'KWDB', 'QUESTDB', 'TRINO', 'SPARK', 'APACHESPARK',
  'SNOWFLAKE', 'SAPHANA', 'FIREBIRD',
  'VERTICA', 'TERADATA', 'EXASOL', 'HIGHGO', 'VASTBASE',
  // Protocol-compatible aliases with no live handshake yet — same conservative contract.
  'TIMESCALEDB', 'EDB', 'NEON', 'SUPABASE', 'RISINGWAVE', 'MATERIALIZE', 'CRATEDB',
  'AURORAPOSTGRESQL', 'MATRIXONE', 'GREPTIMEDB', 'AURORAMYSQL',
  'AZURESQL', 'AZURESYNAPSE', 'BABELFISH', 'ORACLEAUTONOMOUS',
  'SCYLLADB', 'KYUUBI', 'STARBURST', 'BYCONITY',
])
const P1_TABLE_ONLY_TYPES = new Set(['IOTDB', 'APACHEIOTDB', 'MANTICORE', 'MANTICORESEARCH', 'ORIENTDB'])
const VIEW_ONLY_TYPES = new Set([
  'SQLITE',
  'DUCKDB',
  'H2',
  'DB2',
  'INFORMIX',
  'GBASE8A',
  'GBASE8S',
  'HIVE',
  'CLICKHOUSE',
  'PRESTO',
  'APACHEKYLIN',
  'BIGQUERY',
  'ELASTICSEARCH',
  'TDENGINE',
  'XUGUDB',
])
const NO_SQL_TYPES = new Set([
  'MONGODB', 'MONGODBNATIVE', 'REDIS', 'KAFKA', 'NEO4J', 'ARANGODB',
  // 消息队列 / 协调服务 / 向量库没有表 / 视图对象，语义与 KAFKA 一致，全部置空。
  'RABBITMQ', 'ROCKETMQ', 'PULSAR', 'ZOOKEEPER',
  'QDRANT', 'MILVUS', 'WEAVIATE', 'CHROMA',
])

const READ_ONLY_SQL_ACTIONS: ActionMap = {
  table: { openData: true, openSql: true, generateSelect: true },
  view: { openData: true, openSql: true, generateSelect: true },
  function: {},
  procedure: {},
  package: {},
  package_body: {},
  trigger: {},
  query: { create: true, openSql: true, rename: true, drop: true },
}

export function normalizeDbTypeName(dbType?: string): string {
  return String(dbType || '').trim().toUpperCase().replace(/[\s_-]+/g, '')
}

// MySQL 系分区元数据按 information_schema 查询，Percona 与 MySQL 完全同构；
// MariaDB/TiDB 分区语义未实测，不在默认集合内。
const MYSQL_PARTITION_CAPABLE_TYPES = new Set(['MYSQL', 'PERCONA', 'PERCONASERVERFORMYSQL'])

export function supportsMySqlPartitions(dbType?: string): boolean {
  return MYSQL_PARTITION_CAPABLE_TYPES.has(normalizeDbTypeName(dbType))
}

function cloneActions(actions: ActionMap): ActionMap {
  return {
    table: { ...actions.table },
    view: { ...actions.view },
    function: { ...actions.function },
    procedure: { ...actions.procedure },
    package: { ...actions.package },
    package_body: { ...actions.package_body },
    trigger: { ...actions.trigger },
    query: { ...actions.query },
  }
}

function buildCapabilities(folders: Partial<Record<DbObjectFolderKind, boolean>>, actions = BASE_ACTIONS): DbObjectCapabilities {
  const mergedFolders = { ...SQL_FOLDERS, ...folders }
  const mergedActions = cloneActions(actions)

  if (!mergedFolders.tables) mergedActions.table = {}
  if (!mergedFolders.views) mergedActions.view = {}
  if (!mergedFolders.functions) mergedActions.function = {}
  if (!mergedFolders.procedures) mergedActions.procedure = {}
  if (!mergedFolders.packages) {
    mergedActions.package = {}
    mergedActions.package_body = {}
  }
  if (!mergedFolders.triggers) mergedActions.trigger = {}
  if (!mergedFolders.queries) mergedActions.query = {}

  return { folders: mergedFolders, actions: mergedActions }
}

function withoutObjectDdl(capabilities: DbObjectCapabilities): DbObjectCapabilities {
  return {
    folders: capabilities.folders,
    actions: {
      ...capabilities.actions,
      view: { ...capabilities.actions.view, viewDdl: false },
      function: { ...capabilities.actions.function, viewDdl: false },
      procedure: { ...capabilities.actions.procedure, viewDdl: false },
      package: { ...capabilities.actions.package, viewDdl: false },
      package_body: { ...capabilities.actions.package_body, viewDdl: false },
      trigger: { ...capabilities.actions.trigger, viewDdl: false },
    },
  }
}

// 仅 Oracle 系开放触发器"启用/禁用"：ALTER TRIGGER name ENABLE|DISABLE 只需触发器名。
// SQL Server / PostgreSQL 的对应语法必须带所属表名，而当前元数据只返回触发器名
// （无 trigger→table 映射与状态），无法可靠生成；MySQL 系则根本不支持触发器启停。
function withTriggerToggle(capabilities: DbObjectCapabilities): DbObjectCapabilities {
  return {
    folders: capabilities.folders,
    actions: {
      ...capabilities.actions,
      trigger: { ...capabilities.actions.trigger, toggle: true },
    },
  }
}

export function getDbObjectCapabilities(dbType?: string): DbObjectCapabilities {
  const type = normalizeDbTypeName(dbType)

  if (NO_SQL_TYPES.has(type)) {
    return { folders: { ...EMPTY_FOLDERS }, actions: cloneActions(NO_SQL_ACTIONS) }
  }

  if (MYSQL_ROUTINE_TYPES.has(type)) {
    return buildCapabilities({ functions: true, procedures: true, triggers: true })
  }

  if (PG_ROUTINE_TYPES.has(type)) {
    return buildCapabilities({ functions: true, procedures: true, triggers: true })
  }

  // 只有确认支持 PL/SQL Package 的 Oracle 系开启「程序包」目录，
  // 其他 SQL 数据库不得出现空目录。
  if (type === 'ORACLE') {
    return withTriggerToggle(buildCapabilities({
      functions: true, procedures: true, packages: true, triggers: true,
    }))
  }

  if (ORACLE_ROUTINE_TYPES.has(type)) {
    return withTriggerToggle(withoutObjectDdl(buildCapabilities({
      functions: true, procedures: true, packages: true, triggers: true,
    })))
  }

  if (SQLSERVER_TYPES.has(type)) {
    return withoutObjectDdl(buildCapabilities({ functions: true, procedures: true, triggers: true }))
  }

  // P1 与缺少专用 DDL adapter 的数据库只开放已验证读取入口；写入 / 例程能力后续逐项放开。
  if (P1_TABLE_ONLY_TYPES.has(type)) {
    return buildCapabilities({ views: false }, READ_ONLY_SQL_ACTIONS)
  }

  if (P1_CONSERVATIVE_TYPES.has(type)) {
    return buildCapabilities({}, READ_ONLY_SQL_ACTIONS)
  }

  if (MYSQL_VIEW_ONLY_TYPES.has(type) || PG_VIEW_ONLY_TYPES.has(type) || type === 'SQLITE' || type === 'DUCKDB') {
    return buildCapabilities({})
  }

  if (VIEW_ONLY_TYPES.has(type)) {
    return withoutObjectDdl(buildCapabilities({}))
  }

  return buildCapabilities({})
}

export function folderToObjectKind(folderKind?: DbObjectFolderKind): DbObjectKind | null {
  switch (folderKind) {
    case 'tables': return 'table'
    case 'views': return 'view'
    case 'functions': return 'function'
    case 'procedures': return 'procedure'
    // 「程序包」目录下是 Package 分组节点，规范/包体是其子节点，
    // 目录本身不直接对应单一对象类型
    case 'packages': return 'package'
    case 'triggers': return 'trigger'
    case 'queries': return 'query'
    default: return null
  }
}

export function isDbObjectFolderSupported(dbType: string | undefined, folderKind: DbObjectFolderKind): boolean {
  return getDbObjectCapabilities(dbType).folders[folderKind]
}

export function isDbObjectActionSupported(
  dbType: string | undefined,
  objectKind: DbObjectKind,
  action: DbObjectAction,
): boolean {
  return !!getDbObjectCapabilities(dbType).actions[objectKind]?.[action]
}
