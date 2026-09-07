import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import zhPart from '../i18n/locales/parts/dataCompare.zh-CN'
import enPart from '../i18n/locales/parts/dataCompare.en-US'

const componentSource = readFileSync(
  resolve(__dirname, '../components/workbench/DataCompareDialog.vue'),
  'utf8'
)

type LocaleTree = Record<string, unknown>

function flatten(tree: LocaleTree, prefix = ''): Record<string, string> {
  return Object.entries(tree).reduce<Record<string, string>>((result, [key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key
    if (value && typeof value === 'object') Object.assign(result, flatten(value as LocaleTree, path))
    else result[path] = String(value)
    return result
  }, {})
}

function referencedKeys(source: string): string[] {
  return [...source.matchAll(/translateOr(?:With)?\(\s*['"](dataCompare\.[A-Za-z0-9.]+)['"]/g)]
    .map(match => match[1])
    .filter((key, index, keys) => keys.indexOf(key) === index)
    .sort()
}

function placeholders(value: string): string[] {
  return [...value.matchAll(/\{([A-Za-z0-9]+)\}/g)].map(match => match[1]).sort()
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function fallbackPattern(value: string): string {
  return value.split(/(\{[A-Za-z0-9]+\})/g)
    .map(segment => /^\{[A-Za-z0-9]+\}$/.test(segment)
      ? '\\$\\{[^`]+\\}'
      : escapeRegExp(segment))
    .join('')
}

const zh = flatten(zhPart as LocaleTree)
const en = flatten(enPart as LocaleTree)
const CJK_RE = /[぀-ヿ㐀-䶿一-鿿豈-﫿]/

describe('DataCompareDialog i18n UI 独立分片', () => {
  it('中英文 key 与插值占位符完全对齐，且英文无 CJK', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort())
    expect(Object.entries(en).filter(([, value]) => CJK_RE.test(value))).toEqual([])

    for (const key of Object.keys(zh)) {
      expect(placeholders(en[key]), `${key} 的中英文占位符必须一致`).toEqual(placeholders(zh[key]))
    }
  })

  it('组件引用的全部词条均存在，中文 fallback 与 zh 词条逐字一致', () => {
    const keys = referencedKeys(componentSource)
    expect(keys).toHaveLength(90)
    expect(Object.keys(zh).sort()).toEqual(keys)
    expect(keys.filter(key => !en[key])).toEqual([])

    for (const key of keys) {
      const fallback = fallbackPattern(zh[key])
      const callPattern = new RegExp(
        "translateOr(?:With)?\\(\\s*['\"]" + escapeRegExp(key) +
        "['\"]\\s*,\\s*(?:'" + fallback + "'|\"" + fallback + "\"|`" + fallback + "`)"
      )
      expect(componentSource, `${key} 的中文 fallback 必须与 zh 词条一致`).toMatch(callPattern)
    }
  })

  it('覆盖选表、配置、选项、结果、脚本、执行、状态、错误与通知', () => {
    expect(en['dataCompare.stepSelectTable']).toBe('Select Tables')
    expect(en['dataCompare.selectTables']).toContain('multiple')
    expect(en['dataCompare.loadConfig']).toBe('Load Configuration')
    expect(en['dataCompare.inputConfigName']).toBe('Enter a configuration name')
    expect(en['dataCompare.options']).toBe('Options')
    expect(en['dataCompare.allColumnsAsKey']).toContain('primary key')
    expect(en['dataCompare.stepCompareResult']).toBe('Comparison Results')
    expect(en['dataCompare.modifiedRows']).toBe('~ {count} modified')
    expect(en['dataCompare.stepSyncScript']).toBe('Sync Scripts')
    expect(en['dataCompare.generateFailedMessage']).toBe('Script generation failed: {error}')
    expect(en['dataCompare.stepExecuteResult']).toBe('Execution Results')
    expect(en['dataCompare.executeSync']).toBe('Execute Sync')
    expect(en['dataCompare.status']).toBe('Status')
    expect(en['dataCompare.error']).toBe('Error')
    expect(en['dataCompare.compareRunningTitle']).toBe('Data Comparison in Progress')
    expect(en['dataCompare.syncCompletedTitle']).toBe('Data Sync Completed')
    expect(en['dataCompare.syncFailedTitle']).toBe('Data Sync Failed')
  })

  it('翻译在模板、computed 或函数调用时求值并保持语言切换响应性', () => {
    expect(componentSource).toContain("import { translateOr, translateOrWith } from '../../utils/i18nText'")
    expect(componentSource).not.toMatch(/^(?:const|let|var)\s+\w+\s*=\s*translateOr(?:With)?\(/m)
    expect(componentSource).toContain("translateOrWith('dataCompare.sourceDataSourceValue'")
    expect(componentSource).toContain("translateOr('dataCompare.rowAdded', '新增')")
    expect(componentSource).toContain("translateOrWith('dataCompare.compareCompletedMessage'")
    expect(componentSource).toContain('function relationalUnsupportedText(dbType?: string)')
    expect(componentSource).not.toContain('relationalToolUnsupportedMessage')
  })

  it('业务 API、事件、协议值与使用记录接口保持不变', () => {
    expect(componentSource).toContain('compareData({')
    expect(componentSource).toContain('compareMultipleTables({')
    expect(componentSource).toContain('generateDataSyncScripts({')
    expect(componentSource).toContain('executeDataSyncScripts({')
    expect(componentSource).toContain('sourceDataSourceId: props.connectionId')
    expect(componentSource).toContain('targetDataSourceId: targetDsId.value!')
    expect(componentSource).toContain("(e: 'executed'): void")
    expect(componentSource).toContain("s.type === 'DATA_INSERT'")
    expect(componentSource).toContain('fixed-tool-type="DATA_COMPARE"')
    expect(componentSource).toContain("import { isRelationalToolUnsupportedDbType } from '../../utils/dbTypeGuards'")
  })
})
