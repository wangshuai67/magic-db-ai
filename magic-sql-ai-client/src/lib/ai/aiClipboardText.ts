export type ClipboardFailureReason = 'unavailable' | 'permission-denied' | 'operation-failed'

export interface ClipboardFailure {
  ok: false
  reason: ClipboardFailureReason
  message: string
  error?: unknown
}

export type ClipboardReadResult =
  | { ok: true; text: string }
  | ClipboardFailure

export type ClipboardWriteResult =
  | { ok: true }
  | ClipboardFailure

interface ClipboardAccess {
  readText?: () => Promise<string>
  writeText?: (text: string) => Promise<void>
}

function currentClipboard(): ClipboardAccess | undefined {
  if (typeof navigator === 'undefined') return undefined
  return navigator.clipboard
}

function isPermissionDenied(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const name = 'name' in error ? error.name : undefined
  return name === 'NotAllowedError' || name === 'SecurityError'
}

function clipboardUnavailable(operation: 'read' | 'write'): ClipboardFailure {
  const action = operation === 'read' ? '读取' : '写入'
  return {
    ok: false,
    reason: 'unavailable',
    message: `当前环境不支持${action}剪贴板`
  }
}

function clipboardOperationFailure(operation: 'read' | 'write', error: unknown): ClipboardFailure {
  const action = operation === 'read' ? '读取' : '写入'
  if (isPermissionDenied(error)) {
    return {
      ok: false,
      reason: 'permission-denied',
      message: `剪贴板${action}权限被拒绝`,
      error
    }
  }
  return {
    ok: false,
    reason: 'operation-failed',
    message: `${action}剪贴板失败`,
    error
  }
}

/**
 * 读取系统剪贴板。API 缺失、权限拒绝和其他运行时错误均返回明确结果，不向调用方抛错。
 */
export async function readClipboardText(
  clipboard: ClipboardAccess | undefined = currentClipboard()
): Promise<ClipboardReadResult> {
  if (typeof clipboard?.readText !== 'function') return clipboardUnavailable('read')
  try {
    return { ok: true, text: await clipboard.readText() }
  } catch (error) {
    return clipboardOperationFailure('read', error)
  }
}

/**
 * 写入系统剪贴板。API 缺失、权限拒绝和其他运行时错误均返回明确结果，不向调用方抛错。
 */
export async function writeClipboardText(
  text: string,
  clipboard: ClipboardAccess | undefined = currentClipboard()
): Promise<ClipboardWriteResult> {
  if (typeof clipboard?.writeText !== 'function') return clipboardUnavailable('write')
  try {
    await clipboard.writeText(text)
    return { ok: true }
  } catch (error) {
    return clipboardOperationFailure('write', error)
  }
}

export const SQL_FENCE_LANGUAGES = [
  'sql',
  'mysql',
  'postgresql',
  'pgsql',
  'sqlite',
  'tsql',
  'plsql'
] as const

export type SqlFenceLanguage = typeof SQL_FENCE_LANGUAGES[number]

const SQL_FENCE_LANGUAGE_SET: ReadonlySet<string> = new Set(SQL_FENCE_LANGUAGES)

export type SqlTextRecognition =
  | { isSql: true; sql: string; language: SqlFenceLanguage }
  | { isSql: false; text: string }

/**
 * 只把完整、带受支持语言标记的 Markdown 代码围栏识别为 SQL。
 * 未标语言、未知语言、裸 SQL 和夹杂说明文字的内容保持原样，避免误判普通文本。
 */
export function recognizeSqlText(text: string): SqlTextRecognition {
  const candidate = text.trim()
  const match = candidate.match(/^(`{3,})[ \t]*([a-z][a-z0-9_-]*)[ \t]*\r?\n([\s\S]*?)\r?\n\1$/i)
  if (!match) return { isSql: false, text }

  const language = match[2].toLowerCase()
  const fencedBody = match[3]
  const hasEarlierClosingFence = fencedBody
    .split(/\r?\n/)
    .some(line => line.trim() === match[1])
  const sql = fencedBody.trim()
  if (!SQL_FENCE_LANGUAGE_SET.has(language) || !sql || hasEarlierClosingFence) {
    return { isSql: false, text }
  }

  return {
    isSql: true,
    sql,
    language: language as SqlFenceLanguage
  }
}

/** 仅对已识别的 fenced SQL 去掉围栏，其余文本逐字保留。 */
export function cleanFencedSqlText(text: string): string {
  const result = recognizeSqlText(text)
  return result.isSql ? result.sql : text
}
