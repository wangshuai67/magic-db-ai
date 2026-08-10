import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

describe('设置页导航底部按钮布局', () => {
  const source = readFileSync(resolve(__dirname, '../views/SettingsView.vue'), 'utf-8')

  it('清除 Element Plus 相邻按钮的横向边距以保持纵向按钮对齐', () => {
    expect(source).toMatch(/\.nav-footer :deep\(\.el-button \+ \.el-button\) \{\s+margin-left: 0;\s+\}/)
  })
})
