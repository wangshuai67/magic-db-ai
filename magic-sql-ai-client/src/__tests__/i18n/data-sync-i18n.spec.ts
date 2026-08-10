import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import zhPart from '../../i18n/locales/parts/dataSync.zh-CN'
import enPart from '../../i18n/locales/parts/dataSync.en-US'

const componentSource = readFileSync(
  resolve(__dirname, '../../components/workbench/DataSyncDialog.vue'),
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

const zh = flatten(zhPart as LocaleTree)
const en = flatten(enPart as LocaleTree)
const CJK_RE = /[぀-ヿ㐀-䶿一-鿿豈-﫿]/

function referencedKeys(source: string): string[] {
  return [...source.matchAll(/translateOr(?:With)?\(\s*['"](dataSync\.[A-Za-z0-9.]+)['"]/g)]
    .map(match => match[1])
    .filter((key, index, keys) => keys.indexOf(key) === index)
    .sort()
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function fallbackPattern(value: string): string {
  const segments = value.split(/(\{[A-Za-z0-9]+\})/g)
  return segments.map(segment => /^\{[A-Za-z0-9]+\}$/.test(segment)
    ? '\\\$\\\{[^`]+\\\}'
    : escapeRegExp(segment)).join('')
}

describe('DataSyncDialog i18n 独立分片', () => {
  it('中英文词典 key 完全对齐且英文无 CJK', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort())
    expect(Object.entries(en).filter(([, value]) => CJK_RE.test(value))).toEqual([])
  })

  it('组件引用的全部词条均存在，中文 fallback 与 zh 词条逐字一致', () => {
    const keys = referencedKeys(componentSource)
    expect(keys.length).toBeGreaterThan(90)
    expect(keys.filter(key => !zh[key] || !en[key])).toEqual([])

    for (const key of keys) {
      const fallback = fallbackPattern(zh[key])
      const callPattern = new RegExp(
        "translateOr(?:With)?\\(\\s*['\"]" + escapeRegExp(key) +
        "['\"]\\s*,\\s*(?:'" + fallback + "'|`" + fallback + "`)"
      )
      expect(componentSource, `${key} 的中文 fallback 必须与 zh 词条一致`).toMatch(callPattern)
    }
  })

  it('覆盖标题、步骤、源目标、结构、脚本、结果、按钮、状态、错误与通知', () => {
    expect(en['dataSync.title']).toBe('Data Sync')
    expect(en['dataSync.steps.compareStructure']).toBe('Compare Structure')
    expect(en['dataSync.sourceConnectionValue']).toBe('{name} ({dbType})')
    expect(en['dataSync.targetDataSource']).toBe('Target Data Source')
    expect(en['dataSync.columnDifferences']).toBe('Column Differences')
    expect(en['dataSync.scriptCount']).toBe('{count} scripts')
    expect(en['dataSync.verificationConverged']).toContain('zero differences')
    expect(en['dataSync.executeSync']).toBe('Execute Sync')
    expect(en['dataSync.diffModify']).toBe('Modify')
    expect(en['dataSync.executeFailedMessage']).toBe('Execution failed: {error}')
    expect(en['dataSync.syncCompletedTitle']).toBe('Structure Sync Completed')
  })

  it('翻译在模板或函数调用时求值，并在展示层包装不支持提示', () => {
    expect(componentSource).toContain("import { translateOr, translateOrWith } from '../../utils/i18nText'")
    expect(componentSource).not.toMatch(/^(?:const|let|var)\s+\w+\s*=\s*translateOr(?:With)?\(/m)
    expect(componentSource).toContain('function unsupportedDbTypeMessage(dbType?: string)')
    expect(componentSource).not.toContain('relationalToolUnsupportedMessage')
    expect(componentSource).toContain("translateOr('dataSync.title', '数据同步')")
    expect(componentSource).toContain("translateOrWith('dataSync.executingScriptsMessage'")
  })

  it('业务/API/导出接口保持原样，且不改受保护文件与记录组件', () => {
    expect(componentSource).toContain("import { isRelationalToolUnsupportedDbType } from '../../utils/dbTypeGuards'")
    expect(componentSource).toContain('sourceDataSourceId: props.connectionId')
    expect(componentSource).toContain('targetDataSourceId: targetDsId.value!')
    expect(componentSource).toContain("fixed-tool-type=\"DATA_SYNC\"")
    expect(componentSource).toContain("executed: []")
  })
})
