import { ElMessage } from 'element-plus'
import {
  mongoGetDatabases, mongoGetCollections, mongoGetCollectionInfo,
  redisGetDatabases, redisScanKeys
} from '../api/nosql'
import type { NavNode } from '../views/WorkbenchView.vue'

const MONGO_TYPES = new Set(['MONGODB', 'MONGODBNATIVE'])
const NOSQL_TYPES = new Set([...MONGO_TYPES, 'REDIS'])

function normalizeDbType(dbType?: string): string {
  return String(dbType || '').trim().toUpperCase().replace(/[\s_-]+/g, '')
}

export function isNoSqlDbType(dbType?: string): boolean {
  return NOSQL_TYPES.has(normalizeDbType(dbType))
}

export function isMongoDbType(dbType?: string): boolean {
  return MONGO_TYPES.has(normalizeDbType(dbType))
}

export function isRedisDbType(dbType?: string): boolean {
  return normalizeDbType(dbType) === 'REDIS'
}

const TABLE_BATCH_SIZE = 200

// ==================== MongoDB ====================

export async function loadMongoConnectionNode(data: NavNode, resolve: (data: NavNode[]) => void) {
  try {
    const dbs = await mongoGetDatabases(data.connId)
    const children = dbs.map(dbName => ({
      id: `db-${data.connId}-${dbName}`,
      name: dbName,
      nodeKind: 'database' as const,
      connId: data.connId,
      dbName,
      dbType: data.dbType,
    }))
    resolve(children)
    return true
  } catch (e: any) {
    ElMessage.error(`MongoDB 加载数据库失败: ${e?.message || '未知错误'}`)
    resolve([])
    return false
  }
}

export async function loadMongoDatabaseNode(data: NavNode, resolve: (data: NavNode[]) => void) {
  try {
    const collections = await mongoGetCollections(data.connId, data.dbName!)
    const idPrefix = `${data.connId}-${data.dbName}`
    const totalCount = collections.length
    const firstBatch = collections.slice(0, TABLE_BATCH_SIZE)

    const collectionChildren = firstBatch.map((col, i): NavNode => ({
      id: `col-${idPrefix}-${i}`,
      name: col,
      nodeKind: 'table' as const,
      connId: data.connId,
      tableKey: col,
      dbName: data.dbName,
      dbType: data.dbType,
      children: (['indexes', 'sampleFields'] as string[]).map((meta, mi): NavNode => ({
        id: `meta-${idPrefix}-${i}-${mi}`,
        name: meta === 'indexes' ? '索引' : '示例字段',
        nodeKind: 'meta' as const,
        connId: data.connId,
        metaKey: meta as any,
        parentTableKey: col,
        parentDbName: data.dbName,
        isLeaf: true,
      }))
    }))

    if (totalCount > TABLE_BATCH_SIZE) {
      collectionChildren.push({
        id: `loadmore-${idPrefix}-0`,
        name: `加载更多…（已显示 ${TABLE_BATCH_SIZE} / ${totalCount.toLocaleString('zh-CN')}）`,
        nodeKind: 'loadMore' as const,
        connId: data.connId,
        dbName: data.dbName,
        isLeaf: true,
      } as NavNode)
    }

    resolve([{
      id: `fold-collections-${idPrefix}`,
      name: totalCount > 0 ? `集合 (${totalCount.toLocaleString('zh-CN')})` : '集合',
      nodeKind: 'folder' as const,
      folderKind: 'tables',
      connId: data.connId,
      dbName: data.dbName,
      dbType: data.dbType,
      allTables: totalCount > TABLE_BATCH_SIZE ? collections : undefined,
      tableBatchSize: totalCount > TABLE_BATCH_SIZE ? TABLE_BATCH_SIZE : undefined,
      children: collectionChildren,
    }])
  } catch (e: any) {
    ElMessage.error(`MongoDB 加载集合失败: ${e?.message || '未知错误'}`)
    resolve([])
  }
}

export async function loadMongoChildNode(data: NavNode, resolve: (data: NavNode[]) => void) {
  if (data.nodeKind === 'meta' && data.metaKey === 'indexes' && data.parentTableKey && data.parentDbName) {
    try {
      const info = await mongoGetCollectionInfo(data.connId, data.parentDbName, data.parentTableKey)
      const children: NavNode[] = info.indexes.map((idx, i) => ({
        id: `idx-${data.connId}-${data.parentDbName}-${data.parentTableKey}-${i}`,
        name: idx.name,
        nodeKind: 'meta' as const,
        connId: data.connId,
        isLeaf: true,
      }))
      resolve(children)
    } catch {
      resolve([])
    }
    return
  }
  if (data.nodeKind === 'meta' && (data.metaKey as any) === 'sampleFields' && data.parentTableKey && data.parentDbName) {
    try {
      const info = await mongoGetCollectionInfo(data.connId, data.parentDbName, data.parentTableKey)
      const children: NavNode[] = info.sampleFields.map((f, i) => ({
        id: `fld-${data.connId}-${data.parentDbName}-${data.parentTableKey}-${i}`,
        name: `${f.name}: ${f.type}`,
        nodeKind: 'meta' as const,
        connId: data.connId,
        isLeaf: true,
      }))
      resolve(children)
    } catch {
      resolve([])
    }
    return
  }
  if (data.nodeKind === 'table' && Array.isArray(data.children)) {
    resolve(data.children)
    return
  }
  if (data.nodeKind === 'folder' && data.folderKind === 'tables' && data.allTables) {
    const offset = data.tableBatchSize || TABLE_BATCH_SIZE
    const nextBatch = data.allTables.slice(offset, offset + TABLE_BATCH_SIZE)
    const idPrefix = `${data.connId}-${data.dbName}`
    const nodes: NavNode[] = nextBatch.map((col, i) => ({
      id: `col-${idPrefix}-${offset + i}`,
      name: col,
      nodeKind: 'table' as const,
      connId: data.connId,
      tableKey: col,
      dbName: data.dbName,
      dbType: data.dbType,
      children: (['indexes', 'sampleFields'] as string[]).map((meta, mi) => ({
        id: `meta-${idPrefix}-${offset + i}-${mi}`,
        name: meta === 'indexes' ? '索引' : '示例字段',
        nodeKind: 'meta' as const,
        connId: data.connId,
        metaKey: meta as any,
        parentTableKey: col,
        parentDbName: data.dbName,
        isLeaf: true,
      }))
    }))
    const newOffset = offset + nextBatch.length
    if (newOffset < data.allTables.length) {
      nodes.push({
        id: `loadmore-${idPrefix}-${offset}`,
        name: `加载更多…（已显示 ${newOffset} / ${data.allTables.length.toLocaleString('zh-CN')}）`,
        nodeKind: 'loadMore' as const,
        connId: data.connId,
        dbName: data.dbName,
        isLeaf: true,
      } as NavNode)
    }
    resolve(nodes)
    return
  }
  if (data.nodeKind === 'folder' && data.folderKind === 'tables' && Array.isArray(data.children)) {
    resolve(data.children)
    return
  }
  resolve([])
}

// ==================== Redis ====================

export const REDIS_TYPE_FOLDERS = [
  { type: 'string', label: 'Strings' },
  { type: 'hash', label: 'Hashes' },
  { type: 'list', label: 'Lists' },
  { type: 'set', label: 'Sets' },
  { type: 'zset', label: 'ZSets' },
  { type: 'stream', label: 'Streams' },
] as const

export const REDIS_SCAN_BATCH = 100

export async function loadRedisConnectionNode(data: NavNode, resolve: (data: NavNode[]) => void) {
  try {
    const dbs = await redisGetDatabases(data.connId)
    const children = dbs.map(db => ({
      id: `db-${data.connId}-${db.index}`,
      name: db.name,
      nodeKind: 'database' as const,
      connId: data.connId,
      dbName: String(db.index),
      dbType: data.dbType,
    }))
    resolve(children)
    return true
  } catch (e: any) {
    ElMessage.error(`Redis 加载数据库失败: ${e?.message || '未知错误'}`)
    resolve([])
    return false
  }
}

export async function loadRedisDatabaseNode(data: NavNode, resolve: (data: NavNode[]) => void) {
  const dbIndex = Number(data.dbName || 0)
  const idPrefix = `${data.connId}-${dbIndex}`
  const folders: NavNode[] = REDIS_TYPE_FOLDERS.map((f, i) => ({
    id: `fold-${f.type}-${idPrefix}-${i}`,
    name: f.label,
    nodeKind: 'folder' as const,
    folderKind: 'tables',
    connId: data.connId,
    dbName: data.dbName,
    dbType: data.dbType,
    isLeaf: false,
    redisCursor: 0,
  }))
  resolve(folders)
}

export async function loadRedisChildNode(data: NavNode, resolve: (data: NavNode[]) => void) {
  if (data.nodeKind === 'folder' && data.folderKind === 'tables') {
    const dbIndex = Number(data.dbName || 0)
    const folderType = REDIS_TYPE_FOLDERS.find(f => data.name === f.label)?.type
    if (!folderType) { resolve([]); return }
    try {
      const children: NavNode[] = []
      if (data.redisLoadedKeys && data.redisLoadedKeys.length > 0) {
        for (const key of data.redisLoadedKeys) {
          children.push({
            id: `key-${data.connId}-${dbIndex}-${folderType}-${key}`,
            name: key,
            nodeKind: 'dbObject' as const,
            objectKind: 'key' as any,
            connId: data.connId,
            dbName: data.dbName,
            dbType: data.dbType,
            tableKey: key,
            isLeaf: true,
          })
        }
        if ((data.redisCursor ?? -1) >= 0) {
          children.push({
            id: `loadmore-${data.connId}-${dbIndex}-${folderType}`,
            name: '加载更多…',
            nodeKind: 'loadMore' as const,
            connId: data.connId,
            dbName: data.dbName,
            dbType: data.dbType,
            isLeaf: true,
          } as NavNode)
        }
        resolve(children)
        return
      }

      let cursor = data.redisCursor ?? 0
      let scanned = 0
      const loadedKeys: string[] = []
      while (scanned < REDIS_SCAN_BATCH && cursor >= 0) {
        const result = await redisScanKeys(data.connId, dbIndex, '*', cursor, REDIS_SCAN_BATCH)
        const keysOfType = result.keys.filter(k => k.type === folderType)
        for (const k of keysOfType) {
          children.push({
            id: `key-${data.connId}-${dbIndex}-${folderType}-${k.key}`,
            name: k.key,
            nodeKind: 'dbObject' as const,
            objectKind: 'key' as any,
            connId: data.connId,
            dbName: data.dbName,
            dbType: data.dbType,
            tableKey: k.key,
            isLeaf: true,
          })
          loadedKeys.push(k.key)
          scanned++
          if (scanned >= REDIS_SCAN_BATCH) break
        }
        cursor = result.finished ? -1 : result.cursor
        if (result.finished) break
      }
      data.redisCursor = cursor
      data.redisLoadedKeys = loadedKeys
      if (cursor >= 0) {
        children.push({
          id: `loadmore-${data.connId}-${dbIndex}-${folderType}`,
          name: '加载更多…',
          nodeKind: 'loadMore' as const,
          connId: data.connId,
          dbName: data.dbName,
          dbType: data.dbType,
          isLeaf: true,
        } as NavNode)
      }
      resolve(children)
    } catch (e: any) {
      ElMessage.error(`Redis 加载 Keys 失败: ${e?.message || '未知错误'}`)
      resolve([])
    }
    return
  }
  if (data.nodeKind === 'loadMore' && isRedisDbType(data.dbType)) {
    resolve([])
    return
  }
  resolve([])
}
