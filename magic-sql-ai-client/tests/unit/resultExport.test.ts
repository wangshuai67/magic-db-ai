import { computed, ref } from 'vue'
import * as XLSX from 'xlsx'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useResultExport } from '../../src/utils/resultExport'

const mocks = vi.hoisted(() => ({
  savedFilename: '',
  savedBlob: null as Blob | null,
  success: vi.fn(),
  warning: vi.fn(),
  error: vi.fn(),
}))

vi.mock('../../src/utils/fileDownload', () => ({
  textBlob: (content: string, mime = 'text/plain') => new Blob([content], { type: `${mime};charset=utf-8` }),
  saveBlob: vi.fn(async (filename: string, blob: Blob) => {
    mocks.savedFilename = filename
    mocks.savedBlob = blob
    return true
  }),
}))

vi.mock('element-plus', () => ({
  ElMessage: {
    success: mocks.success,
    warning: mocks.warning,
    error: mocks.error,
  },
}))

describe('resultExport XLSX', () => {
  beforeEach(() => {
    mocks.savedFilename = ''
    mocks.savedBlob = null
    vi.clearAllMocks()
  })

  it('writes a real XLSX workbook and preserves supported value conventions', async () => {
    const binary = new Uint8Array([0, 15, 255])
    const rows = [{
      id: 9007199254740993n,
      name: '\u4e2d\u6587, "quoted"',
      empty: '',
      nullable: null,
      active: true,
      decimal: '1234567890.123456789',
      createdAt: new Date('2026-07-16T08:00:00.000Z'),
      payload: binary,
    }]
    const resultState = ref({
      breadcrumb: 'main \u00b7 export_fixture',
      columns: Object.keys(rows[0]).map(prop => ({ prop, label: prop })),
    })

    const { exportXls } = useResultExport(resultState, computed(() => rows), 'SQLITE')
    await exportXls()

    expect(mocks.savedFilename).toMatch(/^export_fixture-\d+\.xlsx$/)
    expect(mocks.savedBlob?.type).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    expect(mocks.savedBlob?.size).toBeGreaterThan(1000)

    const workbook = XLSX.read(await mocks.savedBlob!.arrayBuffer(), { type: 'array', cellDates: false })
    expect(workbook.SheetNames).toEqual(['Data'])
    const parsed = XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets.Data, { defval: null, raw: true })
    expect(parsed).toEqual([{
      id: '9007199254740993',
      name: '\u4e2d\u6587, "quoted"',
      empty: '',
      nullable: null,
      active: true,
      decimal: '1234567890.123456789',
      createdAt: '2026-07-16T08:00:00.000Z',
      payload: '0x000fff',
    }])
    expect(mocks.success).toHaveBeenCalledWith(expect.stringMatching(/XLSX.*1 \u884c.*(?:B|KB)/))
  })

  it('distinguishes NULL from an empty string in CSV', () => {
    const rows = [{ id: 1, nullable: null, empty: '' }]
    const resultState = ref({
      breadcrumb: 'main \u00b7 export_fixture',
      columns: Object.keys(rows[0]).map(prop => ({ prop, label: prop })),
    })

    const { buildCsv } = useResultExport(resultState, computed(() => rows), 'SQLITE')

    expect(buildCsv()).toBe('\uFEFFid,nullable,empty\n1,\\N,')
  })

  it('keeps JSON rows structured while normalizing BigInt and binary values', () => {
    const rows = [{
      id: 9007199254740993n,
      nested: { label: '\u4e2d\u6587', values: [1, true, null] },
      payload: new Uint8Array([0, 15, 255]),
      invalidNumber: Number.POSITIVE_INFINITY,
      __vpk: '__internal_row_key',
    }]
    const resultState = ref({
      breadcrumb: 'main \u00b7 export_fixture',
      columns: Object.keys(rows[0]).filter(prop => prop !== '__vpk').map(prop => ({ prop, label: prop })),
    })

    const { buildJson } = useResultExport(resultState, computed(() => rows), 'SQLITE')
    const parsed = JSON.parse(buildJson())

    expect(parsed).toEqual([{
      id: '9007199254740993',
      nested: { label: '\u4e2d\u6587', values: [1, true, null] },
      payload: '0x000fff',
      invalidNumber: 'Infinity',
    }])
  })

  it('does not write an empty workbook', async () => {
    const resultState = ref({ breadcrumb: 'main \u00b7 empty_table', columns: [{ prop: 'id', label: 'id' }] })
    const { exportXls } = useResultExport(resultState, computed(() => []), 'SQLITE')

    await exportXls()

    expect(mocks.savedBlob).toBeNull()
    expect(mocks.warning).toHaveBeenCalledWith('\u5f53\u524d\u7ed3\u679c\u4e3a\u7a7a\uff0c\u6682\u65e0\u53ef\u5bfc\u51fa\u7684\u6570\u636e')
  })
})
