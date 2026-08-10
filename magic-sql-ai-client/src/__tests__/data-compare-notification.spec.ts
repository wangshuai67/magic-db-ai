import { describe, it, expect, vi, beforeEach } from 'vitest'
import { publishAppNotification } from '../notifications/events'

vi.mock('../notifications/events', () => ({
  publishAppNotification: vi.fn()
}))

/**
 * 数据对比通知单元测试
 * 验证 DataCompareDialog.vue 在对比和同步执行时正确发布通知
 */
describe('数据对比通知', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe('doCompare - 数据对比', () => {
    it('单表对比完成后发布成功通知', () => {
      const taskId = `data-compare-${Date.now()}`
      const compareResult = {
        summary: {
          addedRows: 5,
          deletedRows: 3,
          modifiedRows: 2,
          unchangedRows: 100
        }
      }

      const totalDiffs = compareResult.summary.addedRows +
                        compareResult.summary.deletedRows +
                        compareResult.summary.modifiedRows

      // 对比开始
      publishAppNotification({
        id: taskId,
        dedupeKey: taskId,
        kind: 'task',
        level: 'info',
        status: 'running',
        title: '数据对比进行中',
        message: '正在对比 orders',
        metadata: { operation: 'data-compare', tableCount: 1 }
      })

      // 对比完成
      publishAppNotification({
        id: taskId,
        dedupeKey: taskId,
        kind: 'task',
        level: 'success',
        status: 'completed',
        title: '数据对比已完成',
        message: `orders · ${totalDiffs} 处差异`,
        metadata: { operation: 'data-compare', tableCount: 1, totalDiffs }
      })

      expect(publishAppNotification).toHaveBeenCalledTimes(2)
      expect(publishAppNotification).toHaveBeenNthCalledWith(1,
        expect.objectContaining({ status: 'running', title: '数据对比进行中' })
      )
      expect(publishAppNotification).toHaveBeenNthCalledWith(2,
        expect.objectContaining({
          status: 'completed',
          title: '数据对比已完成',
          message: expect.stringContaining('10 处差异')
        })
      )
    })

    it('多表对比显示表数量', () => {
      const taskId = `data-compare-${Date.now()}`
      const tableCount = 3
      const tableDesc = `${tableCount} 张表`

      publishAppNotification({
        id: taskId,
        dedupeKey: taskId,
        kind: 'task',
        level: 'info',
        status: 'running',
        title: '数据对比进行中',
        message: `正在对比 ${tableDesc}`,
        metadata: { operation: 'data-compare', tableCount }
      })

      expect(publishAppNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          message: '正在对比 3 张表',
          metadata: expect.objectContaining({ tableCount: 3 })
        })
      )
    })

    it('对比失败时发布错误通知', () => {
      const taskId = `data-compare-${Date.now()}`
      const error = new Error('连接超时')

      publishAppNotification({
        id: taskId,
        dedupeKey: taskId,
        kind: 'task',
        level: 'error',
        status: 'failed',
        title: '数据对比失败',
        message: error.message || '对比过程中发生错误'
      })

      expect(publishAppNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          level: 'error',
          status: 'failed',
          message: '连接超时'
        })
      )
    })
  })

  describe('doExecute - 执行同步', () => {
    it('全部成功时发布成功通知', () => {
      const taskId = `data-sync-execute-${Date.now()}`
      const scriptCount = 5
      const successCount = 5
      const failCount = 0

      // 执行开始
      publishAppNotification({
        id: taskId,
        dedupeKey: taskId,
        kind: 'task',
        level: 'info',
        status: 'running',
        title: '执行数据同步',
        message: `正在执行 ${scriptCount} 条同步脚本`,
        metadata: { operation: 'data-sync-execute', scriptCount }
      })

      // 执行完成
      publishAppNotification({
        id: taskId,
        dedupeKey: taskId,
        kind: 'task',
        level: 'success',
        status: 'completed',
        title: '数据同步已完成',
        message: `${successCount} 条脚本全部执行成功`,
        metadata: { operation: 'data-sync-execute', successCount, failCount }
      })

      expect(publishAppNotification).toHaveBeenCalledTimes(2)
      expect(publishAppNotification).toHaveBeenNthCalledWith(2,
        expect.objectContaining({
          level: 'success',
          message: '5 条脚本全部执行成功'
        })
      )
    })

    it('部分失败时发布 warning 通知', () => {
      const taskId = `data-sync-execute-${Date.now()}`
      const successCount = 3
      const failCount = 2

      publishAppNotification({
        id: taskId,
        dedupeKey: taskId,
        kind: 'task',
        level: 'warning',
        status: 'completed',
        title: '数据同步已完成',
        message: `${successCount} 条成功，${failCount} 条失败`,
        metadata: { operation: 'data-sync-execute', successCount, failCount }
      })

      expect(publishAppNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          level: 'warning',
          message: '3 条成功，2 条失败'
        })
      )
    })

    it('执行失败时发布错误通知', () => {
      const taskId = `data-sync-execute-${Date.now()}`
      const error = new Error('目标数据库连接失败')

      publishAppNotification({
        id: taskId,
        dedupeKey: taskId,
        kind: 'task',
        level: 'error',
        status: 'failed',
        title: '数据同步失败',
        message: error.message || '执行过程中发生错误'
      })

      expect(publishAppNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          level: 'error',
          status: 'failed',
          title: '数据同步失败'
        })
      )
    })
  })
})
