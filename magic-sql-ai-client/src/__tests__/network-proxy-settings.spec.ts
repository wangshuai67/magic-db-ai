import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import zhCN from '../i18n/locales/zh-CN'
import enUS from '../i18n/locales/en-US'
import { DATE_TIME_PATTERNS, formatTemporalValue, isTemporalColumnType } from '../utils/dateTimeFormatter'

const { get, put } = vi.hoisted(() => ({
  get: vi.fn(),
  put: vi.fn()
}))

vi.mock('../utils/request', () => ({
  default: { get, put }
}))

import {
  detectSystemProxy,
  getEffectiveProxy,
  getNetworkProxyConfig,
  saveNetworkProxyConfig,
  PROXY_PASSWORD_MASK
} from '../api/network-proxy'

describe('网络代理 API', () => {
  beforeEach(() => {
    get.mockReset()
    put.mockReset()
  })

  it('使用 request 已包含的 /api baseURL，不重复拼接 /api', async () => {
    get.mockResolvedValue({ mode: 'SYSTEM' })

    await getNetworkProxyConfig()
    await getEffectiveProxy()
    await detectSystemProxy()

    expect(get.mock.calls).toEqual([
      ['/network-proxy/config'],
      ['/network-proxy/effective'],
      ['/system-proxy/detect']
    ])
  })

  it('完整透传手动代理配置，包括认证字段', async () => {
    const config = {
      mode: 'MANUAL' as const,
      manual: {
        type: 'HTTP',
        host: '127.0.0.1',
        port: 7890,
        username: 'proxy-user',
        password: 'proxy-password'
      }
    }
    put.mockResolvedValue(undefined)

    await saveNetworkProxyConfig(config)

    expect(put).toHaveBeenCalledWith('/network-proxy/config', config)
  })

  it('掩码常量与后端 PASSWORD_MASK 一致，回传时原样透传', async () => {
    // 后端 NetworkProxyConfigService.PASSWORD_MASK 也是这个字面量；
    // 两边不一致会让"沿用已存密码"变成"把密码改成 ******** 这串字符"。
    expect(PROXY_PASSWORD_MASK).toBe('********')

    put.mockResolvedValue(undefined)
    await saveNetworkProxyConfig({
      mode: 'MANUAL',
      manual: { type: 'HTTP', host: '192.0.2.1', port: 3128, username: 'u', password: PROXY_PASSWORD_MASK }
    })

    expect(put.mock.calls[0][1].manual.password).toBe(PROXY_PASSWORD_MASK)
  })

  it('生效信息带上 authenticated 与 warning 两个新字段', async () => {
    get.mockResolvedValue({
      detected: true,
      host: '127.0.0.1',
      port: 1080,
      type: 'SOCKS5',
      source: 'MANUAL',
      raw: null,
      authenticated: true,
      warning: '后端出网不支持 SOCKS5'
    })

    const info = await getEffectiveProxy()

    expect(info.authenticated).toBe(true)
    expect(info.warning).toContain('SOCKS5')
  })
})

describe('设置页网络代理交互契约', () => {
  const source = readFileSync(resolve(__dirname, '../views/SettingsView.vue'), 'utf-8')
  const start = source.indexOf(`<!-- 网络 -->`)
  const end = source.indexOf(`<!-- AI 助手 -->`, start)
  const section = source.slice(start, end)

  it('提供 SYSTEM、MANUAL、DIRECT 三种模式及显式保存按钮', () => {
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    expect(source).toContain(`{ id: 'network', labelKey: 'settings.sections.network'`)
    expect(source).toContain(`value: 'SYSTEM'`)
    expect(source).toContain(`value: 'MANUAL'`)
    expect(source).toContain(`value: 'DIRECT'`)
    expect(section).toContain(`@click="saveProxyConfigToBackend"`)
    expect(section).toContain(`:loading="proxySaving"`)
  })

  it('手动配置包含协议、主机、端口、用户名和密码且不在每次键入时自动 PUT', () => {
    for (const field of ['type', 'host', 'port', 'username', 'password']) {
      expect(section).toContain(`v-model="manualProxy.${field}"`)
    }
    expect(source).not.toContain('onProxyModeChange')
    expect(source).not.toMatch(/watch\(\[\(\) => manualProxy/)
  })

  it('中英文文案明确说明保存后立即生效', () => {
    expect(zhCN.settings.network.save).toBe('保存代理配置')
    expect(zhCN.settings.network.saveDesc).toContain('无需重启')
    expect(enUS.settings.network.save).toBe('Save Proxy Configuration')
    expect(enUS.settings.network.saveDesc).toContain('without restarting')
  })

  it('选中 SOCKS5 时在保存前就提示后端会绕过代理直连', () => {
    expect(section).toContain('v-if="isSocksProxy"')
    expect(section).toContain(`t('settings.network.socksUnsupported')`)
    // 保存后由后端回传的 warning 也要显示出来，两条路径都不能只吞掉
    expect(section).toContain('effectiveProxyInfo?.warning')
    expect(source).toContain(`startsWith('SOCKS')`)
    expect(zhCN.settings.network.socksUnsupported).toContain('SOCKS5')
    expect(enUS.settings.network.socksUnsupported).toContain('SOCKS5')
  })

  it('密码掩码不当成真实密码：提示沿用已存密码，并展示认证标记', () => {
    expect(source).toContain('PROXY_PASSWORD_MASK')
    expect(source).toContain('const passwordIsMasked = computed(')
    expect(section).toContain('v-if="passwordIsMasked"')
    expect(section).toContain(`t('settings.network.passwordMaskHint')`)
    expect(section).toContain('effectiveProxyInfo.authenticated')
    expect(zhCN.settings.network.passwordMaskHint).toContain('沿用')
    expect(enUS.settings.network.passwordMaskHint).toContain('keep it')
  })
})

describe('日期时间格式与时间戳类型', () => {
  it('下拉框枚举 7 个常用格式且不允许任意文本输入', () => {
    const source = readFileSync(resolve(__dirname, '../views/SettingsView.vue'), 'utf-8')
    const start = source.indexOf(`v-model="ui.dateTimeDisplayFormat"`)
    const section = source.slice(start - 80, start + 450)

    expect(DATE_TIME_PATTERNS).toEqual([
      'YYYY-MM-DD HH:mm:ss',
      'YYYY-MM-DD HH:mm:ss.SSS',
      'YYYY/MM/DD HH:mm:ss',
      'YYYY-MM-DD',
      'YYYY/MM/DD',
      'MM-DD HH:mm',
      'HH:mm:ss'
    ])
    expect(section).toContain('v-for="pattern in DATE_TIME_PATTERNS"')
    expect(section).toContain(':value="pattern"')
    expect(section).not.toContain('allow-create')
  })

  it.each([
    'TIMESTAMP',
    'TIMESTAMP(6) WITH TIME ZONE',
    'TIMESTAMPTZ',
    'TIMESTAMP_NTZ',
    'TIMESTAMP_LTZ',
    'TIMESTAMP_TZ',
    'DATETIME',
    'DATETIME2',
    'DATETIMEOFFSET',
    'SMALLDATETIME',
    'DateTime64(6)',
    'Nullable(DateTime64(3))',
    'DATE',
    'Date32',
    'TIME',
    'TIMETZ'
  ])('识别数据库时间类型 %s', type => {
    expect(isTemporalColumnType(type)).toBe(true)
  })

  it.each([
    'INTERVAL',
    'VARCHAR',
    'UPDATE_TIME_TEXT',
    'MY_TIMESTAMP_COLUMN'
  ])('不把非时间数据类型 %s 误识别为时间类型', type => {
    expect(isTemporalColumnType(type)).toBe(false)
  })

  it('格式化时间戳并在空格式时保留数据库原值', () => {
    expect(formatTemporalValue('2026-08-04T14:30:45', 'YYYY-MM-DD HH:mm:ss'))
      .toBe('2026-08-04 14:30:45')
    expect(formatTemporalValue('2026-08-04T14:30:45', ''))
      .toBe('2026-08-04T14:30:45')
  })
})
