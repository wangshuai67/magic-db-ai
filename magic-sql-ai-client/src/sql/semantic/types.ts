export interface TextSpan {
  start: number
  end: number
}

export type SqlSemanticDialectId = 'mysql' | 'postgresql' | 'generic'

export type SqlTokenKind =
  | 'whitespace'
  | 'comment'
  | 'keyword'
  | 'identifier'
  | 'quotedIdentifier'
  | 'string'
  | 'number'
  | 'parameter'
  | 'operator'
  | 'punctuation'
  | 'unknown'

export interface SqlToken {
  kind: SqlTokenKind
  text: string
  span: TextSpan
  normalized?: string
  closed?: boolean
}

export type SemanticConfidence = 'high' | 'medium' | 'low'

export interface SqlIdentifierPart {
  text: string
  name: string
  normalized: string
  quoted: boolean
  span: TextSpan
}

export interface SqlIdentifierPath {
  text: string
  parts: SqlIdentifierPart[]
  span: TextSpan
}

export interface SqlStatementSlice {
  index: number
  span: TextSpan
  rawSpan: TextSpan
  terminatorSpan: TextSpan | null
  text: string
}

export interface SqlAnalysisWindow {
  statement: SqlStatementSlice
  span: TextSpan
  text: string
  cursorOffset: number
  truncated: boolean
}

export type SqlScopeKind = 'query' | 'cte' | 'subquery'

export interface SqlScope {
  id: string
  kind: SqlScopeKind
  span: TextSpan
  parentId: string | null
  sourceIds: string[]
  cteIds: string[]
  confidence: SemanticConfidence
}

export interface SqlCteDefinition {
  id: string
  scopeId: string
  name: SqlIdentifierPart
  span: TextSpan
  querySpan: TextSpan
  queryScopeId: string | null
}

export type SqlRelationSourceKind = 'table' | 'cte' | 'subquery'

export interface SqlRelationSource {
  id: string
  scopeId: string
  kind: SqlRelationSourceKind
  span: TextSpan
  name: SqlIdentifierPath | null
  alias: SqlIdentifierPart | null
  targetCteId: string | null
  queryScopeId: string | null
}

export type SqlReferenceKind = 'table' | 'cte' | 'alias' | 'column' | 'wildcard'
export type SqlReferenceRole = 'read' | 'definition'

export interface SqlReference {
  id: string
  scopeId: string
  kind: SqlReferenceKind
  role: SqlReferenceRole
  name: string
  normalized: string
  span: TextSpan
  fullSpan: TextSpan
  qualifier: string | null
  qualifierSpan: TextSpan | null
  targetId: string | null
  confidence: SemanticConfidence
}

export type SqlClause = 'with' | 'select' | 'from' | 'join' | 'on' | 'where' | 'groupBy' | 'having' | 'orderBy' | 'limit' | 'unknown'
export type SqlCursorIntentKind = 'relation' | 'column' | 'expression' | 'alias' | 'unknown'

export interface SqlCursorIntent {
  kind: SqlCursorIntentKind
  clause: SqlClause
  scopeId: string | null
  prefix: string
  replaceSpan: TextSpan
  qualifier: string | null
  confidence: SemanticConfidence
}

export interface SqlSemanticAnalysis {
  dialect: SqlSemanticDialectId
  statement: SqlStatementSlice | null
  analysisSpan: TextSpan | null
  tokens: SqlToken[]
  scopes: SqlScope[]
  ctes: SqlCteDefinition[]
  sources: SqlRelationSource[]
  references: SqlReference[]
  cursorIntent: SqlCursorIntent
  confidence: SemanticConfidence
  reasons: string[]
  truncated: boolean
}

export interface AnalyzeSqlOptions {
  sql: string
  cursorOffset?: number
  dialect?: SqlSemanticDialectId | string
  viewport?: TextSpan
  maxAnalysisChars?: number
}
