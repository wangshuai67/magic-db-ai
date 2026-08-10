import { beforeEach, describe, expect, it, vi } from 'vitest'

const hoisted = vi.hoisted(() => ({
  post: vi.fn(),
  axiosPost: vi.fn(),
  ensureBackendReady: vi.fn().mockResolvedValue(undefined)
}))

vi.mock('../utils/request', () => ({
  default: { post: hoisted.post }
}))

vi.mock('../utils/backendReady', () => ({
  ensureBackendReady: hoisted.ensureBackendReady
}))

vi.mock('axios', () => ({
  default: { post: hoisted.axiosPost }
}))

import {
  exportEncryptedBackup,
  inspectEncryptedBackup,
  restoreEncryptedBackup
} from '../api/datasource-backup'

describe('datasource-backup API', () => {
  beforeEach(() => {
    hoisted.post.mockReset()
    hoisted.axiosPost.mockReset()
    hoisted.ensureBackendReady.mockClear()
  })

  it('export：裸 axios POST blob，请求体含口令与 clientMetadata，不经过共享 request 实例', async () => {
    const metadata = { favorites: [1, 2], groups: { 1: '生产' }, tags: { 2: ['核心'] } }
    const blob = new Blob(['encrypted-binary'])
    hoisted.axiosPost.mockResolvedValue({ data: blob })

    const result = await exportEncryptedBackup('pw-123', metadata)

    expect(hoisted.ensureBackendReady).toHaveBeenCalledTimes(1)
    expect(hoisted.axiosPost).toHaveBeenCalledTimes(1)
    const [url, body, config] = hoisted.axiosPost.mock.calls[0]
    expect(url).toBe('/api/datasource/backup/export')
    expect(body).toEqual({ passphrase: 'pw-123', clientMetadata: metadata })
    expect(config).toMatchObject({ responseType: 'blob' })
    expect(result).toBe(blob)
    // 共享实例不参与导出（避免口令进 console 请求日志、blob 被 Result 拦截器误判）
    expect(hoisted.post).not.toHaveBeenCalled()
  })

  it('export：省略 clientMetadata 时以 null 发送', async () => {
    hoisted.axiosPost.mockResolvedValue({ data: new Blob([]) })
    await exportEncryptedBackup('pw-123')
    expect(hoisted.axiosPost.mock.calls[0][1]).toEqual({ passphrase: 'pw-123', clientMetadata: null })
  })

  it('export：后端返回 JSON 错误体时解析 message 抛出', async () => {
    const errBlob = new Blob([JSON.stringify({ message: '导出失败：存储不可用' })], {
      type: 'application/json'
    })
    hoisted.axiosPost.mockRejectedValue({
      response: { data: errBlob },
      message: 'Request failed with status code 500'
    })

    await expect(exportEncryptedBackup('pw-123')).rejects.toThrow('导出失败：存储不可用')
  })

  it('inspect：multipart 携带 file 与 passphrase，返回预览结果', async () => {
    const inspectResult = {
      connectionCount: 2,
      connections: [{ name: '订单库', dbType: 'MySQL' }]
    }
    hoisted.post.mockResolvedValue(inspectResult)
    const file = new File(['x'], 'backup.magicdb-backup')

    const result = await inspectEncryptedBackup(file, 'pw-123')

    expect(result).toBe(inspectResult)
    expect(hoisted.post).toHaveBeenCalledTimes(1)
    const [url, form] = hoisted.post.mock.calls[0]
    expect(url).toBe('/datasource/backup/inspect')
    expect(form).toBeInstanceOf(FormData)
    expect(form.get('file')).toBe(file)
    expect(form.get('passphrase')).toBe('pw-123')
  })

  it('restore：multipart 携带 file、passphrase 与 conflictStrategy', async () => {
    const restoreResult = { created: 1, dataSourceIdMap: { 1: 101 } }
    hoisted.post.mockResolvedValue(restoreResult)
    const file = new File(['x'], 'backup.magicdb-backup')

    const result = await restoreEncryptedBackup(file, 'pw-123', 'RENAME')

    expect(result).toBe(restoreResult)
    const [url, form] = hoisted.post.mock.calls[0]
    expect(url).toBe('/datasource/backup/restore')
    expect(form).toBeInstanceOf(FormData)
    expect(form.get('file')).toBe(file)
    expect(form.get('passphrase')).toBe('pw-123')
    expect(form.get('conflictStrategy')).toBe('RENAME')
  })
})
