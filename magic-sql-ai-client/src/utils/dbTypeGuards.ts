const NON_RELATIONAL_TOOL_TYPES = new Set([
  'MONGODB',
  'MONGODBNATIVE',
  'MONGODB_NATIVE',
  'REDIS',
  'KAFKA',
  'ZOOKEEPER',
  'RABBITMQ',
  'ROCKETMQ',
  'PULSAR',
  'ELASTICSEARCH',
  'NEO4J',
  'ARANGODB',
  'QDRANT',
  'MILVUS',
  'WEAVIATE',
  'CHROMA',
  'CHROMADB',
])

export function normalizeDbTypeName(dbType?: string): string {
  return String(dbType || '').trim().toUpperCase().replace(/[\s-]+/g, '_')
}

export function isRelationalToolUnsupportedDbType(dbType?: string): boolean {
  const normalized = normalizeDbTypeName(dbType)
  return NON_RELATIONAL_TOOL_TYPES.has(normalized) || NON_RELATIONAL_TOOL_TYPES.has(normalized.replace(/_/g, ''))
}

export function relationalToolUnsupportedMessage(dbType?: string): string {
  const label = dbType || '当前数据源'
  return `${label} 不支持关系型数据库工具，请使用对应的 NoSQL/Kafka 专用能力。`
}
