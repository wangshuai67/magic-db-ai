import { describe, expect, it } from 'vitest'
import {
  generateLargeSchemaFixture,
  generateLargeSqlFixture,
  generateMongoDocumentFixture,
  generateRedisKeyFixture,
  generateResultRowsFixture,
} from '../../../benchmarks/fixtures'

describe('deterministic benchmark fixtures', () => {
  it('generates byte-for-byte stable SQL for the same seed and distinct SQL for another seed', () => {
    const options = {
      seed: 'fixed-seed',
      statementCount: 3,
      selectedColumnCount: 4,
      joinCount: 2,
      predicateCount: 3,
      cteCount: 1,
    }

    const first = generateLargeSqlFixture(options)
    const second = generateLargeSqlFixture(options)
    const different = generateLargeSqlFixture({ ...options, seed: 'other-seed' })

    expect(first).toEqual(second)
    expect(first.sql).not.toBe(different.sql)
    expect(first.sql.match(/;/g)).toHaveLength(3)
    expect(first.sql.match(/LEFT JOIN/g)).toHaveLength(6)
    expect(first.characterCount).toBe(first.sql.length)
    expect(first.sql).not.toMatch(/password|bearer|sk-/i)
  })

  it('creates an exact schema tree shape and stable node count', () => {
    const options = {
      seed: 42,
      schemaCount: 2,
      tablesPerSchema: 3,
      columnsPerTable: 4,
      indexesPerTable: 2,
    }
    const fixture = generateLargeSchemaFixture(options)

    expect(fixture).toEqual(generateLargeSchemaFixture(options))
    expect(fixture.schemas).toHaveLength(2)
    expect(fixture.schemas[0]?.tables).toHaveLength(3)
    expect(fixture.schemas[0]?.tables[0]?.columns).toHaveLength(4)
    expect(fixture.schemas[0]?.tables[0]?.indexes).toHaveLength(2)
    expect(fixture.estimatedNodeCount).toBe(44)
  })

  it('generates exact result dimensions, repeatable values and configured null cadence', () => {
    const options = { seed: 'rows', rowCount: 4, columnCount: 3, nullEvery: 4, textPayloadLength: 8 }
    const fixture = generateResultRowsFixture(options)

    expect(fixture).toEqual(generateResultRowsFixture(options))
    expect(fixture.columns).toHaveLength(3)
    expect(fixture.rows).toHaveLength(4)
    expect(fixture.rows.flatMap(row => Object.values(row)).filter(value => value === null)).toHaveLength(3)
    expect(fixture.rows[0]?.column_0).toMatch(/^[a-z0-9]{8}_0$/)
  })

  it('provides deterministic Redis and Mongo data without external services', () => {
    const redis = generateRedisKeyFixture({ seed: 'store', keyCount: 5, namespaceCount: 2 })
    const mongo = generateMongoDocumentFixture({ seed: 'store', documentCount: 3, nestedFieldCount: 2 })

    expect(redis).toEqual(generateRedisKeyFixture({ seed: 'store', keyCount: 5, namespaceCount: 2 }))
    expect(new Set(redis).size).toBe(5)
    expect(mongo).toEqual(generateMongoDocumentFixture({ seed: 'store', documentCount: 3, nestedFieldCount: 2 }))
    expect(Object.keys(mongo[0]?.nested ?? {})).toHaveLength(2)
  })

  it('rejects invalid fixture dimensions before allocating data', () => {
    expect(() => generateLargeSqlFixture({ statementCount: 0 })).toThrow('statementCount')
    expect(() => generateLargeSchemaFixture({ indexesPerTable: -1 })).toThrow('indexesPerTable')
    expect(() => generateResultRowsFixture({ rowCount: 1.5 })).toThrow('rowCount')
    expect(() => generateRedisKeyFixture({ namespaceCount: 0 })).toThrow('namespaceCount')
    expect(() => generateMongoDocumentFixture({ documentCount: 0 })).toThrow('documentCount')
  })
})
