import { createI18n } from 'vue-i18n'
import zhCnElement from 'element-plus/es/locale/lang/zh-cn'
import enElement from 'element-plus/es/locale/lang/en'
import zhCN from './locales/zh-CN'
import enUS from './locales/en-US'
import miscViewsZhCN from './locales/parts/miscViews.zh-CN'
import miscViewsEnUS from './locales/parts/miscViews.en-US'
import askDataZhCN from './locales/parts/askData.zh-CN'
import askDataEnUS from './locales/parts/askData.en-US'
import sqlHistoryZhCN from './locales/parts/sqlHistory.zh-CN'
import sqlHistoryEnUS from './locales/parts/sqlHistory.en-US'
import aiHistoryZhCN from './locales/parts/aiHistory.zh-CN'
import aiHistoryEnUS from './locales/parts/aiHistory.en-US'
import toolMarketZhCN from './locales/parts/toolMarket.zh-CN'
import toolMarketEnUS from './locales/parts/toolMarket.en-US'
import workbenchOutputZhCN from './locales/parts/workbenchOutput.zh-CN'
import workbenchOutputEnUS from './locales/parts/workbenchOutput.en-US'
import workbenchZhCN from './locales/parts/workbench.zh-CN'
import workbenchEnUS from './locales/parts/workbench.en-US'
import aiPanelZhCN from './locales/parts/aiPanel.zh-CN'
import aiPanelEnUS from './locales/parts/aiPanel.en-US'
import driverCenterZhCN from './locales/parts/driverCenter.zh-CN'
import driverCenterEnUS from './locales/parts/driverCenter.en-US'
import connectionsZhCN from './locales/parts/connections.zh-CN'
import connectionsEnUS from './locales/parts/connections.en-US'
import toolsZhCN from './locales/parts/tools.zh-CN'
import toolsEnUS from './locales/parts/tools.en-US'
import mcpSettingsZhCN from './locales/parts/mcpSettings.zh-CN'
import mcpSettingsEnUS from './locales/parts/mcpSettings.en-US'
import bigDataExportZhCN from './locales/parts/bigDataExport.zh-CN'
import bigDataExportEnUS from './locales/parts/bigDataExport.en-US'
import dataCompareZhCN from './locales/parts/dataCompare.zh-CN'
import dataCompareEnUS from './locales/parts/dataCompare.en-US'
import dataImportZhCN from './locales/parts/dataImport.zh-CN'
import dataImportEnUS from './locales/parts/dataImport.en-US'
import dataSyncZhCN from './locales/parts/dataSync.zh-CN'
import dataSyncEnUS from './locales/parts/dataSync.en-US'
import dataToolsSharedZhCN from './locales/parts/dataToolsShared.zh-CN'
import dataToolsSharedEnUS from './locales/parts/dataToolsShared.en-US'
import dataTransferZhCN from './locales/parts/dataTransfer.zh-CN'
import dataTransferEnUS from './locales/parts/dataTransfer.en-US'
import kafkaZhCN from './locales/parts/kafka.zh-CN'
import kafkaEnUS from './locales/parts/kafka.en-US'
import vectorZhCN from './locales/parts/vector.zh-CN'
import vectorEnUS from './locales/parts/vector.en-US'

export type AppLocale = 'zh-CN' | 'en-US'

export const DEFAULT_LOCALE: AppLocale = 'zh-CN'

export const SUPPORTED_LOCALES: Array<{ value: AppLocale; labelKey: string }> = [
  { value: 'zh-CN', labelKey: 'locale.zh-CN' },
  { value: 'en-US', labelKey: 'locale.en-US' }
]

type MessageTree = Record<string, unknown>

/**
 * 深合并词条。用深合并而不是 `{ ...base, ...part }`：浅展开在 part 贡献一个已存在的
 * 顶层域时（比如 part 里写 `settings: { mcp: {...} }`）会整域覆盖，把 base 里
 * settings 下的其余词条全部抹掉，而且不报错——只在运行时表现为「某一片突然回落中文」。
 *
 * 只在模块初始化时跑一次，两个语言各一次，性能无关。
 */
function mergeMessages<T extends MessageTree>(base: T, ...parts: MessageTree[]): T {
  const out: MessageTree = { ...base }
  for (const part of parts) {
    for (const [key, value] of Object.entries(part)) {
      const existing = out[key]
      const bothPlainObjects =
        existing && typeof existing === 'object' && !Array.isArray(existing) &&
        value && typeof value === 'object' && !Array.isArray(value)
      out[key] = bothPlainObjects
        ? mergeMessages(existing as MessageTree, value as MessageTree)
        : value
    }
  }
  // parts 只新增顶层域，不改 base 已有词条的形状，所以对外仍按 base 的类型暴露。
  return out as T
}

/**
 * `locales/parts/*` 里的词条必须在这里合并进来，否则源码里的 `translateOr` 引用会
 * 静默回落到中文兜底——两种语言下都显示中文，i18n 等于没生效。
 * `src/__tests__/i18n/source-key-references.spec.ts` 会守住这件事。
 */
const messages = {
  'zh-CN': mergeMessages(
    zhCN,
    miscViewsZhCN,
    askDataZhCN,
    sqlHistoryZhCN,
    aiHistoryZhCN,
    toolMarketZhCN,
    workbenchOutputZhCN,
    workbenchZhCN,
    aiPanelZhCN,
    driverCenterZhCN,
    connectionsZhCN,
    toolsZhCN,
    // mcpSettings 往已存在的 settings / common 域里塞子树，必须排在后面靠深合并生效
    mcpSettingsZhCN,
    bigDataExportZhCN,
    dataCompareZhCN,
    dataImportZhCN,
    dataSyncZhCN,
    dataToolsSharedZhCN,
    dataTransferZhCN,
    kafkaZhCN,
    vectorZhCN
  ),
  'en-US': mergeMessages(
    enUS,
    miscViewsEnUS,
    askDataEnUS,
    sqlHistoryEnUS,
    aiHistoryEnUS,
    toolMarketEnUS,
    workbenchOutputEnUS,
    workbenchEnUS,
    aiPanelEnUS,
    driverCenterEnUS,
    connectionsEnUS,
    toolsEnUS,
    mcpSettingsEnUS,
    bigDataExportEnUS,
    dataCompareEnUS,
    dataImportEnUS,
    dataSyncEnUS,
    dataToolsSharedEnUS,
    dataTransferEnUS,
    kafkaEnUS,
    vectorEnUS
  )
}

/**
 * 导出合并后的结果供测试使用。测试必须校验这个对象而不是 `locales/zh-CN` 原文件——
 * 校验原文件会漏掉「parts 没被合并」这一整类问题（那正是 miscViews 悬空的成因）。
 */
export const localeMessages = messages

export function normalizeLocale(value: unknown): AppLocale {
  return value === 'en-US' || value === 'zh-CN' ? value : DEFAULT_LOCALE
}

function initialLocale(): AppLocale {
  if (typeof localStorage === 'undefined') return DEFAULT_LOCALE
  return normalizeLocale(localStorage.getItem('ui.locale'))
}

export const i18n = createI18n({
  legacy: false,
  globalInjection: true,
  locale: initialLocale(),
  fallbackLocale: DEFAULT_LOCALE,
  messages
})

export function setI18nLocale(locale: AppLocale) {
  i18n.global.locale.value = locale
  if (typeof document !== 'undefined') {
    document.documentElement.lang = locale
  }
}

export function getElementPlusLocale(locale: AppLocale) {
  return locale === 'en-US' ? enElement : zhCnElement
}
