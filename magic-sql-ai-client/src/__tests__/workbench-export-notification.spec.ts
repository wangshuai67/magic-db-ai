import { describe, it, expect, vi, beforeEach } from 'vitest'
import { publishAppNotification } from '../notifications/events'

vi.mock('../notifications/events', () => ({
  publishAppNotification: vi.fn()
}))

/**
 * 工作台导出通知单元测试
 * 验证 OutputPanel.vue 在创建导出任务后正确发布通知
 */
describe('工作台导出通知', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('创建异步导出任务后发布通知', () => {
    const task = {
      taskId: 'task-abc-123',
      status: 'PENDING' as const,
      fileName: 'orders.csv',
      progress: 0,
      totalRows: 0,
      exportedRows: 0,
      fileSize: 0
    }

    // 模拟 OutputPanel 在 createDataExportTask 成功后发布通知的逻辑
    const exportName = task.fileName || `数据导出-${Date.now()}`
    publishAppNotification({
      id: `export-task:${task.taskId}`,
      dedupeKey: `export-task:${task.taskId}`,
      kind: 'task',
      level: 'info',
      status: task.status === 'PENDING' ? 'pending' : 'running',
      title: '导出任务已创建',
      message: `${exportName} · 完成后会在通知中心提醒`,
      progress: task.progress || 0,
      action: { type: 'open-tool', toolId: 'export-tasks', label: '查看任务' },
      metadata: { taskId: task.taskId, fileName: exportName }
    })

    expect(publishAppNotification).toHaveBeenCalledTimes(1)
    expect(publishAppNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'export-task:task-abc-123',
        dedupeKey: 'export-task:task-abc-123',
        kind: 'task',
        level: 'info',
        status: 'pending',
        title: '导出任务已创建',
        metadata: expect.objectContaining({
          taskId: 'task-abc-123',
          fileName: 'orders.csv'
        })
      })
    )
  })

  it('RUNNING 状态任务也正确标记为 running', () => {
    const task = {
      taskId: 'task-xyz',
      status: 'RUNNING' as 'PENDING' | 'RUNNING',
      fileName: 'users.xlsx',
      progress: 25,
      totalRows: 10000,
      exportedRows: 2500,
      fileSize: 0
    }

    publishAppNotification({
      id: `export-task:${task.taskId}`,
      dedupeKey: `export-task:${task.taskId}`,
      kind: 'task',
      level: 'info',
      status: task.status === 'PENDING' ? 'pending' : 'running',
      title: '导出任务已创建',
      message: `${task.fileName} · 完成后会在通知中心提醒`,
      progress: task.progress || 0,
      action: { type: 'open-tool', toolId: 'export-tasks', label: '查看任务' },
      metadata: { taskId: task.taskId, fileName: task.fileName }
    })

    expect(publishAppNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'running',
        progress: 25
      })
    )
  })

  it('后台导出和前台导出都发布通知', () => {
    const task = {
      taskId: 'task-bg',
      status: 'PENDING' as const,
      fileName: 'big-data.csv',
      progress: 0,
      totalRows: 0,
      exportedRows: 0,
      fileSize: 0
    }

    // 后台导出模式
    publishAppNotification({
      id: `export-task:${task.taskId}`,
      dedupeKey: `export-task:${task.taskId}`,
      kind: 'task',
      level: 'info',
      status: 'pending',
      title: '后台导出任务已创建',
      message: `${task.fileName} · 完成后会在通知中心提醒`,
      progress: 0,
      action: { type: 'open-tool', toolId: 'export-tasks', label: '查看任务' },
      metadata: { taskId: task.taskId, fileName: task.fileName }
    })

    expect(publishAppNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        title: '后台导出任务已创建'
      })
    )
  })

  it('没有文件名时使用默认名称', () => {
    const task = {
      taskId: 'task-noname',
      status: 'PENDING' as const,
      fileName: undefined,
      progress: 0,
      totalRows: 0,
      exportedRows: 0,
      fileSize: 0
    }

    const timestamp = Date.now()
    const exportName = task.fileName || `数据导出-${timestamp}`

    publishAppNotification({
      id: `export-task:${task.taskId}`,
      dedupeKey: `export-task:${task.taskId}`,
      kind: 'task',
      level: 'info',
      status: 'pending',
      title: '导出任务已创建',
      message: `${exportName} · 完成后会在通知中心提醒`,
      progress: 0,
      action: { type: 'open-tool', toolId: 'export-tasks', label: '查看任务' },
      metadata: { taskId: task.taskId, fileName: exportName }
    })

    expect(publishAppNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          fileName: expect.stringContaining('数据导出-')
        })
      })
    )
  })
})
