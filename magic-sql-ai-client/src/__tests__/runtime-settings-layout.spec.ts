import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import zhCN from '../i18n/locales/zh-CN'

describe('运行时设置页布局', () => {
  const source = readFileSync(resolve(__dirname, '../views/SettingsView.vue'), 'utf-8')
  const start = source.indexOf(`<div v-if="activeSection === 'runtime'"`)
  const end = source.indexOf(`<div v-if="activeSection === 'diagnostics'"`, start)
  const section = source.slice(start, end)

  it('设置项仅保留「最大内存」名称，不带描述文案', () => {
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    expect(section).toContain(`<div class="setting-name">{{ t('settings.runtime.maxMemory') }}</div>`)
    expect(zhCN.settings.runtime.maxMemory).toBe('最大内存')
    expect(section).not.toContain('setting-desc')
    expect(section).not.toContain('后端内存')
  })

  it('整段模板不出现 JVM / -Xmx / Java / 堆内存 等术语', () => {
    expect(section).not.toMatch(/JVM|-Xmx|Xmx|Java|堆内存/)
  })

  it('状态行合并为一行：状态标签、当前值、占用与系统内存建议', () => {
    expect(section).toContain('class="runtime-status"')
    expect(section).toContain('class="runtime-status-hint"')
    expect(section).toContain(`t('settings.runtime.heapUsed', { used: formatMemoryMb(runtimeJvm.heapUsedMb) })`)
    expect(section).toContain(`t('settings.runtime.systemHint', {`)
    expect(section).toContain('formatMemoryMb(runtimeSystem?.totalMemoryMb)')
    expect(section).toContain('formatMemoryMb(runtimeSystem?.maxRecommendedHeapMb)')
    expect(zhCN.settings.runtime.heapUsed).toBe('已占用 {used}')
    expect(zhCN.settings.runtime.systemHint).toBe('系统内存 {total}，建议不超过 {max}')
    expect(section).not.toContain('runtime-summary')
  })

  it('主按钮文案精简为保存并重启', () => {
    expect(section).toContain(`runtimeCanRestart ? t('settings.runtime.saveAndRestart') : t('settings.runtime.saveNeedRestart')`)
    expect(zhCN.settings.runtime.saveAndRestart).toBe('保存并重启')
    expect(zhCN.settings.runtime.saveNeedRestart).toBe('保存后需手动重启')
  })

  it('旧的 formatJvmHeap 辅助函数已移除', () => {
    expect(source).not.toContain('formatJvmHeap')
  })
})
