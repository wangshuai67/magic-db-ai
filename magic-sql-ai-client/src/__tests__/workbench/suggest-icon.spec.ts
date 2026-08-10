import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * suggest 候选项 icon 回归。
 *
 * 起因：SQL 片段候选前面的 icon 不对 —— monaco 原生 symbol-snippet(U+eb66) 在 16px 下
 * 渲染成一个近乎全空的方框，和"字形加载失败"没法区分；同时"数据库"用通用 {}、"表"用
 * 结构体网格，都跟数据库语境无关。
 *
 * 已排除的非原因（别再往这些方向查）：字形缺失（cmap 里都在，见
 * e2e/scripts/codicon-audit.mjs）、codicon.ttf 未打包、CompletionItemKind 取值错误、
 * 项目 CSS 抢 codicon 字体。
 *
 * 修法：kind 一律保持语义正确（片段必须是 Snippet，否则用户在 monaco 层面的
 * suggest.showSnippets / snippetSuggestions 开关对我们的片段失效），只在
 * .magic-sql-editor 作用域内用 CSS 覆盖字形和颜色。
 */

const read = (p: string) => readFileSync(resolve(__dirname, p), 'utf8')

const css = read('../../styles/monaco-suggest.css')
const completion = read('../../utils/workbench/sqlCompletion.ts')
const snippets = read('../../utils/workbench/sqlSnippets.ts')
const workbench = read('../../views/WorkbenchView.vue')
const sharedEditor = read('../../components/editor/MonacoSqlEditor.vue')
const mainTs = read('../../main.ts')

/** 注释里有 `{`、`.` 和中文，会污染选择器提取，先剥掉。 */
const cssCode = css.replace(/\/\*[\s\S]*?\*\//g, '')

/** 覆盖样式里所有规则的选择器。 */
const selectors = [...cssCode.matchAll(/([^{}]+)\{/g)].map(m => m[1].trim()).filter(Boolean)

/** 从覆盖样式里取某个 codicon 在指定作用域下的声明块。 */
function ruleFor(icon: string, scope = '.magic-sql-editor') {
  const escaped = scope.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(
    `${escaped}\\s+\\.suggest-widget\\s+\\.codicon-${icon}:before\\s*\\{([^}]*)\\}`,
    'g'
  )
  return [...css.matchAll(re)].map(m => m[1]).join('\n')
}

describe('suggest 候选项 icon 覆盖样式', () => {
  it('片段换掉原生近乎空白的 symbol-snippet 字形', () => {
    // U+eac4 = codicon `code`（</> 形状），对"代码块"语义
    expect(ruleFor('symbol-snippet')).toMatch(/content:\s*'\\eac4'/)
    // 绝不能还留着原来那个空方框
    expect(ruleFor('symbol-snippet')).not.toMatch(/content:\s*'\\eb66'/)
  })

  it('库/表换成 codicon 自带的 database / table 专用字形', () => {
    expect(ruleFor('symbol-module')).toMatch(/content:\s*'\\eace'/) // database，圆柱
    expect(ruleFor('symbol-struct')).toMatch(/content:\s*'\\ebb7'/) // table，表格
  })

  it('五种原本同灰的类别都补了颜色', () => {
    // stock vs/vs-dark 只给 field 和 function 定了 symbolIcon 前景色，
    // 其余全落到默认 #cccccc，扫一眼分不出类别
    for (const icon of [
      'symbol-snippet',
      'symbol-keyword',
      'symbol-struct',
      'symbol-module',
      'symbol-type-parameter',
    ]) {
      expect(ruleFor(icon), icon).toMatch(/color:\s*#[0-9a-f]{6}/i)
    }
  })

  it('每个类别的颜色互不相同', () => {
    const icons = [
      'symbol-snippet',
      'symbol-keyword',
      'symbol-struct',
      'symbol-module',
      'symbol-type-parameter',
    ]
    const colors = icons.map(i => ruleFor(i).match(/color:\s*(#[0-9a-f]{6})/i)?.[1].toLowerCase())
    expect(new Set(colors).size).toBe(icons.length)
  })

  it('数据类型不用蓝系，避免和 stock 的列色 #75beff 撞', () => {
    const color = ruleFor('symbol-type-parameter').match(/color:\s*(#[0-9a-f]{6})/i)?.[1]
    expect(color).toBeTruthy()
    const [r, g, b] = [1, 3, 5].map(i => parseInt(color!.slice(i, i + 2), 16))
    // 列(field)已经占了蓝（#75beff，蓝是最强通道），类型必须让开：蓝不能是最强通道。
    // 不用 `b - r < 60` 这种代理判断 —— 青系（#5fc9b0）红低蓝中但绿最高，
    // 视觉上和蓝完全分得开，却会被那条规则误判成蓝系。
    expect(b).toBeLessThanOrEqual(Math.max(r, g))
  })

  it('浅色主题单独给一套（深色值在白底上对比度不够）', () => {
    for (const icon of [
      'symbol-snippet',
      'symbol-keyword',
      'symbol-struct',
      'symbol-module',
      'symbol-type-parameter',
    ]) {
      expect(ruleFor(icon, '.vs.magic-sql-editor'), icon).toMatch(/color:\s*#[0-9a-f]{6}/i)
    }
  })

  it('作用域限定在 .magic-sql-editor，不做全局覆盖', () => {
    // MonacoSqlEditor 的 language 可传非 sql，那时把 Module 画成数据库圆柱是错的
    expect(selectors.length).toBeGreaterThan(0)
    for (const sel of selectors) {
      expect(sel, sel).toMatch(/\.magic-sql-editor\b/)
      expect(sel, sel).toMatch(/\.suggest-widget\b/)
    }
  })

  it('覆盖样式的选择器特异性压过 monaco 运行时生成的规则', () => {
    // monaco 运行时注入的是 `.codicon-xxx:before`（0,1,1）；我们至少要 3 个 class,
    // 这样与样式注入顺序无关。见 platform/theme/browser/iconsStyleSheet.ts
    for (const sel of selectors) {
      expect((sel.match(/\./g) ?? []).length, sel).toBeGreaterThanOrEqual(3)
    }
  })

  it('样式在 main.ts 里被引入，否则整份覆盖等于没写', () => {
    expect(mainTs).toMatch(/import\s+'\.\/styles\/monaco-suggest\.css'/)
  })
})

describe('两处 editor.create 都要打上作用域 class', () => {
  it('工作台主编辑器无条件加 magic-sql-editor', () => {
    expect(workbench).toMatch(/extraEditorClassName:\s*'magic-sql-editor'/)
  })

  it('共享编辑器只在 language 是 sql 时加', () => {
    expect(sharedEditor).toMatch(
      /extraEditorClassName:\s*props\.language\s*===\s*'sql'\s*\?\s*'magic-sql-editor'\s*:\s*''/
    )
  })
})

describe('kind 保持语义正确（icon 靠 CSS 修，不靠改 kind）', () => {
  it('片段仍然是 CompletionItemKind.Snippet', () => {
    // 换成别的 kind 能拿到好看点的 icon，但会让 monaco 的
    // suggest.showSnippets / snippetSuggestions 两个开关对我们的片段失效
    expect(snippets).toMatch(/CompletionItemKind\.Snippet/)
  })

  it('AI 斜杠命令仍然是 Snippet', () => {
    const count = [...workbench.matchAll(/CompletionItemKind\.Snippet/g)].length
    expect(count).toBe(3) // 生成 / 解释 / 优化
  })

  it('库/表/列/类型的 kind 未被改动', () => {
    expect(completion).toMatch(/CompletionItemKind\.Module/) // 数据库
    expect(completion).toMatch(/CompletionItemKind\.Struct/) // 表
    expect(completion).toMatch(/CompletionItemKind\.Field/) // 列
    expect(completion).toMatch(/CompletionItemKind\.TypeParameter/) // 数据类型
  })
})
