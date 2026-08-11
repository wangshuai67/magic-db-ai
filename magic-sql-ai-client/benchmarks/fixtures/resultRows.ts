import { assertNonNegativeInteger, assertPositiveInteger, createDeterministicRandom } from './random'

export type ResultFixtureValue = string | number | boolean | null

export interface ResultColumnFixture {
  readonly field: string
  readonly dataType: 'string' | 'number' | 'boolean'
}

export interface ResultRowsFixtureOptions {
  readonly seed?: string | number
  readonly rowCount?: number
  readonly columnCount?: number
  readonly nullEvery?: number
  readonly textPayloadLength?: number
}

export interface ResultRowsFixture {
  readonly seed: string
  readonly columns: readonly ResultColumnFixture[]
  readonly rows: readonly Readonly<Record<string, ResultFixtureValue>>[]
}

export function generateResultRowsFixture(options: ResultRowsFixtureOptions = {}): ResultRowsFixture {
  const seed = options.seed ?? 'magicdb-result-rows'
  const rowCount = options.rowCount ?? 10_000
  const columnCount = options.columnCount ?? 20
  const nullEvery = options.nullEvery ?? 17
  const textPayloadLength = options.textPayloadLength ?? 24

  assertPositiveInteger(rowCount, 'rowCount')
  assertPositiveInteger(columnCount, 'columnCount')
  assertNonNegativeInteger(nullEvery, 'nullEvery')
  assertPositiveInteger(textPayloadLength, 'textPayloadLength')

  const random = createDeterministicRandom(seed)
  const types = ['string', 'number', 'boolean'] as const
  const columns = Array.from({ length: columnCount }, (_, columnIndex): ResultColumnFixture => ({
    field: `column_${columnIndex}`,
    dataType: types[columnIndex % types.length] as ResultColumnFixture['dataType'],
  }))
  const rows = Array.from({ length: rowCount }, (_, rowIndex): Readonly<Record<string, ResultFixtureValue>> => (
    Object.fromEntries(columns.map((column, columnIndex): [string, ResultFixtureValue] => {
      if (nullEvery > 0 && (rowIndex * columnCount + columnIndex + 1) % nullEvery === 0) {
        return [column.field, null]
      }
      if (column.dataType === 'number') {
        return [column.field, random.integer(0, 1_000_000)]
      }
      if (column.dataType === 'boolean') {
        return [column.field, random.next() >= 0.5]
      }
      return [column.field, `${random.token(textPayloadLength)}_${rowIndex}`]
    }))
  ))

  return { seed: String(seed), columns, rows }
}
