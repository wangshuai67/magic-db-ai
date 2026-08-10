import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { OFFICIAL_DOCS_URL, OFFICIAL_FEEDBACK_URL, OFFICIAL_SITE_URL } from '../constants/appMeta'
import zhCN from '../i18n/locales/zh-CN'

describe('关于页授权与帮助链接', () => {
  const source = readFileSync(resolve(__dirname, '../views/SettingsView.vue'), 'utf-8')
  const start = source.indexOf(`<div v-if="activeSection === 'about'"`)
  const end = source.indexOf('</section>', start)
  const section = source.slice(start, end)

  it('授权展示为永久免费，不再出现试用版字样', () => {
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    expect(section).toContain("t('settings.about.license')")
    expect(section).toContain("t('settings.about.licenseFree')")
    expect(zhCN.settings.about.license).toBe('授权')
    expect(zhCN.settings.about.licenseFree).toBe('永久免费')
    expect(section).not.toContain('试用版')
    expect(zhCN.settings.about.licenseFree).not.toContain('试用版')
  })

  it('使用手册与反馈链接跳转官网对应页面', () => {
    expect(section).toContain('@click="openExternalLink(OFFICIAL_DOCS_URL)"')
    expect(section).toContain('@click="openExternalLink(OFFICIAL_FEEDBACK_URL)"')
    expect(section).toContain("t('settings.about.docs')")
    expect(section).toContain("t('settings.about.feedback')")
    expect(zhCN.settings.about.docs).toBe('使用手册')
    expect(zhCN.settings.about.feedback).toBe('反馈')
  })

  it('关于页使用 openExternal 工具打开外部链接，避免 Electron 空白子窗口', () => {
    expect(source).toContain("import { openExternal } from '../utils/openExternal'")
  })

  it('官网链接常量指向线上站点', () => {
    expect(OFFICIAL_SITE_URL).toMatch(/^https:\/\//)
    expect(OFFICIAL_DOCS_URL).toBe(`${OFFICIAL_SITE_URL}/docs.html`)
    expect(OFFICIAL_FEEDBACK_URL).toBe(`${OFFICIAL_SITE_URL}/about.html`)
  })

  // official-site/ 是发布基础设施，不随公开快照发布，克隆里无从校验；
  // 开发仓里它存在，链接指向不存在的页面仍然会被这条用例挡住。
  it.skipIf(!existsSync(resolve(__dirname, '../../../official-site')))('官网链接对应的页面真实存在', () => {
    const siteDir = resolve(__dirname, '../../../official-site')
    expect(existsSync(resolve(siteDir, 'docs.html'))).toBe(true)
    expect(existsSync(resolve(siteDir, 'about.html'))).toBe(true)
  })
})
