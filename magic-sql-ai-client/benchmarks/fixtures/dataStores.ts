import { assertPositiveInteger, createDeterministicRandom } from './random'

export interface RedisKeyFixtureOptions {
  readonly seed?: string | number
  readonly keyCount?: number
  readonly namespaceCount?: number
}

export function generateRedisKeyFixture(options: RedisKeyFixtureOptions = {}): readonly string[] {
  const seed = options.seed ?? 'magicdb-redis-keys'
  const keyCount = options.keyCount ?? 50_000
  const namespaceCount = options.namespaceCount ?? 12
  assertPositiveInteger(keyCount, 'keyCount')
  assertPositiveInteger(namespaceCount, 'namespaceCount')

  const random = createDeterministicRandom(seed)
  return Array.from({ length: keyCount }, (_, index) => (
    `bench:namespace_${index % namespaceCount}:key_${index}:${random.token(10)}`
  ))
}

export interface MongoDocumentFixtureOptions {
  readonly seed?: string | number
  readonly documentCount?: number
  readonly nestedFieldCount?: number
}

export interface MongoDocumentFixture {
  readonly _id: string
  readonly sequence: number
  readonly active: boolean
  readonly score: number
  readonly nested: Readonly<Record<string, string>>
}

export function generateMongoDocumentFixture(
  options: MongoDocumentFixtureOptions = {},
): readonly MongoDocumentFixture[] {
  const seed = options.seed ?? 'magicdb-mongo-documents'
  const documentCount = options.documentCount ?? 20_000
  const nestedFieldCount = options.nestedFieldCount ?? 8
  assertPositiveInteger(documentCount, 'documentCount')
  assertPositiveInteger(nestedFieldCount, 'nestedFieldCount')

  const random = createDeterministicRandom(seed)
  return Array.from({ length: documentCount }, (_, sequence): MongoDocumentFixture => ({
    _id: `bench_${sequence}_${random.token(12)}`,
    sequence,
    active: random.next() >= 0.5,
    score: random.integer(0, 1_000_000),
    nested: Object.fromEntries(Array.from({ length: nestedFieldCount }, (_, fieldIndex) => (
      [`field_${fieldIndex}`, random.token(16)]
    ))),
  }))
}
