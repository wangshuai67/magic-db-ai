import { computed, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { runSqlForTab } from '../../utils/workbench/sqlRunner'
import { useResultExport } from '../../utils/resultExport'
import { executeSelect } from '../../api/sql'

vi.mock('../../api/sql', () => ({
  executeSelect: vi.fn(),
  // runSqlForTab 经 readOnlyFallback 调用只读接口，误判时会回退到 executeSql，
  // 所以这里必须一起 mock，否则模块加载就会拿到 undefined。
  executeSql: vi.fn()
}))

vi.mock('element-plus', () => ({
  ElMessage: {
    success: vi.fn(),
    warning: vi.fn(),
    error: vi.fn()
  }
}))

const mockedExecuteSelect = vi.mocked(executeSelect)

describe('workbench paginated query behavior', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('maps a paginated query using the backend total for pagination', async () => {
    const rows = Array.from({ length: 100 }, (_, id) => ({ id }))
    mockedExecuteSelect.mockResolvedValueOnce({
      success: true,
      message: 'query ok',
      columns: ['id'],
      data: rows,
      rowCount: 100,
      executionTime: 12,
      truncated: false,
      maxRows: 100,
      sqlType: 'QUERY',
      totalRows: 1200,
      offset: 0,
      limit: 100
    })

    const outcome = await runSqlForTab({
      dataSourceId: 1,
      sql: 'select * from users',
      pageSize: 100
    })

    expect(outcome.ok).toBe(true)
    expect(outcome.truncated).toBe(false)
    expect(outcome.rowCount).toBe(100)
    expect(outcome.result.serverPaginated).toBe(true)
    expect(outcome.result.totalRows).toBe(1200)
    expect(outcome.result.subtitle).toContain('1,200')
  })

  it('exports only the rows already loaded in the frontend result state', async () => {
    const loadedRows = Array.from({ length: 500 }, (_, id) => ({ id, name: `user-${id}` }))
    const resultState = ref({
      breadcrumb: 'Query Result',
      columns: [
        { prop: 'id', label: 'ID' },
        { prop: 'name', label: 'Name' }
      ],
      rows: loadedRows,
      totalRows: 1200,
      truncated: true,
      maxRows: 500
    })
    const filteredRows = computed(() => loadedRows)
    let capturedBlob: Blob | null = null
    const originalCreateObjectUrl = URL.createObjectURL
    const originalRevokeObjectUrl = URL.revokeObjectURL
    URL.createObjectURL = vi.fn((blob: Blob) => {
      capturedBlob = blob
      return 'blob:test'
    }) as unknown as typeof URL.createObjectURL
    URL.revokeObjectURL = vi.fn()

    try {
      const { exportCsv } = useResultExport(resultState as any, filteredRows)
      exportCsv()

      expect(capturedBlob).not.toBeNull()
      const csv = await capturedBlob!.text()
      expect(csv.startsWith('\uFEFF')).toBe(true)
      const lines = csv.replace(/^\uFEFF/, '').trim().split('\n')
      expect(lines).toHaveLength(501)
      expect(lines[0]).toBe('ID,Name')
      expect(lines.at(-1)).toBe('499,user-499')
      expect(csv).not.toContain('user-500')
    } finally {
      URL.createObjectURL = originalCreateObjectUrl
      URL.revokeObjectURL = originalRevokeObjectUrl
    }
  })
})
