import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  delete: vi.fn(),
}))

vi.mock('../utils/request', () => ({
  default: {
    get: mocks.get,
    post: mocks.post,
    delete: mocks.delete,
  },
}))

describe('数据生成任务删除 API', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('使用精确任务 URL 发起 DELETE 并返回解包结果', async () => {
    const response = { code: 200 }
    mocks.delete.mockResolvedValueOnce(response)
    const { deleteGenerateTask } = await import('../api/data-generator')

    const result = await deleteGenerateTask('gen-task-42')

    expect(result).toBe(response)
    expect(mocks.delete).toHaveBeenCalledTimes(1)
    expect(mocks.delete).toHaveBeenCalledWith('/data-generator/tasks/gen-task-42')
    expect(mocks.delete.mock.calls[0]).toHaveLength(1)
  })
})
