import {
  analyzeSqlSemantics,
  createSqlDialectAdapter,
  isIdentifierToken,
  type SemanticConfidence,
  type SqlCteDefinition,
  type SqlReference,
  type SqlRelationSource,
  type SqlScope,
  type SqlSemanticAnalysis,
  type TextSpan,
} from '../../sql/semantic'
import type { SqlHintSchema, SqlHintTable } from '../../types/workbench'

export type SqlSemanticCompletionIntent = 'table' | 'column'
export type SqlSemanticDiagnosticCode = 'unknown-table' | 'unknown-column' | 'ambiguous-column'

export interface SqlSemanticRelationSuggestion {
  name: string
  kind: 'cte'
}

export interface SqlSemanticCompletionContext {
  analysis: SqlSemanticAnalysis
  supported: boolean
  active: boolean
  confidence: SemanticConfidence
  intent: SqlSemanticCompletionIntent | null
  qualifier: string | null
  qualifierTable: SqlHintTable | null
  referencedTables: SqlHintTable[]
  relationSuggestions: SqlSemanticRelationSuggestion[]
  replaceSpan: TextSpan
}

export interface SqlSemanticAdapterOptions {
  sql: string
  cursorOffset: number
  schema: SqlHintSchema
  dbType?: string
  viewport?: TextSpan
  maxAnalysisChars?: number
}

export interface SqlSemanticDiagnosticOptions extends SqlSemanticAdapterOptions {
  /**
   * Unknown/ambiguous diagnostics are only safe when the caller knows the
   * relation and column metadata is complete for the active database.
   */
  metadataComplete?: boolean
}

export interface SqlSemanticDiagnostic {
  code: SqlSemanticDiagnosticCode
  message: string
  severity: 'error' | 'warning'
  span: TextSpan
  confidence: SemanticConfidence
  referenceId: string
}

interface SemanticMetadataBinding {
  source: SqlRelationSource
  table: SqlHintTable
}

function scopeChain(analysis: SqlSemanticAnalysis, scopeId: string | null): SqlScope[] {
  if (!scopeId) return []
  const scopesById = new Map(analysis.scopes.map(scope => [scope.id, scope]))
  const chain: SqlScope[] = []
  let current = scopesById.get(scopeId)
  while (current) {
    chain.push(current)
    current = current.parentId ? scopesById.get(current.parentId) : undefined
  }
  return chain
}

function sourcesVisibleFrom(analysis: SqlSemanticAnalysis, scopeId: string | null): SqlRelationSource[] {
  const sourcesById = new Map(analysis.sources.map(source => [source.id, source]))
  return scopeChain(analysis, scopeId).flatMap(scope => (
    scope.sourceIds
      .map(id => sourcesById.get(id))
      .filter((source): source is SqlRelationSource => Boolean(source))
  ))
}

function activeScopeId(analysis: SqlSemanticAnalysis, cursorOffset: number): string | null {
  if (analysis.cursorIntent.scopeId) return analysis.cursorIntent.scopeId
  return analysis.scopes
    .filter(scope => scope.span.start <= cursorOffset)
    .sort((left, right) => {
      const leftDistance = Math.abs(cursorOffset - left.span.end)
      const rightDistance = Math.abs(cursorOffset - right.span.end)
      return leftDistance - rightDistance || (left.span.end - left.span.start) - (right.span.end - right.span.start)
    })[0]?.id ?? null
}

function qualifierAtCursor(analysis: SqlSemanticAnalysis, sql: string, cursorOffset: number): string | null {
  if (analysis.cursorIntent.qualifier) return analysis.cursorIntent.qualifier
  const tokensBeforeCursor = analysis.tokens.filter(token => token.span.end <= cursorOffset)
  const dot = tokensBeforeCursor[tokensBeforeCursor.length - 1]
  if (dot?.text !== '.' || sql.slice(dot.span.end, cursorOffset).trim()) return null
  const qualifier = tokensBeforeCursor[tokensBeforeCursor.length - 2]
  if (!isIdentifierToken(qualifier)) return null
  return createSqlDialectAdapter(analysis.dialect).unquoteIdentifier(qualifier.text).value
}

function ctesVisibleFrom(analysis: SqlSemanticAnalysis, scopeId: string | null): SqlCteDefinition[] {
  const ctesById = new Map(analysis.ctes.map(cte => [cte.id, cte]))
  const seen = new Set<string>()
  const result: SqlCteDefinition[] = []
  for (const scope of scopeChain(analysis, scopeId)) {
    for (const id of scope.cteIds) {
      const cte = ctesById.get(id)
      if (!cte || seen.has(cte.name.normalized)) continue
      seen.add(cte.name.normalized)
      result.push(cte)
    }
  }
  return result
}

function metadataName(value: string): string {
  return value.trim().replace(/^[`"\[]|[`"\]]$/g, '').split('.').pop()?.toLowerCase() || ''
}

function sourceName(source: SqlRelationSource): string | null {
  return source.name?.parts[source.name.parts.length - 1]?.normalized.toLowerCase() ?? null
}

function metadataTableForSource(source: SqlRelationSource, schema: SqlHintSchema): SqlHintTable | null {
  if (source.kind !== 'table') return null
  const normalized = sourceName(source)
  if (!normalized) return null
  return schema.tables.find(table => metadataName(table.name) === normalized) ?? null
}

function qualifierSource(
  analysis: SqlSemanticAnalysis,
  scopeId: string | null,
  qualifier: string,
): SqlRelationSource | null {
  const adapter = createSqlDialectAdapter(analysis.dialect)
  const normalized = adapter.normalizeIdentifier(qualifier, false).toLowerCase()
  for (const source of sourcesVisibleFrom(analysis, scopeId)) {
    if (source.alias?.normalized.toLowerCase() === normalized) return source
    if (sourceName(source) === normalized) return source
  }
  return null
}

function metadataBindings(
  analysis: SqlSemanticAnalysis,
  schema: SqlHintSchema,
  scopeId: string | null,
): SemanticMetadataBinding[] {
  return sourcesVisibleFrom(analysis, scopeId).flatMap(source => {
    const table = metadataTableForSource(source, schema)
    return table ? [{ source, table }] : []
  })
}

function uniqueTables(bindings: readonly SemanticMetadataBinding[]): SqlHintTable[] {
  const seen = new Set<string>()
  const result: SqlHintTable[] = []
  for (const { table } of bindings) {
    const key = metadataName(table.name)
    if (seen.has(key)) continue
    seen.add(key)
    result.push(table)
  }
  return result
}

function completionIntent(analysis: SqlSemanticAnalysis): SqlSemanticCompletionIntent | null {
  if (analysis.cursorIntent.kind === 'relation') return 'table'
  if (analysis.cursorIntent.kind === 'column') return 'column'
  return null
}

export function createSqlSemanticCompletionContext(
  options: SqlSemanticAdapterOptions,
): SqlSemanticCompletionContext {
  const analysis = analyzeSqlSemantics({
    sql: options.sql,
    cursorOffset: options.cursorOffset,
    dialect: options.dbType,
    viewport: options.viewport,
    maxAnalysisChars: options.maxAnalysisChars,
  })
  const supported = analysis.dialect !== 'generic'
  const scopeId = activeScopeId(analysis, options.cursorOffset)
  const active = supported && analysis.confidence !== 'low' && scopeId !== null
  const visibleBindings = active
    ? metadataBindings(analysis, options.schema, scopeId)
    : []
  const qualifier = active ? qualifierAtCursor(analysis, options.sql, options.cursorOffset) : null
  const target = qualifier
    ? qualifierSource(analysis, scopeId, qualifier)
    : null

  return {
    analysis,
    supported,
    active,
    confidence: analysis.confidence,
    intent: active && analysis.cursorIntent.confidence !== 'low' ? completionIntent(analysis) : null,
    qualifier,
    qualifierTable: target ? metadataTableForSource(target, options.schema) : null,
    referencedTables: uniqueTables(visibleBindings),
    relationSuggestions: active
      ? ctesVisibleFrom(analysis, scopeId).map(cte => ({ name: cte.name.name, kind: 'cte' }))
      : [],
    replaceSpan: analysis.cursorIntent.replaceSpan,
  }
}

function columnNames(table: SqlHintTable): Set<string> | null {
  if (!table.columns.length) return null
  return new Set(table.columns.map(metadataName))
}

function diagnostic(
  reference: SqlReference,
  code: SqlSemanticDiagnosticCode,
  message: string,
  severity: SqlSemanticDiagnostic['severity'],
): SqlSemanticDiagnostic {
  return {
    code,
    message,
    severity,
    span: reference.fullSpan,
    confidence: reference.confidence,
    referenceId: reference.id,
  }
}

export function getSqlSemanticDiagnostics(
  options: SqlSemanticDiagnosticOptions,
): SqlSemanticDiagnostic[] {
  if (!options.metadataComplete) return []
  const analysis = analyzeSqlSemantics({
    sql: options.sql,
    cursorOffset: options.cursorOffset,
    dialect: options.dbType,
    viewport: options.viewport,
    maxAnalysisChars: options.maxAnalysisChars,
  })
  if (analysis.dialect === 'generic' || analysis.confidence !== 'high' || analysis.truncated) return []

  const diagnostics: SqlSemanticDiagnostic[] = []
  for (const reference of analysis.references) {
    if (reference.role !== 'read' || reference.confidence === 'low') continue

    if (reference.kind === 'table') {
      const source = reference.targetId
        ? analysis.sources.find(candidate => candidate.id === reference.targetId)
        : undefined
      if (source && !metadataTableForSource(source, options.schema)) {
        diagnostics.push(diagnostic(
          reference,
          'unknown-table',
          `未找到表 ${reference.name}`,
          'error',
        ))
      }
      continue
    }

    if (reference.kind !== 'column') continue
    const normalizedColumn = reference.normalized.toLowerCase()
    if (reference.qualifier && reference.targetId) {
      const source = analysis.sources.find(candidate => candidate.id === reference.targetId)
      if (!source || source.kind !== 'table') continue
      const table = metadataTableForSource(source, options.schema)
      const columns = table ? columnNames(table) : null
      if (table && columns && !columns.has(normalizedColumn)) {
        diagnostics.push(diagnostic(
          reference,
          'unknown-column',
          `表 ${table.name} 中未找到列 ${reference.name}`,
          'error',
        ))
      }
      continue
    }

    if (reference.qualifier) continue
    const bindings = metadataBindings(analysis, options.schema, reference.scopeId)
    if (!bindings.length) continue
    const knownBindings = bindings.map(binding => ({ ...binding, columns: columnNames(binding.table) }))
    if (knownBindings.some(binding => !binding.columns)) continue
    const matches = knownBindings.filter(binding => binding.columns?.has(normalizedColumn))
    if (!matches.length) {
      diagnostics.push(diagnostic(
        reference,
        'unknown-column',
        `当前作用域中未找到列 ${reference.name}`,
        'error',
      ))
    } else if (matches.length > 1) {
      diagnostics.push(diagnostic(
        reference,
        'ambiguous-column',
        `列 ${reference.name} 存在多个可见来源，请添加表名或别名限定`,
        'warning',
      ))
    }
  }

  return diagnostics.sort((left, right) => left.span.start - right.span.start || left.code.localeCompare(right.code))
}
