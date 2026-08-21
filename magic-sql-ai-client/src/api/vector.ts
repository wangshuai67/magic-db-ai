import request from '../utils/request'
import type { DataSource } from './datasource'
import type { NoSqlResult } from './nosql'

// ==================== 向量数据库（Qdrant，REST 旁路） ====================
// 后端契约见 docs/vector-db-support/qdrant接入方案-2026-08-19.md：
// 全部 POST + Result 包装；集合/查询 body 与 NoSQL 一致用 { dataSourceId }（后端 VectorBaseRequest）。

export interface VectorCollection {
  name: string
  /** 向量维度；取不到（空集合 / 版本差异）时为 null，UI 不显示维度徽标 */
  dimension: number | null
}

export interface VectorCollectionDetail {
  name: string
  dimension: number | null
}

/** 查询结果与 NoSqlResultVO 同构，直接复用结果表格渲染 */
export type VectorQueryResult = NoSqlResult

export function vectorTestConnection(data: Partial<DataSource>) {
  return request.post<boolean>('/vector/test-connection', data)
}

export function vectorCollections(dataSourceId: number) {
  return request.post<VectorCollection[]>('/vector/collections', { dataSourceId })
}

export function vectorCollectionDetail(dataSourceId: number, collection: string) {
  return request.post<VectorCollectionDetail>('/vector/collection-detail', { dataSourceId, collection })
}

/** query 为"REST 语句"文本：第一行 `METHOD /path`，后续为可选 JSON body */
export function vectorQuery(dataSourceId: number, query: string) {
  return request.post<VectorQueryResult>('/vector/query', { dataSourceId, query })
}
