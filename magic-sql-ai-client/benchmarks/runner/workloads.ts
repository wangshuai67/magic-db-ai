import {
  generateLargeSchemaFixture,
  generateLargeSqlFixture,
  generateMongoDocumentFixture,
  generateRedisKeyFixture,
  generateResultRowsFixture,
} from '../fixtures'
import type { LocalBenchmarkWorkloadConfig, LocalBenchmarkWorkloadId } from './config'

export interface PreparedBenchmarkWorkload {
  readonly id: LocalBenchmarkWorkloadId
  readonly name: string
  readonly unit: 'ms'
  readonly run: () => number
}

function readIntegerOption(
  config: LocalBenchmarkWorkloadConfig,
  key: string,
  fallback: number,
  allowZero = false,
): number {
  const value = config.options?.[key] ?? fallback
  const minimum = allowZero ? 0 : 1
  if (!Number.isInteger(value) || (value as number) < minimum) {
    throw new RangeError(`${config.id}.${key} must be an integer greater than or equal to ${minimum}`)
  }
  return value as number
}

function workloadSeed(suiteSeed: string, workloadId: LocalBenchmarkWorkloadId): string {
  return `${suiteSeed}:${workloadId}`
}

const workloadNames: Record<LocalBenchmarkWorkloadId, string> = {
  'fixture.large-sql.generate': 'Generate deterministic large SQL fixture',
  'fixture.large-schema.generate': 'Generate deterministic large schema fixture',
  'fixture.result-rows.generate': 'Generate deterministic result rows fixture',
  'fixture.redis-keys.generate': 'Generate deterministic Redis key fixture',
  'fixture.mongo-documents.generate': 'Generate deterministic Mongo document fixture',
}

export function prepareBenchmarkWorkload(
  config: LocalBenchmarkWorkloadConfig,
  suiteSeed: string,
): PreparedBenchmarkWorkload {
  const seed = workloadSeed(suiteSeed, config.id)
  const name = workloadNames[config.id]

  switch (config.id) {
    case 'fixture.large-sql.generate':
      return {
        id: config.id,
        name,
        unit: 'ms',
        run: () => generateLargeSqlFixture({
          seed,
          statementCount: readIntegerOption(config, 'statementCount', 40),
          selectedColumnCount: readIntegerOption(config, 'selectedColumnCount', 16),
          joinCount: readIntegerOption(config, 'joinCount', 5, true),
          predicateCount: readIntegerOption(config, 'predicateCount', 8, true),
          cteCount: readIntegerOption(config, 'cteCount', 2, true),
        }).characterCount,
      }
    case 'fixture.large-schema.generate':
      return {
        id: config.id,
        name,
        unit: 'ms',
        run: () => generateLargeSchemaFixture({
          seed,
          schemaCount: readIntegerOption(config, 'schemaCount', 8),
          tablesPerSchema: readIntegerOption(config, 'tablesPerSchema', 80),
          columnsPerTable: readIntegerOption(config, 'columnsPerTable', 24),
          indexesPerTable: readIntegerOption(config, 'indexesPerTable', 3, true),
        }).estimatedNodeCount,
      }
    case 'fixture.result-rows.generate':
      return {
        id: config.id,
        name,
        unit: 'ms',
        run: () => {
          const fixture = generateResultRowsFixture({
            seed,
            rowCount: readIntegerOption(config, 'rowCount', 10_000),
            columnCount: readIntegerOption(config, 'columnCount', 20),
            nullEvery: readIntegerOption(config, 'nullEvery', 17, true),
            textPayloadLength: readIntegerOption(config, 'textPayloadLength', 24),
          })
          return fixture.rows.length * fixture.columns.length
        },
      }
    case 'fixture.redis-keys.generate':
      return {
        id: config.id,
        name,
        unit: 'ms',
        run: () => generateRedisKeyFixture({
          seed,
          keyCount: readIntegerOption(config, 'keyCount', 50_000),
          namespaceCount: readIntegerOption(config, 'namespaceCount', 12),
        }).length,
      }
    case 'fixture.mongo-documents.generate':
      return {
        id: config.id,
        name,
        unit: 'ms',
        run: () => generateMongoDocumentFixture({
          seed,
          documentCount: readIntegerOption(config, 'documentCount', 20_000),
          nestedFieldCount: readIntegerOption(config, 'nestedFieldCount', 8),
        }).length,
      }
  }
}
