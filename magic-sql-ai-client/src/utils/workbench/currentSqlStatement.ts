import {
  splitSqlScript,
  type SqlSplitResult,
  type SqlStatementSlice,
} from './sqlScriptSplitter'

export interface SqlOffsetRange {
  /** Inclusive source offset. */
  start: number
  /** Exclusive source offset. */
  end: number
}

export interface SqlOffsetSelection {
  anchor: number
  active: number
}

export interface CurrentSqlStatementTarget {
  /** A non-empty selection always wins over the cursor statement. */
  source: 'selection' | 'cursor'
  /** Exact source range sent to execution and used by editor decoration. */
  range: SqlOffsetRange
  /** Always equals `cache.sql.slice(range.start, range.end)`. */
  sql: string
  /** Splitter statement index; null for an explicit selection. */
  statementIndex: number | null
  /** Active statement delimiter. Null for an explicit selection. */
  delimiter: string | null
  /** Delimiter source range. It is metadata and is not part of `range`/`sql`. */
  terminatorRange: SqlOffsetRange | null
}

export type CurrentSqlStatementParser = typeof splitSqlScript

/**
 * One-document parse cache. It deliberately keys by source text, normalized
 * database type and parser identity so repeated cursor/selection changes never
 * rescan a large script.
 */
export interface CurrentSqlStatementCache {
  readonly sql: string
  readonly dialectKey: string
  readonly splitResult: SqlSplitResult
  readonly parser: CurrentSqlStatementParser
}

function normalizedDialectKey(dbType: string | null | undefined): string {
  return (dbType ?? '').trim().toUpperCase()
}

function clampOffset(value: number, sqlLength: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(sqlLength, Math.trunc(value)))
}

function trimmedRange(sql: string, start: number, end: number): SqlOffsetRange | null {
  let trimmedStart = clampOffset(Math.min(start, end), sql.length)
  let trimmedEnd = clampOffset(Math.max(start, end), sql.length)
  while (trimmedStart < trimmedEnd && /\s/.test(sql[trimmedStart])) trimmedStart++
  while (trimmedEnd > trimmedStart && /\s/.test(sql[trimmedEnd - 1])) trimmedEnd--
  return trimmedStart < trimmedEnd ? { start: trimmedStart, end: trimmedEnd } : null
}

/**
 * Reuses the previous split when text and dialect are unchanged. The parser is
 * injectable only to make the no-rescan performance contract precisely testable.
 */
export function currentSqlStatementCacheForText(
  cache: CurrentSqlStatementCache | null,
  sql: string,
  dbType?: string | null,
  parser: CurrentSqlStatementParser = splitSqlScript,
): CurrentSqlStatementCache {
  const dialectKey = normalizedDialectKey(dbType)
  if (cache?.sql === sql && cache.dialectKey === dialectKey && cache.parser === parser) return cache
  return {
    sql,
    dialectKey,
    splitResult: parser(dbType, sql),
    parser,
  }
}

/**
 * Binary-searches cached raw ranges. No parsing occurs during cursor movement.
 * At a shared boundary (`statementA.rawEnd === statementB.rawStart`) the earlier
 * statement wins, matching the existing "cursor immediately after semicolon"
 * behaviour.
 */
function statementSliceAtOffset(
  statements: readonly SqlStatementSlice[],
  offset: number,
): SqlStatementSlice | null {
  let low = 0
  let high = statements.length - 1
  let candidateIndex = -1

  while (low <= high) {
    const middle = (low + high) >>> 1
    if (statements[middle].rawStart <= offset) {
      candidateIndex = middle
      low = middle + 1
    } else {
      high = middle - 1
    }
  }

  if (candidateIndex < 0) return null
  const candidate = statements[candidateIndex]
  const previous = candidateIndex > 0 ? statements[candidateIndex - 1] : null
  if (previous && offset === candidate.rawStart && previous.rawEnd === offset) return previous
  return offset <= candidate.rawEnd ? candidate : null
}

function targetFromSelection(
  cache: CurrentSqlStatementCache,
  selection: SqlOffsetSelection | null | undefined,
): CurrentSqlStatementTarget | null {
  if (!selection) return null
  const range = trimmedRange(cache.sql, selection.anchor, selection.active)
  if (!range) return null
  return {
    source: 'selection',
    range,
    sql: cache.sql.slice(range.start, range.end),
    statementIndex: null,
    delimiter: null,
    terminatorRange: null,
  }
}

/**
 * Resolves the exact SQL execution/decoration target: non-empty selection first,
 * otherwise the dialect-aware statement containing the cursor. Empty scripts,
 * delimiter directive gaps and empty selections without a cursor statement
 * resolve to null.
 */
export function resolveCurrentSqlStatement(
  cache: CurrentSqlStatementCache,
  cursorOffset: number,
  selection?: SqlOffsetSelection | null,
): CurrentSqlStatementTarget | null {
  const selected = targetFromSelection(cache, selection)
  if (selected) return selected

  const cursor = clampOffset(cursorOffset, cache.sql.length)
  const statement = statementSliceAtOffset(cache.splitResult.statements, cursor)
  if (!statement || statement.empty || !statement.text.trim()) return null

  const range = { start: statement.start, end: statement.end }
  return {
    source: 'cursor',
    range,
    sql: cache.sql.slice(range.start, range.end),
    statementIndex: statement.index,
    delimiter: statement.delimiter,
    terminatorRange: statement.terminatorStart >= 0
      ? { start: statement.terminatorStart, end: statement.terminatorEnd }
      : null,
  }
}
