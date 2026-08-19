/**
 * Qdrant "REST 语句"请求模板生成。
 *
 * 独立成纯函数模块（不依赖组件实例），供 VectorBrowserTab 与单测共用。
 * 交互设计参照上游项目的 VectorBrowser.vue：browse/search 两模式，
 * `with_payload: true` 取业务字段、`with_vector: false` 刻意不取向量列。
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

/**
 * 生成默认请求文本：
 * - browse: `POST /collections/{c}/points/scroll` + limit/with_payload/with_vector
 * - search: `POST /collections/{c}/points/search` + vector/limit(topK)/with_payload/with_vector
 *
 * search 模式的向量：用户已填合法 JSON 就用用户的，否则按维度生成示例向量。
 * 维度为 null 不阻塞 search——向量由用户手填（dimensions 仅影响示例向量长度）。
 */
export function buildVectorRequestText(opts: {
  collection: string
  mode: VectorOperationMode
  dimension?: number | null
  vectorText?: string
  topK?: number
  browseLimit?: number
}): string {
  const collectionPath = vectorPathSegment(opts.collection)
  if (opts.mode === 'search') {
    const vector = parseVector(opts.vectorText || '') ?? sampleVector(opts.dimension)
    const limit = opts.topK && opts.topK > 0 ? Math.floor(opts.topK) : VECTOR_DEFAULT_TOP_K
    const body = { vector, limit, with_payload: true, with_vector: false }
    return `POST /collections/${collectionPath}/points/search\n${JSON.stringify(body, null, 2)}`
  }
  const limit = opts.browseLimit && opts.browseLimit > 0 ? Math.floor(opts.browseLimit) : VECTOR_BROWSE_LIMIT
  const body = { limit, with_payload: true, with_vector: false }
  return `POST /collections/${collectionPath}/points/scroll\n${JSON.stringify(body, null, 2)}`
}

/** 维度徽标文案：dimension 为 null/undefined 时不显示徽标 */
export function formatDimensionBadge(dimension?: number | null): string | null {
  return dimension != null && dimension > 0 ? `${dimension}d` : null
}
