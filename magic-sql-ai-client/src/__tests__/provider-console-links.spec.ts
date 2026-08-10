import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { providerConsoleUrl } from '../utils/providerConsoleLinks'
import zhCN from '../i18n/locales/zh-CN'

/**
 * 「获取 Key」快捷入口回归：
 * - 映射表覆盖全部需要 Key 的内置供应商，且链接都是 https
 * - providerConsoleUrl 对未知供应商 / 空值返回空串（界面据此隐藏按钮）
 * - 编辑弹框在 API Key 行挂了入口按钮，点击用 window.open 打开
 */
describe('providerConsoleUrl', () => {
  it('覆盖全部需要 Key 的内置供应商', () => {
    // 与后端 AiProviderCatalog 对齐：ollama 本地部署无需 Key，不在此列
    const keys = [
      'deepseek', 'qwen', 'kimi', 'glm', 'baichuan', 'minimax',
      'spark', 'yi', 'openai', 'claude', 'gemini', 'azure'
    ]
    for (const key of keys) {
      const url = providerConsoleUrl(key)
      expect(url, `${key} 缺少控制台入口`).toMatch(/^https:\/\//)
    }
  })

  it('无需 Key 的本地部署和未知供应商返回空串', () => {
    expect(providerConsoleUrl('ollama')).toBe('')
    expect(providerConsoleUrl('my-custom-vendor')).toBe('')
    expect(providerConsoleUrl('')).toBe('')
    expect(providerConsoleUrl(null)).toBe('')
    expect(providerConsoleUrl(undefined)).toBe('')
  })

  it('providerKey 大小写和首尾空白不敏感', () => {
    expect(providerConsoleUrl(' DeepSeek ')).toBe(providerConsoleUrl('deepseek'))
  })
})

describe('供应商编辑弹框的获取 Key 入口', () => {
  const source = readFileSync(
    resolve(__dirname, '../views/SettingsView.vue'),
    'utf-8'
  )

  it('API Key 行有入口按钮，点击在浏览器打开控制台', () => {
    expect(source).toContain("t('settings.aiProviders.getKey')")
    expect(zhCN.settings.aiProviders.getKey).toBe('获取 Key')
    expect(source).toContain('providerConsoleLink')
    // 通过 openExternal 打开：Electron 下调 shell.openExternal，Web 回退 window.open
    expect(source).toContain('await openExternal(url)')
    expect(source).toContain("import { openExternal } from '../utils/openExternal'")
    // 无已知入口时按钮隐藏
    expect(source).toContain('v-if="providerConsoleLink"')
  })
})
