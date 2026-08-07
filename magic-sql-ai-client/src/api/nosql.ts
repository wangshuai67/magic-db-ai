import request from '../utils/request'
import type { DataSource } from './datasource'

// ==================== MongoDB ====================

export function mongoGetDatabases(dataSourceId: number) {
  return request.post<string[]>('/mongo/databases', { dataSourceId })
}

export function mongoGetCollections(dataSourceId: number, database: string) {
  return request.post<string[]>('/mongo/collections', { dataSourceId, database })
}

export interface CollectionInfo {
  collectionName: string
  indexes: { name: string; keys: Record<string, string>; unique: boolean }[]
  sampleFields: { name: string; type: string }[]
}

export function mongoGetCollectionInfo(dataSourceId: number, database: string, collection: string) {
  return request.post<CollectionInfo>('/mongo/collection-info', { dataSourceId, database, collection })
}

export interface MongoExecuteParams {
  dataSourceId: number
  database: string
  script: string
}

export function mongoExecute(params: MongoExecuteParams) {
  return request.post<NoSqlResult>('/mongo/execute', params)
}

export function mongoTestConnection(data: Partial<DataSource>) {
  return request.post<boolean>('/mongo/test-connection', data)
}

// ==================== Redis ====================

export interface RedisDbInfo {
  index: number
  name: string
  keyCount?: number
}

export function redisGetDatabases(dataSourceId: number) {
  return request.post<RedisDbInfo[]>('/redis/databases', { dataSourceId })
}

export interface RedisKeyInfo {
  key: string
  type: string
  ttl: number
}

export interface RedisKeyScanResult {
  keys: RedisKeyInfo[]
  cursor: number
  finished: boolean
}

export function redisScanKeys(dataSourceId: number, db: number, pattern: string, cursor: number, count = 100) {
  return request.post<RedisKeyScanResult>('/redis/keys', { dataSourceId, db, pattern, cursor, count })
}

export interface RedisKeyDetail {
  key: string
  type: string
  ttl: number
  value: any
}

export function redisGetKeyDetail(dataSourceId: number, db: number, key: string) {
  return request.post<RedisKeyDetail>('/redis/key-detail', { dataSourceId, db, key })
}

export interface RedisKeyUpdateParams {
  dataSourceId: number
  db: number
  key: string
  type: string
  value: any
  ttl?: number | null
}

export function redisUpdateKey(params: RedisKeyUpdateParams) {
  return request.post<RedisKeyDetail>('/redis/key-update', params)
}

export interface RedisExecuteParams {
  dataSourceId: number
  db: number
  command: string
}

export function redisExecute(params: RedisExecuteParams) {
  return request.post<NoSqlResult>('/redis/execute', params)
}

export function redisTestConnection(data: Partial<DataSource>) {
  return request.post<boolean>('/redis/test-connection', data)
}

// ==================== 共用 Result VO ====================

export interface NoSqlResult {
  success: boolean
  message: string
  columns: string[]
  data: Record<string, any>[]
  executionTime: number
  rowCount?: number
}
