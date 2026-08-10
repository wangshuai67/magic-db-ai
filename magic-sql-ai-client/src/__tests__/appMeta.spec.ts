import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import pkg from '../../package.json'
import {
  APP_NAME,
  APP_VERSION,
  APP_VERSION_DATE,
  APP_VERSION_LABEL,
  formatDateVersion,
} from '../constants/appMeta'

describe('appMeta 版本标识', () => {
  it('版本序列号与 package.json 保持一致', () => {
    expect(APP_NAME).toBe('MagicDB Studio')
    expect(APP_VERSION).toBe(pkg.version)
  })

  it('对外版本标识为「内测版 v<日期版本>」', () => {
    expect(APP_VERSION_LABEL).toBe(`内测版 v${APP_VERSION_DATE}`)
    expect(APP_VERSION_LABEL).toMatch(/^内测版 v\d{4}\.\d{2}\.\d{2}-\d{2}$/)
  })

  it('界面版本展示处统一使用 APP_VERSION_LABEL，且不再出现 MVP 字样', () => {
    const files = [
      '../layouts/MainLayout.vue',
      '../views/SettingsView.vue',
      '../components/auth/LocalAuthGate.vue',
    ]
    for (const file of files) {
      const src = readFileSync(resolve(__dirname, file), 'utf-8')
      expect(src, `${file} 应使用统一版本标识`).toContain('APP_VERSION_LABEL')
      expect(src, `${file} 不应再出现 MVP 版本标识`).not.toMatch(/MVP/)
    }
  })
})

describe('formatDateVersion 日期版本格式化', () => {
  it('年.月.(日×100+序号) 格式化为补零日期+序号', () => {
    expect(formatDateVersion('2026.7.2601')).toBe('2026.07.26-01')
    expect(formatDateVersion('2026.12.3112')).toBe('2026.12.31-12')
    expect(formatDateVersion('2026.1.101')).toBe('2026.01.01-01')
  })

  it('单日多次发行序号递增可区分', () => {
    expect(formatDateVersion('2026.7.2602')).toBe('2026.07.26-02')
  })

  it('无法识别的版本号原样返回（旧 semver 兼容）', () => {
    expect(formatDateVersion('1.0.1')).toBe('1.0.1')
    expect(formatDateVersion('2026.7.26')).toBe('2026.7.26')
    expect(formatDateVersion('2026.7.3201')).toBe('2026.7.3201')
    expect(formatDateVersion('dev')).toBe('dev')
  })

  it('APP_VERSION 为合法 semver（年.月.日×100+序号 三段纯数字）', () => {
    expect(APP_VERSION).toMatch(/^\d+\.\d+\.\d+$/)
  })
})
