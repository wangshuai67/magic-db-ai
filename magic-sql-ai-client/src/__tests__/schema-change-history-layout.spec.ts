import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const source = readFileSync(resolve(__dirname, '../views/SchemaChangeHistory.vue'), 'utf-8')

function ruleBody(selector: string): string {
  const start = source.indexOf(selector)
  expect(start, `找不到样式规则 ${selector}`).toBeGreaterThan(-1)
  const open = source.indexOf('{', start)
  const close = source.indexOf('}', open)
  return source.slice(open + 1, close)
}

describe('结构变更历史筛选布局', () => {
  it('修复 DDL 详情标题和无效背景变量', () => {
    expect(source).toContain('title="DDL 详情"')
    expect(source).not.toContain('DDL ??')
    expect(source).not.toContain('--bg-card')
    expect(source).toContain('background: var(--bg-panel)')
  })

  it('只使用按宿主宽度自然换行的 flex 布局', () => {
    const formStart = source.indexOf('<el-form class="filter-form"')
    const formTag = source.slice(formStart, source.indexOf('>', formStart) + 1)
    expect(formTag).not.toMatch(/\sinline(?:\s|=|>)/)

    const form = ruleBody('.filter-form {')
    expect(form).toMatch(/display:\s*flex/)
    expect(form).toMatch(/flex-wrap:\s*wrap/)
    expect(form).not.toContain('grid-template-columns')
  })

  it('时间筛选获得更宽空间，控件可收缩且窄屏切为单列', () => {
    expect(ruleBody('.filter-item--time {')).toMatch(/flex-basis:\s*410px/)
    expect(ruleBody('.filter-form :deep(.el-form-item__content) {')).toMatch(/min-width:\s*0/)

    const narrow = source.slice(source.indexOf('@media (max-width: 720px)'))
    expect(narrow).toMatch(/\.filter-item,[\s\S]*\.filter-actions[\s\S]*flex:\s*1 1 100%/)
    expect(narrow).toMatch(/min-width:\s*0/)
  })

  it('审计范围提示使用中性客户端描述', () => {
    expect(source).toContain('&#20854;&#20182;&#23458;&#25143;&#31471;')
    expect(source).not.toMatch(/Navicat|DBeaver/i)
  })
})
