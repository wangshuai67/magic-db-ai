/**
 * monaco-editor 的 basic-languages 子路径没有随包发 d.ts（同目录只有一个
 * `export {}` 的 sql.contribution.d.ts），但运行时确实导出 `conf` / `language`
 * 两个纯数据对象。这里补声明，供 `utils/workbench/sqlTokenizer.ts` 拿自带的
 * SQL Monarch 定义做基底扩关键字。
 */
declare module 'monaco-editor/esm/vs/basic-languages/sql/sql.js' {
  import type { languages } from 'monaco-editor'
  export const conf: languages.LanguageConfiguration
  export const language: languages.IMonarchLanguage & {
    keywords?: string[]
    builtinFunctions?: string[]
  }
}

/**
 * Monarch 词法器内部模块，同样没发 d.ts。只在测试里用：表名位置高亮靠 Monarch
 * 状态机（tableRef 的 push/switchTo/pop），状态名写错、规则顺序反了、`@rematch`
 * 不推进这些坑只在**实际分词**时才暴露，所以 `sql-token-positions.spec.ts` 直接
 * 拿真实词法器跑分词逐 token 断言。声明按测试实际用到的最小面给。
 */
declare module 'monaco-editor/esm/vs/editor/standalone/common/monarch/monarchCompile.js' {
  export function compile(languageId: string, json: unknown): unknown
}

declare module 'monaco-editor/esm/vs/editor/standalone/common/monarch/monarchLexer.js' {
  export class MonarchTokenizer {
    constructor(
      languageService: unknown,
      standaloneThemeService: unknown,
      languageId: string,
      lexer: unknown,
      configurationService: unknown
    )
    getInitialState(): unknown
    tokenize(
      line: string,
      hasEOL: boolean,
      state: unknown
    ): { tokens: Array<{ offset: number; type: string }>; endState: unknown }
  }
}
