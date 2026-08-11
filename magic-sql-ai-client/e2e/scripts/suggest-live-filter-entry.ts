/**
 * `suggest-live-filter-probe.mjs` 的页面入口。
 *
 * 必须是一个由 vite 转译的模块，不能写成探针 HTML 里的内联 script：
 * 内联 script 只能按路径 import `esm/vs/editor/editor.main.js`，而 sqlCompletion.ts
 * 里的 `import * as monaco from 'monaco-editor'` 会被 vite 解析到预构建依赖
 * （node_modules/.vite/deps）。两者是**两个不同的 monaco 实例** —— provider 注册在
 * 一个实例上，编辑器跑在另一个上，面板永远是 "No suggestions"。
 * 走 vite 转译，两边拿到的就是同一个实例。
 */
import * as monaco from 'monaco-editor'
import { registerSqlCompletion } from '../../src/utils/workbench/sqlCompletion'

declare global {
  interface Window {
    editor: monaco.editor.IStandaloneCodeEditor
    ready: boolean
  }
}

registerSqlCompletion(
  {
    databases: ['shop'],
    tables: [
      { name: 'users', columns: ['id', 'name', 'email'] },
      { name: 'orders', columns: ['id', 'user_id', 'total'] },
    ],
  },
  undefined,
  { dbType: 'MYSQL' }
)

// 与 WorkbenchView.initSqlEditor 保持一致的 suggest 相关选项，否则测出来的不是线上观感
window.editor = monaco.editor.create(document.getElementById('ed')!, {
  value: '',
  language: 'sql',
  theme: 'vs-dark',
  extraEditorClassName: 'magic-sql-editor',
  suggest: { showKeywords: true, showSnippets: true, localityBonus: true },
  snippetSuggestions: 'inline',
  automaticLayout: true,
})
window.ready = true
