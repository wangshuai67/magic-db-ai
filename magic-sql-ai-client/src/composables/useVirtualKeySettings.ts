import { ref } from 'vue'
import { getSettings, updateSettings } from '../api/settings'

export interface VirtualKeyConfig {
  useAllColumns: boolean
  columns?: string[]
}

const SETTINGS_KEY = 'virtual_keys'
const cache = ref<Map<string, VirtualKeyConfig>>(new Map())
let loaded = false

function buildKey(dataSourceId: number, database: string, tableName: string): string {
  const db = database || '_'
  return `${dataSourceId}:${db}:${tableName}`
}

async function loadAll(): Promise<Map<string, VirtualKeyConfig>> {
  if (loaded) return cache.value
  try {
    const res = await getSettings(SETTINGS_KEY)
    if (res) {
      const parsed = JSON.parse(res) as Record<string, VirtualKeyConfig>
      cache.value = new Map(Object.entries(parsed))
    }
  } catch {
    // ignore parse error or network error
  }
  loaded = true
  return cache.value
}

export async function getVirtualKey(
  dataSourceId: number,
  database: string,
  tableName: string
): Promise<VirtualKeyConfig | null> {
  const all = await loadAll()
  return all.get(buildKey(dataSourceId, database, tableName)) || null
}

export async function saveVirtualKey(
  dataSourceId: number,
  database: string,
  tableName: string,
  config: VirtualKeyConfig
): Promise<void> {
  const all = await loadAll()
  const key = buildKey(dataSourceId, database, tableName)
  if (config.useAllColumns && (!config.columns || config.columns.length === 0)) {
    all.set(key, { useAllColumns: true })
  } else {
    all.set(key, config)
  }
  const obj = Object.fromEntries(all)
  await updateSettings(JSON.stringify(obj), SETTINGS_KEY)
}

export async function removeVirtualKey(
  dataSourceId: number,
  database: string,
  tableName: string
): Promise<void> {
  const all = await loadAll()
  const key = buildKey(dataSourceId, database, tableName)
  if (!all.has(key)) return
  all.delete(key)
  const obj = Object.fromEntries(all)
  await updateSettings(JSON.stringify(obj), SETTINGS_KEY)
}

export function clearVirtualKeyCache(): void {
  cache.value.clear()
  loaded = false
}
