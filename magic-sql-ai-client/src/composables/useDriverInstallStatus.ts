import { getDriverList, type DriverInfo } from '../api/driver'
import { getDbTypes } from '../api/datasource'

/**
 * 驱动安装状态前置检查：
 * 连接对话框在选定数据库类型 / 点击测试 / 保存前调用，
 * 用本地规则判定驱动是否缺失，避免把「驱动未安装」这类确定性问题
 * 拖到连接测试失败后再暴露（甚至误触发 AI 诊断）。
 */

interface DbTypeMeta {
  name: string
  displayName: string
  driverClass: string
}

const SHARED_DRIVER_KEYS: Record<string, string> = {
  SCYLLADB: 'cassandra'
}

let driversCache: DriverInfo[] | null = null
let dbTypesCache: DbTypeMeta[] | null = null
let driversLoading: Promise<DriverInfo[]> | null = null
let dbTypesLoading: Promise<DbTypeMeta[]> | null = null

/** 只信任后端显式可用性，不从空 libraries 或驱动类别猜测安装状态。 */
export function isDriverInstalled(d: DriverInfo): boolean {
  return d.availability === 'BUILT_IN' || d.availability === 'INSTALLED'
}

/** 与后端 DriverCenterServiceImpl.keyOf 口径一致：小写、非字母数字折叠为 '-' */
export function normalizeDriverKey(dbType: string): string {
  return String(dbType || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
}

async function loadDrivers(): Promise<DriverInfo[]> {
  if (driversCache) return driversCache
  if (!driversLoading) {
    driversLoading = getDriverList()
      .then(list => { driversCache = Array.isArray(list) ? list : []; return driversCache })
      .finally(() => { driversLoading = null })
  }
  return driversLoading
}

async function loadDbTypes(): Promise<DbTypeMeta[]> {
  if (dbTypesCache) return dbTypesCache
  if (!dbTypesLoading) {
    dbTypesLoading = getDbTypes()
      .then(list => { dbTypesCache = Array.isArray(list) ? list : []; return dbTypesCache })
      .finally(() => { dbTypesLoading = null })
  }
  return dbTypesLoading
}

/** 驱动中心安装/卸载/禁用后调用，下一次检查强制刷新 */
export function invalidateDriverStatusCache() {
  driversCache = null
}

function findDbTypeMeta(dbTypes: DbTypeMeta[], dbType: string): DbTypeMeta | undefined {
  const target = String(dbType || '').trim().toLowerCase()
  return dbTypes.find(t => t.name.toLowerCase() === target || t.displayName.toLowerCase() === target)
}

/**
 * 找到该数据库类型对应的默认驱动。
 * 通常按 /db-types.name 精确匹配；共享运行时类型使用与后端一致的 canonical key。
 * 仅当 canonical descriptor 不存在时才按 driverClass 兼容旧驱动数据，
 * 避免 MySQL/Manticore 等类型互相误判。
 */
export async function findDriverForDbType(dbType: string): Promise<DriverInfo | null> {
  if (!dbType) return null
  const [drivers, dbTypes] = await Promise.all([loadDrivers(), loadDbTypes()])
  const active = drivers.filter(d => !d.disabled)
  const meta = findDbTypeMeta(dbTypes, dbType)
  const canonicalType = String(meta?.name || dbType).trim().toUpperCase()
  const exactKey = SHARED_DRIVER_KEYS[canonicalType] || normalizeDriverKey(meta?.name || dbType)
  const exact = active.find(d => d.id === exactKey)
  if (exact) return exact

  const candidates = meta?.driverClass
    ? active.filter(d => d.driverClass === meta.driverClass)
    : []
  if (!candidates.length) return null
  return [...candidates].sort((a, b) => Number(a.custom) - Number(b.custom) || Number(b.promoted) - Number(a.promoted))[0]
}

/** 该类型驱动缺失时返回对应驱动，否则返回 null */
export async function findMissingDriverForDbType(dbType: string): Promise<DriverInfo | null> {
  const driver = await findDriverForDbType(dbType)
  return driver && !isDriverInstalled(driver) ? driver : null
}

/**
 * 判定连接测试失败信息是否为「驱动缺失」类错误。
 * 后端在驱动类加载失败时返回的 message 即驱动类全名（如 org.apache.hive.jdbc.HiveDriver），
 * 因此以该类型的 driverClass 是否出现在错误文本中作为确定性判据。
 */
export async function isDriverMissingError(dbType: string, message?: string): Promise<boolean> {
  if (!message) return false
  if (/驱动不存在|未安装驱动|驱动未安装|ClassNotFoundException/i.test(message)) return true
  const dbTypes = await loadDbTypes()
  const driverClass = findDbTypeMeta(dbTypes, dbType)?.driverClass
  return Boolean(driverClass && message.includes(driverClass))
}
