import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import zhCN from '../i18n/locales/parts/bigDataExport.zh-CN'
import enUS from '../i18n/locales/parts/bigDataExport.en-US'

type ExportMessages = Record<string, string>

const bigDataExportSource = readFileSync(
  resolve(__dirname, '../components/tools/BigDataExport.vue'),
  'utf8'
)
const taskListSource = readFileSync(
  resolve(__dirname, '../components/tools/DataExportTaskList.vue'),
  'utf8'
)
const componentSource = `${bigDataExportSource}\n${taskListSource}`
const zh = zhCN.bigDataExport as ExportMessages
const en = enUS.bigDataExport as ExportMessages
const CJK_RE = /[぀-ヿ㐀-䶿一-鿿豈-﫿]/

function referencedKeys(source: string) {
  return [...source.matchAll(/translateOr(?:With)?\(\s*['"]bigDataExport\.([A-Za-z0-9]+)['"]/g)]
    .map(match => match[1])
    .filter((key, index, keys) => keys.indexOf(key) === index)
    .sort()
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function fallbackPattern(value: string): string {
  return value.split(/(\{[A-Za-z0-9]+\})/g).map(segment =>
    /^\{[A-Za-z0-9]+\}$/.test(segment)
      ? '\\$\\{[^`]+\\}'
      : escapeRegExp(segment)
  ).join('')
}

describe('大数据导出 i18n 独立分片', () => {
  it('中英文词典 key 完全对齐且英文不含 CJK', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort())
    expect(Object.entries(en).filter(([, value]) => CJK_RE.test(value))).toEqual([])
  })

  it('两个组件引用的词条均存在，中文 fallback 与 zh 词条逐字一致', () => {
    const keys = referencedKeys(componentSource)
    expect(keys.length).toBeGreaterThan(70)
    expect(keys.filter(key => !zh[key] || !en[key])).toEqual([])

    for (const key of keys) {
      const fallback = fallbackPattern(zh[key])
      const callPattern = new RegExp(
        "translateOr(?:With)?\\(\\s*['\"]bigDataExport\\." + escapeRegExp(key) +
        "['\"]\\s*,\\s*(?:'" + fallback + "'|\"" + fallback + "\"|`" + fallback + "`)"
      )
      expect(componentSource, `${key} 的中文 fallback 必须与 zh 词条一致`).toMatch(callPattern)
    }
  })

  it('覆盖来源、方式、格式、分片、压缩与估算', () => {
    expect(en.source).toBe('Source')
    expect(en.sourceTable).toBe('Table')
    expect(en.sourceSql).toBe('SQL')
    expect(en.exportMode).toBe('Export Mode')
    expect(en.syncExport).toBe('Synchronous Export')
    expect(en.asyncExport).toBe('Asynchronous Export')
    expect(en.formatXlsx).toBe('Split Excel (.xlsx)')
    expect(en.rowsPerPart).toBe('Rows per Part')
    expect(en.maxRows).toBe('Maximum Rows')
    expect(en.zipOutput).toBe('Create a zip archive')
    expect(en.includeHeader).toBe('Include header row')
    expect(en.estimateRows).toBe('Estimate Rows')
    expect(en.estimateSummary).toBe('Estimated {estimated} rows; standard export limit: {threshold} rows.')
  })

  it('覆盖任务筛选、表格、状态、下载、删除与通知', () => {
    expect(en.allStatuses).toBe('All Statuses')
    expect(en.searchTasks).toBe('Search files, tables, or SQL')
    expect([en.columnTask, en.columnStatus, en.columnProgress, en.columnSize, en.columnTime, en.columnActions])
      .toEqual(['Task', 'Status', 'Progress', 'Size', 'Time', 'Actions'])
    expect([en.statusPending, en.statusRunning, en.statusSuccess, en.statusFailed])
      .toEqual(['Pending', 'Exporting', 'Completed', 'Failed'])
    expect(en.download).toBe('Download')
    expect(en.delete).toBe('Delete')
    expect(en.deleteConfirm).toContain('{name}')
    expect(en.asyncTaskCreated).toBe('Asynchronous export task created')
    expect(en.notificationReminder).toContain('{name}')
    expect(en.viewTasks).toBe('View Tasks')
  })

  it('翻译在模板或函数调用时求值，并在组件展示层包装不支持提示', () => {
    expect(componentSource).toContain("import { translateOr, translateOrWith } from '../../utils/i18nText'")
    expect(componentSource).not.toMatch(/^(?:const|let|var)\s+\w+\s*=\s*translateOr(?:With)?\(/m)
    expect(bigDataExportSource).toContain('function unsupportedDataSourceMessage()')
    expect(bigDataExportSource).toContain("'bigDataExport.unsupportedDataSource'")
    expect(bigDataExportSource).toContain("import { isRelationalToolUnsupportedDbType } from '../../utils/dbTypeGuards'")
    expect(bigDataExportSource).not.toContain('relationalToolUnsupportedMessage')
  })

  it('业务、API 与导出接口原值不变，仅转换展示文本', () => {
    for (const api of ['estimateDataExport', 'createDataExportTask', 'getDataExportTask', 'downloadDataExportFile']) {
      expect(bigDataExportSource).toContain(`${api}(`)
    }
    for (const api of ['listDataExportTasks', 'downloadDataExportFile', 'deleteDataExportTask']) {
      expect(taskListSource).toContain(`${api}(`)
    }
    for (const status of ['PENDING', 'RUNNING', 'SUCCESS', 'FAILED']) {
      expect(taskListSource).toContain(`status === '${status}'`)
    }
    for (const format of ['XLSX', 'CSV', 'JSONL', 'INSERT_SQL']) {
      expect(taskListSource).toContain(`format === '${format}'`)
    }
    expect(bigDataExportSource).toContain("sourceType: form.sourceType as 'TABLE' | 'SQL'")
    expect(bigDataExportSource).toContain("channel: 'BIG_DATA' as const")
    expect(bigDataExportSource).toContain("exportMode: 'ASYNC' as 'SYNC' | 'ASYNC'")
  })
})
