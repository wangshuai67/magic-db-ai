import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

vi.mock('element-plus', () => ({
  ElMessage: { warning: vi.fn(), success: vi.fn(), error: vi.fn() }
}))

import { formatResultGrid } from '../features/export/resultGridAdapter'
import { formatTemporalValue } from '../utils/dateTimeFormatter'
import { useResultExport } from '../utils/resultExport'

const columns = [
  { prop: 'amount', label: 'amount' },
  { prop: 'time_value', label: 'time_value' },
  { prop: 'timestamp_value', label: 'timestamp_value' },
  { prop: 'timestamptz_value', label: 'timestamptz_value' },
  { prop: 'nil', label: 'nil' }
]

const row = {
  amount: '12345678901234567890.120000000000000000',
  time_value: '13:45:57.123456',
  timestamp_value: '2026-09-12 13:45:57.123456',
  timestamptz_value: '2026-09-12 13:45:57.123456+08:00',
  nil: null
}

describe('numeric/decimal 与 temporal 精度边界', () => {
  it('格式化六位微秒与 offset 时不经过系统时区或毫秒截断', () => {
    expect(formatTemporalValue(row.timestamp_value, 'YYYY-MM-DD HH:mm:ss.SSSSSS'))
      .toBe('2026-09-12 13:45:57.123456')
    expect(formatTemporalValue(row.timestamptz_value, 'YYYY-MM-DD HH:mm:ss.SSSSSS Z'))
      .toBe('2026-09-12 13:45:57.123456 +08:00')
    expect(formatTemporalValue('2026-09-12T05:45:57.654321Z', 'YYYY/MM/DD HH:mm:ss.SSSSSS Z'))
      .toBe('2026/09/12 05:45:57.654321 Z')
    expect(formatTemporalValue(row.time_value, 'HH:mm:ss.SSSSSS'))
      .toBe('13:45:57.123456')
    expect(formatTemporalValue(row.timestamptz_value, ''))
      .toBe(row.timestamptz_value)
    expect(formatTemporalValue(null, 'YYYY-MM-DD HH:mm:ss.SSSSSS Z')).toBe('')
  })

  it('共享 CSV 与 JSON formatter 逐字保留高精度字符串、时间和 NULL', () => {
    expect(formatResultGrid('csv', columns, [row], {
      includeHeader: true,
      nullText: 'NULL'
    })).toBe(
      'amount,time_value,timestamp_value,timestamptz_value,nil\n' +
      '12345678901234567890.120000000000000000,13:45:57.123456,' +
      '2026-09-12 13:45:57.123456,2026-09-12 13:45:57.123456+08:00,NULL'
    )
    expect(formatResultGrid('json', columns, [row], { pretty: 2 }))
      .toBe(JSON.stringify([row], null, 2))
  })

  it('结果导出的 CSV、JSON、INSERT SQL 不重解析精确字符串', () => {
    const api = useResultExport(ref({
      columns,
      tableName: 'precision_case',
      dbType: 'POSTGRESQL',
      exportQualifiedName: ['public', 'precision_case']
    }), ref([row]))

    expect(api.buildCsv()).toContain('12345678901234567890.120000000000000000')
    expect(api.buildJson()).toBe(JSON.stringify([row], null, 2))
    expect(api.buildInsertSql()).toBe(
      'INSERT INTO "public"."precision_case" ("amount", "time_value", "timestamp_value", "timestamptz_value", "nil") ' +
      "VALUES (12345678901234567890.120000000000000000, '13:45:57.123456', " +
      "'2026-09-12 13:45:57.123456', '2026-09-12 13:45:57.123456+08:00', NULL);"
    )
  })

  it('DataGrid 仅给纯 DATE 使用日期编辑器，高精度数值和含时间类型使用文本编辑器', () => {
    const source = readFileSync(resolve(__dirname, '../components/datagrid/DataGrid.vue'), 'utf8')
    const editorStart = source.indexOf('// 任意精度数值使用文本编辑器')
    const editorEnd = source.indexOf('// JSON 类型', editorStart)
    const editorSection = source.slice(editorStart, editorEnd)

    expect(editorSection).toContain("['BIGINT', 'DECIMAL', 'NUMERIC', 'NUMBER']")
    expect(editorSection).toContain("def.cellEditor = 'agTextCellEditor'")
    expect(editorSection).toContain('else if (isTemporalColumnType(dt))')
    expect(editorSection).toContain("/^DATE(?:\\s*\\(\\d+\\))?$/.test(dt.trim())")
    expect(editorSection).toContain("? 'agDateStringCellEditor'")
    expect(editorSection).toContain(": 'agTextCellEditor'")
    expect(editorSection).not.toContain('includeTime')
  })

  it('OutputPanel 的网格、JSON、表单和小文本导出继续消费原始字符串', () => {
    const source = readFileSync(resolve(__dirname, '../components/workbench/OutputPanel.vue'), 'utf8')
    expect(source).toContain('JSON.stringify(props.pagedRows, null, 2)')
    expect(source).toContain(':model-value="displayValue(pagedRows[formRowIndex][col.key])"')
    expect(source).toContain("formatResultGrid('csv', props.resultState.columns, pickExportRows(kind)")
    expect(source).toContain("formatResultGrid('json', props.resultState.columns, rows, { pretty: 2 })")
  })
})
