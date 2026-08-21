/**
 * 向量数据库“REST 语句”请求模板生成。
 *
 * 独立成纯函数模块（不依赖组件实例），供 VectorBrowserTab 与单测共用。
 * browse/search 默认不返回原始向量，避免大结果集拖慢结果区。
 */

export type VectorOperationMode = 'browse' | 'search'

export const VECTOR_BROWSE_LIMIT = 50
export const VECTOR_DEFAULT_TOP_K = 10

/** collection 名一律 percent-encode，防止路径注入与特殊字符 404 */
export function vectorPathSegment(value: string): string {
  return encodeURIComponent(value || 'collection')
}

/** 按已知维度生成示例向量 [0.1, 0.2, ...]；维度未知时退 4 维 */
export function sampleVector(dimension?: number | null): number[] {
  const dim = dimension && dimension > 0 ? dimension : 4
  return Array.from({ length: dim }, (_, i) => parseFloat(((i + 1) / 10).toFixed(1)))
}

/** 解析用户手填的向量 JSON；非数组 / 空数组 / 非法 JSON 一律返回 undefined */
export function parseVector(input: string): number[] | undefined {
  try {
    const parsed = JSON.parse(input)
    if (Array.isArray(parsed) && parsed.length > 0 && parsed.every(v => typeof v === 'number')) {
      return parsed
    }
  } catch { /* not JSON */ }
  return undefined
}

function normalizeVectorDbType(dbType?: string): string {
  return String(dbType || 'QDRANT').trim().toUpperCase().replace(/[\s_-]+/g, '')
}

function positiveInteger(value: number | undefined, fallback: number): number {
  return value && value > 0 ? Math.floor(value) : fallback
}

/**
 * 生成各产品最小 browse/search 请求文本。未传 dbType 时按 Qdrant 处理，兼容旧持久化 tab。
 */
export function buildVectorRequestText(opts: {
  collection: string
  mode: VectorOperationMode
  dbType?: string
  dimension?: number | null
  vectorText?: string
  topK?: number
  browseLimit?: number
}): string {
  const dbType = normalizeVectorDbType(opts.dbType)
  const collectionPath = vectorPathSegment(opts.collection)
  const vector = parseVector(opts.vectorText || '') ?? sampleVector(opts.dimension)
  const limit = positiveInteger(
    opts.mode === 'search' ? opts.topK : opts.browseLimit,
    opts.mode === 'search' ? VECTOR_DEFAULT_TOP_K : VECTOR_BROWSE_LIMIT,
  )

  if (dbType === 'MILVUS') {
    const endpoint = opts.mode === 'search' ? 'search' : 'query'
    const body = opts.mode === 'search'
      ? { dbName: 'default', collectionName: opts.collection, data: [vector], limit, outputFields: ['*'] }
      : { dbName: 'default', collectionName: opts.collection, filter: '', limit, offset: 0, outputFields: ['*'] }
    return `POST /v2/vectordb/entities/${endpoint}\n${JSON.stringify(body, null, 2)}`
  }

  if (dbType === 'WEAVIATE') {
    if (opts.mode === 'browse') {
      return `GET /v1/objects?class=${encodeURIComponent(opts.collection)}&limit=${limit}&offset=0`
    }
    const className = opts.collection.replace(/[^A-Za-z0-9_]/g, '_') || 'Collection'
    const query = `{ Get { ${className}(limit: ${limit}, nearVector: {vector: [${vector.join(',')}]}) { _additional { distance id } } } }`
    return `POST /v1/graphql\n${JSON.stringify({ query }, null, 2)}`
  }

  if (dbType === 'CHROMA' || dbType === 'CHROMADB') {
    const endpoint = opts.mode === 'search' ? 'query' : 'get'
    const body = opts.mode === 'search'
      ? { query_embeddings: [vector], n_results: limit, include: ['documents', 'metadatas', 'distances'] }
      : { limit, offset: 0, include: ['documents', 'metadatas'] }
    return `POST /api/v2/tenants/default_tenant/databases/default_database/collections/${collectionPath}/${endpoint}\n${JSON.stringify(body, null, 2)}`
  }

  if (opts.mode === 'search') {
    const body = { vector, limit, with_payload: true, with_vector: false }
    return `POST /collections/${collectionPath}/points/search\n${JSON.stringify(body, null, 2)}`
  }
  const body = { limit, with_payload: true, with_vector: false }
  return `POST /collections/${collectionPath}/points/scroll\n${JSON.stringify(body, null, 2)}`
}

/** 维度徽标文案：dimension 为 null/undefined 时不显示徽标 */
export function formatDimensionBadge(dimension?: number | null): string | null {
  return dimension != null && dimension > 0 ? `${dimension}d` : null
}
