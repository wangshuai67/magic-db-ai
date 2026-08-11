export interface DatabaseCapabilities {
  supportsSchema: boolean
  supportsProcessList: boolean
  supportsKillProcess: boolean
  supportsTransactionalDdl: boolean
  supportsTableComment: boolean
  supportsColumnComment: boolean
  supportsAlterColumn: boolean
  supportsProcedureExport: boolean
  supportsTriggerExport: boolean
}

const DEFAULT_CAPABILITIES: DatabaseCapabilities = {
  supportsSchema: true,
  supportsProcessList: false,
  supportsKillProcess: false,
  supportsTransactionalDdl: false,
  supportsTableComment: true,
  supportsColumnComment: true,
  supportsAlterColumn: true,
  supportsProcedureExport: false,
  supportsTriggerExport: false,
}

const CAPABILITIES: Record<string, DatabaseCapabilities> = {
  SQLITE: {
    supportsSchema: false,
    supportsProcessList: false,
    supportsKillProcess: false,
    supportsTransactionalDdl: true,
    supportsTableComment: false,
    supportsColumnComment: false,
    supportsAlterColumn: false,
    supportsProcedureExport: false,
    supportsTriggerExport: true,
  },
  MYSQL: {
    supportsSchema: false,
    supportsProcessList: true,
    supportsKillProcess: true,
    supportsTransactionalDdl: false,
    supportsTableComment: true,
    supportsColumnComment: true,
    supportsAlterColumn: true,
    supportsProcedureExport: true,
    supportsTriggerExport: true,
  },
  MARIADB: {
    supportsSchema: false,
    supportsProcessList: true,
    supportsKillProcess: true,
    supportsTransactionalDdl: false,
    supportsTableComment: true,
    supportsColumnComment: true,
    supportsAlterColumn: true,
    supportsProcedureExport: true,
    supportsTriggerExport: true,
  },
  POSTGRESQL: {
    supportsSchema: true,
    supportsProcessList: true,
    supportsKillProcess: true,
    supportsTransactionalDdl: true,
    supportsTableComment: true,
    supportsColumnComment: true,
    supportsAlterColumn: true,
    supportsProcedureExport: true,
    supportsTriggerExport: true,
  },
  SQLSERVER: {
    supportsSchema: true,
    supportsProcessList: true,
    supportsKillProcess: true,
    supportsTransactionalDdl: true,
    supportsTableComment: true,
    supportsColumnComment: true,
    supportsAlterColumn: true,
    supportsProcedureExport: true,
    supportsTriggerExport: true,
  },
  ORACLE: {
    supportsSchema: true,
    // MonitoringServiceImpl 已实现 v$session / v$sql / v$parameter 分支
    supportsProcessList: true,
    // ALTER SYSTEM KILL SESSION 需要 ALTER SYSTEM 权限；
    // 账号权限不足时后端返回明确失败提示，不是静默成功
    supportsKillProcess: true,
    // Oracle 的 DDL 隐式提交，不能回滚
    supportsTransactionalDdl: false,
    supportsTableComment: true,
    supportsColumnComment: true,
    supportsAlterColumn: true,
    supportsProcedureExport: true,
    supportsTriggerExport: true,
  },
}

export function normalizeDatabaseType(dbType: string): string {
  return dbType.trim().replace(/[\s_-]/g, '').toUpperCase()
}

export function getDatabaseCapabilities(dbType: string): DatabaseCapabilities {
  const normalized = normalizeDatabaseType(dbType)
  if (normalized === 'POSTGRES' || normalized === 'PGSQL') return CAPABILITIES.POSTGRESQL
  if (normalized === 'MSSQL') return CAPABILITIES.SQLSERVER
  return CAPABILITIES[normalized] ?? DEFAULT_CAPABILITIES
}

export function capabilityReason(dbType: string, capability: keyof DatabaseCapabilities): string | null {
  if (getDatabaseCapabilities(dbType)[capability]) return null
  const names: Record<keyof DatabaseCapabilities, string> = {
    supportsSchema: 'schema 上下文',
    supportsProcessList: '活动进程列表',
    supportsKillProcess: '终止数据库进程',
    supportsTransactionalDdl: '事务性 DDL',
    supportsTableComment: '表注释',
    supportsColumnComment: '字段注释',
    supportsAlterColumn: '直接修改字段定义',
    supportsProcedureExport: '存储过程导出',
    supportsTriggerExport: '触发器导出',
  }
  return `${dbType} 不支持${names[capability]}`
}
