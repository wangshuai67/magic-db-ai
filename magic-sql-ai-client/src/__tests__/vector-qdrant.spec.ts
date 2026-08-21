import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  vectorCollections: vi.fn(),
  vectorCollectionDetail: vi.fn(),
  vectorQuery: vi.fn(),
  vectorTestConnection: vi.fn(),
  messageError: vi.fn(),
}))

vi.mock('../api/vector', () => ({
  vectorCollections: mocks.vectorCollections,
  vectorCollectionDetail: mocks.vectorCollectionDetail,
  vectorQuery: mocks.vectorQuery,
  vectorTestConnection: mocks.vectorTestConnection,
}))

vi.mock('element-plus', async (importOriginal) => {
  const actual = await importOriginal<typeof import('element-plus')>()
  return { ...actual, ElMessage: { ...actual.ElMessage, error: mocks.messageError } }
})

import {
  buildVectorRequestText,
  formatDimensionBadge,
  parseVector,
  sampleVector,
  VECTOR_BROWSE_LIMIT,
  VECTOR_DEFAULT_TOP_K,
} from '../modules/vector/requestTemplates'
import { isVectorDbType, loadVectorConnectionNode } from '../composables/useWorkbenchVectorTree'
import { isRelationalToolUnsupportedDbType } from '../utils/dbTypeGuards'
import {
  DATABASE_PRIMARY_CATEGORY_ORDER,
  getDatabasePrimaryCategoryLabel,
  groupDatabasePresentations,
  resolveDatabasePresentation,
} from '../catalog/databasePresentation'
import type { NavNode } from '../views/WorkbenchView.vue'

/** 拆出模板第二行起的 JSON body */
function bodyOf(requestText: string): Record<string, unknown> {
  const newline = requestText.indexOf('\n')
  expect(newline, requestText).toBeGreaterThan(0)
  return JSON.parse(requestText.slice(newline + 1))
}

describe('向量数据库请求模板生成', () => {
  it('browse 模式生成 scroll 语句（limit 50 + with_payload + with_vector:false）', () => {
    const text = buildVectorRequestText({ collection: 'docs', mode: 'browse' })

    expect(text.startsWith('POST /collections/docs/points/scroll\n')).toBe(true)
    expect(bodyOf(text)).toEqual({ limit: VECTOR_BROWSE_LIMIT, with_payload: true, with_vector: false })
    expect(VECTOR_BROWSE_LIMIT).toBe(50)
  })

  it('search 模式生成 search 语句（手填向量 + topK + with_payload + with_vector:false）', () => {
    const text = buildVectorRequestText({
      collection: 'docs',
      mode: 'search',
      vectorText: '[0.1, 0.2]',
      topK: 5,
    })

    expect(text.startsWith('POST /collections/docs/points/search\n')).toBe(true)
    expect(bodyOf(text)).toEqual({ vector: [0.1, 0.2], limit: 5, with_payload: true, with_vector: false })
  })

  it('search 模式未填向量时按维度生成示例向量；维度为 null 退 4 维', () => {
    const withDim = bodyOf(buildVectorRequestText({ collection: 'c', mode: 'search', dimension: 3 }))
    expect(withDim.vector).toEqual([0.1, 0.2, 0.3])
    expect(withDim.limit).toBe(VECTOR_DEFAULT_TOP_K)

    const noDim = bodyOf(buildVectorRequestText({ collection: 'c', mode: 'search', dimension: null }))
    expect(noDim.vector).toEqual(sampleVector(null))
    expect((noDim.vector as number[]).length).toBe(4)
  })

  it('search 模式非法向量 JSON 回落示例向量', () => {
    const body = bodyOf(buildVectorRequestText({ collection: 'c', mode: 'search', vectorText: 'not-json', dimension: 2 }))
    expect(body.vector).toEqual([0.1, 0.2])
    expect(parseVector('not-json')).toBeUndefined()
    expect(parseVector('[]')).toBeUndefined()
    expect(parseVector('[0.5, "x"]')).toBeUndefined()
  })

  it('collection 名 percent-encode，防止路径注入', () => {
    const text = buildVectorRequestText({ collection: 'my coll/ection', mode: 'browse' })
    expect(text.startsWith('POST /collections/my%20coll%2Fection/points/scroll\n')).toBe(true)
  })

  it('按产品生成 browse/search 请求并保持旧 tab 默认 Qdrant', () => {
    expect(buildVectorRequestText({ collection: 'docs', mode: 'browse' }))
      .toContain('/collections/docs/points/scroll')

    const milvus = buildVectorRequestText({ collection: 'docs', dbType: 'MILVUS', mode: 'search', vectorText: '[1,2]', topK: 3 })
    expect(milvus).toContain('POST /v2/vectordb/entities/search')
    expect(bodyOf(milvus)).toMatchObject({ dbName: 'default', collectionName: 'docs', data: [[1, 2]], limit: 3 })

    const weaviate = buildVectorRequestText({ collection: 'Article', dbType: 'WEAVIATE', mode: 'search', vectorText: '[1,2]' })
    expect(weaviate).toContain('POST /v1/graphql')
    expect(String(bodyOf(weaviate).query)).toContain('Article(limit: 10, nearVector: {vector: [1,2]})')

    const chroma = buildVectorRequestText({ collection: 'docs/a', dbType: 'ChromaDB', mode: 'browse' })
    expect(chroma).toContain('/collections/docs%2Fa/get')
    expect(bodyOf(chroma)).toEqual({ limit: 50, offset: 0, include: ['documents', 'metadatas'] })
  })
})

describe('维度徽标', () => {
  it('dimension 为 null/undefined/0 时不渲染徽标', () => {
    expect(formatDimensionBadge(null)).toBeNull()
    expect(formatDimensionBadge(undefined)).toBeNull()
    expect(formatDimensionBadge(0)).toBeNull()
  })

  it('dimension 有效时渲染 `{n}d`', () => {
    expect(formatDimensionBadge(128)).toBe('128d')
    expect(formatDimensionBadge(1536)).toBe('1536d')
  })
})

describe('向量元数据树', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  const connNode = { id: 'conn-7', name: 'qdrant-local', nodeKind: 'conn', connId: 7, dbType: 'QDRANT' } as NavNode

  it('连接节点展开为 collection 列表并携带维度（null 原样保留）', async () => {
    mocks.vectorCollections.mockResolvedValue([
      { name: 'docs', dimension: 128 },
      { name: 'empty-coll', dimension: null },
    ])
    const resolved: NavNode[][] = []
    const loaded = await loadVectorConnectionNode(connNode, children => resolved.push(children))

    expect(loaded).toBe(true)
    expect(mocks.vectorCollections).toHaveBeenCalledWith(7)
    expect(resolved).toHaveLength(1)
    const [children] = resolved
    expect(children.map(n => n.name)).toEqual(['docs', 'empty-coll'])
    expect(children[0]).toMatchObject({
      nodeKind: 'dbObject',
      objectKind: 'vectorCollection',
      connId: 7,
      tableKey: 'docs',
      vectorDimension: 128,
      isLeaf: true,
    })
    // dimension 为 null：徽标不显示（vectorDimension 为 null 且 formatDimensionBadge 返回 null）
    expect(children[1].vectorDimension).toBeNull()
    expect(formatDimensionBadge(children[1].vectorDimension)).toBeNull()
  })

  it('加载失败静默降级为空树 + 错误提示，返回 false 不阻塞工作台', async () => {
    mocks.vectorCollections.mockRejectedValue(new Error('connect refused'))
    const resolved: NavNode[][] = []
    const loaded = await loadVectorConnectionNode(connNode, children => resolved.push(children))

    expect(loaded).toBe(false)
    expect(resolved).toEqual([[]])
    expect(mocks.messageError).toHaveBeenCalledTimes(1)
    expect(mocks.messageError.mock.calls[0][0]).toContain('connect refused')
  })

  it('isVectorDbType 识别四种向量库（大小写与分隔符归一化）', () => {
    for (const dbType of ['QDRANT', 'Qdrant', 'MILVUS', 'Weaviate', 'CHROMA', 'ChromaDB']) {
      expect(isVectorDbType(dbType)).toBe(true)
    }
    expect(isVectorDbType('MYSQL')).toBe(false)
    expect(isVectorDbType(undefined)).toBe(false)
  })
})

describe('类型注册', () => {
  it('四种向量库豁免关系型工具（格式化 / ER 图等）', () => {
    for (const dbType of ['QDRANT', 'MILVUS', 'WEAVIATE', 'CHROMA', 'ChromaDB']) {
      expect(isRelationalToolUnsupportedDbType(dbType)).toBe(true)
    }
    expect(isRelationalToolUnsupportedDbType('MYSQL')).toBe(false)
  })

  it('四种向量库属于 vector 分类且有展示条目', () => {
    const vectorGroup = groupDatabasePresentations().find(g => g.primaryCategory === 'vector')
    expect(vectorGroup?.items.map(i => i.dbType)).toEqual(['QDRANT', 'MILVUS', 'WEAVIATE', 'CHROMA'])
    for (const dbType of ['QDRANT', 'MILVUS', 'WEAVIATE', 'CHROMA']) {
      expect(resolveDatabasePresentation(dbType).primaryCategory).toBe('vector')
    }
    expect(resolveDatabasePresentation('ChromaDB').dbType).toBe('CHROMA')
    expect(DATABASE_PRIMARY_CATEGORY_ORDER).toContain('vector')
    expect(getDatabasePrimaryCategoryLabel('vector')).toBe('向量数据库')
  })
})
