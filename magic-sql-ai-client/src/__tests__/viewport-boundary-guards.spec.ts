import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const source = readFileSync(resolve(__dirname, '../styles/theme.css'), 'utf-8')

function ruleBody(selector: string): string {
  const start = source.indexOf(selector)
  expect(start, `找不到样式规则 ${selector}`).toBeGreaterThan(-1)
  const open = source.indexOf('{', start)
  const close = source.indexOf('}', open)
  return source.slice(open + 1, close)
}

describe('全局弹层视口边界保护', () => {
  it('非全屏主弹窗限制在视口内，并让内容区独立滚动', () => {
    const dialog = ruleBody('.el-dialog:not(.is-fullscreen) {')
    expect(dialog).toMatch(/max-width:\s*calc\(100vw\s*-\s*24px\)/)
    expect(dialog).toMatch(/max-height:\s*calc\(100dvh\s*-\s*24px\)/)
    expect(dialog).toMatch(/margin:\s*12px auto/)
    expect(dialog).toMatch(/display:\s*flex/)
    expect(dialog).toMatch(/flex-direction:\s*column/)
    expect(dialog).toMatch(/overflow:\s*hidden/)

    const body = ruleBody('.el-dialog:not(.is-fullscreen) > .el-dialog__body {')
    expect(body).toMatch(/flex:\s*1 1 auto/)
    expect(body).toMatch(/min-height:\s*0/)
    expect(body).toMatch(/overflow:\s*auto/)
  })

  it('左右和上下抽屉分别限制宽度与高度', () => {
    const horizontal = ruleBody('.el-drawer.rtl,')
    expect(horizontal).toMatch(/max-width:\s*calc\(100vw\s*-\s*12px\)/)

    const vertical = ruleBody('.el-drawer.ttb,')
    expect(vertical).toMatch(/max-height:\s*calc\(100dvh\s*-\s*12px\)/)
  })

  it('错误通知使用自适应宽度、高度和安全边距', () => {
    const notification = ruleBody('.el-notification {')
    expect(notification).toMatch(/--el-notification-width:\s*min\(330px,\s*calc\(100vw\s*-\s*24px\)\)/)
    expect(notification).toMatch(/max-height:\s*calc\(100dvh\s*-\s*24px\)/)
    expect(notification).toMatch(/overflow:\s*auto/)

    expect(ruleBody('.el-notification.right {')).toMatch(/right:\s*12px/)
    expect(ruleBody('.el-notification.left {')).toMatch(/left:\s*12px/)
  })
})
