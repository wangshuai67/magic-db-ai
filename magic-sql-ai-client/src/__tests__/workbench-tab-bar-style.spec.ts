import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const workbenchSource = readFileSync(resolve(__dirname, '../views/WorkbenchView.vue'), 'utf-8')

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
})
