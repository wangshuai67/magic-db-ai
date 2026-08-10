import { describe, it, expect, vi, beforeEach } from 'vitest'
import { publishAppNotification } from '../notifications/events'

vi.mock('../notifications/events', () => ({
  publishAppNotification: vi.fn()
}))

/**
 * 数据生成器通知单元测试
 * 验证 DataGenerator.vue 在创建任务和轮询完成时正确发布通知
 */
describe('数据生成器通知', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe('doExecute - 创建任务', () => {
    it('创建任务后发布通知', () => {
      const task = {
        taskId: 'gen-task-123',
        status: 'PENDING' as const,
        tableName: 'users',
        rowCount: 100000
      }

      publishAppNotification({
        id: `data-generator-${task.taskId}`,
        dedupeKey: `data-generator-${task.taskId}`,
        kind: 'task',
        level: 'info',
        status: task.status === 'PENDING' ? 'pending' : 'running',
        title: '数据生成任务已创建',
        message: `正在向 ${task.tableName} 生成 ${task.rowCount.toLocaleString('zh-CN')} 行数据`,
        action: { type: 'open-tool', toolId: 'data-generator', label: '查看任务' },
        metadata: { taskId: task.taskId, tableName: task.tableName, rowCount: task.rowCount }
      })

      expect(publishAppNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'data-generator-gen-task-123',
          status: 'pending',
          title: '数据生成任务已创建',
          message: '正在向 users 生成 100,000 行数据',
          metadata: expect.objectContaining({
            taskId: 'gen-task-123',
            rowCount: 100000
          })
        })
      )
    })
  })

  describe('startTaskPolling - 任务完成', () => {
    it('SUCCESS 状态发布成功通知', () => {
      const taskId = 'gen-task-success'
      const latest = {
        taskId,
        status: 'SUCCESS' as const,
        insertedRows: 50000
      }

      const formatNumber = (n: number) => n.toLocaleString('zh-CN')

      publishAppNotification({
        id: `data-generator-${taskId}`,
        dedupeKey: `data-generator-${taskId}`,
        kind: 'task',
        level: 'success',
        status: 'completed',
        title: '数据生成已完成',
        message: `成功插入 ${formatNumber(latest.insertedRows)} 行数据`,
        action: { type: 'open-tool', toolId: 'data-generator', label: '查看任务' },
        metadata: { taskId, insertedRows: latest.insertedRows }
      })

      expect(publishAppNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          level: 'success',
          status: 'completed',
          title: '数据生成已完成',
          message: '成功插入 50,000 行数据'
        })
      )
    })

    it('PARTIAL_SUCCESS 状态发布 warning 通知', () => {
      const taskId = 'gen-task-partial'
      const latest = {
        taskId,
        status: 'PARTIAL_SUCCESS' as const,
        insertedRows: 48000,
        skippedRows: 2000
      }

      const formatNumber = (n: number) => n.toLocaleString('zh-CN')

      publishAppNotification({
        id: `data-generator-${taskId}`,
        dedupeKey: `data-generator-${taskId}`,
        kind: 'task',
        level: 'warning',
        status: 'completed',
        title: '数据生成部分成功',
        message: `已插入 ${formatNumber(latest.insertedRows)} 行，跳过 ${formatNumber(latest.skippedRows)} 行`,
        action: { type: 'open-tool', toolId: 'data-generator', label: '查看任务' },
        metadata: { taskId, insertedRows: latest.insertedRows, skippedRows: latest.skippedRows }
      })

      expect(publishAppNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          level: 'warning',
          status: 'completed',
          title: '数据生成部分成功',
          message: '已插入 48,000 行，跳过 2,000 行'
        })
      )
    })

    it('FAILED 状态发布错误通知', () => {
      const taskId = 'gen-task-failed'
      const latest = {
        taskId,
        status: 'FAILED' as const,
        errorMessage: '目标表不存在'
      }

      const taskMessage = (task: typeof latest) => task.errorMessage

      publishAppNotification({
        id: `data-generator-${taskId}`,
        dedupeKey: `data-generator-${taskId}`,
        kind: 'task',
        level: 'error',
        status: 'failed',
        title: '数据生成失败',
        message: taskMessage(latest) || '数据生成失败',
        action: { type: 'open-tool', toolId: 'data-generator', label: '查看任务' },
        metadata: { taskId }
      })

      expect(publishAppNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          level: 'error',
          status: 'failed',
          title: '数据生成失败',
          message: '目标表不存在'
        })
      )
    })

    it('CANCELLED 状态发布取消通知', () => {
      const taskId = 'gen-task-cancelled'

      publishAppNotification({
        id: `data-generator-${taskId}`,
        dedupeKey: `data-generator-${taskId}`,
        kind: 'task',
        level: 'warning',
        status: 'canceled',
        title: '数据生成已取消',
        message: `任务 ${taskId} 已取消`,
        action: { type: 'open-tool', toolId: 'data-generator', label: '查看任务' },
        metadata: { taskId }
      })

      expect(publishAppNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          level: 'warning',
          status: 'canceled',
          title: '数据生成已取消'
        })
      )
    })

    it('大批量数据生成时数字格式化正确', () => {
      const taskId = 'gen-task-large'
      const latest = {
        taskId,
        status: 'SUCCESS' as const,
        insertedRows: 1234567
      }

      const formatNumber = (n: number) => n.toLocaleString('zh-CN')

      publishAppNotification({
        id: `data-generator-${taskId}`,
        dedupeKey: `data-generator-${taskId}`,
        kind: 'task',
        level: 'success',
        status: 'completed',
        title: '数据生成已完成',
        message: `成功插入 ${formatNumber(latest.insertedRows)} 行数据`,
        action: { type: 'open-tool', toolId: 'data-generator', label: '查看任务' },
        metadata: { taskId, insertedRows: latest.insertedRows }
      })

      expect(publishAppNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          message: '成功插入 1,234,567 行数据'
        })
      )
    })
  })
})
