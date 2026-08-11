import { assertNonNegativeInteger, assertPositiveInteger, createDeterministicRandom } from './random'

export interface SchemaColumnFixture {
  readonly name: string
  readonly dataType: string
  readonly nullable: boolean
}

export interface SchemaIndexFixture {
  readonly name: string
  readonly columns: readonly string[]
  readonly unique: boolean
}

export interface SchemaTableFixture {
  readonly name: string
  readonly columns: readonly SchemaColumnFixture[]
  readonly indexes: readonly SchemaIndexFixture[]
}

export interface SchemaNamespaceFixture {
  readonly name: string
  readonly tables: readonly SchemaTableFixture[]
}

export interface LargeSchemaFixtureOptions {
  readonly seed?: string | number
  readonly schemaCount?: number
  readonly tablesPerSchema?: number
  readonly columnsPerTable?: number
  readonly indexesPerTable?: number
}

export interface LargeSchemaFixture {
  readonly seed: string
  readonly estimatedNodeCount: number
  readonly schemas: readonly SchemaNamespaceFixture[]
}

export function generateLargeSchemaFixture(options: LargeSchemaFixtureOptions = {}): LargeSchemaFixture {
  const seed = options.seed ?? 'magicdb-large-schema'
  const schemaCount = options.schemaCount ?? 8
  const tablesPerSchema = options.tablesPerSchema ?? 80
  const columnsPerTable = options.columnsPerTable ?? 24
  const indexesPerTable = options.indexesPerTable ?? 3

  assertPositiveInteger(schemaCount, 'schemaCount')
  assertPositiveInteger(tablesPerSchema, 'tablesPerSchema')
  assertPositiveInteger(columnsPerTable, 'columnsPerTable')
  assertNonNegativeInteger(indexesPerTable, 'indexesPerTable')

  const random = createDeterministicRandom(seed)
  const dataTypes = ['BIGINT', 'VARCHAR(255)', 'TIMESTAMP', 'DECIMAL(18,4)', 'BOOLEAN', 'JSON'] as const
  const schemas = Array.from({ length: schemaCount }, (_, schemaIndex): SchemaNamespaceFixture => ({
    name: `schema_${schemaIndex}_${random.token(5)}`,
    tables: Array.from({ length: tablesPerSchema }, (_, tableIndex): SchemaTableFixture => {
      const columns = Array.from({ length: columnsPerTable }, (_, columnIndex): SchemaColumnFixture => ({
        name: `column_${columnIndex}_${random.token(4)}`,
        dataType: random.pick(dataTypes),
        nullable: columnIndex !== 0 && random.next() >= 0.25,
      }))
      const indexes = Array.from({ length: indexesPerTable }, (_, indexIndex): SchemaIndexFixture => ({
        name: `idx_${tableIndex}_${indexIndex}_${random.token(4)}`,
        columns: [columns[random.integer(0, columns.length - 1)]?.name ?? columns[0]?.name ?? 'id'],
        unique: indexIndex === 0 && random.next() >= 0.5,
      }))
      return {
        name: `table_${tableIndex}_${random.token(5)}`,
        columns,
        indexes,
      }
    }),
  }))
  const tableCount = schemaCount * tablesPerSchema
  const estimatedNodeCount = schemaCount
    + tableCount
    + tableCount * columnsPerTable
    + tableCount * indexesPerTable

  return { seed: String(seed), estimatedNodeCount, schemas }
}
