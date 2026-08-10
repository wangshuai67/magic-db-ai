import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * 亮色主题按钮 / Tooltip 对比度回归。
 *
 * 起因：亮色主题下大量按钮"看不清"——根因是 token 体系本身没问题，但一批按钮
 * 只把 5%~34% 的颜色混进近白底色（--bg-elevated #f7f9fc 叠在 --bg-panel #ffffff 上），
 * 按钮体和边框一起消失；同时 SQL 工具栏富文本 tooltip 的 .wb-tt-* 硬编码白字，
 * 而 popper 底色被统一成 --bg-elevated，亮色下等于白字白底。
 *
 * 修法：
 * 1. .wb-tt-* 一律走 --text-* 主题变量（popper 底色两个主题都是 --bg-elevated）。
 * 2. 过淡的按钮（默认 el-button、SQL 工具栏执行区、结果工具栏 wb-mini-btn、
 *    分页激活页）补 html[data-theme='light'] 覆盖或改用全强度 --accent。
 */

const read = (p: string) => readFileSync(resolve(__dirname, p), 'utf8')

const themeCss = read('../styles/theme.css')
const workbench = read('../views/WorkbenchView.vue')
const outputPanel = read('../components/workbench/OutputPanel.vue')

/** 剥掉注释，避免注释里的选择器/颜色污染匹配。 */
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')

/** 取某个精确选择器的声明块（选择器需与源码完全一致）。 */
function ruleFor(css: string, selector: string) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, 'g')
  return [...strip(css).matchAll(re)].map(m => m[1]).join('\n')
}

describe('tooltip 文字颜色跟随主题（popper 底色两个主题都是 --bg-elevated）', () => {
  it('popper 底色仍是 --bg-elevated（wb-tt-* 走主题变量的前提，改了这里要同步改 wb-tt-*）', () => {
    // popper 规则是选择器列表（.el-popper.is-light, .el-popper.is-dark, ...），直接跨列表匹配
    expect(strip(themeCss)).toMatch(
      /\.el-popper\.is-light\s*,[\s\S]*?\{[^}]*background:\s*var\(--bg-elevated\)/
    )
  })

  it('.wb-tt-title 用 --text-primary，不再硬编码白字', () => {
    expect(ruleFor(themeCss, '.wb-tt-title')).toMatch(/color:\s*var\(--text-primary\)/)
  })

  it('.wb-tt-sub 用 --text-secondary', () => {
    expect(ruleFor(themeCss, '.wb-tt-sub')).toMatch(/color:\s*var\(--text-secondary\)/)
  })

  it('.wb-tt-kbd 用 --text-muted', () => {
    expect(ruleFor(themeCss, '.wb-tt-kbd')).toMatch(/color:\s*var\(--text-muted\)/)
  })

  it('.wb-tt-* 里没有任何硬编码白色', () => {
    for (const cls of ['.wb-tt-title', '.wb-tt-sub', '.wb-tt-kbd']) {
      expect(ruleFor(themeCss, cls), cls).not.toMatch(/#fff\b|rgba\(\s*255\s*,\s*255\s*,\s*255/i)
    }
  })
})

describe('亮色主题按钮对比度覆盖', () => {
  it('默认 el-button 在亮色下有加深描边覆盖（EP 默认按钮无 el-button--default 类，靠 :not 排除法命中）', () => {
    const rule = ruleFor(
      themeCss,
      "html[data-theme='light'] .el-button:not(.el-button--primary):not(.el-button--success):not(.el-button--warning):not(.el-button--danger):not(.el-button--info):not(.is-link):not(.is-text):not(.wb-icon-btn):not(.wb-mini-btn)"
    )
    expect(rule).toMatch(/border-color:\s*color-mix/)
  })

  it('primary 按钮 hover 光晕走 --accent，不再硬编码深色主题的蓝', () => {
    expect(ruleFor(themeCss, '.el-button--primary:hover')).not.toMatch(
      /rgba\(\s*91\s*,\s*154\s*,\s*255/
    )
  })

  it('SQL 工具栏执行区三个按钮（全部运行/运行/停止）都有亮色覆盖', () => {
    for (const sel of [
      "html[data-theme='light'] .sql-action-btn.sql-ico-run-all",
      "html[data-theme='light'] .sql-action-btn.sql-ico-run",
      "html[data-theme='light'] .sql-action-btn.sql-action-stop",
    ]) {
      expect(ruleFor(workbench, sel), sel).toMatch(/background:/)
    }
  })

  it('运行/停止按钮在亮色下保留 hover 反馈（亮色覆盖特异性压过基础 hover，需单独补）', () => {
    expect(ruleFor(workbench, "html[data-theme='light'] .sql-action-btn.sql-ico-run:hover")).toMatch(
      /background:/
    )
    expect(
      ruleFor(workbench, "html[data-theme='light'] .sql-action-btn.sql-action-stop:hover")
    ).toMatch(/background:/)
  })

  it('结果工具栏 wb-mini-btn（导入/导出/对比/DDL）在亮色下有加强覆盖', () => {
    expect(ruleFor(outputPanel, "html[data-theme='light'] .wb-mini-btn")).toMatch(
      /background:\s*var\(--bg-elevated\)/
    )
  })

  it('AI 问数 .result-ai-btn 有实际样式规则（此前是没有任何规则的 dead class）', () => {
    expect(ruleFor(outputPanel, '.wb-mini-btn.result-ai-btn')).toMatch(/color:\s*var\(--ai-primary\)/)
  })
})

describe('分页激活页两主题都要看得清', () => {
  it('OutputPanel 分页激活页用全强度 --accent，不再是 30% 混色配白字', () => {
    const rule = ruleFor(
      outputPanel,
      '.result-data-pager :deep(.el-pagination .el-pager li.is-active)'
    )
    expect(rule).toMatch(/background:\s*var\(--accent\)/)
  })

  it('WorkbenchView 分页激活页同样用全强度 --accent', () => {
    const rule = ruleFor(
      workbench,
      '.result-data-pager :deep(.el-pagination .el-pager li.is-active)'
    )
    expect(rule).toMatch(/background:\s*var\(--accent\)/)
  })
})
