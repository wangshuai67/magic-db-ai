import { beforeEach, describe, expect, it, vi } from 'vitest'

const request = vi.hoisted(() => ({
  post: vi.fn(),
  put: vi.fn(),
  delete: vi.fn()
}))

vi.mock('../utils/request', () => ({
  default: request
}))

import {
  batchDeleteDataSources,
  batchMoveDataSources,
  batchTestDataSources,
  duplicateDataSource
} from '../api/datasource'

describe('datasource duplicate and batch APIs', () => {
  beforeEach(() => vi.clearAllMocks())

  it('duplicates one datasource through its dedicated endpoint', async () => {
    const result = { id: 12, name: 'orders-copy', dbType: 'MYSQL', databaseName: 'orders' }
    request.post.mockResolvedValue(result)

    await expect(duplicateDataSource(7)).resolves.toBe(result)

    expect(request.post).toHaveBeenCalledTimes(1)
    expect(request.post).toHaveBeenCalledWith('/datasource/7/duplicate')
  })

  it('posts the complete id list and returns aggregate plus per-id test results', async () => {
    const result = {
      total: 2,
      success: 1,
      failed: 1,
      items: [
        { id: 7, name: 'orders', success: true, message: '连接成功' },
        { id: 9, name: 'archive', success: false, message: 'connection refused' }
      ]
    }
    request.post.mockResolvedValue(result)

    await expect(batchTestDataSources([7, 9, 7])).resolves.toBe(result)

    expect(request.post).toHaveBeenCalledTimes(1)
    expect(request.post).toHaveBeenCalledWith('/datasource/batch/test', { ids: [7, 9, 7] })
  })

  it('puts ids and a nullable folder path through the folder-only batch endpoint', async () => {
    const result = {
      total: 2,
      success: 2,
      failed: 0,
      items: [
        { id: 7, name: 'orders', success: true, message: '文件夹已更新' },
        { id: 9, name: 'archive', success: true, message: '文件夹已更新' }
      ]
    }
    request.put.mockResolvedValue(result)

    await expect(batchMoveDataSources([7, 9], null)).resolves.toBe(result)

    expect(request.put).toHaveBeenCalledTimes(1)
    expect(request.put).toHaveBeenCalledWith('/datasource/batch/folder', {
      ids: [7, 9],
      folderPath: null
    })
  })

  it('deletes the complete id list and preserves the exact per-id result', async () => {
    const result = {
      total: 2,
      success: 1,
      failed: 1,
      items: [
        { id: 7, name: 'orders', success: true, message: '数据源已删除' },
        { id: 404, name: null, success: false, message: '数据源不存在' }
      ]
    }
    request.delete.mockResolvedValue(result)

    await expect(batchDeleteDataSources([7, 404, 7])).resolves.toBe(result)

    expect(request.delete).toHaveBeenCalledTimes(1)
    expect(request.delete).toHaveBeenCalledWith('/datasource/batch', {
      data: { ids: [7, 404, 7] }
    })
  })
})
