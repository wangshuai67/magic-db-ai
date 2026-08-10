import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { i18n } from '../i18n'
import zhCN from '../i18n/locales/parts/dataImport.zh-CN'
import enUS from '../i18n/locales/parts/dataImport.en-US'
import { translateOr, translateOrWith } from '../utils/i18nText'

type LocaleTree = Record<string, unknown>

function flatten(tree: LocaleTree, prefix = ''): Record<string, string> {
  return Object.fromEntries(Object.entries(tree).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key
    if (value && typeof value === 'object') return Object.entries(flatten(value as LocaleTree, path))
    return [[path, String(value)]]
  }))
}

function source(relativePath: string): string {
  return readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')
}

const componentSource = source('../components/workbench/ImportWizard.vue')
const apiSource = source('../api/import-task.ts')
const combinedSource = `${componentSource}\n${apiSource}`
const zh = flatten(zhCN as LocaleTree)
const en = flatten(enUS as LocaleTree)
const CJK_RE = /[぀-ヿ㐀-䶿一-鿿豈-﫿]/
const initialLocale = i18n.global.locale.value

afterEach(() => {
  i18n.global.locale.value = initialLocale
})

describe('数据导入 i18n 独立分片', () => {
  it('中英文 key 完全对齐、英文无 CJK，且源码引用均有词条', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort())
    expect(Object.entries(en).filter(([, value]) => CJK_RE.test(value))).toEqual([])

    const referencedKeys = [...combinedSource.matchAll(/dataImport(?:\.[A-Za-z0-9]+)+/g)]
      .map(match => match[0])
      .filter((key, index, keys) => keys.indexOf(key) === index)
    expect(referencedKeys.length).toBeGreaterThan(70)
    expect(referencedKeys.filter(key => !zh[key] || !en[key])).toEqual([])
  })

  it('覆盖上传、预览、映射、选项、风险、状态、批次结果和操作通知', () => {
    const requiredKeys = [
      'dataImport.upload.readFailed',
      'dataImport.preview.head',
      'dataImport.mapping.autoMap',
      'dataImport.options.importMode',
      'dataImport.options.overwriteRisk',
      'dataImport.background.running',
      'dataImport.background.canceled',
      'dataImport.result.fileBatchError',
      'dataImport.result.retrySucceeded',
      'dataImport.background.safeCancel',
      'dataImport.background.retryFailed',
      'dataImport.actions.sqlCopied',
      'dataImport.notification.titleCompleted',
      'dataImport.notification.progressUnavailable'
    ]
    expect(requiredKeys.filter(key => !zh[key] || !en[key])).toEqual([])
    expect(en['dataImport.options.overwriteRisk']).toContain('clears the target table first')
    expect(en['dataImport.background.retryFailed']).toBe('Retry Failed Batches Only')
    expect(en['dataImport.notification.titleRunning']).toBe('Data Import Running in Background')
  })

  it('中文静态 fallback 与 zh-CN 词条逐字一致', () => {
    const simpleCalls = [...combinedSource.matchAll(/translateOr\(\s*'([^']+)'\s*,\s*'([^']*)'/g)]
      .map(match => ({ key: match[1], fallback: match[2] }))
      .filter(({ key }) => key.startsWith('dataImport.'))
    expect(simpleCalls.length).toBeGreaterThan(45)
    expect(simpleCalls.filter(({ key, fallback }) => zh[key] !== fallback)).toEqual([])

    expect(zh['dataImport.targetTable']).toBe('目标表：{table}')
    expect(zh['dataImport.result.fileBatchError']).toBe('文件行 {start}-{end} 批次失败：{detail}')
    expect(zh['dataImport.notification.fileMessage']).toBe('{file} · {message}')
  })

  it('translateOr/translateOrWith 随全局语言响应式读取当前词典', () => {
    i18n.global.locale.value = 'zh-CN'
    expect(translateOr('dataImport.title', '数据导入')).toBe('数据导入')
    expect(translateOrWith('dataImport.targetTable', '目标表：orders', { table: 'orders' })).toBe('目标表：orders')

    i18n.global.locale.value = 'en-US'
    expect(translateOr('dataImport.title', '数据导入')).toBe('Data Import')
    expect(translateOrWith('dataImport.targetTable', '目标表：orders', { table: 'orders' })).toBe('Target table: orders')
    expect(componentSource).toContain('const previewSummary = computed(() =>')
    expect(componentSource).toContain('const backgroundTaskTitle = computed(() =>')
  })

  it('SQL、字段名和后端原始详情保持原值，仅本地化展示包装', () => {
    expect(componentSource).toContain('{{ row[h] }}')
    expect(componentSource).toContain('{{ row.sourceName }}')
    expect(componentSource).toContain(':label="h"')
    expect(componentSource).toContain('{{ generatedSql.slice(0, 500) }}')
    expect(componentSource).toContain(':description="backgroundTask.currentStep || backgroundTask.errorMessage"')
    expect(componentSource).toContain('failedBatch?.message || result.message || translateOr(')
    expect(apiSource).toContain("if (task.status === 'FAILED') return task.errorMessage || translateOr(")
    expect(apiSource).toContain("{ counts, step: task.currentStep }")
  })
})
