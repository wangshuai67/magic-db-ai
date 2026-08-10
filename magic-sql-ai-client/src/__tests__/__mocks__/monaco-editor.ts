export const KeyMod = { CtrlCmd: 2048, Shift: 1024, Alt: 512 }
export const KeyCode = {
  Enter: 3, KeyS: 49, KeyF: 36, KeyD: 33, KeyK: 41,
  KeyE: 35, KeyO: 45, KeyR: 48, F5: 63, Slash: 85, Space: 10
}
export class Range {
  constructor(
    public startLineNumber: number,
    public startColumn: number,
    public endLineNumber: number,
    public endColumn: number
  ) {}
}
export const MarkerSeverity = { Hint: 1, Info: 2, Warning: 4, Error: 8 }
export const editor = {
  create: () => ({}),
  setTheme: () => {},
  defineTheme: () => {},
  setModelMarkers: () => {},
  registerCommand: () => ({ dispose: () => {} }),
  addKeybindingRule: () => ({ dispose: () => {} })
}
export const languages = {
  registerCompletionItemProvider: () => ({ dispose: () => {} }),
  registerInlineCompletionsProvider: () => ({ dispose: () => {} }),
  setMonarchTokensProvider: () => {},
  CompletionItemKind: { Keyword: 1, Function: 2, Field: 3, Snippet: 4 },
  CompletionItemInsertTextRule: { InsertAsSnippet: 4 }
}
export const Uri = { parse: (v: string) => v }
