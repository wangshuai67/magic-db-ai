import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'fs'
import { resolve } from 'path'
import * as monaco from 'monaco-editor'
import {
  EDITOR_FONT_FAMILY,
  SQL_THEME_DARK,
  SQL_THEME_LIGHT,
  buildSqlEditorTheme,
  readAccentColor,
  registerSqlEditorThemes,
  resetSqlEditorThemeCache,
  sqlThemeName,
  withAlpha
} from '../../utils/workbench/sqlEditorTheme'

beforeEach(() => {
  resetSqlEditorThemeCache()
  document.documentElement.style.removeProperty('--accent')
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('SQL editor theme', () => {
  it('exposes stable registered theme names', () => {
    expect(SQL_THEME_DARK).toBe('magic-sql-dark')
    expect(SQL_THEME_LIGHT).toBe('magic-sql-light')
  })

  it('maps the selected accent to editor interaction colors', () => {
    const theme = buildSqlEditorTheme('dark', '#123456')

    expect(theme.base).toBe('vs-dark')
    expect(theme.colors).toMatchObject({
      'editor.background': '#222830',
      'editorCursor.foreground': '#123456',
      'editorLineNumber.activeForeground': '#123456',
      'editor.selectionBackground': '#12345642',
      'editor.findMatchBackground': '#12345661',
      'editorBracketMatch.border': '#123456'
    })
  })

  it('falls back to the variant accent when an invalid color is supplied', () => {
    const theme = buildSqlEditorTheme('light', 'rgb(1, 2, 3)')

    expect(theme.base).toBe('vs')
    expect(theme.colors?.['editorCursor.foreground']).toBe('#4b87ff')
    expect(theme.colors?.['editor.selectionBackground']).toBe('#4b87ff33')
  })

  it('clamps alpha values before generating Monaco eight-digit hex colors', () => {
    expect(withAlpha('#abcdef', -1)).toBe('#abcdef00')
    expect(withAlpha('#abcdef', 0.5)).toBe('#abcdef80')
    expect(withAlpha('#abcdef', 2)).toBe('#abcdefff')
  })

  it('token 规则用裸 hex（Monaco 的 rules[].foreground 不带 #）', () => {
    // colors 要带 #，rules 不能带 —— 写反了 Monaco 会静默丢掉该规则
    const rules = buildSqlEditorTheme('dark').rules
    for (const rule of rules) {
      expect(rule.foreground).toMatch(/^[0-9a-f]{6}$/)
    }
    expect(rules.find(r => r.token === 'keyword')?.fontStyle).toBe('bold')
    expect(rules.find(r => r.token === 'comment')?.fontStyle).toBe('italic')
  })

  it('覆盖 Monarch 实际产出的全部 token 类型', () => {
    // 基底 Monarch 只有这几类，漏一类就会掉回 base 主题的颜色
    const tokens = buildSqlEditorTheme('light').rules.map(r => r.token)
    for (const t of [
      'keyword',
      'predefined',
      'string',
      'number',
      'comment',
      'operator',
      'delimiter',
      'identifier',
      // sqlTokenizer 额外拆出来的三类，缺一条就掉回 base 主题色
      'type',
      'operator.symbol',
      'identifier.table'
    ]) {
      expect(tokens).toContain(t)
    }
  })

  it('类型名 / 表名 / 符号操作符各自独立成色', () => {
    for (const variant of ['dark', 'light'] as const) {
      const rules = buildSqlEditorTheme(variant).rules
      const fg = (token: string) => rules.find(r => r.token === token)?.foreground
      const [datatype, table, keyword, identifier, opWord, opSymbol] = [
        'type', 'identifier.table', 'keyword', 'identifier', 'operator', 'operator.symbol'
      ].map(fg)

      // 类型名必须和关键字分开 —— 否则整片建表语句同色，这正是 B 项要解决的
      expect(datatype).not.toBe(keyword)
      // 表名必须和普通标识符分开，否则等于没做
      expect(table).not.toBe(identifier)
      expect(table).not.toBe(keyword)
      // 符号操作符往后退，和词形操作符不同色
      expect(opSymbol).not.toBe(opWord)
      for (const c of [datatype, table, opSymbol]) expect(c).toMatch(/^[0-9a-f]{6}$/)
    }
  })

  it('表名不加粗：加粗已经被关键字占了，两种重量会糊', () => {
    for (const variant of ['dark', 'light'] as const) {
      const rules = buildSqlEditorTheme(variant).rules
      expect(rules.find(r => r.token === 'identifier.table')?.fontStyle).toBeUndefined()
      expect(rules.find(r => r.token === 'keyword')?.fontStyle).toBe('bold')
    }
  })

  it('词形操作符与关键字同色相（都表达语句结构），靠加粗区分层级', () => {
    for (const variant of ['dark', 'light'] as const) {
      const rules = buildSqlEditorTheme(variant).rules
      const op = String(rules.find(r => r.token === 'operator')?.foreground)
      const [r, g, b] = [0, 2, 4].map(i => parseInt(op.slice(i, i + 2), 16))
      expect(r).toBeGreaterThan(g)
      expect(b).toBeGreaterThan(g)
      // 不加粗：AND/OR 层级低于 SELECT/FROM
      expect(rules.find(r => r.token === 'operator')?.fontStyle).toBeUndefined()
    }
  })

  it('inherit 保持为 true，避免其它语言掉成默认前景色', () => {
    expect(buildSqlEditorTheme('dark').inherit).toBe(true)
    expect(buildSqlEditorTheme('light').inherit).toBe(true)
  })

  it('浅色变体底色对齐 --bg-panel 的白', () => {
    expect(buildSqlEditorTheme('light').colors?.['editor.background']).toBe('#ffffff')
  })

  it('suggest 选中行文字跟随正文色，而不是 Monaco 默认的纯白', () => {
    // 回归点：默认 selectedForeground 是白色（跟随 list.activeSelectionForeground），
    // 而选中底色是半透明 accent 铺在浅色浮层上 —— 浅色主题下白字看不见，
    // 描述文字还额外带 opacity 0.7，更糊
    for (const variant of ['dark', 'light'] as const) {
      const colors = buildSqlEditorTheme(variant, '#123456').colors ?? {}
      expect(colors['editorSuggestWidget.selectedForeground']).toBeTruthy()
      expect(colors['editorSuggestWidget.selectedForeground']).not.toMatch(/^#ffffff/i)
      expect(colors['editorSuggestWidget.selectedIconForeground']).toBeTruthy()
      expect(colors['editorSuggestWidget.foreground']).toBeTruthy()
    }
  })

  it('浅色主题下 suggest 选中行文字是深色', () => {
    const colors = buildSqlEditorTheme('light').colors ?? {}
    expect(colors['editorSuggestWidget.selectedForeground']).toBe('#242b38')
    expect(colors['editorSuggestWidget.background']).toBe('#fbfcfe')
  })

  it('suggest 选中底色比 selectionHighlight 更实，否则分不出选中行', () => {
    for (const variant of ['dark', 'light'] as const) {
      const colors = buildSqlEditorTheme(variant, '#123456').colors ?? {}
      const selectedAlpha = parseInt(
        String(colors['editorSuggestWidget.selectedBackground']).slice(7),
        16
      )
      const highlightAlpha = parseInt(
        String(colors['editor.selectionHighlightBackground']).slice(7),
        16
      )
      expect(selectedAlpha).toBeGreaterThan(highlightAlpha)
    }
  })

  it('选中行的匹配高亮不与选中底色同色', () => {
    // 选中底色已经是 accent，focusHighlight 再用 accent 等于没高亮
    const colors = buildSqlEditorTheme('dark', '#123456').colors ?? {}
    expect(colors['editorSuggestWidget.highlightForeground']).toBe('#123456')
    expect(colors['editorSuggestWidget.focusHighlightForeground']).not.toBe('#123456')
  })

  it('关键字色与 accent 不同色相，避免整块只有一个色相', () => {
    // 上一版关键字用的是 accent 同族亮蓝，和光标/选区/行号撞色，这是"不高级"的主因
    for (const variant of ['dark', 'light'] as const) {
      const rules = buildSqlEditorTheme(variant).rules
      const keyword = rules.find(r => r.token === 'keyword')?.foreground
      const predefined = rules.find(r => r.token === 'predefined')?.foreground
      expect(keyword).not.toBe(predefined)
      // 紫系：R 与 B 都明显高于 G
      const [r, g, b] = [0, 2, 4].map(i => parseInt(String(keyword).slice(i, i + 2), 16))
      expect(r).toBeGreaterThan(g)
      expect(b).toBeGreaterThan(g)
    }
  })

  it('候选列表图标色与语法色同源，避免"插进去之后变色"', () => {
    // 表(struct)/类型(type-parameter) 两个图标色必须等于编辑器里对应的语法色，
    // 否则候选是一个色、插进编辑器变另一个色，看起来像插错了
    const css = readFileSync(resolve(__dirname, '../../styles/monaco-suggest.css'), 'utf8')
    const pick = (variant: 'dark' | 'light', token: string) =>
      '#' + buildSqlEditorTheme(variant).rules.find(r => r.token === token)?.foreground
    // 深色规则不带 .vs 前缀，浅色规则带
    const darkBlock = css.split('.vs.magic-sql-editor')[0]
    const lightBlock = css.slice(darkBlock.length)
    expect(darkBlock).toContain(pick('dark', 'identifier.table'))
    expect(darkBlock).toContain(pick('dark', 'type'))
    expect(lightBlock).toContain(pick('light', 'identifier.table'))
    expect(lightBlock).toContain(pick('light', 'type'))
  })

  it('行号比正文更弱，让代码本身是视觉主体', () => {
    for (const variant of ['dark', 'light'] as const) {
      const colors = buildSqlEditorTheme(variant).colors ?? {}
      expect(colors['editorLineNumber.foreground']).not.toBe(colors['editor.foreground'])
    }
  })

  it('缩进参考线用新版 *1 后缀的 color id', () => {
    const colors = buildSqlEditorTheme('dark').colors ?? {}
    expect(colors['editorIndentGuide.background1']).toBeTruthy()
    expect(colors['editorIndentGuide.activeBackground1']).toBeTruthy()
  })

  it('所有 colors 取值都是合法的 6/8 位 hex', () => {
    for (const variant of ['dark', 'light'] as const) {
      const colors = buildSqlEditorTheme(variant, '#123456').colors ?? {}
      for (const [key, value] of Object.entries(colors)) {
        expect(value, key).toMatch(/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/)
      }
    }
  })
})

describe('readAccentColor', () => {
  it('读 documentElement 上生效的 --accent', () => {
    document.documentElement.style.setProperty('--accent', '#a78bfa')
    expect(readAccentColor('dark')).toBe('#a78bfa')
  })

  it('非 #RRGGBB（如 color-mix 解析结果）退回默认强调色', () => {
    // theme.css 里不少变量是 color-mix()，getComputedStyle 可能给 rgb()/oklab()
    document.documentElement.style.setProperty('--accent', 'rgb(91, 154, 255)')
    expect(readAccentColor('dark')).toBe('#5b9aff')
    expect(readAccentColor('light')).toBe('#4b87ff')
  })

  it('取不到值时退回默认强调色', () => {
    expect(readAccentColor('dark')).toBe('#5b9aff')
  })

  it('getComputedStyle 抛错也不冒泡', () => {
    vi.spyOn(globalThis, 'getComputedStyle').mockImplementation(() => {
      throw new Error('boom')
    })
    expect(readAccentColor('light')).toBe('#4b87ff')
  })
})

describe('registerSqlEditorThemes / sqlThemeName', () => {
  it('注册成功后给自定义主题名', () => {
    const define = vi.spyOn(monaco.editor, 'defineTheme').mockImplementation(() => {})
    expect(registerSqlEditorThemes('#123456')).toBe(true)
    expect(define).toHaveBeenCalledTimes(2)
    expect(define.mock.calls.map(c => c[0])).toEqual([SQL_THEME_DARK, SQL_THEME_LIGHT])
    expect(sqlThemeName('dark')).toBe(SQL_THEME_DARK)
    expect(sqlThemeName('light')).toBe(SQL_THEME_LIGHT)
  })

  it('同一强调色重复调用不重复 defineTheme', () => {
    const define = vi.spyOn(monaco.editor, 'defineTheme').mockImplementation(() => {})
    registerSqlEditorThemes('#123456')
    registerSqlEditorThemes('#123456')
    expect(define).toHaveBeenCalledTimes(2)
  })

  it('换强调色要重新 defineTheme', () => {
    const define = vi.spyOn(monaco.editor, 'defineTheme').mockImplementation(() => {})
    registerSqlEditorThemes('#123456')
    registerSqlEditorThemes('#654321')
    expect(define).toHaveBeenCalledTimes(4)
  })

  it('defineTheme 抛错时退回内置主题名，不冒泡', () => {
    vi.spyOn(monaco.editor, 'defineTheme').mockImplementation(() => {
      throw new Error('bad color')
    })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(registerSqlEditorThemes('#123456')).toBe(false)
    // 名字必须退回内置，否则 setTheme 拿到未注册的名字会抛
    expect(sqlThemeName('dark')).toBe('vs-dark')
    expect(sqlThemeName('light')).toBe('vs')
  })

  it('首次失败后仍允许重试', () => {
    const define = vi
      .spyOn(monaco.editor, 'defineTheme')
      .mockImplementationOnce(() => {
        throw new Error('bad color')
      })
      .mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(registerSqlEditorThemes('#123456')).toBe(false)
    expect(registerSqlEditorThemes('#123456')).toBe(true)
    expect(define.mock.calls.length).toBeGreaterThan(2)
  })
})

describe('编辑器外观配置（源码断言）', () => {
  const read = (p: string) => readFileSync(resolve(__dirname, '../../', p), 'utf-8')

  it('工作台编辑器传了字体 / 括号配色 / 缩进参考线', () => {
    const src = read('views/WorkbenchView.vue')
    expect(src).toContain('fontFamily: EDITOR_FONT_FAMILY')
    expect(src).toContain('fontLigatures: true')
    expect(src).toContain('bracketPairColorization: { enabled: true }')
    expect(src).toContain('guides: { indentation: true, bracketPairs: false }')
    expect(src).toContain("cursorBlinking: 'smooth'")
  })

  it('MonacoSqlEditor 组件同样传了这些外观项', () => {
    const src = read('components/editor/MonacoSqlEditor.vue')
    expect(src).toContain('fontFamily: EDITOR_FONT_FAMILY')
    expect(src).toContain('fontLigatures: true')
    expect(src).toContain('bracketPairColorization: { enabled: true }')
    expect(src).toContain('guides: { indentation: true, bracketPairs: false }')
    expect(src).toContain("cursorBlinking: 'smooth'")
  })

  it('两处都走 sqlThemeName，而不是硬编码 vs / vs-dark', () => {
    for (const p of ['views/WorkbenchView.vue', 'components/editor/MonacoSqlEditor.vue']) {
      const src = read(p)
      expect(src).toContain('registerSqlEditorThemes')
      expect(src).toContain('sqlThemeName(')
      expect(src).not.toContain("return ui.theme === 'light' ? 'vs' : 'vs-dark'")
    }
  })

  it('主题 watcher 同时监听 accentColor', () => {
    for (const p of ['views/WorkbenchView.vue', 'components/editor/MonacoSqlEditor.vue']) {
      expect(read(p)).toContain('() => [ui.theme, ui.accentColor]')
    }
  })

  it('suggest 描述文字提了不透明度，且选择器带 .monaco-editor 保证优先级', () => {
    const css = readFileSync(resolve(__dirname, '../../styles/monaco-suggest.css'), 'utf-8')
    expect(css).toContain('opacity: 0.95')
    expect(css).toContain('opacity: 0.8')
    // monaco 自己那条也是 8 个类，只写 .magic-sql-editor 会平手看注入顺序
    expect(css).toContain('.monaco-editor.magic-sql-editor')
    expect(css).toContain('details-label')
  })

  it('字体常量是真实字栈，不是未解析的 var()', () => {
    // Monaco 要用它做字符宽度实测，var() 量不准会让光标错位
    expect(EDITOR_FONT_FAMILY).toContain('monospace')
    expect(EDITOR_FONT_FAMILY).not.toContain('var(')
  })
})
