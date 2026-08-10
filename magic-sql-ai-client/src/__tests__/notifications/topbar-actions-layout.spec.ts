import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const clientRoot = resolve(__dirname, '../../..')

function readClient(relativePath: string): string {
  return readFileSync(resolve(clientRoot, relativePath), 'utf8')
}

describe('topbar actions 区域布局', () => {
  const layout = readClient('src/layouts/MainLayout.vue')

  it('不再渲染右上角页面标题面包屑', () => {
    expect(layout).not.toContain('page-title-tag')
    expect(layout).not.toContain('pageTitle')
  })

  it('消息通知图标位于本地工作区切换器之后、主题按钮之前', () => {
    const wsSwitcherIndex = layout.indexOf('class="ws-switcher"')
    const notificationIndex = layout.indexOf('<NotificationCenter />')
    const themeBtnsIndex = layout.indexOf('class="theme-btns"')

    expect(wsSwitcherIndex).toBeGreaterThanOrEqual(0)
    expect(notificationIndex).toBeGreaterThanOrEqual(0)
    expect(themeBtnsIndex).toBeGreaterThanOrEqual(0)
    expect(notificationIndex).toBeGreaterThan(wsSwitcherIndex)
    expect(notificationIndex).toBeLessThan(themeBtnsIndex)
  })
})
