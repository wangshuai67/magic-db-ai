import { describe, expect, it } from 'vitest'
import { analyzeSqlSemantics } from '../../sql/semantic'

function sourceByAlias(result: ReturnType<typeof analyzeSqlSemantics>, alias: string) {
  return result.sources.find(source => source.alias?.normalized === alias)
}

function readReference(result: ReturnType<typeof analyzeSqlSemantics>, kind: string, name: string) {
  return result.references.filter(reference => (
    reference.role === 'read' && reference.kind === kind && reference.normalized === name
  ))
}

describe('analyzeSqlSemantics scopes and references', () => {
  it('models CTE, table, alias and qualified-column references with source spans', () => {
    const sql = [
      'WITH recent AS (',
      '  SELECT o.id, o.user_id',
      '  FROM public.orders AS o',
      '  WHERE o.created_at > $1',
      ')',
      'SELECT r.user_id, u.name',
      'FROM recent r',
      'JOIN users AS u ON u.id = r.user_id;',
    ].join('\n')
    const result = analyzeSqlSemantics({
      sql,
      cursorOffset: sql.indexOf('u.name') + 2,
      dialect: 'postgresql',
    })

    expect(result.confidence).toBe('high')
    expect(result.ctes).toHaveLength(1)
    expect(result.ctes[0].name).toMatchObject({ name: 'recent', normalized: 'recent' })
    expect(result.scopes.map(scope => scope.kind)).toEqual(['query', 'cte'])

    const orders = sourceByAlias(result, 'o')
    const recent = sourceByAlias(result, 'r')
    const users = sourceByAlias(result, 'u')
    expect(orders).toMatchObject({ kind: 'table' })
    expect(orders?.name?.parts.map(part => part.normalized)).toEqual(['public', 'orders'])
    expect(recent).toMatchObject({ kind: 'cte', targetCteId: result.ctes[0].id })
    expect(users).toMatchObject({ kind: 'table' })

    const userIdRefs = readReference(result, 'column', 'user_id')
    expect(userIdRefs.some(reference => reference.qualifier === 'r' && reference.targetId === recent?.id)).toBe(true)
    expect(readReference(result, 'column', 'name')).toEqual([
      expect.objectContaining({ qualifier: 'u', targetId: users?.id, confidence: 'high' }),
    ])

    for (const reference of result.references) {
      expect(reference.span.start).toBeLessThan(reference.span.end)
      expect(sql.slice(reference.span.start, reference.span.end).length).toBeGreaterThan(0)
      expect(sql.slice(reference.fullSpan.start, reference.fullSpan.end).length).toBeGreaterThan(0)
    }
  })

  it('creates a child scope for a derived table and resolves its alias in the parent query', () => {
    const sql = [
      'SELECT sq.id',
      'FROM (SELECT u.id FROM users u WHERE u.active = 1) AS sq',
      'JOIN audit a ON a.user_id = sq.id',
    ].join('\n')
    const result = analyzeSqlSemantics({ sql, cursorOffset: sql.indexOf('sq.id') + 4, dialect: 'mysql' })

    const root = result.scopes.find(scope => scope.parentId === null)
    const child = result.scopes.find(scope => scope.kind === 'subquery')
    const derived = sourceByAlias(result, 'sq')
    expect(child?.parentId).toBe(root?.id)
    expect(derived).toMatchObject({ kind: 'subquery', queryScopeId: child?.id })
    expect(readReference(result, 'column', 'id')).toContainEqual(
      expect.objectContaining({ qualifier: 'sq', targetId: derived?.id, confidence: 'high' }),
    )
  })

  it('resolves a correlated subquery qualifier through the parent scope', () => {
    const sql = [
      'SELECT u.id FROM users u',
      'WHERE EXISTS (',
      '  SELECT 1 FROM orders o WHERE o.user_id = u.id',
      ')',
    ].join('\n')
    const result = analyzeSqlSemantics({ sql, cursorOffset: sql.lastIndexOf('u.id') + 3, dialect: 'postgresql' })
    const users = sourceByAlias(result, 'u')
    const correlated = readReference(result, 'column', 'id').find(reference => (
      reference.qualifier === 'u' && reference.scopeId !== users?.scopeId
    ))

    expect(result.scopes.map(scope => scope.kind)).toEqual(['query', 'subquery'])
    expect(correlated).toMatchObject({ targetId: users?.id, confidence: 'high' })
  })

  it('resolves chained CTE sources to the matching prior definition', () => {
    const sql = [
      'WITH base AS (SELECT u.id FROM users u),',
      'enriched AS (SELECT b.id FROM base b JOIN audit a ON a.user_id = b.id)',
      'SELECT e.id FROM enriched e',
    ].join('\n')
    const result = analyzeSqlSemantics({ sql, cursorOffset: sql.length, dialect: 'postgresql' })
    const [base, enriched] = result.ctes
    const baseSource = sourceByAlias(result, 'b')
    const enrichedSource = sourceByAlias(result, 'e')

    expect(result.scopes.map(scope => scope.kind)).toEqual(['query', 'cte', 'cte'])
    expect(baseSource).toMatchObject({ kind: 'cte', targetCteId: base.id })
    expect(enrichedSource).toMatchObject({ kind: 'cte', targetCteId: enriched.id })
  })

  it('prefers an inner alias over the same alias in a parent scope', () => {
    const sql = [
      'SELECT u.id FROM users u',
      'WHERE EXISTS (SELECT u.id FROM audit_users u WHERE u.id > 0)',
    ].join('\n')
    const result = analyzeSqlSemantics({ sql, cursorOffset: sql.lastIndexOf('u.id') + 3, dialect: 'mysql' })
    const root = result.scopes.find(scope => scope.parentId === null)
    const child = result.scopes.find(scope => scope.kind === 'subquery')
    const outerSource = result.sources.find(source => source.scopeId === root?.id && source.alias?.normalized === 'u')
    const innerSource = result.sources.find(source => source.scopeId === child?.id && source.alias?.normalized === 'u')
    const innerReferences = readReference(result, 'column', 'id').filter(reference => reference.scopeId === child?.id)

    expect(outerSource?.id).not.toBe(innerSource?.id)
    expect(innerReferences).not.toHaveLength(0)
    expect(innerReferences.every(reference => reference.targetId === innerSource?.id)).toBe(true)
  })
})

describe('analyzeSqlSemantics cursor intent', () => {
  it('reports relation intent in FROM and column intent after an alias dot', () => {
    const relationSql = 'SELECT * FROM pub'
    const relation = analyzeSqlSemantics({
      sql: relationSql,
      cursorOffset: relationSql.length,
      dialect: 'postgresql',
    })
    expect(relation.cursorIntent).toMatchObject({
      kind: 'relation',
      clause: 'from',
      prefix: 'pub',
      qualifier: null,
      confidence: 'high',
    })

    const columnSql = 'SELECT u.na FROM users u'
    const cursorOffset = columnSql.indexOf('na') + 2
    const column = analyzeSqlSemantics({ sql: columnSql, cursorOffset, dialect: 'mysql' })
    expect(column.cursorIntent).toMatchObject({
      kind: 'column',
      clause: 'select',
      prefix: 'na',
      qualifier: 'u',
      confidence: 'high',
    })
    expect(columnSql.slice(column.cursorIntent.replaceSpan.start, column.cursorIntent.replaceSpan.end)).toBe('na')
  })
})
