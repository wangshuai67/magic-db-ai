export interface FrontendBuiltinDbTypeMeta {
  readonly name: string
  readonly displayName: string
  readonly driverClass: string
}

export const FRONTEND_NATIVE_VECTOR_DB_TYPES: readonly FrontendBuiltinDbTypeMeta[] = Object.freeze([
  { name: 'QDRANT', displayName: 'Qdrant', driverClass: '' },
  { name: 'MILVUS', displayName: 'Milvus', driverClass: '' },
  { name: 'WEAVIATE', displayName: 'Weaviate', driverClass: '' },
  { name: 'CHROMA', displayName: 'ChromaDB', driverClass: '' },
])

const REQUIRED_FRONTEND_DB_TYPES: readonly FrontendBuiltinDbTypeMeta[] = Object.freeze([
  { name: 'GREENPLUM', displayName: 'Greenplum', driverClass: 'org.postgresql.Driver' },
  ...FRONTEND_NATIVE_VECTOR_DB_TYPES,
])

function identity(value: string): string {
  return String(value || '').trim().toUpperCase().replace(/[\s_-]+/g, '')
}

/** Keeps API metadata authoritative and only fills entries required by frontend compatibility paths. */
export function mergeRequiredFrontendDbTypes(
  items: readonly FrontendBuiltinDbTypeMeta[],
): FrontendBuiltinDbTypeMeta[] {
  const merged = items.filter(item => item?.name && item?.displayName).map(item => ({ ...item }))
  const known = new Set(merged.flatMap(item => [identity(item.name), identity(item.displayName)]))

  for (const fallback of REQUIRED_FRONTEND_DB_TYPES) {
    if (known.has(identity(fallback.name)) || known.has(identity(fallback.displayName))) continue
    if (fallback.name === 'GREENPLUM') {
      const postgresqlIndex = merged.findIndex(item => identity(item.name) === 'POSTGRESQL')
      if (postgresqlIndex >= 0) {
        merged.splice(postgresqlIndex + 1, 0, { ...fallback })
        continue
      }
    }
    merged.push({ ...fallback })
  }
  return merged
}
