import type { AiContextSnapshot, ContextMode } from '../types/ai-context'

export const DEFAULT_AI_CONTEXT_MAX_SAMPLE_ROWS = 20
export const DEFAULT_AI_CONTEXT_MAX_FIELD_LENGTH = 128

export interface TrimAiContextOptions {
  maxSampleRows?: number
  maxFieldLength?: number
  contextMode?: ContextMode
}

export function trimAiContextSnapshot(
  snapshot: AiContextSnapshot,
  options: TrimAiContextOptions = {}
): AiContextSnapshot {
  const contextMode = options.contextMode ?? snapshot.contextMode ?? 'FULL'
  const maxSampleRows = normalizeLimit(options.maxSampleRows, DEFAULT_AI_CONTEXT_MAX_SAMPLE_ROWS)
  const maxFieldLength = normalizeLimit(options.maxFieldLength, DEFAULT_AI_CONTEXT_MAX_FIELD_LENGTH)

  const trimmed: AiContextSnapshot = {
    ...snapshot,
    contextMode
  }

  trimmed.sampleRows = contextMode === 'STRUCTURE_ONLY'
    ? undefined
    : trimSampleRows(snapshot.sampleRows, maxSampleRows, maxFieldLength)

  trimmed.summary = buildAiContextTrimSummary(trimmed)
  return trimmed
}

export function trimSampleRows(
  sampleRows: Record<string, unknown>[] | undefined,
  maxSampleRows: number = DEFAULT_AI_CONTEXT_MAX_SAMPLE_ROWS,
  maxFieldLength: number = DEFAULT_AI_CONTEXT_MAX_FIELD_LENGTH
): Record<string, unknown>[] | undefined {
  if (!sampleRows || sampleRows.length === 0) {
    return sampleRows
  }

  const safeMaxRows = normalizeLimit(maxSampleRows, DEFAULT_AI_CONTEXT_MAX_SAMPLE_ROWS)
  const safeMaxFieldLength = normalizeLimit(maxFieldLength, DEFAULT_AI_CONTEXT_MAX_FIELD_LENGTH)

  return sampleRows.slice(0, safeMaxRows).map(row => {
    const nextRow: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(row)) {
      nextRow[key] = truncateContextValue(value, safeMaxFieldLength)
    }
    return nextRow
  })
}

export function truncateContextValue(value: unknown, maxFieldLength: number): unknown {
  if (typeof value !== 'string') {
    return value
  }

  const safeMaxFieldLength = normalizeLimit(maxFieldLength, DEFAULT_AI_CONTEXT_MAX_FIELD_LENGTH)
  if (value.length <= safeMaxFieldLength) {
    return value
  }
  return `${value.slice(0, safeMaxFieldLength)}...`
}

function normalizeLimit(value: number | undefined, fallback: number): number {
  if (!Number.isFinite(value) || value === undefined || value < 0) {
    return fallback
  }
  return Math.floor(value)
}

function buildAiContextTrimSummary(snapshot: AiContextSnapshot): string {
  const parts: string[] = []

  if (snapshot.dbType) {
    parts.push(`数据库: ${snapshot.dbType}`)
  }
  if (snapshot.databaseName) {
    parts.push(`库: ${snapshot.databaseName}`)
  }
  if (snapshot.tableName) {
    parts.push(`表: ${snapshot.tableName}`)
  }

  const sql = snapshot.selectedSql || snapshot.executedSql
  if (sql) {
    const trimmedSql = sql.trim()
    parts.push(`SQL: ${trimmedSql.length > 30 ? `${trimmedSql.slice(0, 30)}...` : trimmedSql}`)
  }

  if (snapshot.rowCount !== undefined) {
    parts.push(`结果: ${snapshot.rowCount} 行`)
  }
  if (snapshot.sampleRows?.length) {
    parts.push(`样例: ${snapshot.sampleRows.length} 行`)
  }
  if (snapshot.errorMessage) {
    parts.push(`错误: ${snapshot.errorMessage.slice(0, 30)}`)
  }
  if (snapshot.contextMode === 'STRUCTURE_ONLY') {
    parts.push('(仅结构信息)')
  }

  return parts.join(' | ')
}
