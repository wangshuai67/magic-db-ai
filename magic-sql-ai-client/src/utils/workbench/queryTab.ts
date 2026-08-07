import * as monaco from 'monaco-editor'
import type { KeyBinding } from '../../stores/shortcuts'

// NOTE: SQL completion (registerSqlCompletion / SQL_KEYWORDS) moved to
// ./sqlCompletion.ts — this module previously held a simplified duplicate that
// was never shipped (production used WorkbenchView's copy). See Phase 1c.

/** Translates a stored KeyBinding into a Monaco-compatible chord. */
export function bindingToMonacoKey(b: KeyBinding): number {
  let key = 0
  if (b.ctrlKey) key |= monaco.KeyMod.CtrlCmd
  if (b.shiftKey) key |= monaco.KeyMod.Shift
  if (b.altKey) key |= monaco.KeyMod.Alt
  const map: Record<string, number> = {
    'ENTER': monaco.KeyCode.Enter,
    'S': monaco.KeyCode.KeyS,
    'F': monaco.KeyCode.KeyF,
    'D': monaco.KeyCode.KeyD,
    'K': monaco.KeyCode.KeyK,
    'F5': monaco.KeyCode.F5,
    '/': monaco.KeyCode.Slash,
    ' ': monaco.KeyCode.Space,
  }
  // 大写后再查表：KeyboardEvent.key 记录的是字面量（'k' 而不是 'K'）
  key |= map[b.key.toUpperCase()] ?? 0
  return key
}

export interface ShortcutHandlers {
  runCurrent?: () => void
  runAll?: () => void
  save?: () => void
  format?: () => void
  duplicateLine?: () => void
}

/**
 * Wires keyboard shortcuts to a Monaco editor instance. Returns a map of
 * disposables keyed by the shortcut id, so callers can dispose individually
 * or in bulk when re-binding.
 */
export function registerMonacoShortcuts(
  editor: monaco.editor.IStandaloneCodeEditor,
  bindings: { id: string; binding: KeyBinding; handler: () => void }[]
): Map<string, monaco.IDisposable> {
  const disposables = new Map<string, monaco.IDisposable>()
  for (const { id, binding, handler } of bindings) {
    const monacoKey = bindingToMonacoKey(binding)
    if (monacoKey) {
      const disposable = editor.addCommand(monacoKey, handler)
      if (disposable) disposables.set(id, disposable as unknown as monaco.IDisposable)
    }
  }
  return disposables
}

/**
 * Extracts the SQL statement at the editor's current cursor by splitting
 * on bare semicolons. Naive (does not honor ;'s inside strings/comments) but
 * matches the existing behaviour. Returns null if no statement is found.
 */
export function extractStatementAtCursor(editor: monaco.editor.IStandaloneCodeEditor): string | null {
  const model = editor.getModel()
  const pos = editor.getPosition()
  if (!model || !pos) return null
  const fullText = model.getValue()
  const offset = model.getOffsetAt(pos)
  const statements: { start: number; end: number; text: string }[] = []
  let start = 0
  for (let i = 0; i < fullText.length; i++) {
    if (fullText[i] === ';') {
      statements.push({ start, end: i + 1, text: fullText.slice(start, i + 1) })
      start = i + 1
    }
  }
  if (start < fullText.length) {
    statements.push({ start, end: fullText.length, text: fullText.slice(start) })
  }
  const hit = statements.find(s => offset >= s.start && offset <= s.end)
  return hit ? hit.text.trim() : null
}

export interface SqlEditorExecutionSource {
  getValue(): string
  getSelection(): unknown
  getSelectedValue(selection: unknown): string
  getCurrentStatement(): string | null
}

/**
 * Resolves the exact SQL text for an editor run action.
 * The regular "run current" action must prefer a non-empty selection and
 * never extend it to the next semicolon; it falls back to the cursor statement.
 */
export function resolveSqlForRun(
  editor: SqlEditorExecutionSource,
  mode: 'current' | 'all' | 'selection'
): string {
  if (mode === 'all') return editor.getValue().trim()

  const selection = editor.getSelection()
  const selectedSql = selection == null ? '' : editor.getSelectedValue(selection).trim()
  if (selectedSql) return selectedSql
  if (mode === 'selection') return ''

  return (editor.getCurrentStatement() || '').trim()
}

/** Convenience: triggers Monaco's built-in copy-line-down action. */
export function duplicateCurrentLine(editor: monaco.editor.IStandaloneCodeEditor): void {
  editor.trigger('shortcut', 'editor.action.copyLinesDownAction', null)
}

/**
 * Disposes a Monaco editor instance plus a bag of related disposables
 * (completion provider, shortcut commands). Safe to call repeatedly.
 */
export function disposeMonacoEditor(
  editor: monaco.editor.IStandaloneCodeEditor | null,
  disposables: monaco.IDisposable[]
): void {
  for (const d of disposables) {
    if (d && typeof d.dispose === 'function') d.dispose()
  }
  editor?.dispose()
}
