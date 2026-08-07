import { tokenizeSql } from './tokenizer'
import type { SqlAnalysisWindow, SqlSemanticDialectId, SqlStatementSlice, TextSpan } from './types'

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(maximum, value))
}

function trimSpan(sql: string, start: number, end: number): TextSpan | null {
  let trimmedStart = start
  let trimmedEnd = end
  while (trimmedStart < trimmedEnd && /\s/.test(sql[trimmedStart])) trimmedStart++
  while (trimmedEnd > trimmedStart && /\s/.test(sql[trimmedEnd - 1])) trimmedEnd--
  return trimmedStart < trimmedEnd ? { start: trimmedStart, end: trimmedEnd } : null
}

export function splitSqlStatements(
  sql: string,
  dialect: SqlSemanticDialectId | string = 'generic',
): SqlStatementSlice[] {
  const semicolons = tokenizeSql(sql, { dialect, includeTrivia: false })
    .filter(value => value.kind === 'punctuation' && value.text === ';')
  const slices: SqlStatementSlice[] = []
  let rawStart = 0

  const append = (rawEnd: number, terminatorSpan: TextSpan | null) => {
    const contentEnd = terminatorSpan?.start ?? rawEnd
    const span = trimSpan(sql, rawStart, contentEnd)
    if (span) {
      slices.push({
        index: slices.length,
        span,
        rawSpan: { start: rawStart, end: rawEnd },
        terminatorSpan,
        text: sql.slice(span.start, span.end),
      })
    }
    rawStart = rawEnd
  }

  for (const semicolon of semicolons) append(semicolon.span.end, semicolon.span)
  append(sql.length, null)
  return slices
}

export function statementAtOffset(
  statements: readonly SqlStatementSlice[],
  cursorOffset: number,
): SqlStatementSlice | null {
  if (!statements.length) return null
  const offset = Math.max(0, cursorOffset)

  for (const statement of statements) {
    if (offset >= statement.rawSpan.start && offset < statement.rawSpan.end) return statement
  }

  const next = statements.find(statement => offset <= statement.span.start)
  return next ?? statements[statements.length - 1]
}

export interface ResolveAnalysisWindowOptions {
  sql: string
  cursorOffset?: number
  dialect?: SqlSemanticDialectId | string
  viewport?: TextSpan
  maxAnalysisChars?: number
}

export function resolveAnalysisWindow(options: ResolveAnalysisWindowOptions): SqlAnalysisWindow | null {
  const { sql } = options
  const cursorOffset = clamp(options.cursorOffset ?? 0, 0, sql.length)
  const statements = splitSqlStatements(sql, options.dialect)
  const statement = statementAtOffset(statements, cursorOffset)
  if (!statement) return null

  const maximum = Math.max(256, options.maxAnalysisChars ?? 100_000)
  if (statement.span.end - statement.span.start <= maximum) {
    return {
      statement,
      span: statement.span,
      text: statement.text,
      cursorOffset,
      truncated: false,
    }
  }

  const viewportStart = clamp(options.viewport?.start ?? cursorOffset, statement.span.start, statement.span.end)
  const viewportEnd = clamp(options.viewport?.end ?? cursorOffset, viewportStart, statement.span.end)
  const focusStart = Math.min(cursorOffset, viewportStart)
  const focusEnd = Math.max(cursorOffset, viewportEnd)
  const focusLength = focusEnd - focusStart
  const spare = Math.max(0, maximum - focusLength)
  let start = Math.max(statement.span.start, focusStart - Math.floor(spare / 2))
  let end = Math.min(statement.span.end, start + maximum)
  start = Math.max(statement.span.start, end - maximum)

  if (cursorOffset < start) {
    start = cursorOffset
    end = Math.min(statement.span.end, start + maximum)
  } else if (cursorOffset > end) {
    end = cursorOffset
    start = Math.max(statement.span.start, end - maximum)
  }

  return {
    statement,
    span: { start, end },
    text: sql.slice(start, end),
    cursorOffset,
    truncated: true,
  }
}
