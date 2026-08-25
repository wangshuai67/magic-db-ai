import { beforeEach, describe, expect, it, vi } from 'vitest'

const requestPost = vi.hoisted(() => vi.fn())

vi.mock('../../../utils/request', () => ({
  default: { post: requestPost }
}))

import {
  zooKeeperChildren,
  zooKeeperCreateNode,
  zooKeeperDeleteNode,
  zooKeeperNode,
  zooKeeperTestConnection,
  zooKeeperUpdateNode,
} from '../api'

describe('ZooKeeper API', () => {
  beforeEach(() => {
    requestPost.mockReset()
  })

  it('sends bounded child pagination including the continuation token', () => {
    zooKeeperChildren({ dataSourceId: 41, path: '/services', limit: 200, continuationToken: 'next-page' })

    expect(requestPost).toHaveBeenCalledWith('/zookeeper/children', {
      dataSourceId: 41,
      path: '/services',
      limit: 200,
      continuationToken: 'next-page',
    })
  })

  it('reads a selected node from its saved connection', () => {
    zooKeeperNode(41, '/services/orders')

    expect(requestPost).toHaveBeenCalledWith('/zookeeper/node', {
      dataSourceId: 41,
      path: '/services/orders',
    })
  })

  it('passes create mode inputs through without changing parent or confirmation flags', () => {
    zooKeeperCreateNode({
      dataSourceId: 41,
      path: '/services/orders',
      encoding: 'UTF8',
      payload: 'orders',
      createParents: true,
      productionConfirmation: 'UPDATE PROD',
    })

    expect(requestPost).toHaveBeenCalledWith('/zookeeper/node/create', {
      dataSourceId: 41,
      path: '/services/orders',
      encoding: 'UTF8',
      payload: 'orders',
      createParents: true,
      productionConfirmation: 'UPDATE PROD',
    })
  })

  it('preserves the read version and production confirmation on update', () => {
    zooKeeperUpdateNode({
      dataSourceId: 41,
      path: '/services/orders',
      expectedVersion: 7,
      encoding: 'BASE64',
      payload: 'AQID',
      productionConfirmation: 'UPDATE PROD',
    })

    expect(requestPost).toHaveBeenCalledWith('/zookeeper/node/update', {
      dataSourceId: 41,
      path: '/services/orders',
      expectedVersion: 7,
      encoding: 'BASE64',
      payload: 'AQID',
      productionConfirmation: 'UPDATE PROD',
    })
  })

  it('passes delete version, recursive intent, and production confirmation unchanged', () => {
    zooKeeperDeleteNode({
      dataSourceId: 41,
      path: '/services/orders',
      expectedVersion: 7,
      recursive: true,
      productionConfirmation: 'UPDATE PROD',
    })

    expect(requestPost).toHaveBeenCalledWith('/zookeeper/node/delete', {
      dataSourceId: 41,
      path: '/services/orders',
      expectedVersion: 7,
      recursive: true,
      productionConfirmation: 'UPDATE PROD',
    })
  })

  it('tests an unsaved DataSource-like connection through the ZooKeeper endpoint', () => {
    const dataSource = {
      name: 'ZooKeeper local',
      dbType: 'ZooKeeper',
      host: 'localhost',
      port: 2181,
      databaseName: '',
      properties: JSON.stringify({ sessionTimeoutMs: 30_000 }),
    }

    zooKeeperTestConnection(dataSource)

    expect(requestPost).toHaveBeenCalledWith('/zookeeper/test-connection', dataSource)
  })
})
