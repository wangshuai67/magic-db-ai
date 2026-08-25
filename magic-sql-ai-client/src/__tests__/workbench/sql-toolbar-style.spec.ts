import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * SQL 编辑器工具栏视觉统一回归。
 *
 * 起因：工具栏一行里混了 24/26/30px 四种控件高度、4/5/6px 三种圆角，
 * 且「运行全部」（绿色渐变+重投影）与「AI 生成 SQL」（紫色渐变+发光）
 * 两个高饱和实心按钮抢焦点，执行组还多一层灰底胶囊造成"盒中盒"。
 *
 * 约定：
 * 1. 控件高度统一 28px、圆角 6px、字号 12px；
 * 2. 主按钮只留「运行全部」一个实心，AI 按钮按 描边 > 幽灵 降级；
 * 3. 执行组不再叠加内层底色，只靠竖分隔线分组。
 */

const workbench = readFileSync(resolve(__dirname, '../../views/WorkbenchView.vue'), 'utf8').replace(/\r\n/g, '\n')

/** 剥掉注释，避免注释里的选择器污染匹配。 */
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')

/** 取某个精确选择器的声明块（选择器需与源码完全一致）。 */
function ruleFor(css: string, selector: string) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, 'g')
  return [...strip(css).matchAll(re)].map(m => m[1]).join('\n')
}

describe('SQL 工具栏控件尺寸统一', () => {
  it('带文字操作按钮（运行/停止）28px 高、6px 圆角', () => {
    const rule = ruleFor(workbench, '.sql-action-btn')
    expect(rule).toMatch(/height:\s*28px/)
    expect(rule).toMatch(/border-radius:\s*6px/)
    expect(rule).toMatch(/font-size:\s*12px/)
  })

  it('纯图标按钮 28px 见方、6px 圆角', () => {
    const rule = ruleFor(workbench, '.sql-ico-btn')
    expect(rule).toMatch(/width:\s*28px/)
    expect(rule).toMatch(/height:\s*28px/)
    expect(rule).toMatch(/border-radius:\s*6px/)
  })

  it('连接/库/Schema 下拉框 28px 高', () => {
    expect(ruleFor(workbench, '.sql-mini-select :deep(.el-select__wrapper)')).toMatch(
      /min-height:\s*28px/
    )
  })

  it('AI 区按钮（含 ghost）28px 高、12px 字号，与其余控件对齐', () => {
    const rule = ruleFor(
      workbench,
      '.sql-tool-ai .ai-btn-primary,\n.sql-tool-ai .ai-btn-secondary,\n.sql-tool-ai .ai-btn-ghost'
    )
    expect(rule).toMatch(/height:\s*28px/)
    expect(rule).toMatch(/min-height:\s*28px/)
    expect(rule).toMatch(/font-size:\s*12px/)
  })

  it('工具栏内边距 5px 10px，控件不顶边框', () => {
    expect(ruleFor(workbench, '.editor-actions.sql-toolbar')).toMatch(/padding:\s*5px 10px/)
  })
})

describe('SQL 工具栏视觉层次', () => {
  it('「AI 生成 SQL」用描边样式，不再是实心渐变主按钮', () => {
    const matches = workbench.match(/class="ai-btn-\w+ sql-action-ai sql-ico-ai-generate"/g) ?? []
    expect(matches.length).toBeGreaterThan(0)
    for (const m of matches) expect(m).toContain('ai-btn-secondary')
  })

  it('「AI 设计表」「AI 更多」用幽灵样式，让位给主操作', () => {
    for (const cls of ['sql-action-ai-design sql-ico-ai-design', 'sql-ai-more sql-ico-ai-more']) {
      const matches = workbench.match(new RegExp(`class="ai-btn-\\w+ ${cls}"`, 'g')) ?? []
      expect(matches.length, cls).toBeGreaterThan(0)
      for (const m of matches) expect(m, cls).toContain('ai-btn-ghost')
    }
  })

  it('执行组不再叠内层底色胶囊（避免盒中盒）', () => {
    expect(ruleFor(workbench, '.sql-tool-exec')).not.toMatch(/background:/)
    expect(ruleFor(workbench, "html[data-theme='light'] .sql-tool-exec")).toBe('')
  })

  it('「运行全部」保留唯一实心强调，但投影收敛为轻量', () => {
    const rule = ruleFor(workbench, '.sql-action-btn.sql-ico-run-all')
    expect(rule).toMatch(/background:\s*linear-gradient/)
    expect(rule).toMatch(/box-shadow:\s*0 1px 3px/)
  })
})

describe('SQL 工具栏结构化分组', () => {
  it('连接/库/Schema 合并为一个上下文胶囊（外框+圆角+底色）', () => {
    const rule = ruleFor(workbench, '.sql-tool-conn')
    expect(rule).toMatch(/border:\s*1px solid var\(--border-color\)/)
    expect(rule).toMatch(/border-radius:\s*6px/)
    expect(rule).toMatch(/background:\s*var\(--bg-elevated\)/)
  })

  it('胶囊内下拉去掉自身边框，相邻下拉用细分隔线', () => {
    expect(
      ruleFor(workbench, '.sql-tool-conn .sql-mini-select :deep(.el-select__wrapper)')
    ).toMatch(/box-shadow:\s*none/)
    expect(ruleFor(workbench, '.sql-tool-conn .sql-mini-select + .sql-mini-select')).toMatch(
      /border-left:\s*1px solid/
    )
  })

  it('运行全部 + 运行拼成分段按钮（共享边、去中间圆角），停止独立', () => {
    expect(ruleFor(workbench, '.sql-tool-exec .sql-ico-run-all')).toMatch(
      /border-radius:\s*6px 0 0 6px/
    )
    const run = ruleFor(workbench, '.sql-tool-exec .sql-ico-run')
    expect(run).toMatch(/margin-left:\s*-1px/)
    expect(run).toMatch(/border-radius:\s*0/)
    expect(ruleFor(workbench, '.sql-tool-exec .sql-action-stop')).toMatch(/margin-left:\s*4px/)
  })
})
