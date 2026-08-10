import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import zhCN from '../i18n/locales/parts/dataTransfer.zh-CN'
import enUS from '../i18n/locales/parts/dataTransfer.en-US'

type TransferMessages = Record<string, string>

const componentSource = readFileSync(
  resolve(process.cwd(), 'src/components/workbench/DataTransferDialog.vue'),
  'utf8'
)
const zh = zhCN.dataTransfer as TransferMessages
const en = enUS.dataTransfer as TransferMessages
const CJK_RE = /[぀-ヿ㐀-䶿一-鿿豈-﫿]/

function referencedKeys(source: string) {
  return [...source.matchAll(/dtText(?:With)?\(\s*'([A-Za-z0-9]+)'/g)]
    .map(match => match[1])
    .filter((key, index, keys) => keys.indexOf(key) === index)
    .sort()
}

describe('数据传输与迁移 i18n 独立分片', () => {
  it('中英文词典 key 完全对齐且英文不含 CJK', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort())
    expect(Object.entries(en).filter(([, value]) => CJK_RE.test(value))).toEqual([])
  })

  it('组件引用的全部词条均存在于唯一双语分片', () => {
    const keys = referencedKeys(componentSource)
    expect(keys.length).toBeGreaterThan(80)
    expect(keys.filter(key => !zh[key] || !en[key])).toEqual([])
  })

  it('覆盖双模式、步骤、映射、选项、预检、进度、结果与配置', () => {
    expect(zh.transferTitle).toBe('数据传输')
    expect(en.transferTitle).toBe('Data Transfer')
    expect(zh.migrationTitle).toBe('数据迁移')
    expect(en.migrationTitle).toBe('Data Migration')
    expect(en.stepSelectTarget).toBe('Select Target')
    expect(en.stepTableMapping).toBe('Table Mapping')
    expect(en.modeBoth).toBe('Structure + Data')
    expect(en.autoMapSameName).toBe('Map Same-name Tables')
    expect(en.migrationPrecheck).toContain('{status}')
    expect(en.progressTables).toBe('{completed}/{total} tables')
    expect(en.resultTotalRows).toBe('Total Rows')
    expect(en.saveMigrationProfile).toBe('Save Migration Profile')
  })

  it('通知与展示层提示均本地化，中文 fallback 与 zh 词条逐字一致', () => {
    expect(zh.relationalToolUnsupported).toBe('{dbType} 不支持关系型数据库工具，请使用对应的 NoSQL/Kafka 专用能力。')
    expect(zh.targetMigrationUnsupported).toBe('目标数据源为 {dbType}，当前数据迁移仅支持关系型数据库之间迁移，Kafka/Redis/MongoDB 等请使用专门迁移方案。')
    expect(zh.backgroundHint).toBe('任务已在后台执行，关闭窗口不会取消，完成后会在通知中心提醒。')
    expect(zh.pollDegraded).toBe('网络持续不可用，已转为低频重试（最长每 60 秒）；可关闭窗口，恢复后会继续通知。')
    expect(zh.notificationStartedTitle).toBe('{title}已开始')
    expect(zh.notificationCompletedMessage).toBe('{source} → {target} · {completed}/{total} 表 · {rows} 行')
    expect(zh.notificationPollDegradedMessage).toBe('连续 {failures} 次无法获取进度，任务仍可能在后台执行；系统会继续低频重试，网络恢复后自动更新结果。')

    for (const fallback of [
      "dtText('backgroundHint', '任务已在后台执行，关闭窗口不会取消，完成后会在通知中心提醒。')",
      "dtText('pollDegraded', '网络持续不可用，已转为低频重试（最长每 60 秒）；可关闭窗口，恢复后会继续通知。')",
      "dtText('precheckBlockedWarning', '迁移预检存在阻断项，请处理后再继续')",
      "dtText('transferTaskCanceled', '传输任务已取消')"
    ]) {
      expect(componentSource).toContain(fallback)
    }
  })

  it('翻译保持响应式并按当前 locale 格式化数字', () => {
    expect(componentSource).toContain('const text = computed(() => ({')
    expect(componentSource).toContain('const labels = computed(() => {')
    expect(componentSource).toContain("return String(i18n.global.locale.value || 'zh-CN')")
    expect(componentSource).toContain('number.toLocaleString(currentLocale())')
    expect(componentSource).not.toContain("toLocaleString('zh-CN')")
    expect(componentSource).toContain('const execRowsLabel = computed(() =>')
  })

  it('保留任务跟踪导出、业务状态与中文后端消息兼容解析', () => {
    expect(componentSource).toContain('export function startTransferTaskTracking(options: TransferTrackingOptions): () => void')
    expect(componentSource).toContain("const match = progress.message?.match(/(\\d+)\\s*个表失败/)")
    for (const status of ['COMPLETED', 'COMPLETED_WITH_ERRORS', 'FAILED', 'CANCELED', 'CANCELLED']) {
      expect(componentSource).toContain(`'${status}'`)
    }
    expect(componentSource).toContain("toolId: 'data-transfer' | 'data-migration'")
    expect(componentSource).toContain("import { isRelationalToolUnsupportedDbType } from '../../utils/dbTypeGuards'")
    expect(componentSource).not.toContain('isRelationalToolUnsupportedDbType, relationalToolUnsupportedMessage')
    expect(componentSource).toContain('function relationalToolUnsupportedMessage(dbType?: string)')
  })
})
