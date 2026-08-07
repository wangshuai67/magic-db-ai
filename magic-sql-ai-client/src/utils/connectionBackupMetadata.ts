import { useConnectionsStore } from '../stores/connections'

// 连接本地元数据（白名单：favorites / groups / tags）的备份收集与恢复重映射。
// recent（最近使用）刻意不在白名单内：它是易变的 UI 状态，不应随备份迁移。
// 读写统一走 useConnectionsStore（其内部以 localStorage 键 connections.meta.v1 持久化，
// 由 store 的 watch 落盘）——直接写 localStorage 会被 store 下次 persist 用内存态覆盖。

export interface ConnectionBackupClientMetadata {
  favorites: number[]
  groups: Record<number, string>
  tags: Record<number, string[]>
}

function normalizeId(value: unknown): number | undefined {
  const n = Number(value)
  return Number.isFinite(n) ? n : undefined
}

function normalizeIdArray(value: unknown): number[] {
  if (!Array.isArray(value)) return []
  const ids = value
    .map(normalizeId)
    .filter((v): v is number => v !== undefined)
  return Array.from(new Set(ids))
}

/** 收集当前本地元数据（白名单），供导出时随加密备份一同发出。 */
export function collectConnectionBackupMetadata(): ConnectionBackupClientMetadata {
  const store = useConnectionsStore()
  const groups: Record<number, string> = {}
  for (const [key, value] of Object.entries(store.groups)) {
    const id = normalizeId(key)
    if (id !== undefined && typeof value === 'string' && value.trim()) groups[id] = value
  }
  const tags: Record<number, string[]> = {}
  for (const [key, value] of Object.entries(store.tags)) {
    const id = normalizeId(key)
    if (id === undefined || !Array.isArray(value)) continue
    const cleaned = Array.from(new Set(value.map(v => String(v).trim()).filter(Boolean)))
    if (cleaned.length > 0) tags[id] = cleaned
  }
  return {
    favorites: normalizeIdArray(Array.from(store.favorites)),
    groups,
    tags
  }
}

/**
 * 按 dataSourceIdMap（旧 id -> 新 id）重映射备份内的元数据。
 * 映射表不含的 id（如 SKIP 策略下被跳过的连接）其元数据直接丢弃。
 * 键兼容数字与字符串（JSON 反序列化后对象键必为字符串）。
 */
export function remapConnectionBackupMetadata(
  metadata: ConnectionBackupClientMetadata,
  dataSourceIdMap: Record<number, number>
): ConnectionBackupClientMetadata {
  const lookup = (oldId: number): number | undefined => {
    const table = dataSourceIdMap as Record<string, unknown>
    return normalizeId(table[oldId] ?? table[String(oldId)])
  }

  const favorites = normalizeIdArray(metadata.favorites)
    .map(lookup)
    .filter((v): v is number => v !== undefined)

  const groups: Record<number, string> = {}
  for (const [key, value] of Object.entries(metadata.groups ?? {})) {
    const oldId = normalizeId(key)
    if (oldId === undefined) continue
    const newId = lookup(oldId)
    if (newId === undefined) continue
    if (typeof value === 'string' && value.trim()) groups[newId] = value
  }

  const tags: Record<number, string[]> = {}
  for (const [key, value] of Object.entries(metadata.tags ?? {})) {
    const oldId = normalizeId(key)
    if (oldId === undefined) continue
    const newId = lookup(oldId)
    if (newId === undefined || !Array.isArray(value)) continue
    const cleaned = Array.from(new Set(value.map(v => String(v).trim()).filter(Boolean)))
    if (cleaned.length > 0) tags[newId] = cleaned
  }

  return { favorites: Array.from(new Set(favorites)), groups, tags }
}

/**
 * 恢复完成后把备份内的元数据重映射并合并进本地 store。
 * 原子语义：先快照旧值，重映射与写入全部在 try 内完成；任一步失败即回滚旧值并抛出，
 * 不会留下应用了一半的状态（store 的 watch 会把最终状态统一落盘）。
 */
export function applyRestoredConnectionMetadata(
  metadata: ConnectionBackupClientMetadata | null | undefined,
  dataSourceIdMap: Record<number, number> | null | undefined
): void {
  if (!metadata || !dataSourceIdMap || Object.keys(dataSourceIdMap).length === 0) return

  const store = useConnectionsStore()
  const prevFavorites = new Set(store.favorites)
  const prevGroups = { ...store.groups }
  const prevTags = { ...store.tags }

  try {
    const remapped = remapConnectionBackupMetadata(metadata, dataSourceIdMap)
    store.favorites = new Set([...prevFavorites, ...remapped.favorites])
    store.groups = { ...prevGroups, ...remapped.groups }
    store.tags = { ...prevTags, ...remapped.tags }
  } catch (error) {
    store.favorites = prevFavorites
    store.groups = prevGroups
    store.tags = prevTags
    throw error
  }
}
