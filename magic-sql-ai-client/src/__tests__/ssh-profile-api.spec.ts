import { beforeEach, describe, expect, it, vi } from 'vitest'

const request = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  delete: vi.fn()
}))

vi.mock('../utils/request', () => ({
  default: request
}))

import {
  createSshProfile,
  deleteSshProfile,
  getSshProfileDetail,
  getSshProfileList,
  updateSshProfile,
  type SshProfile,
  type SshProfilePayload
} from '../api/ssh-profile'

const PROFILE: SshProfile = {
  id: 3,
  name: '生产跳板机',
  host: '192.0.2.1',
  port: 22,
  username: 'ops',
  authType: 'password',
  hasPassword: true,
  hasPrivateKey: false,
  hasPassphrase: false,
  timeout: 10,
  usageCount: 2
}

describe('ssh-profile API', () => {
  beforeEach(() => vi.clearAllMocks())

  it('GET /ssh-profile/list 返回配置列表', async () => {
    request.get.mockResolvedValue([PROFILE])

    await expect(getSshProfileList()).resolves.toEqual([PROFILE])

    expect(request.get).toHaveBeenCalledTimes(1)
    expect(request.get).toHaveBeenCalledWith('/ssh-profile/list')
  })

  it('GET /ssh-profile/:id 返回单个配置', async () => {
    request.get.mockResolvedValue(PROFILE)

    await expect(getSshProfileDetail(3)).resolves.toBe(PROFILE)

    expect(request.get).toHaveBeenCalledWith('/ssh-profile/3')
  })

  it('POST /ssh-profile 透传完整 payload（含明文 secret）', async () => {
    request.post.mockResolvedValue(PROFILE)
    const payload: SshProfilePayload = {
      name: '生产跳板机',
      host: '192.0.2.1',
      port: 22,
      username: 'ops',
      authType: 'key',
      privateKey: '-----BEGIN OPENSSH PRIVATE KEY-----',
      passphrase: 'p1',
      timeout: 15
    }

    await expect(createSshProfile(payload)).resolves.toBe(PROFILE)

    expect(request.post).toHaveBeenCalledTimes(1)
    expect(request.post).toHaveBeenCalledWith('/ssh-profile', payload)
  })

  it('PUT /ssh-profile/:id 透传空串 secret（保留语义由后端解释）', async () => {
    request.put.mockResolvedValue(PROFILE)
    const payload: SshProfilePayload = {
      name: '生产跳板机',
      host: '192.0.2.1',
      port: 22,
      username: 'ops',
      authType: 'password',
      password: '',
      timeout: 10
    }

    await expect(updateSshProfile(3, payload)).resolves.toBe(PROFILE)

    expect(request.put).toHaveBeenCalledTimes(1)
    expect(request.put).toHaveBeenCalledWith('/ssh-profile/3', payload)
  })

  it('DELETE /ssh-profile/:id 走静默错误模式，409 冲突由调用方本地承接', async () => {
    const conflict = Object.assign(new Error('仍被 2 个数据源引用'), {
      response: { status: 409, data: { message: '仍被 2 个数据源引用' } }
    })
    request.delete.mockRejectedValue(conflict)

    await expect(deleteSshProfile(3)).rejects.toBe(conflict)

    expect(request.delete).toHaveBeenCalledTimes(1)
    expect(request.delete).toHaveBeenCalledWith('/ssh-profile/3', { errorMode: 'silent' })
  })
})
