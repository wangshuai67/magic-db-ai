import { ElMessage } from 'element-plus'
import { vectorCollections } from '../api/vector'
import { translateOr } from '../utils/i18nText'
import type { NavNode } from '../views/WorkbenchView.vue'

function normalizeDbType(dbType?: string): string {
  return String(dbType || '').trim().toUpperCase().replace(/[\s_-]+/g, '')
}

const VECTOR_DB_TYPES = new Set(['QDRANT', 'MILVUS', 'WEAVIATE', 'CHROMA', 'CHROMADB'])

export function isVectorDbType(dbType?: string): boolean {
  return VECTOR_DB_TYPES.has(normalizeDbType(dbType))
}

/**
 * 向量数据源连接节点：直接列出 collection 列表。
 * 节点名称 = collection 名；维度通过 `vectorDimension` 携带，树模板渲染 `{dimension}d` 徽标，
 * dimension 为 null 时不渲染徽标（静默降级，不报错）。
 * 加载失败时静默降级为空树 + 错误提示，不阻塞整个工作台。
 */
export async function loadVectorConnectionNode(data: NavNode, resolve: (data: NavNode[]) => void) {
  try {
    const collections = await vectorCollections(data.connId)
    const children: NavNode[] = (collections || []).map(c => ({
      id: `vector-col-${data.connId}-${c.name}`,
      name: c.name,
      nodeKind: 'dbObject' as const,
      objectKind: 'vectorCollection' as any,
      connId: data.connId,
      dbType: data.dbType,
      tableKey: c.name,
      vectorDimension: c.dimension ?? null,
      isLeaf: true,
    }))
    resolve(children)
    return true
  } catch (e: any) {
    ElMessage.error(translateOr('vector.tree.loadFailed', '向量数据库加载 Collections 失败') + `: ${e?.message || '未知错误'}`)
    resolve([])
    return false
  }
}
