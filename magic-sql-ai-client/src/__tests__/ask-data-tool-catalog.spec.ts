import { describe, expect, it } from 'vitest'
import { TOOL_CATALOG } from '../tool-center/catalog'
import zhCN from '../i18n/locales/zh-CN'
import enUS from '../i18n/locales/en-US'

describe('ask-data 工具目录注册', () => {
  it('AI & BI 区存在 page 型 ask-data 条目，指向 /ask-data', () => {
    const item = TOOL_CATALOG.find(tool => tool.id === 'ask-data')
    expect(item).toBeDefined()
    expect(item?.category).toBe('aibi')
    expect(item?.status).toBe('live')
    expect(item?.launchType).toBe('page')
    expect(item?.route).toBe('/ask-data')
    expect(item?.iconName).toBe('ai_assistant')
    expect(item?.nameKey).toBe('tools.items.ask-data.name')
    expect(item?.descKey).toBe('tools.items.ask-data.desc')
  })

  it('双语言词条齐备且 zh-CN 与 catalog 兜底名逐字一致', () => {
    const item = TOOL_CATALOG.find(tool => tool.id === 'ask-data')
    expect(zhCN.tools.items['ask-data'].name).toBe('AI 问数')
    expect(item?.name).toBe(zhCN.tools.items['ask-data'].name)
    expect(item?.description).toBe(zhCN.tools.items['ask-data'].desc)
    expect(enUS.tools.items['ask-data'].name).toBeTruthy()
    expect(enUS.tools.items['ask-data'].desc).toBeTruthy()
  })
})
