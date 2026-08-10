import { describe, expect, it, vi } from 'vitest'

vi.mock('monaco-editor', () => ({
  languages: {
    registerCompletionItemProvider: vi.fn(),
    CompletionItemKind: {
      Keyword: 1,
      Field: 2,
      Module: 3,
      Struct: 4,
      Function: 5,
      TypeParameter: 6,
      Snippet: 27,
    },
    CompletionItemInsertTextRule: { KeepWhitespace: 1, InsertAsSnippet: 4 },
  },
}))

import type { SqlHintSchema } from '../../types/workbench'
import { createSqlCompletionProvider } from '../../utils/workbench/sqlCompletion'
import {
  createSqlSemanticCompletionContext,
  getSqlSemanticDiagnostics,
} from '../../utils/workbench/sqlSemanticAdapter'

const SCHEMA: SqlHintSchema = {
  databases: ['shop'],
  tables: [
    { name: 'users', columns: ['id', 'name', 'email'] },
    { name: 'orders', columns: ['id', 'user_id', 'total'] },
  ],
}

function positionAt(text: string, offset: number) {
  const before = text.slice(0, offset)
  const lines = before.split('\n')
  return { lineNumber: lines.length, column: lines[lines.length - 1].length + 1 }
}

function offsetAt(text: string, position: { lineNumber: number; column: number }) {
  const lines = text.split('\n')
  let offset = 0
  for (let index = 0; index < position.lineNumber - 1; index++) offset += lines[index].length + 1
  return offset + position.column - 1
}

function fakeModelAt(markedSql: string) {
  const cursorOffset = markedSql.indexOf('|')
  if (cursorOffset < 0) throw new Error('marked SQL must contain |')
  const sql = markedSql.slice(0, cursorOffset) + markedSql.slice(cursorOffset + 1)
  const position = positionAt(sql, cursorOffset)
  const lines = sql.split('\n')
  const line = lines[position.lineNumber - 1]
  const beforeCursor = line.slice(0, position.column - 1)
  const wordLength = beforeCursor.match(/[\w$]+$/)?.[0].length ?? 0
  const model = {
    getWordUntilPosition: () => ({ startColumn: position.column - wordLength, endColumn: position.column }),
    getLineContent: (lineNumber: number) => lines[lineNumber - 1] ?? '',
    getValueInRange: (range: { endLineNumber: number; endColumn: number }) => (
      sql.slice(0, offsetAt(sql, { lineNumber: range.endLineNumber, column: range.endColumn }))
    ),
    getValue: () => sql,
    getOffsetAt: (value: { lineNumber: number; column: number }) => offsetAt(sql, value),
    getPositionAt: (offset: number) => positionAt(sql, offset),
  }
  return { sql, cursorOffset, model, position }
}

async function semanticSuggest(markedSql: string, dbType = 'MYSQL') {
  const provider = createSqlCompletionProvider(SCHEMA, undefined, { dbType })
  const { model, position } = fakeModelAt(markedSql)
  const result = await provider.provideCompletionItems!(model as never, position as never, {} as never, {} as never)
  return (result as { suggestions: Array<{ label: string; detail?: string }> }).suggestions
}

describe('SQL semantic completion adapter', () => {
  it('resolves a quoted alias through semantic scope instead of the legacy regex', async () => {
    const items = await semanticSuggest('SELECT * FROM users AS `u` WHERE `u`.|')

    expect(items.map(item => item.label)).toEqual(['id', 'name', 'email'])
    expect(items.every(item => item.detail === '列 · users')).toBe(true)
  })

  it('surfaces a visible CTE as a relation completion without copying parser logic', async () => {
    const items = await semanticSuggest([
      'WITH recent AS (SELECT * FROM orders)',
      'SELECT * FROM |',
    ].join('\n'), 'POSTGRESQL')

    expect(items).toContainEqual(expect.objectContaining({ label: 'recent', detail: 'CTE' }))
    expect(items.filter(item => item.label === 'recent')).toHaveLength(1)
  })

  it('uses the active semantic scope and references to expose only visible metadata tables', () => {
    const markedSql = [
      'SELECT u.id FROM users u',
      'WHERE EXISTS (SELECT 1 FROM orders o WHERE o.|)',
    ].join('\n')
    const { sql, cursorOffset } = fakeModelAt(markedSql)
    const context = createSqlSemanticCompletionContext({
      sql,
      cursorOffset,
      schema: SCHEMA,
      dbType: 'POSTGRESQL',
    })

    expect(context.active).toBe(true)
    expect(context.intent).toBe('column')
    expect(context.qualifier).toBe('o')
    expect(context.qualifierTable?.name).toBe('orders')
    expect(context.referencedTables.map(table => table.name)).toEqual(['orders', 'users'])
    expect(context.analysis.references).toContainEqual(expect.objectContaining({ kind: 'table', normalized: 'orders' }))
  })

  it('disables semantic completion for unsupported dialects and leaves legacy fallback available', () => {
    const { sql, cursorOffset } = fakeModelAt('SELECT * FROM users u WHERE u.|')
    const context = createSqlSemanticCompletionContext({
      sql,
      cursorOffset,
      schema: SCHEMA,
      dbType: 'ORACLE',
    })

    expect(context.supported).toBe(false)
    expect(context.active).toBe(false)
    expect(context.intent).toBeNull()
  })
})

describe('SQL semantic diagnostics adapter', () => {
  it('reports unknown tables and qualified columns with exact Core spans', () => {
    const sql = 'SELECT u.missing FROM users u JOIN ghosts g ON g.user_id = u.id'
    const diagnostics = getSqlSemanticDiagnostics({
      sql,
      cursorOffset: sql.length,
      schema: SCHEMA,
      dbType: 'MYSQL',
      metadataComplete: true,
    })

    expect(diagnostics.map(item => item.code)).toEqual(['unknown-column', 'unknown-table'])
    expect(sql.slice(diagnostics[0].span.start, diagnostics[0].span.end)).toBe('u.missing')
    expect(sql.slice(diagnostics[1].span.start, diagnostics[1].span.end)).toBe('ghosts')
    expect(diagnostics.every(item => item.confidence === 'high')).toBe(true)
  })

  it('distinguishes an ambiguous unqualified column from an unknown one', () => {
    const sql = 'SELECT id, missing FROM users u JOIN orders o ON u.id = o.user_id'
    const diagnostics = getSqlSemanticDiagnostics({
      sql,
      cursorOffset: sql.length,
      schema: SCHEMA,
      dbType: 'POSTGRESQL',
      metadataComplete: true,
    })

    expect(diagnostics).toEqual([
      expect.objectContaining({ code: 'ambiguous-column', severity: 'warning' }),
      expect.objectContaining({ code: 'unknown-column', severity: 'error' }),
    ])
    expect(diagnostics.map(item => sql.slice(item.span.start, item.span.end))).toEqual(['id', 'missing'])
  })

  it('suppresses diagnostics when metadata is incomplete, truncated, or dialect support is generic', () => {
    const sql = 'SELECT u.missing FROM users u'

    expect(getSqlSemanticDiagnostics({
      sql,
      cursorOffset: sql.length,
      schema: SCHEMA,
      dbType: 'MYSQL',
      metadataComplete: false,
    })).toEqual([])
    expect(getSqlSemanticDiagnostics({
      sql,
      cursorOffset: sql.length,
      schema: { databases: [], tables: [{ name: 'users', columns: [] }] },
      dbType: 'MYSQL',
      metadataComplete: true,
    })).toEqual([])
    expect(getSqlSemanticDiagnostics({
      sql,
      cursorOffset: sql.length,
      schema: SCHEMA,
      dbType: 'ORACLE',
      metadataComplete: true,
    })).toEqual([])
  })
})
