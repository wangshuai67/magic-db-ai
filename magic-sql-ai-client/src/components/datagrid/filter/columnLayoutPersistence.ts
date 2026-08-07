export const DATA_GRID_LAYOUT_VERSION = 1

export interface DataGridColumnLayoutItem {
  colId: string
  width?: number
  hide?: boolean
  sort?: 'asc' | 'desc' | null
  sortIndex?: number | null
  pinned?: 'left' | 'right' | null
}

export interface DataGridColumnLayout {
  hiddenKeys: string[]
  columnState: DataGridColumnLayoutItem[]
}

export interface VersionedDataGridColumnLayout extends DataGridColumnLayout {
  version: typeof DATA_GRID_LAYOUT_VERSION
}

export interface DataGridLayoutStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export interface DecodedDataGridColumnLayout {
  state: VersionedDataGridColumnLayout
  source: 'current' | 'legacy'
}

function uniqueStrings(value: unknown): string[] | null {
  if (!Array.isArray(value) || !value.every(item => typeof item === 'string' && item.trim().length > 0)) return null
  return [...new Set(value)]
}

function sanitizeColumnState(value: unknown): DataGridColumnLayoutItem[] | null {
  if (value === undefined) return []
  if (!Array.isArray(value)) return null
  const result: DataGridColumnLayoutItem[] = []
  const seenColumnIds = new Set<string>()
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') return null
    const item = raw as Record<string, unknown>
    if (typeof item.colId !== 'string' || item.colId.trim().length === 0 || seenColumnIds.has(item.colId)) return null
    seenColumnIds.add(item.colId)
    const next: DataGridColumnLayoutItem = { colId: item.colId }
    if (item.width !== undefined) {
      if (!Number.isFinite(item.width) || Number(item.width) < 20 || Number(item.width) > 10_000) return null
      next.width = Number(item.width)
    }
    if (item.hide !== undefined) {
      if (typeof item.hide !== 'boolean') return null
      next.hide = item.hide
    }
    if (item.sort !== undefined) {
      if (item.sort !== null && item.sort !== 'asc' && item.sort !== 'desc') return null
      next.sort = item.sort
    }
    if (item.sortIndex !== undefined) {
      if (item.sortIndex !== null && (!Number.isInteger(item.sortIndex) || Number(item.sortIndex) < 0)) return null
      next.sortIndex = item.sortIndex as number | null
    }
    if (item.pinned !== undefined) {
      if (item.pinned !== null && item.pinned !== 'left' && item.pinned !== 'right') return null
      next.pinned = item.pinned
    }
    result.push(next)
  }
  return result
}

function decodeObject(value: unknown): DecodedDataGridColumnLayout | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  const hiddenKeys = uniqueStrings(record.hiddenKeys)
  const columnState = sanitizeColumnState(record.columnState)
  if (!hiddenKeys || !columnState) return null
  if (record.version === DATA_GRID_LAYOUT_VERSION) {
    return { state: { version: DATA_GRID_LAYOUT_VERSION, hiddenKeys, columnState }, source: 'current' }
  }
  if (record.version === undefined) {
    return { state: { version: DATA_GRID_LAYOUT_VERSION, hiddenKeys, columnState }, source: 'legacy' }
  }
  return null
}

export function decodeDataGridColumnLayout(raw: string): DecodedDataGridColumnLayout | null {
  try {
    return decodeObject(JSON.parse(raw))
  } catch {
    return null
  }
}

export function encodeDataGridColumnLayout(layout: DataGridColumnLayout): string {
  const decoded = decodeObject({ ...layout, version: DATA_GRID_LAYOUT_VERSION })
  if (!decoded) throw new Error('Cannot persist invalid data grid column layout')
  return JSON.stringify(decoded.state)
}

export function loadDataGridColumnLayout(
  storage: DataGridLayoutStorage,
  key: string,
): VersionedDataGridColumnLayout | null {
  let raw: string | null
  try {
    raw = storage.getItem(key)
  } catch {
    return null
  }
  if (raw === null) return null
  const decoded = decodeDataGridColumnLayout(raw)
  if (!decoded) {
    try { storage.removeItem(key) } catch { /* ignored */ }
    return null
  }
  if (decoded.source === 'legacy') {
    try { storage.setItem(key, JSON.stringify(decoded.state)) } catch { /* ignored */ }
  }
  return decoded.state
}

export function saveDataGridColumnLayout(
  storage: DataGridLayoutStorage,
  key: string,
  layout: DataGridColumnLayout,
): boolean {
  try {
    storage.setItem(key, encodeDataGridColumnLayout(layout))
    return true
  } catch {
    return false
  }
}
