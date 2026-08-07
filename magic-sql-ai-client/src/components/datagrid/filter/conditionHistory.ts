import type { GridFilterCondition } from './sqlCondition'

export const GRID_FILTER_HISTORY_VERSION = 1
export const DEFAULT_GRID_FILTER_HISTORY_LIMIT = 20

export interface GridFilterHistoryScope {
  connectionId: string | number
  tableKey: string
}

export interface GridFilterHistoryEntry {
  id: string
  createdAt: number
  condition: GridFilterCondition
}

export interface GridFilterHistoryState {
  version: typeof GRID_FILTER_HISTORY_VERSION
  scopeKey: string
  entries: GridFilterHistoryEntry[]
}

export interface GridFilterHistoryStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export interface GridFilterHistoryOptions {
  limit?: number
  now?: () => number
  createId?: () => string
}

function safeScopePart(value: string | number): string {
  const text = String(value).trim()
  if (!text) throw new Error('Grid filter history scope values must be non-empty')
  return encodeURIComponent(text)
}

export function buildGridFilterHistoryScopeKey(scope: GridFilterHistoryScope): string {
  return `${safeScopePart(scope.connectionId)}::${safeScopePart(scope.tableKey)}`
}

export function buildGridFilterHistoryStorageKey(scope: GridFilterHistoryScope): string {
  return `datagrid:filter-history:v${GRID_FILTER_HISTORY_VERSION}:${buildGridFilterHistoryScopeKey(scope)}`
}

function boundedLimit(limit?: number): number {
  const value = limit ?? DEFAULT_GRID_FILTER_HISTORY_LIMIT
  if (!Number.isInteger(value) || value < 1 || value > 100) {
    throw new Error('Grid filter history limit must be an integer between 1 and 100')
  }
  return value
}

function isCondition(value: unknown): value is GridFilterCondition {
  if (!value || typeof value !== 'object') return false
  const condition = value as GridFilterCondition
  return typeof condition.columnName === 'string'
    && typeof condition.quotedColumn === 'string'
    && typeof condition.fragment === 'string'
    && typeof condition.previewSql === 'string'
    && Array.isArray(condition.bindings)
    && condition.bindings.every(binding => binding
      && typeof binding.name === 'string'
      && typeof binding.placeholder === 'string'
      && typeof binding.value === 'string')
    && ['mysql', 'postgresql', 'oracle', 'sqlserver'].includes(condition.dialect)
    && ['like', 'not-like', 'is-null', 'is-not-null'].includes(condition.operator)
}

function isEntry(value: unknown): value is GridFilterHistoryEntry {
  if (!value || typeof value !== 'object') return false
  const entry = value as GridFilterHistoryEntry
  return typeof entry.id === 'string'
    && Number.isFinite(entry.createdAt)
    && isCondition(entry.condition)
}

function writeHistory(
  storage: GridFilterHistoryStorage,
  scope: GridFilterHistoryScope,
  entries: GridFilterHistoryEntry[],
): boolean {
  const state: GridFilterHistoryState = {
    version: GRID_FILTER_HISTORY_VERSION,
    scopeKey: buildGridFilterHistoryScopeKey(scope),
    entries,
  }
  try {
    storage.setItem(buildGridFilterHistoryStorageKey(scope), JSON.stringify(state))
    return true
  } catch {
    return false
  }
}

export function loadGridFilterHistory(
  storage: GridFilterHistoryStorage,
  scope: GridFilterHistoryScope,
  limit?: number,
): GridFilterHistoryEntry[] {
  const maxEntries = boundedLimit(limit)
  const key = buildGridFilterHistoryStorageKey(scope)
  let raw: string | null
  try {
    raw = storage.getItem(key)
  } catch {
    return []
  }
  if (raw === null) return []

  try {
    const state = JSON.parse(raw) as GridFilterHistoryState
    if (state?.version !== GRID_FILTER_HISTORY_VERSION
      || state.scopeKey !== buildGridFilterHistoryScopeKey(scope)
      || !Array.isArray(state.entries)
      || !state.entries.every(isEntry)) {
      throw new Error('Invalid grid filter history')
    }
    return state.entries.slice(0, maxEntries)
  } catch {
    try { storage.removeItem(key) } catch { /* ignored */ }
    return []
  }
}

function conditionSignature(condition: GridFilterCondition): string {
  return JSON.stringify({
    dialect: condition.dialect,
    operator: condition.operator,
    columnName: condition.columnName,
    fragment: condition.fragment,
    bindings: condition.bindings.map(binding => [binding.placeholder, binding.value]),
  })
}

export function pushGridFilterHistory(
  storage: GridFilterHistoryStorage,
  scope: GridFilterHistoryScope,
  condition: GridFilterCondition,
  options: GridFilterHistoryOptions = {},
): GridFilterHistoryEntry[] {
  if (!isCondition(condition)) throw new Error('Cannot persist an invalid grid filter condition')
  const limit = boundedLimit(options.limit)
  const signature = conditionSignature(condition)
  const previous = loadGridFilterHistory(storage, scope, limit)
    .filter(entry => conditionSignature(entry.condition) !== signature)
  const createdAt = options.now?.() ?? Date.now()
  const entry: GridFilterHistoryEntry = {
    id: options.createId?.() ?? `${createdAt}:${condition.columnName}:${condition.operator}`,
    createdAt,
    condition,
  }
  const entries = [entry, ...previous].slice(0, limit)
  writeHistory(storage, scope, entries)
  return entries
}

export function undoGridFilterHistory(
  storage: GridFilterHistoryStorage,
  scope: GridFilterHistoryScope,
  limit?: number,
): { removed: GridFilterHistoryEntry | null; current: GridFilterCondition | null; entries: GridFilterHistoryEntry[] } {
  const entries = loadGridFilterHistory(storage, scope, limit)
  const removed = entries[0] ?? null
  const remaining = removed ? entries.slice(1) : entries
  if (removed) writeHistory(storage, scope, remaining)
  return {
    removed,
    current: remaining[0]?.condition ?? null,
    entries: remaining,
  }
}
