import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const workbenchSource = readFileSync(resolve(__dirname, '../views/WorkbenchView.vue'), 'utf-8')
const tabSwitcherSource = readFileSync(resolve(__dirname, '../components/workbench/TabSwitcherPopover.vue'), 'utf-8')

describe('工作台标签栏样式', () => {
  it('新建标签按钮与标签同高并使用主题色', () => {
    const styleRule = workbenchSource.match(
      /\.wb-tab-bar :deep\(\.el-tabs__new-tab\) \{([\s\S]*?)\n\}/
    )?.[1]

    expect(styleRule).toBeDefined()
    expect(styleRule).toMatch(/width:\s*26px;/)
    expect(styleRule).toMatch(/height:\s*26px;/)
    expect(styleRule).toMatch(/margin:\s*0 0 0 10px;/)
    expect(styleRule).toMatch(/line-height:\s*26px;/)
    expect(styleRule).toMatch(/color:\s*var\(--accent\);/)
  })

  it('card 型 tabs 头部高度收敛为 26px，避免比标签高出一截', () => {
    const stripRule = workbenchSource.match(
      /\.wb-tabs-strip \{([\s\S]*?)\n\}/
    )?.[1]
    const headerRule = workbenchSource.match(
      /\.wb-tab-bar :deep\(\.el-tabs__header\) \{([\s\S]*?)\n\}/
    )?.[1]

    // .el-tabs 自身声明了 --el-tabs-header-height:40px，必须在 .wb-tabs-strip 上覆盖才能生效
    expect(stripRule).toMatch(/--el-tabs-header-height:\s*26px;/)
    // .el-tabs--card>.el-tabs__header 默认 height: var(--el-tabs-header-height)，显式兜底
    expect(headerRule).toMatch(/height:\s*26px;/)
  })

  it('全部标签按钮与新建标签按钮保持等高', () => {
    const newTabRule = workbenchSource.match(
      /\.wb-tab-bar :deep\(\.el-tabs__new-tab\) \{([\s\S]*?)\n\}/
    )?.[1]
    const switcherRule = tabSwitcherSource.match(
      /\.tab-switcher-trigger \{([\s\S]*?)\n\}/
    )?.[1]
    const newTabHeight = newTabRule?.match(/height:\s*(\d+px);/)?.[1]

    expect(newTabHeight).toBe('26px')
    expect(switcherRule).toMatch(new RegExp(`height:\\s*${newTabHeight};`))
    expect(switcherRule).toMatch(new RegExp(`min-height:\\s*${newTabHeight};`))
  })
})
