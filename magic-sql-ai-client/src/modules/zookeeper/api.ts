import request from '@/utils/request'

export interface ZooKeeperChildrenParams {
  dataSourceId: number
  path: string
  limit?: number
  continuationToken?: string
}

export interface ZooKeeperNodeParams {
  dataSourceId: number
  path: string
}

export interface ZooKeeperCreateNodeParams {
  dataSourceId: number
  path: string
  encoding: string
  payload: string
  createParents?: boolean
  productionConfirmation?: string
}

export interface ZooKeeperUpdateNodeParams {
  dataSourceId: number
  path: string
  expectedVersion: number
  encoding: string
  payload: string
  productionConfirmation?: string
}

export interface ZooKeeperDeleteNodeParams {
  dataSourceId: number
  path: string
  expectedVersion: number
  recursive?: boolean
  productionConfirmation?: string
}

export interface ZooKeeperTestConnectionParams {
  name: string
  dbType: string
  host: string
  port: number
  databaseName: string
  properties?: string
}

export function zooKeeperChildren(params: ZooKeeperChildrenParams) {
  return request.post('/zookeeper/children', params)
}

export function zooKeeperNode(dataSourceId: number, path: string) {
  return request.post('/zookeeper/node', { dataSourceId, path })
}

export function zooKeeperCreateNode(params: ZooKeeperCreateNodeParams) {
  return request.post('/zookeeper/node/create', params)
}

export function zooKeeperUpdateNode(params: ZooKeeperUpdateNodeParams) {
  return request.post('/zookeeper/node/update', params)
}

export function zooKeeperDeleteNode(params: ZooKeeperDeleteNodeParams) {
  return request.post('/zookeeper/node/delete', params)
}

export function zooKeeperTestConnection(dataSource: ZooKeeperTestConnectionParams) {
  return request.post('/zookeeper/test-connection', dataSource)
}
