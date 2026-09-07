import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { NavNode } from '../../views/WorkbenchView.vue'

const nosqlApi = vi.hoisted(() => ({
  mongoGetDatabases: vi.fn(),
  mongoGetCollections: vi.fn(),
  mongoGetCollectionInfo: vi.fn(),
  redisGetDatabases: vi.fn(),
  redisScanKeys: vi.fn(),
}))

vi.mock('../../api/nosql', () => nosqlApi)

import {
  loadMongoChildNode,
  loadMongoDatabaseNode,
} from '../../composables/useWorkbenchNoSqlTree'

function loadNodes(
  loader: (node: NavNode, resolve: (nodes: NavNode[]) => void) => Promise<void>,
  node: NavNode,
): Promise<NavNode[]> {
  return new Promise(resolve => void loader(node, resolve))
}

function databaseNode(): NavNode {
  return {
    id: 'db-51-app',
    name: 'app',
    nodeKind: 'database',
    connId: 51,
    dbName: 'app',
    dbType: 'MONGODB_NATIVE',
  }
}

describe('Mongo object tree loader', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('expands a collection to its two predefined metadata children', async () => {
    nosqlApi.mongoGetCollections.mockResolvedValue(['orders'])

    const folders = await loadNodes(loadMongoDatabaseNode, databaseNode())
    const collection = folders[0].children?.[0]
    expect(collection?.nodeKind).toBe('table')

    const metadata = await loadNodes(loadMongoChildNode, collection!)

    expect(metadata.map(node => node.name)).toEqual(['索引', '示例字段'])
    expect(metadata.map(node => node.nodeKind)).toEqual(['meta', 'meta'])
    expect(metadata.map(node => node.metaKey)).toEqual(['indexes', 'sampleFields'])
    expect(nosqlApi.mongoGetCollectionInfo).not.toHaveBeenCalled()
  })

  it('preserves metadata children on collections loaded by pagination', async () => {
    nosqlApi.mongoGetCollections.mockResolvedValue(
      Array.from({ length: 201 }, (_, index) => `collection_${index}`),
    )

    const folders = await loadNodes(loadMongoDatabaseNode, databaseNode())
    const nextPage = await loadNodes(loadMongoChildNode, folders[0])
    expect(nextPage).toHaveLength(1)
    expect(nextPage[0]).toMatchObject({
      name: 'collection_200',
      nodeKind: 'table',
    })

    const metadata = await loadNodes(loadMongoChildNode, nextPage[0])

    expect(metadata.map(node => ({ name: node.name, nodeKind: node.nodeKind, metaKey: node.metaKey }))).toEqual([
      { name: '索引', nodeKind: 'meta', metaKey: 'indexes' },
      { name: '示例字段', nodeKind: 'meta', metaKey: 'sampleFields' },
    ])
  })
})
