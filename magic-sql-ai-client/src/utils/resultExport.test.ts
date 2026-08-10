import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { ref } from 'vue'

// 记录 ElMessage 各级别调用，便于断言"取消/失败不误报成功"。
const success = vi.fn()
const error = vi.fn()
const warning = vi.fn()
vi.mock('element-plus', () => ({
  ElMessage: {
    success: (...a: unknown[]) => success(...a),
    error: (...a: unknown[]) => error(...a),
    warning: (...a: unknown[]) => warning(...a)
  }
}))

import { useResultExport } from './resultExport'

const resultState = ref({
  breadcrumb: 'DB · orders',
  columns: [
    { prop: 'id', label: 'ID' },
    { prop: 'name', label: 'Name' }
  ]
})
const rows = ref([{ id: 1, name: 'a' }])

function setElectron(api: Record<string, unknown> | undefined) {
  ;(window as any).electronAPI = api
}

describe('useResultExport 导出结果提示', () => {
  beforeEach(() => {
    success.mockClear()
    error.mockClear()
    warning.mockClear()
  })
  afterEach(() => {
    setElectron(undefined)
  })

  it('用户取消保存对话框时不提示成功', async () => {
    setElectron({
      showSaveDialog: vi.fn().mockResolvedValue({ canceled: true }),
      writeFile: vi.fn()
    })
    const { exportCsv } = useResultExport(resultState as any, rows)
    await exportCsv()
    expect(success).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
  })

  it('写入失败时提示错误且不提示成功', async () => {
    setElectron({
      showSaveDialog: vi.fn().mockResolvedValue({ canceled: false, filePath: '/tmp/x.json' }),
      writeFile: vi.fn().mockResolvedValue({ success: false, error: '磁盘已满' })
    })
    const { exportJson } = useResultExport(resultState as any, rows)
    await exportJson()
    expect(success).not.toHaveBeenCalled()
    expect(error).toHaveBeenCalledTimes(1)
    expect(String(error.mock.calls[0][0])).toContain('磁盘已满')
  })

  it('真正保存成功后才提示成功', async () => {
    const onSaved = { showSaveDialog: vi.fn().mockResolvedValue({ canceled: false, filePath: '/tmp/x.sql' }), writeFile: vi.fn().mockResolvedValue({ success: true }) }
    setElectron(onSaved)
    const { exportInsert } = useResultExport(resultState as any, rows)
    await exportInsert()
    expect(error).not.toHaveBeenCalled()
    expect(success).toHaveBeenCalledTimes(1)
    expect(String(success.mock.calls[0][0])).toContain('INSERT SQL')
  })

  it('结果为空时提示告警且不进入保存流程', async () => {
    const writeFile = vi.fn()
    setElectron({ showSaveDialog: vi.fn(), writeFile })
    const empty = ref<Record<string, unknown>[]>([])
    const { exportXls } = useResultExport(resultState as any, empty)
    await exportXls()
    expect(warning).toHaveBeenCalledTimes(1)
    expect(writeFile).not.toHaveBeenCalled()
    expect(success).not.toHaveBeenCalled()
  })
})
