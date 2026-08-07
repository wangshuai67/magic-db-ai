import { createSqlDialectAdapter, identifierPartFromText, type SqlDialectAdapter } from './dialect'
import { isIdentifierToken, lastIdentifierPart, parseIdentifierPath } from './identifiers'
import { resolveAnalysisWindow } from './statements'
import { tokenizeSql } from './tokenizer'
import type {
  AnalyzeSqlOptions,
  SemanticConfidence,
  SqlClause,
  SqlCteDefinition,
  SqlCursorIntent,
  SqlIdentifierPart,
  SqlReference,
  SqlRelationSource,
  SqlScope,
  SqlScopeKind,
  SqlSemanticAnalysis,
  SqlToken,
  TextSpan,
} from './types'

const FROM_END_KEYWORDS = new Set(['WHERE', 'GROUP', 'HAVING', 'ORDER', 'LIMIT', 'OFFSET', 'FETCH', 'UNION', 'EXCEPT', 'INTERSECT'])
const JOIN_MODIFIERS = new Set(['INNER', 'LEFT', 'RIGHT', 'FULL', 'OUTER', 'CROSS', 'LATERAL'])
const NON_ALIAS_KEYWORDS = new Set([
  ...FROM_END_KEYWORDS, 'JOIN', 'ON', 'USING', ...JOIN_MODIFIERS,
])
const EXPRESSION_CLAUSES = new Set<SqlClause>(['select', 'on', 'where', 'groupBy', 'having', 'orderBy'])

function lowerConfidence(left: SemanticConfidence, right: SemanticConfidence): SemanticConfidence {
  const order: SemanticConfidence[] = ['low', 'medium', 'high']
  return order[Math.min(order.indexOf(left), order.indexOf(right))]
}

function spanContains(span: TextSpan, offset: number): boolean {
  return offset >= span.start && offset <= span.end
}


function keyword(token: SqlToken | undefined, value?: string): boolean {
  if (!token || token.kind !== 'keyword') return false
  return value ? token.normalized === value : true
}

function clauseAfterKeyword(tokens: readonly SqlToken[], index: number, current: SqlClause): SqlClause {
  const value = tokens[index]?.normalized
  if (value === 'WITH') return 'with'
  if (value === 'SELECT') return 'select'
  if (value === 'FROM') return 'from'
  if (value === 'JOIN') return 'join'
  if (value === 'ON' || value === 'USING') return 'on'
  if (value === 'WHERE') return 'where'
  if (value === 'HAVING') return 'having'
  if (value === 'LIMIT' || value === 'OFFSET' || value === 'FETCH') return 'limit'
  if (value === 'GROUP' && tokens[index + 1]?.normalized === 'BY') return 'groupBy'
  if (value === 'ORDER' && tokens[index + 1]?.normalized === 'BY') return 'orderBy'
  return current
}

interface Parentheses {
  closeByOpen: Map<number, number>
  openByClose: Map<number, number>
  unmatched: boolean
}

function matchParentheses(tokens: readonly SqlToken[]): Parentheses {
  const stack: number[] = []
  const closeByOpen = new Map<number, number>()
  const openByClose = new Map<number, number>()
  let unmatched = false

  tokens.forEach((value, index) => {
    if (value.text === '(') stack.push(index)
    if (value.text !== ')') return
    const open = stack.pop()
    if (open === undefined) {
      unmatched = true
      return
    }
    closeByOpen.set(open, index)
    openByClose.set(index, open)
  })

  return { closeByOpen, openByClose, unmatched: unmatched || stack.length > 0 }
}

class SemanticParser {
  readonly scopes: SqlScope[] = []
  readonly ctes: SqlCteDefinition[] = []
  readonly sources: SqlRelationSource[] = []
  readonly references: SqlReference[] = []
  readonly reasons: string[] = []
  confidence: SemanticConfidence = 'high'

  private scopeCounter = 0
  private cteCounter = 0
  private sourceCounter = 0
  private referenceCounter = 0
  private readonly parsedQueryOpens = new Set<number>()
  private readonly parens: Parentheses

  constructor(
    private readonly tokens: SqlToken[],
    private readonly adapter: SqlDialectAdapter,
    initialConfidence: SemanticConfidence,
  ) {
    this.confidence = initialConfidence
    this.parens = matchParentheses(tokens)
    if (this.parens.unmatched) this.degrade('unbalanced-parentheses')
    if (tokens.some(value => value.closed === false)) this.degrade('unterminated-token')
    if (tokens.some(value => value.kind === 'unknown')) this.degrade('unknown-token', 'medium')
  }

  parse(span: TextSpan): void {
    if (!this.tokens.length) return
    this.parseQuery(0, this.tokens.length, null, 'query', span)
  }

  private degrade(reason: string, confidence: SemanticConfidence = 'low'): void {
    if (!this.reasons.includes(reason)) this.reasons.push(reason)
    this.confidence = lowerConfidence(this.confidence, confidence)
  }

  private createScope(kind: SqlScopeKind, parentId: string | null, span: TextSpan): SqlScope {
    const scope: SqlScope = {
      id: `scope:${this.scopeCounter++}`,
      kind,
      span,
      parentId,
      sourceIds: [],
      cteIds: [],
      confidence: this.confidence,
    }
    this.scopes.push(scope)
    return scope
  }

  private addReference(reference: Omit<SqlReference, 'id'>): SqlReference {
    const value: SqlReference = { id: `ref:${this.referenceCounter++}`, ...reference }
    this.references.push(value)
    return value
  }

  private parseQuery(
    startIndex: number,
    endIndex: number,
    parentId: string | null,
    kind: SqlScopeKind,
    requestedSpan?: TextSpan,
  ): SqlScope {
    const first = this.tokens[startIndex]
    const last = this.tokens[Math.max(startIndex, endIndex - 1)]
    const scopeSpan = requestedSpan ?? {
      start: first?.span.start ?? 0,
      end: last?.span.end ?? first?.span.end ?? 0,
    }
    const scope = this.createScope(kind, parentId, scopeSpan)
    let mainStart = startIndex

    if (keyword(this.tokens[mainStart], 'WITH')) {
      mainStart = this.parseCtes(scope, mainStart, endIndex)
    }

    this.parseSources(scope, mainStart, endIndex)
    this.parseNestedQueries(scope, mainStart, endIndex)
    this.parseColumnReferences(scope, mainStart, endIndex)
    scope.confidence = this.confidence
    return scope
  }

  private parseCtes(scope: SqlScope, startIndex: number, endIndex: number): number {
    let index = startIndex + 1
    if (keyword(this.tokens[index], 'RECURSIVE')) index++

    while (index < endIndex) {
      if (!isIdentifierToken(this.tokens[index])) {
        this.degrade('incomplete-cte', 'medium')
        return index
      }
      const nameToken = this.tokens[index]
      const name = identifierPartFromText(nameToken.text, nameToken.span, this.adapter)
      const cte: SqlCteDefinition = {
        id: `cte:${this.cteCounter++}`,
        scopeId: scope.id,
        name,
        span: name.span,
        querySpan: name.span,
        queryScopeId: null,
      }
      this.ctes.push(cte)
      scope.cteIds.push(cte.id)
      this.addReference({
        scopeId: scope.id,
        kind: 'cte',
        role: 'definition',
        name: name.name,
        normalized: name.normalized,
        span: name.span,
        fullSpan: name.span,
        qualifier: null,
        qualifierSpan: null,
        targetId: cte.id,
        confidence: 'high',
      })
      index++

      if (this.tokens[index]?.text === '(') {
        const columnsClose = this.parens.closeByOpen.get(index)
        if (columnsClose === undefined || columnsClose >= endIndex) {
          this.degrade('incomplete-cte-columns')
          return index
        }
        index = columnsClose + 1
      }

      if (keyword(this.tokens[index], 'AS')) index++
      if (this.tokens[index]?.text !== '(') {
        this.degrade('incomplete-cte-body', 'medium')
        return index
      }
      const close = this.parens.closeByOpen.get(index)
      if (close === undefined || close >= endIndex) {
        this.degrade('incomplete-cte-body')
        return index
      }

      cte.querySpan = { start: this.tokens[index].span.end, end: this.tokens[close].span.start }
      this.parsedQueryOpens.add(index)
      if (index + 1 < close) {
        const child = this.parseQuery(index + 1, close, scope.id, 'cte', cte.querySpan)
        cte.queryScopeId = child.id
      }
      index = close + 1
      if (this.tokens[index]?.text === ',') {
        index++
        continue
      }
      return index
    }
    return index
  }

  private parseSources(scope: SqlScope, startIndex: number, endIndex: number): void {
    let clause: SqlClause = 'unknown'
    let expectSource = false
    const consumed = new Set<number>()

    for (let index = startIndex; index < endIndex; index++) {
      const value = this.tokens[index]
      if (expectSource) {
        const parsed = this.parseSource(scope, index, endIndex, consumed)
        if (parsed) {
          index = parsed - 1
          expectSource = false
          continue
        }
      }
      if (value.text === '(') {
        const close = this.parens.closeByOpen.get(index)
        if (close !== undefined) index = close
        continue
      }

      const previousClause = clause
      clause = clauseAfterKeyword(this.tokens, index, clause)
      if (keyword(value, 'FROM') || keyword(value, 'JOIN')) {
        expectSource = true
        continue
      }
      if (keyword(value) && FROM_END_KEYWORDS.has(value.normalized || '')) {
        expectSource = false
        continue
      }
      if (value.text === ',' && (clause === 'from' || clause === 'join')) {
        expectSource = true
        continue
      }
      if (!expectSource || JOIN_MODIFIERS.has(value.normalized || '')) continue

      if (previousClause === 'from' || previousClause === 'join' || clause === 'from' || clause === 'join') {
        this.degrade('unresolved-relation-source', 'medium')
      }
      expectSource = false
    }
  }

  private parseSource(scope: SqlScope, startIndex: number, endIndex: number, consumed: Set<number>): number | null {
    const first = this.tokens[startIndex]
    if (!first) return null

    if (first.text === '(') {
      const close = this.parens.closeByOpen.get(startIndex)
      if (close === undefined || close >= endIndex) return null
      const childStart = startIndex + 1
      const childFirst = this.tokens[childStart]
      if (!keyword(childFirst, 'SELECT') && !keyword(childFirst, 'WITH')) return null

      this.parsedQueryOpens.add(startIndex)
      const child = this.parseQuery(childStart, close, scope.id, 'subquery', {
        start: first.span.end,
        end: this.tokens[close].span.start,
      })
      const aliasResult = this.parseAlias(close + 1)
      const source: SqlRelationSource = {
        id: `source:${this.sourceCounter++}`,
        scopeId: scope.id,
        kind: 'subquery',
        span: { start: first.span.start, end: aliasResult.alias?.span.end ?? this.tokens[close].span.end },
        name: null,
        alias: aliasResult.alias,
        targetCteId: null,
        queryScopeId: child.id,
      }
      this.sources.push(source)
      scope.sourceIds.push(source.id)
      if (aliasResult.alias) this.addAliasDefinition(scope, source, aliasResult.alias)
      else this.degrade('subquery-without-alias', 'medium')
      return aliasResult.nextIndex
    }

    const parsedPath = parseIdentifierPath(this.tokens, startIndex, this.adapter)
    if (!parsedPath) return null
    parsedPath.tokenIndexes.forEach(value => consumed.add(value))
    const aliasResult = this.parseAlias(parsedPath.nextIndex)
    if (aliasResult.aliasTokenIndex !== null) consumed.add(aliasResult.aliasTokenIndex)
    const cte = this.findVisibleCte(scope.id, lastIdentifierPart(parsedPath.path))
    const source: SqlRelationSource = {
      id: `source:${this.sourceCounter++}`,
      scopeId: scope.id,
      kind: cte ? 'cte' : 'table',
      span: { start: parsedPath.path.span.start, end: aliasResult.alias?.span.end ?? parsedPath.path.span.end },
      name: parsedPath.path,
      alias: aliasResult.alias,
      targetCteId: cte?.id ?? null,
      queryScopeId: cte?.queryScopeId ?? null,
    }
    this.sources.push(source)
    scope.sourceIds.push(source.id)
    const relationName = parsedPath.path.parts[parsedPath.path.parts.length - 1]
    this.addReference({
      scopeId: scope.id,
      kind: cte ? 'cte' : 'table',
      role: 'read',
      name: relationName.name,
      normalized: relationName.normalized,
      span: parsedPath.path.span,
      fullSpan: parsedPath.path.span,
      qualifier: parsedPath.path.parts.length > 1
        ? parsedPath.path.parts.slice(0, -1).map(value => value.name).join('.')
        : null,
      qualifierSpan: parsedPath.path.parts.length > 1
        ? { start: parsedPath.path.parts[0].span.start, end: parsedPath.path.parts[parsedPath.path.parts.length - 2].span.end }
        : null,
      targetId: cte?.id ?? source.id,
      confidence: 'high',
    })
    if (aliasResult.alias) this.addAliasDefinition(scope, source, aliasResult.alias)
    return aliasResult.nextIndex
  }

  private parseAlias(startIndex: number): {
    alias: SqlIdentifierPart | null
    aliasTokenIndex: number | null
    nextIndex: number
  } {
    let index = startIndex
    if (keyword(this.tokens[index], 'AS')) index++
    const value = this.tokens[index]
    if (!isIdentifierToken(value) || (value.kind === 'keyword' && NON_ALIAS_KEYWORDS.has(value.normalized || ''))) {
      return { alias: null, aliasTokenIndex: null, nextIndex: startIndex }
    }
    return {
      alias: identifierPartFromText(value.text, value.span, this.adapter),
      aliasTokenIndex: index,
      nextIndex: index + 1,
    }
  }

  private addAliasDefinition(scope: SqlScope, source: SqlRelationSource, alias: SqlIdentifierPart): void {
    this.addReference({
      scopeId: scope.id,
      kind: 'alias',
      role: 'definition',
      name: alias.name,
      normalized: alias.normalized,
      span: alias.span,
      fullSpan: alias.span,
      qualifier: null,
      qualifierSpan: null,
      targetId: source.id,
      confidence: 'high',
    })
  }

  private parseNestedQueries(scope: SqlScope, startIndex: number, endIndex: number): void {
    for (let index = startIndex; index < endIndex; index++) {
      if (this.tokens[index].text !== '(') continue
      const close = this.parens.closeByOpen.get(index)
      if (close === undefined || close >= endIndex) continue
      if (this.parsedQueryOpens.has(index)) {
        index = close
        continue
      }
      const firstInside = this.tokens[index + 1]
      if (keyword(firstInside, 'SELECT') || keyword(firstInside, 'WITH')) {
        this.parsedQueryOpens.add(index)
        this.parseQuery(index + 1, close, scope.id, 'subquery', {
          start: this.tokens[index].span.end,
          end: this.tokens[close].span.start,
        })
      }
      index = close
    }
  }

  private parseColumnReferences(scope: SqlScope, startIndex: number, endIndex: number): void {
    const sourceTokenSpans = this.sources
      .filter(value => value.scopeId === scope.id)
      .map(value => value.span)
    const cteSpans = this.ctes
      .filter(value => value.scopeId === scope.id)
      .map(value => value.span)
    let clause: SqlClause = 'unknown'

    for (let index = startIndex; index < endIndex; index++) {
      const value = this.tokens[index]
      if (value.text === '(') {
        const close = this.parens.closeByOpen.get(index)
        if (close !== undefined) index = close
        continue
      }
      clause = clauseAfterKeyword(this.tokens, index, clause)
      if (!EXPRESSION_CLAUSES.has(clause)) continue

      if (value.text === '*') {
        this.addReference({
          scopeId: scope.id,
          kind: 'wildcard',
          role: 'read',
          name: '*',
          normalized: '*',
          span: value.span,
          fullSpan: value.span,
          qualifier: null,
          qualifierSpan: null,
          targetId: null,
          confidence: 'medium',
        })
        continue
      }
      if (!isIdentifierToken(value)) continue
      if (sourceTokenSpans.some(span => value.span.start >= span.start && value.span.end <= span.end)) continue
      if (cteSpans.some(span => value.span.start >= span.start && value.span.end <= span.end)) continue

      const path = parseIdentifierPath(this.tokens, index, this.adapter)
      if (!path) continue
      const next = this.tokens[path.nextIndex]
      if (next?.text === '(') {
        index = path.nextIndex - 1
        continue
      }

      if (next?.text === '.' && this.tokens[path.nextIndex + 1]?.text === '*') {
        const qualifierPart = path.path.parts[path.path.parts.length - 1]
        const target = this.findVisibleSource(scope.id, qualifierPart.normalized)
        this.addReference({
          scopeId: scope.id,
          kind: 'alias',
          role: 'read',
          name: qualifierPart.name,
          normalized: qualifierPart.normalized,
          span: qualifierPart.span,
          fullSpan: qualifierPart.span,
          qualifier: null,
          qualifierSpan: null,
          targetId: target?.id ?? null,
          confidence: target ? 'high' : 'low',
        })
        const wildcard = this.tokens[path.nextIndex + 1]
        this.addReference({
          scopeId: scope.id,
          kind: 'wildcard',
          role: 'read',
          name: '*',
          normalized: '*',
          span: wildcard.span,
          fullSpan: { start: path.path.span.start, end: wildcard.span.end },
          qualifier: qualifierPart.name,
          qualifierSpan: qualifierPart.span,
          targetId: target?.id ?? null,
          confidence: target ? 'high' : 'low',
        })
        index = path.nextIndex + 1
        continue
      }

      const parts = path.path.parts
      const column = parts[parts.length - 1]
      const qualifierPart = parts.length > 1 ? parts[parts.length - 2] : null
      const target = qualifierPart ? this.findVisibleSource(scope.id, qualifierPart.normalized) : null
      if (qualifierPart) {
        this.addReference({
          scopeId: scope.id,
          kind: 'alias',
          role: 'read',
          name: qualifierPart.name,
          normalized: qualifierPart.normalized,
          span: qualifierPart.span,
          fullSpan: qualifierPart.span,
          qualifier: null,
          qualifierSpan: null,
          targetId: target?.id ?? null,
          confidence: target ? 'high' : 'low',
        })
      }
      this.addReference({
        scopeId: scope.id,
        kind: 'column',
        role: 'read',
        name: column.name,
        normalized: column.normalized,
        span: column.span,
        fullSpan: path.path.span,
        qualifier: qualifierPart?.name ?? null,
        qualifierSpan: qualifierPart?.span ?? null,
        targetId: target?.id ?? null,
        confidence: qualifierPart ? (target ? 'high' : 'low') : 'medium',
      })
      index = path.nextIndex - 1
    }
  }

  private findVisibleCte(scopeId: string, normalized: string): SqlCteDefinition | null {
    let current: SqlScope | undefined = this.scopes.find(value => value.id === scopeId)
    while (current) {
      const match = current.cteIds
        .map(id => this.ctes.find(value => value.id === id))
        .find(value => value?.name.normalized === normalized)
      if (match) return match
      current = current.parentId ? this.scopes.find(value => value.id === current?.parentId) : undefined
    }
    return null
  }

  private findVisibleSource(scopeId: string, normalized: string): SqlRelationSource | null {
    let current: SqlScope | undefined = this.scopes.find(value => value.id === scopeId)
    while (current) {
      const match = current.sourceIds
        .map(id => this.sources.find(value => value.id === id))
        .find(value => {
          if (!value) return false
          if (value.alias?.normalized === normalized) return true
          return value.name ? lastIdentifierPart(value.name) === normalized : false
        })
      if (match) return match
      current = current.parentId ? this.scopes.find(value => value.id === current?.parentId) : undefined
    }
    return null
  }
}

function emptyCursorIntent(cursorOffset: number): SqlCursorIntent {
  return {
    kind: 'unknown',
    clause: 'unknown',
    scopeId: null,
    prefix: '',
    replaceSpan: { start: cursorOffset, end: cursorOffset },
    qualifier: null,
    confidence: 'low',
  }
}

function inferCursorIntent(
  tokens: readonly SqlToken[],
  scopes: readonly SqlScope[],
  cursorOffset: number,
  adapter: SqlDialectAdapter,
  truncated: boolean,
): SqlCursorIntent {
  const scope = scopes
    .filter(value => spanContains(value.span, cursorOffset))
    .sort((left, right) => (left.span.end - left.span.start) - (right.span.end - right.span.start))[0]
  if (!scope) return emptyCursorIntent(cursorOffset)

  const scopeTokens = tokens.filter(value => value.span.start >= scope.span.start && value.span.end <= scope.span.end)
  let clause: SqlClause = 'unknown'
  let depth = 0
  for (let index = 0; index < scopeTokens.length; index++) {
    const value = scopeTokens[index]
    if (value.span.start >= cursorOffset) break
    if (value.text === '(') depth++
    else if (value.text === ')') depth = Math.max(0, depth - 1)
    else if (depth === 0) clause = clauseAfterKeyword(scopeTokens, index, clause)
  }

  const currentIndex = scopeTokens.findIndex(value => cursorOffset >= value.span.start && cursorOffset <= value.span.end)
  const current = currentIndex >= 0 ? scopeTokens[currentIndex] : undefined
  const prefixToken = current && isIdentifierToken(current) ? current : undefined
  const prefix = prefixToken
    ? prefixToken.text.slice(0, Math.max(0, cursorOffset - prefixToken.span.start))
    : ''
  const replaceSpan = prefixToken?.span ?? { start: cursorOffset, end: cursorOffset }
  const beforeIndex = currentIndex >= 0 ? currentIndex - 1 : scopeTokens.filter(value => value.span.end <= cursorOffset).length - 1
  const dotIndex = prefixToken ? beforeIndex : beforeIndex
  const dot = scopeTokens[dotIndex]
  const qualifierToken = dot?.text === '.' ? scopeTokens[dotIndex - 1] : undefined
  const qualifier = isIdentifierToken(qualifierToken)
    ? identifierPartFromText(qualifierToken.text, qualifierToken.span, adapter).name
    : null

  let kind: SqlCursorIntent['kind'] = 'unknown'
  if (clause === 'from' || clause === 'join') kind = 'relation'
  else if (qualifier) kind = 'column'
  else if (EXPRESSION_CLAUSES.has(clause)) kind = 'column'
  else if (clause !== 'unknown') kind = 'expression'

  return {
    kind,
    clause,
    scopeId: scope.id,
    prefix,
    replaceSpan,
    qualifier,
    confidence: truncated || clause === 'unknown' ? 'low' : 'high',
  }
}

export function analyzeSqlSemantics(options: AnalyzeSqlOptions): SqlSemanticAnalysis {
  const adapter = createSqlDialectAdapter(options.dialect)
  const cursorOffset = Math.max(0, Math.min(options.sql.length, options.cursorOffset ?? 0))
  const window = resolveAnalysisWindow({
    sql: options.sql,
    cursorOffset,
    dialect: adapter.id,
    viewport: options.viewport,
    maxAnalysisChars: options.maxAnalysisChars,
  })

  if (!window) {
    return {
      dialect: adapter.id,
      statement: null,
      analysisSpan: null,
      tokens: [],
      scopes: [],
      ctes: [],
      sources: [],
      references: [],
      cursorIntent: emptyCursorIntent(cursorOffset),
      confidence: 'low',
      reasons: ['no-active-statement'],
      truncated: false,
    }
  }

  const tokens = tokenizeSql(window.text, {
    dialect: adapter.id,
    offset: window.span.start,
    includeTrivia: false,
  })
  const parser = new SemanticParser(tokens, adapter, window.truncated ? 'low' : 'high')
  if (window.truncated) parser.reasons.push('analysis-window-truncated')
  parser.parse(window.span)
  const cursorIntent = inferCursorIntent(tokens, parser.scopes, cursorOffset, adapter, window.truncated)

  return {
    dialect: adapter.id,
    statement: window.statement,
    analysisSpan: window.span,
    tokens,
    scopes: parser.scopes,
    ctes: parser.ctes,
    sources: parser.sources,
    references: parser.references,
    cursorIntent,
    confidence: lowerConfidence(parser.confidence, cursorIntent.confidence === 'low' && cursorIntent.clause === 'unknown' ? 'medium' : 'high'),
    reasons: parser.reasons,
    truncated: window.truncated,
  }
}
