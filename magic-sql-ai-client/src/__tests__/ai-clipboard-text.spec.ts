import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  SQL_FENCE_LANGUAGES,
  cleanFencedSqlText,
  readClipboardText,
  recognizeSqlText,
  writeClipboardText
} from '../lib/ai/aiClipboardText'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('AI 剪贴板访问', () => {
  it('读取成功时返回剪贴板文本', async () => {
    const readText = vi.fn().mockResolvedValue('SELECT 1')

    await expect(readClipboardText({ readText })).resolves.toEqual({
      ok: true,
      text: 'SELECT 1'
    })
    expect(readText).toHaveBeenCalledOnce()
  })

  it('navigator 或 readText API 缺失时返回 unavailable', async () => {
    vi.stubGlobal('navigator', undefined)
    await expect(readClipboardText()).resolves.toEqual({
      ok: false,
      reason: 'unavailable',
      message: '当前环境不支持读取剪贴板'
    })

    await expect(readClipboardText({})).resolves.toEqual({
      ok: false,
      reason: 'unavailable',
      message: '当前环境不支持读取剪贴板'
    })
  })

  it.each(['NotAllowedError', 'SecurityError'])('%s 读取拒绝返回 permission-denied', async (name) => {
    const error = new DOMException('denied', name)
    const result = await readClipboardText({ readText: vi.fn().mockRejectedValue(error) })

    expect(result).toEqual({
      ok: false,
      reason: 'permission-denied',
      message: '剪贴板读取权限被拒绝',
      error
    })
  })

  it('其他读取异常返回 operation-failed', async () => {
    const error = new Error('clipboard crashed')
    const result = await readClipboardText({ readText: vi.fn().mockRejectedValue(error) })

    expect(result).toEqual({
      ok: false,
      reason: 'operation-failed',
      message: '读取剪贴板失败',
      error
    })
  })

  it('即使 API 以 undefined 拒绝，也不会误报为 API 缺失', async () => {
    await expect(readClipboardText({ readText: vi.fn().mockRejectedValue(undefined) })).resolves.toEqual({
      ok: false,
      reason: 'operation-failed',
      message: '读取剪贴板失败',
      error: undefined
    })
  })

  it('写入成功时传递原文并返回成功结果', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)

    await expect(writeClipboardText('SELECT * FROM users', { writeText })).resolves.toEqual({ ok: true })
    expect(writeText).toHaveBeenCalledOnce()
    expect(writeText).toHaveBeenCalledWith('SELECT * FROM users')
  })

  it('writeText API 缺失时返回 unavailable', async () => {
    await expect(writeClipboardText('SELECT 1', {})).resolves.toEqual({
      ok: false,
      reason: 'unavailable',
      message: '当前环境不支持写入剪贴板'
    })
  })

  it.each(['NotAllowedError', 'SecurityError'])('%s 写入拒绝返回 permission-denied', async (name) => {
    const error = new DOMException('denied', name)
    const result = await writeClipboardText('SELECT 1', {
      writeText: vi.fn().mockRejectedValue(error)
    })

    expect(result).toEqual({
      ok: false,
      reason: 'permission-denied',
      message: '剪贴板写入权限被拒绝',
      error
    })
  })

  it('其他写入异常返回 operation-failed', async () => {
    const error = new Error('clipboard crashed')
    const result = await writeClipboardText('SELECT 1', {
      writeText: vi.fn().mockRejectedValue(error)
    })

    expect(result).toEqual({
      ok: false,
      reason: 'operation-failed',
      message: '写入剪贴板失败',
      error
    })
  })
})

describe('SQL 文本识别与清理', () => {
  it.each([...SQL_FENCE_LANGUAGES, 'SQL'])('识别并清理 %s 代码围栏', (language) => {
    expect(recognizeSqlText(`\n\`\`\`${language}\n  SELECT * FROM users;  \n\`\`\`\n`)).toEqual({
      isSql: true,
      sql: 'SELECT * FROM users;',
      language: language.toLowerCase()
    })
  })

  it('支持 CRLF 和更长的 Markdown 围栏', () => {
    expect(recognizeSqlText('````postgresql\r\nSELECT `code` FROM jobs;\r\n````')).toEqual({
      isSql: true,
      sql: 'SELECT `code` FROM jobs;',
      language: 'postgresql'
    })
  })

  it('未标语言的围栏不默认识别为 SQL', () => {
    const text = '```\nSELECT * FROM users;\n```'
    expect(recognizeSqlText(text)).toEqual({ isSql: false, text })
    expect(cleanFencedSqlText(text)).toBe(text)
  })

  it('裸 SQL 和其他语言围栏均不识别为 SQL', () => {
    const rawSql = 'SELECT * FROM users;'
    const javascript = '```javascript\nconst sql = "SELECT 1"\n```'

    expect(recognizeSqlText(rawSql)).toEqual({ isSql: false, text: rawSql })
    expect(recognizeSqlText(javascript)).toEqual({ isSql: false, text: javascript })
  })

  it('空 SQL 围栏不识别为可用 SQL', () => {
    const text = '```sql\n   \n```'
    expect(recognizeSqlText(text)).toEqual({ isSql: false, text })
  })

  it('夹杂说明文字或多个代码块时不误清普通文本', () => {
    const prose = '请运行下面语句：\n```sql\nSELECT 1;\n```\n执行后告诉我结果。'
    const multiple = '```sql\nSELECT 1;\n```\n```sql\nSELECT 2;\n```'

    expect(cleanFencedSqlText(prose)).toBe(prose)
    expect(cleanFencedSqlText(multiple)).toBe(multiple)
  })

  it('围栏不闭合或开闭长度不一致时保持原文', () => {
    const unclosed = '```sql\nSELECT 1;'
    const mismatched = '````sql\nSELECT 1;\n```'

    expect(cleanFencedSqlText(unclosed)).toBe(unclosed)
    expect(cleanFencedSqlText(mismatched)).toBe(mismatched)
  })

  it('仅对识别成功的 fenced SQL 清理围栏', () => {
    expect(cleanFencedSqlText('```mysql\nSELECT 1;\n```')).toBe('SELECT 1;')
    expect(cleanFencedSqlText('普通文本')).toBe('普通文本')
  })
})
