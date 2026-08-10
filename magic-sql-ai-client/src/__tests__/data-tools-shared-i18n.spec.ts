import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import zh from '../i18n/locales/parts/dataToolsShared.zh-CN'
import en from '../i18n/locales/parts/dataToolsShared.en-US'

type LocaleTree = Record<string, unknown>

function flatten(tree: LocaleTree, prefix = ''): Record<string, string> {
  return Object.fromEntries(Object.entries(tree).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key
    if (value && typeof value === 'object') return Object.entries(flatten(value as LocaleTree, path))
    return [[path, String(value)]]
  }))
}

function source(path: string): string {
  return readFileSync(resolve(process.cwd(), path), 'utf8')
}

const zhMessages = flatten(zh as LocaleTree)
const enMessages = flatten(en as LocaleTree)
const CJK_RE = /[぀-ヿ㐀-䶿一-鿿豈-﫿]/

describe('共享数据工具 i18n 分片', () => {
  it('中英文 key 完全对齐且英文无 CJK', () => {
    expect(Object.keys(enMessages).sort()).toEqual(Object.keys(zhMessages).sort())
    expect(Object.entries(enMessages).filter(([, value]) => CJK_RE.test(value))).toEqual([])
  })

  it('六项数据工具名称具有精确双语词条', () => {
    expect(zh.dataToolsShared.toolNames).toEqual({
      dataSync: '数据同步',
      dataCompare: '数据对比',
      dataTransfer: '数据传输',
      dataMigration: '数据迁移',
      dataImport: '数据导入',
      dataGenerator: '数据生成器'
    })
    expect(en.dataToolsShared.toolNames).toEqual({
      dataSync: 'Data Sync',
      dataCompare: 'Data Compare',
      dataTransfer: 'Data Transfer',
      dataMigration: 'Data Migration',
      dataImport: 'Data Import',
      dataGenerator: 'Data Generator'
    })
  })

  it('共享入口在响应式路径求值，pendingToolName 与提示使用翻译文案', () => {
    const toolsPage = source('src/views/ToolsPage.vue')
    const launcher = source('src/components/tools/ToolLauncherDialog.vue')
    const card = source('src/components/tools/ToolCard.vue')

    for (const content of [toolsPage, launcher]) {
      expect(content).toContain("translateOrWith('dataToolsShared.connectionSelectorTitle'")
      expect(content).toContain('const pendingToolName = computed')
      expect(content).toContain('getToolName(pendingTool.value)')
      expect(content).toContain('pendingTool.value = tool')
      expect(content).not.toContain('pendingToolName.value =')
      expect(content).toContain("'dataToolsShared.relationalToolUnsupported'")
      expect(content).not.toContain('relationalToolUnsupportedMessage')
    }
    expect(card).toContain("'dataToolsShared.cardAriaOpen'")
  })

  it('使用记录列、摘要与工作台四类菜单均引用共享词条', () => {
    const records = source('src/components/tools/ToolUsageRecordList.vue')
    const workbench = source('src/views/WorkbenchView.vue')

    for (const key of ['tool', 'database', 'target', 'status', 'duration', 'time', 'result']) {
      expect(records).toContain(`dataToolsShared.usageRecords.${key}`)
    }
    expect(records).toContain("translateOrWith('dataToolsShared.usageRecords.summary.differences'")
    expect(records).toContain('const toolTypeLabels = computed')

    for (const key of ['dataSyncMenu', 'dataCompareMenu', 'dataTransferMenu', 'importDataMenu']) {
      expect(workbench).toContain(`dataToolsShared.workbench.${key}`)
    }
  })

  it('关键中文 fallback 与 zh-CN 词条逐字一致', () => {
    expect(zh.dataToolsShared.connectionSelectorTitle).toBe('选择数据源 — {name}')
    expect(zh.dataToolsShared.currentDataSource).toBe('当前数据源')
    expect(zh.dataToolsShared.relationalToolUnsupported).toBe('{label} 不支持关系型数据库工具，请使用对应的 NoSQL/Kafka 专用能力。')
    expect(zh.dataToolsShared.cardAriaOpen).toBe('打开{name}，{status}')
    expect(zh.dataToolsShared.workbench).toEqual({
      sendToDataSync: '发送到结构同步',
      dataSyncMenu: '数据同步…',
      dataTransferMenu: '数据传输…',
      dataCompareMenu: '数据对比…',
      importDataMenu: '导入数据…'
    })
    expect(zh.dataToolsShared.usageRecords.summary.successFailed).toBe('成功 {success}, 失败 {failed}')
  })
})
