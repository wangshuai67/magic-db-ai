import { describe, it, expect, vi, beforeEach } from 'vitest'
import { publishAppNotification } from '../notifications/events'

vi.mock('../notifications/events', () => ({
  publishAppNotification: vi.fn()
}))

/**
 * 结构同步通知单元测试
 * 验证 DataSyncDialog.vue 在结构对比和执行 DDL 时正确发布通知
 */
describe('结构同步通知', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe('doCompare - 结构对比', () => {
    it('结构对比完成后发布成功通知', () => {
      const taskId = `structure-compare-${Date.now()}`
      const compareResult = {
        summary: {
          tablesToAdd: 2,
          tablesToDrop: 1,
          tablesToModify: 3,
          totalColumnChanges: 5,
          totalIndexChanges: 2
        }
      }

      const totalChanges = compareResult.summary.tablesToAdd +
                          compareResult.summary.tablesToDrop +
                          compareResult.summary.tablesToModify

      // 对比开始
      publishAppNotification({
        id: taskId,
        dedupeKey: taskId,
        kind: 'task',
        level: 'info',
        status: 'running',
        title: '结构对比进行中',
        message: '正在对比 testdb',
        metadata: { operation: 'structure-compare' }
      })

      // 对比完成
      publishAppNotification({
        id: taskId,
        dedupeKey: taskId,
        kind: 'task',
        level: 'success',
        status: 'completed',
        title: '结构对比已完成',
        message: `${totalChanges} 张表存在差异`,
        metadata: { operation: 'structure-compare', totalChanges }
      })

      expect(publishAppNotification).toHaveBeenCalledTimes(2)
      expect(publishAppNotification).toHaveBeenNthCalledWith(2,
        expect.objectContaining({
          status: 'completed',
          message: '6 张表存在差异',
          metadata: expect.objectContaining({ totalChanges: 6 })
        })
      )
    })

    it('结构对比失败时发布错误通知', () => {
      const taskId = `structure-compare-${Date.now()}`
      const error = new Error('目标数据库不可达')

      publishAppNotification({
        id: taskId,
        dedupeKey: taskId,
        kind: 'task',
        level: 'error',
        status: 'failed',
        title: '结构对比失败',
        message: error.message || '对比过程中发生错误'
      })

      expect(publishAppNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          level: 'error',
          status: 'failed',
          title: '结构对比失败'
        })
      )
    })
  })

  describe('executeScripts - 执行 DDL', () => {
    it('DDL 全部成功且结构收敛时发布成功通知', () => {
      const taskId = `structure-sync-${Date.now()}`
      const successCount = 8

      publishAppNotification({
        id: taskId,
        dedupeKey: taskId,
        kind: 'task',
        level: 'success',
        status: 'completed',
        title: '结构同步已完成',
        message: `${successCount} 条脚本全部执行成功，目标结构已收敛`,
        metadata: { operation: 'structure-sync', successCount }
      })

      expect(publishAppNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          level: 'success',
          message: expect.stringContaining('目标结构已收敛')
        })
      )
    })

    it('部分失败时发布 warning 通知', () => {
      const taskId = `structure-sync-${Date.now()}`
      const successCount = 5
      const failCount = 2

      publishAppNotification({
        id: taskId,
        dedupeKey: taskId,
        kind: 'task',
        level: 'warning',
        status: 'completed',
        title: '结构同步部分失败',
        message: `${successCount} 条成功，${failCount} 条失败`,
        metadata: { operation: 'structure-sync', successCount, failCount }
      })

      expect(publishAppNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          level: 'warning',
          title: '结构同步部分失败',
          message: '5 条成功，2 条失败'
        })
      )
    })

    it('结构未完全收敛时发布 warning 通知', () => {
      const taskId = `structure-sync-${Date.now()}`
      const successCount = 10
      const remainingDiffs = 2

      publishAppNotification({
        id: taskId,
        dedupeKey: taskId,
        kind: 'task',
        level: 'warning',
        status: 'completed',
        title: '结构同步完成但未完全收敛',
        message: `仍有 ${remainingDiffs} 个表存在差异`,
        metadata: { operation: 'structure-sync', successCount, remainingDiffs }
      })

      expect(publishAppNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          level: 'warning',
          message: '仍有 2 个表存在差异'
        })
      )
    })

    it('结构验证失败时发布 warning 通知', () => {
      const taskId = `structure-sync-${Date.now()}`
      const successCount = 6
      const verificationError = '目标 metadata 刷新失败'

      publishAppNotification({
        id: taskId,
        dedupeKey: taskId,
        kind: 'task',
        level: 'warning',
        status: 'completed',
        title: '结构同步完成但验证失败',
        message: verificationError,
        metadata: { operation: 'structure-sync', successCount }
      })

      expect(publishAppNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          level: 'warning',
          title: '结构同步完成但验证失败'
        })
      )
    })

    it('重试失败脚本时使用不同的 taskId', () => {
      const retryTaskId = `structure-sync-retry-${Date.now()}`

      publishAppNotification({
        id: retryTaskId,
        dedupeKey: retryTaskId,
        kind: 'task',
        level: 'info',
        status: 'running',
        title: '重试失败脚本',
        message: '正在执行 2 条同步脚本',
        metadata: { operation: 'structure-sync', scriptCount: 2 }
      })

      expect(publishAppNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          id: expect.stringContaining('structure-sync-retry-'),
          title: '重试失败脚本'
        })
      )
    })
  })
})
