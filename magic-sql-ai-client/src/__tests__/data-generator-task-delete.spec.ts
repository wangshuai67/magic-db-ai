import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import ElementPlus from 'element-plus'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import DataGenerator from '../components/tools/DataGenerator.vue'
import type { DataGeneratorTask, DataGeneratorTaskStatus } from '../api/data-generator'

const apiMocks = vi.hoisted(() => ({
  inferRules: vi.fn(),
  previewData: vi.fn(),
  createGenerateTask: vi.fn(),
  listGenerateTasks: vi.fn(),
  getGenerateTask: vi.fn(),
  cancelGenerateTask: vi.fn(),
  deleteGenerateTask: vi.fn(),
}))

const elementMocks = vi.hoisted(() => ({
  confirm: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  warning: vi.fn(),
}))

vi.mock('../api/data-generator', () => apiMocks)
vi.mock('../api/metadata', () => ({
  getDatabases: vi.fn(),
  getTables: vi.fn(),
  getTableDetail: vi.fn(),
}))
vi.mock('../api/ai', () => ({ inferGeneratorRules: vi.fn() }))
vi.mock('../notifications/events', () => ({ publishAppNotification: vi.fn() }))
vi.mock('../stores/datasource', () => ({
  useDataSourceStore: () => ({
    dataSourceList: [],
    fetchDataSources: vi.fn().mockResolvedValue(undefined),
  }),
}))
vi.mock('element-plus', async importOriginal => {
  const actual = await importOriginal<typeof import('element-plus')>()
  return {
    ...actual,
    ElMessageBox: { ...actual.ElMessageBox, confirm: elementMocks.confirm },
    ElMessage: {
      success: elementMocks.success,
      error: elementMocks.error,
      info: elementMocks.info,
      warning: elementMocks.warning,
    },
  }
})

const wrappers: VueWrapper[] = []

function task(taskId: string, status: DataGeneratorTaskStatus): DataGeneratorTask {
  return {
    taskId,
    status,
    tableName: `${taskId}_table`,
    totalRows: 10,
    insertedRows: status === 'SUCCESS' ? 10 : 0,
    progress: status === 'SUCCESS' ? 100 : 25,
  }
}

async function mountGenerator(tasks: DataGeneratorTask[]) {
  apiMocks.listGenerateTasks.mockResolvedValueOnce(tasks)
  const wrapper = mount(DataGenerator, {
    global: {
      plugins: [ElementPlus],
      stubs: { ToolUsageRecordList: true },
    },
  })
  wrappers.push(wrapper)
  await flushPromises()
  return wrapper
}

function deleteButton(wrapper: VueWrapper, taskId: string) {
  return wrapper.get(`[aria-label="删除任务 ${taskId}"]`)
}

describe('数据生成任务列表删除', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    elementMocks.confirm.mockResolvedValue(undefined)
    apiMocks.deleteGenerateTask.mockResolvedValue(undefined)
  })

  afterEach(() => {
    wrappers.splice(0).forEach(wrapper => wrapper.unmount())
  })

  it('活跃任务禁用删除，终态任务允许删除', async () => {
    const wrapper = await mountGenerator([
      task('running-1', 'RUNNING'),
      task('success-1', 'SUCCESS'),
    ])

    expect(deleteButton(wrapper, 'running-1').attributes('disabled')).toBeDefined()
    expect(deleteButton(wrapper, 'success-1').attributes('disabled')).toBeUndefined()
  })

  it('确认后精确删除并清空同 id 当前任务', async () => {
    const wrapper = await mountGenerator([task('success-2', 'SUCCESS')])
    const row = deleteButton(wrapper, 'success-2').element.closest('tr')
    const view = Array.from(row?.querySelectorAll('button') || []).find(button => button.textContent?.includes('查看'))
    expect(view).toBeTruthy()
    view?.click()
    await flushPromises()
    expect(wrapper.text()).toContain('success-2')

    await deleteButton(wrapper, 'success-2').trigger('click')
    await flushPromises()

    expect(elementMocks.confirm).toHaveBeenCalledTimes(1)
    expect(apiMocks.deleteGenerateTask).toHaveBeenCalledWith('success-2')
    expect(wrapper.find(`[aria-label="删除任务 success-2"]`).exists()).toBe(false)
    expect(wrapper.text()).not.toContain('success-2')
    expect(elementMocks.success).toHaveBeenCalledWith('数据生成任务已删除')
  })

  it('取消确认时不调用删除且不报错', async () => {
    elementMocks.confirm.mockRejectedValueOnce('cancel')
    const wrapper = await mountGenerator([task('cancel-confirm', 'FAILED')])

    await deleteButton(wrapper, 'cancel-confirm').trigger('click')
    await flushPromises()

    expect(apiMocks.deleteGenerateTask).not.toHaveBeenCalled()
    expect(elementMocks.error).not.toHaveBeenCalled()
    expect(wrapper.find('[aria-label="删除任务 cancel-confirm"]').exists()).toBe(true)
  })

  it('删除失败时保留任务并显示后端错误', async () => {
    apiMocks.deleteGenerateTask.mockRejectedValueOnce(new Error('删除冲突'))
    const wrapper = await mountGenerator([task('failed-delete', 'CANCELLED')])

    await deleteButton(wrapper, 'failed-delete').trigger('click')
    await flushPromises()

    expect(wrapper.find('[aria-label="删除任务 failed-delete"]').exists()).toBe(true)
    expect(elementMocks.error).toHaveBeenCalledWith('删除冲突')
  })
})
