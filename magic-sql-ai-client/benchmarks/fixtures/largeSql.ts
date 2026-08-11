import { assertNonNegativeInteger, assertPositiveInteger, createDeterministicRandom } from './random'

export interface LargeSqlFixtureOptions {
  readonly seed?: string | number
  readonly statementCount?: number
  readonly selectedColumnCount?: number
  readonly joinCount?: number
  readonly predicateCount?: number
  readonly cteCount?: number
}

export interface LargeSqlFixture {
  readonly seed: string
  readonly statementCount: number
  readonly characterCount: number
  readonly sql: string
}

export function generateLargeSqlFixture(options: LargeSqlFixtureOptions = {}): LargeSqlFixture {
  const seed = options.seed ?? 'magicdb-large-sql'
  const statementCount = options.statementCount ?? 40
  const selectedColumnCount = options.selectedColumnCount ?? 16
  const joinCount = options.joinCount ?? 5
  const predicateCount = options.predicateCount ?? 8
  const cteCount = options.cteCount ?? 2

  assertPositiveInteger(statementCount, 'statementCount')
  assertPositiveInteger(selectedColumnCount, 'selectedColumnCount')
  assertNonNegativeInteger(joinCount, 'joinCount')
  assertNonNegativeInteger(predicateCount, 'predicateCount')
  assertNonNegativeInteger(cteCount, 'cteCount')

  const random = createDeterministicRandom(seed)
  const statements = Array.from({ length: statementCount }, (_, statementIndex) => {
    const namespace = `bench_${statementIndex}_${random.token(6)}`
    const ctes = Array.from({ length: cteCount }, (_, cteIndex) => (
      `${namespace}_cte_${cteIndex} AS (\n  SELECT id, category_id, updated_at FROM benchmark.${namespace}_source_${cteIndex} WHERE shard_id = ${random.integer(1, 64)}\n)`
    ))
    const selectColumns = Array.from({ length: selectedColumnCount }, (_, columnIndex) => (
      `t0.metric_${columnIndex} AS metric_${columnIndex}`
    ))
    const joins = Array.from({ length: joinCount }, (_, joinIndex) => (
      `LEFT JOIN benchmark.${namespace}_join_${joinIndex} t${joinIndex + 1} ON t${joinIndex + 1}.parent_id = t0.id AND t${joinIndex + 1}.shard_id = ${random.integer(1, 64)}`
    ))
    const predicates = Array.from({ length: predicateCount }, (_, predicateIndex) => (
      `t0.filter_${predicateIndex} >= ${random.integer(0, 100_000)}`
    ))
    const withClause = ctes.length > 0 ? `WITH ${ctes.join(',\n')}\n` : ''
    const whereClause = predicates.length > 0 ? `\nWHERE ${predicates.join('\n  AND ')}` : ''

    return `${withClause}SELECT\n  ${selectColumns.join(',\n  ')}\nFROM benchmark.${namespace}_fact t0\n${joins.join('\n')}${whereClause}\nORDER BY t0.updated_at DESC, t0.id\nLIMIT ${random.integer(100, 1_000)};`
  })
  const sql = statements.join('\n\n')

  return {
    seed: String(seed),
    statementCount,
    characterCount: sql.length,
    sql,
  }
}
