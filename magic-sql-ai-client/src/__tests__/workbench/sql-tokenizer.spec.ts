import { describe, it, expect, beforeEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * SQL 语法高亮回归。
 *
 * 起因：`SHOW TABLES` 在编辑器里不变色。根因是 monaco 自带的 sql Monarch 关键字表
 * 是 T-SQL 口味的固定清单，压根没有 SHOW（清单里是 `SET, SETUSER, SHUTDOWN`）。
 * 高亮和补全是两条独立链路，补全里加了关键字不会让它变色。
 *
 * 同时守住第二个坑：编辑器 `suggest.showSnippets: false` 会让 Monaco 在渲染前丢掉
 * 所有 kind=Snippet 的候选 —— 片段模板和 `/` AI 命令全部消失，且没有任何报错。
 */

const setMonarchTokensProvider = vi.fn()

vi.mock('monaco-editor', () => ({
  languages: {
    setMonarchTokensProvider: (...args: unknown[]) => setMonarchTokensProvider(...args),
  },
}))

import {
  buildSqlMonarchLanguage,
  splitKeywordWords,
  applySqlHighlighting,
  resetSqlHighlightingCache,
  type MonarchSqlLanguage,
} from '../../utils/workbench/sqlTokenizer'
import { SQL_DIALECT_IDS, getSqlDataTypeWords } from '../../utils/workbench/sqlDialect'
import { getAllColumnTypeNames, getColumnTypeOptions } from '../../utils/dbColumnTypes'

/** 贴近 monaco 自带定义的最小基底：全大写关键字 + 一条 tokenizer 规则。 */
function fakeBase(): MonarchSqlLanguage {
  return {
    defaultToken: '',
    tokenPostfix: '.sql',
    ignoreCase: true,
    keywords: ['SELECT', 'SET', 'SETUSER', 'SHUTDOWN', 'FROM'],
    builtinFunctions: ['COUNT', 'GETDATE'],
    tokenizer: {
      root: [[/[\w@#$]+/, { cases: { '@keywords': 'keyword', '@default': 'identifier' } }]],
      whitespace: [[/\s+/, 'white']],
    },
  }
}

describe('splitKeywordWords — 多词关键字必须拆开', () => {
  it('Monarch 逐词取 token，整串永远匹配不上', () => {
    expect(splitKeywordWords('ORDER BY')).toEqual(['ORDER', 'BY'])
    expect(splitKeywordWords('ON DUPLICATE KEY UPDATE')).toEqual(['ON', 'DUPLICATE', 'KEY', 'UPDATE'])
  })

  it('单词与多余空白', () => {
    expect(splitKeywordWords('SHOW')).toEqual(['SHOW'])
    expect(splitKeywordWords('  WITH   TOTALS ')).toEqual(['WITH', 'TOTALS'])
    expect(splitKeywordWords('')).toEqual([])
  })
})

describe('buildSqlMonarchLanguage — 关键字扩充', () => {
  it('补上自带清单缺的 SHOW（本次 bug 的直接断言）', () => {
    const base = fakeBase()
    expect(base.keywords).not.toContain('SHOW')
    const built = buildSqlMonarchLanguage(base)
    expect(built.keywords).toContain('SHOW')
  })

  it('多词关键字按单词落进关键字表', () => {
    const built = buildSqlMonarchLanguage(fakeBase())
    // ORDER BY / PARTITION BY / ON DUPLICATE KEY UPDATE 的组成词
    for (const w of ['ORDER', 'BY', 'PARTITION', 'DUPLICATE', 'KEY']) {
      expect(built.keywords).toContain(w)
    }
    // 整串不应出现，否则说明没拆
    expect(built.keywords).not.toContain('ORDER BY')
    expect(built.keywords).not.toContain('ON DUPLICATE KEY UPDATE')
  })

  it('取全方言并集：各方言标志性关键字都在', () => {
    const built = buildSqlMonarchLanguage(fakeBase())
    const kw = built.keywords ?? []
    expect(kw).toContain('SHOW')       // mysql / clickhouse
    expect(kw).toContain('RETURNING')  // postgresql
    expect(kw).toContain('ROWNUM')     // oracle
    expect(kw).toContain('TOP')        // sqlserver
    expect(kw).toContain('PRAGMA')     // sqlite
    expect(kw).toContain('PREWHERE')   // clickhouse
    expect(kw).toContain('LIMIT')      // 方言表里（COMMON 里刻意没有）
  })

  it('不原地改基底 —— monaco 的 language 是模块级单例，就地 push 会无限累积', () => {
    const base = fakeBase()
    const beforeKw = [...(base.keywords ?? [])]
    const beforeFn = [...(base.builtinFunctions ?? [])]
    const built = buildSqlMonarchLanguage(base)
    expect(base.keywords).toEqual(beforeKw)
    expect(base.builtinFunctions).toEqual(beforeFn)
    expect(built.keywords).not.toBe(base.keywords)
  })

  it('保留基底的 tokenizer / brackets 等其余规则', () => {
    const base = fakeBase()
    const built = buildSqlMonarchLanguage(base)
    expect(built.ignoreCase).toBe(true)
    expect(built.tokenPostfix).toBe('.sql')
    // tokenizer 被重建（加表名状态 / 类型分色），但基底的其它状态必须原样带上：
    // 字符串、注释高亮全靠它们
    const tk = built.tokenizer as Record<string, unknown>
    expect(tk.whitespace).toBe((base.tokenizer as Record<string, unknown>).whitespace)
  })

  it('重建 tokenizer 但不原地改基底 —— 基底是模块级单例', () => {
    const base = fakeBase()
    const baseRootLen = (base.tokenizer as { root: unknown[] }).root.length
    const built = buildSqlMonarchLanguage(base)
    expect((base.tokenizer as { root: unknown[] }).root).toHaveLength(baseRootLen)
    expect(built.tokenizer).not.toBe(base.tokenizer)
    expect((base.tokenizer as Record<string, unknown>).tableRef).toBeUndefined()
  })

  it('类型名单独成表，且与函数表无交集（函数判定在前会抢色）', () => {
    const built = buildSqlMonarchLanguage(fakeBase())
    const types = built.datatypes ?? []
    for (const t of ['VARCHAR', 'BIGINT', 'TIMESTAMP', 'JSONB', 'VARCHAR2', 'FIXEDSTRING']) {
      expect(types).toContain(t)
    }
    const fns = new Set(built.builtinFunctions ?? [])
    expect(types.filter(t => fns.has(t))).toEqual([])
    // 多词类型只留首词：DOUBLE PRECISION / TIMESTAMP WITH TIME ZONE
    expect(types).not.toContain('PRECISION')
    expect(types).not.toContain('ZONE')
    expect(types.every(t => /^[A-Z_]\w*$/.test(t))).toBe(true)
  })

  it('tokenizer 里带上表名位置状态', () => {
    const tk = buildSqlMonarchLanguage(fakeBase()).tokenizer as Record<string, unknown>
    for (const state of ['tableRef', 'afterTableRef', 'tableRefBacktick']) {
      expect(tk[state]).toBeTruthy()
    }
  })

  it('基底没有 tokenizer 时不硬塞状态（宁可退回自带高亮）', () => {
    const base = { ...fakeBase(), tokenizer: undefined } as unknown as MonarchSqlLanguage
    const built = buildSqlMonarchLanguage(base)
    expect(built.tokenizer).toBeUndefined()
    expect(built.keywords).toContain('SHOW')
  })

  it('大小写归一去重：不出现 SELECT 两次，也不出现小写重复项', () => {
    const built = buildSqlMonarchLanguage(fakeBase())
    const kw = built.keywords ?? []
    expect(kw.filter(k => k === 'SELECT')).toHaveLength(1)
    expect(kw.every(k => k === k.toUpperCase())).toBe(true)
    expect(new Set(kw).size).toBe(kw.length)
  })

  it('ClickHouse 的 camelCase 函数按大写登记（Monarch ignoreCase 下等价）', () => {
    const built = buildSqlMonarchLanguage(fakeBase())
    expect(built.builtinFunctions).toContain('TOSTRING')
    expect(built.builtinFunctions).toContain('JSONEXTRACTSTRING')
  })

  it('既是关键字又是函数名的（CAST / LEFT）不登记为函数，避免抢色', () => {
    const built = buildSqlMonarchLanguage(fakeBase())
    // Monarch cases 里 builtinFunctions 判定在 keywords 之前，两边都登记会让
    // `LEFT JOIN` 的 LEFT 显示成函数色
    for (const both of ['CAST', 'LEFT', 'RIGHT']) {
      expect(built.keywords).toContain(both)
      expect(built.builtinFunctions).not.toContain(both)
    }
  })

  it('函数表与关键字表无交集', () => {
    const built = buildSqlMonarchLanguage(fakeBase())
    const kw = new Set(built.keywords ?? [])
    expect((built.builtinFunctions ?? []).filter(f => kw.has(f))).toEqual([])
  })

  it('可指定参与并集的方言子集', () => {
    const built = buildSqlMonarchLanguage(fakeBase(), ['postgresql'])
    expect(built.keywords).toContain('RETURNING')
    expect(built.keywords).not.toContain('SHOW')
    expect(built.keywords).not.toContain('PRAGMA')
  })

  it('SQL_DIALECT_IDS 覆盖全部方言，缺一个高亮就少一档', () => {
    expect([...SQL_DIALECT_IDS]).toEqual(
      ['mysql', 'postgresql', 'oracle', 'sqlserver', 'sqlite', 'clickhouse', 'generic']
    )
  })
})

describe('类型名词表 — 复用表设计器那份，避免两处漂移', () => {
  it('getAllColumnTypeNames 是各方言类型的并集', () => {
    const all = new Set(getAllColumnTypeNames())
    for (const dbType of ['MYSQL', 'POSTGRESQL', 'ORACLE', 'CLICKHOUSE', 'SQLSERVER']) {
      for (const t of getColumnTypeOptions(dbType)) expect(all.has(t)).toBe(true)
    }
    expect(new Set(getAllColumnTypeNames()).size).toBe(getAllColumnTypeNames().length)
  })

  it('getSqlDataTypeWords 归一成单词大写形式', () => {
    const words = getSqlDataTypeWords()
    expect(words).toContain('DOUBLE')      // 'DOUBLE PRECISION' 取首词
    expect(words).toContain('TIMESTAMP')   // 'TIMESTAMP WITH TIME ZONE' 取首词
    expect(words).toContain('DECIMAL')
    expect(words).toContain('FIXEDSTRING') // ClickHouse camelCase → 大写
    expect(words).not.toContain('PRECISION')
    expect(words).not.toContain('WITH')     // 会污染 WITH 子句
    expect(words.every(w => /^[A-Z_]\w*$/.test(w))).toBe(true)
    expect(new Set(words).size).toBe(words.length)
  })
})

describe('applySqlHighlighting — 幂等注册', () => {
  beforeEach(() => {
    setMonarchTokensProvider.mockClear()
    resetSqlHighlightingCache()
  })

  it('注册到 sql 语言，且带上扩充后的关键字', async () => {
    expect(await applySqlHighlighting()).toBe(true)
    expect(setMonarchTokensProvider).toHaveBeenCalledTimes(1)
    const [languageId, def] = setMonarchTokensProvider.mock.calls[0] as [string, MonarchSqlLanguage]
    expect(languageId).toBe('sql')
    expect(def.keywords).toContain('SHOW')
    // 真基底的规则要在（字符串 / 注释高亮靠它们）
    expect(def.tokenizer).toBeTruthy()
  })

  it('重复调用不重复注册 —— 重注册会让所有已打开 model 全量重新分词', async () => {
    await applySqlHighlighting()
    expect(await applySqlHighlighting()).toBe(false)
    expect(await applySqlHighlighting()).toBe(false)
    expect(setMonarchTokensProvider).toHaveBeenCalledTimes(1)
  })

  it('注册抛错时吞掉并返回 false —— 调用方是 void 调用，不能冒成 unhandled rejection', async () => {
    setMonarchTokensProvider.mockImplementationOnce(() => { throw new Error('monaco 未就绪') })
    await expect(applySqlHighlighting()).resolves.toBe(false)
    // 失败没置已注册标记，下次还能重试
    expect(await applySqlHighlighting()).toBe(true)
  })
})

describe('编辑器候选配置 — 片段不能被 Monaco 静默丢掉', () => {
  const workbench = readFileSync(resolve(__dirname, '../../views/WorkbenchView.vue'), 'utf8')
  const suggestBlock = workbench.match(/suggest:\s*\{[^}]*\}/)?.[0] ?? ''

  it('WorkbenchView 里能找到 suggest 配置块', () => {
    expect(suggestBlock).toContain('showKeywords')
  })

  it('showSnippets 不为 false：置 false 会让全部 kind=Snippet 候选（片段模板 + `/` AI 命令）不渲染', () => {
    expect(suggestBlock).not.toMatch(/showSnippets:\s*false/)
    expect(suggestBlock).toMatch(/showSnippets:\s*true/)
  })

  it('片段顺序交给 provider 的 sortText，不用 top 无条件顶到列名之前', () => {
    expect(workbench).toMatch(/snippetSuggestions:\s*'inline'/)
    expect(workbench).not.toMatch(/snippetSuggestions:\s*'top'/)
  })

  it('编辑器初始化时注册扩充高亮', () => {
    expect(workbench).toContain('applySqlHighlighting()')
  })
})
