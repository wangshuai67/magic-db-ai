import { ref } from 'vue'
import type { AiContextSnapshot } from '../types/ai-context'
import { inlineComplete } from '../api/ai'

// 调试开关：设为 true 可在浏览器控制台查看内联补全的详细流程
const DEBUG = false
function debug(...args: any[]) {
  if (DEBUG) console.log('[InlineCompletion]', ...args)
}

export interface InlineCompletionItem {
  insertText: string
  range: { startLineNumber: number; startColumn: number; endLineNumber: number; endColumn: number }
}

interface CacheEntry {
  result: InlineCompletionItem[]
  timestamp: number
}

interface CompletionState {
  debounceTimer: ReturnType<typeof setTimeout> | null
  abortCtrl: AbortController | null
  lastRequestTime: number
  requestCount: number
  requestCountResetTime: number
  backoffLevel: number
}

const DEBOUNCE_MS = 300
const TIMEOUT_MS = 2000
const MAX_REQUESTS_PER_MINUTE = 30
const CACHE_MAX_AGE_MS = 30000
const CACHE_MAX_SIZE = 50
const BACKOFF_LEVELS = [0, 500, 1000, 2000] // 退避延迟级别

// 上下文裁剪配置
const MAX_PREFIX_LENGTH = 500  // 光标前最大字符数
const MAX_SUFFIX_LENGTH = 100  // 光标后最大字符数
const MAX_CONTEXT_COLUMNS = 20 // 表结构最大列数

const cache = new Map<string, CacheEntry>()

const state: CompletionState = {
  debounceTimer: null,
  abortCtrl: null,
  lastRequestTime: 0,
  requestCount: 0,
  requestCountResetTime: Date.now(),
  backoffLevel: 0
}

const enabled = ref(true)

/**
 * 裁剪 SQL 上下文，控制长度
 */
function truncateSqlContext(prefix: string, suffix: string): { prefix: string; suffix: string } {
  return {
    prefix: prefix.slice(-MAX_PREFIX_LENGTH),
    suffix: suffix.slice(0, MAX_SUFFIX_LENGTH)
  }
}

/**
 * 裁剪 AI 上下文快照，减少 token 消耗
 */
function truncateAiContext(context: AiContextSnapshot): AiContextSnapshot {
  const truncated: AiContextSnapshot = { ...context }

  // 限制 editorSql 长度
  if (truncated.editorSql && truncated.editorSql.length > MAX_PREFIX_LENGTH + MAX_SUFFIX_LENGTH) {
    truncated.editorSql = truncated.editorSql.slice(0, MAX_PREFIX_LENGTH + MAX_SUFFIX_LENGTH)
  }

  // 限制 sampleRows 数量
  if (truncated.sampleRows && truncated.sampleRows.length > 5) {
    truncated.sampleRows = truncated.sampleRows.slice(0, 5)
  }

  // 限制 columns 数量
  if (truncated.columns && truncated.columns.length > MAX_CONTEXT_COLUMNS) {
    truncated.columns = truncated.columns.slice(0, MAX_CONTEXT_COLUMNS)
  }

  // 保留 schemaContext（表结构信息对内联补全很重要），但限制长度
  if (truncated.schemaContext && truncated.schemaContext.length > 2000) {
    truncated.schemaContext = truncated.schemaContext.slice(0, 2000)
  }

  // 更新摘要
  truncated.summary = `内联补全 | ${truncated.dbType || ''} | 列: ${truncated.columns?.length || 0}`

  return truncated
}

function getCacheKey(
  connectionId: number,
  database: string,
  sqlPrefix: string,
  sqlSuffix: string,
  context: AiContextSnapshot
): string {
  return JSON.stringify({
    connectionId,
    database,
    schema: context.schemaName || '',
    dbType: context.dbType || '',
    provider: context.modelProvider || '',
    prefix: sqlPrefix.slice(-200),
    suffix: sqlSuffix.slice(0, 120),
    schemaContext: (context.schemaContext || '').slice(0, 300)
  })
}

function getCached(key: string): InlineCompletionItem[] | null {
  const entry = cache.get(key)
  if (!entry) return null
  if (Date.now() - entry.timestamp > CACHE_MAX_AGE_MS) {
    cache.delete(key)
    return null
  }
  return entry.result
}

function setCache(key: string, result: InlineCompletionItem[]) {
  if (cache.size >= CACHE_MAX_SIZE) {
    // LRU: delete oldest
    let oldestKey = ''
    let oldestTime = Infinity
    for (const [k, v] of cache) {
      if (v.timestamp < oldestTime) {
        oldestTime = v.timestamp
        oldestKey = k
      }
    }
    if (oldestKey) cache.delete(oldestKey)
  }
  cache.set(key, { result, timestamp: Date.now() })
}

function clearCache() {
  cache.clear()
}

function checkRateLimit(): boolean {
  const now = Date.now()
  if (now - state.requestCountResetTime > 60000) {
    state.requestCount = 0
    state.requestCountResetTime = now
    state.backoffLevel = 0
  }
  if (state.requestCount >= MAX_REQUESTS_PER_MINUTE) {
    return false
  }
  return true
}

function recordRequest() {
  state.requestCount++
  state.lastRequestTime = Date.now()
}

function recordTimeout() {
  state.backoffLevel = Math.min(state.backoffLevel + 1, BACKOFF_LEVELS.length - 1)
}

function recordSuccess() {
  if (state.backoffLevel > 0) {
    state.backoffLevel--
  }
}

function getCurrentBackoffMs(): number {
  return BACKOFF_LEVELS[state.backoffLevel]
}

function cancelPending() {
  if (state.debounceTimer) {
    clearTimeout(state.debounceTimer)
    state.debounceTimer = null
  }
  if (state.abortCtrl) {
    state.abortCtrl.abort()
    state.abortCtrl = null
  }
}

/**
 * 请求 AI 内联补全（接通 POST /api/ai/inline-complete）
 *
 * 注意：
 * - 防抖、节流、缓存、AbortController 由调用方（getInlineCompletions）负责，本函数只发请求。
 * - 后端会做 prompt 层硬截断并清洗响应；这里只做基础网络层错误的兜底（一律返回 null，不打断输入）。
 */
async function fetchInlineCompletion(
  sqlPrefix: string,
  sqlSuffix: string,
  context: AiContextSnapshot,
  signal: AbortSignal
): Promise<string | null> {
  try {
    debug('fetchInlineCompletion called', { prefixLen: sqlPrefix.length, suffixLen: sqlSuffix.length })
    const res = await inlineComplete({
      sqlPrefix,
      sqlSuffix,
      dbType: context?.dbType,
      dataSourceId: context?.dataSourceId,
      databaseName: context?.databaseName,
      schemaContext: context?.schemaContext,
      modelProvider: context?.modelProvider
    }, signal)
    if (signal.aborted) {
      debug('fetch aborted after response')
      return null
    }

    // 详细日志：打印原始响应结构，便于排查格式问题
    debug('raw response from inlineComplete:', res)

    // request 模块的响应拦截器已解包 Result.data，因此 res 直接就是 InlineCompleteResult
    // 但为了兼容各种可能的返回格式，做多层防御式读取
    let completion: string | null = null

    if (res && typeof res === 'object') {
      // 标准格式：{ completion: string, modelProvider?: string }
      if ('completion' in res && typeof (res as any).completion === 'string') {
        completion = (res as any).completion
      }
      // 防御：如果后端意外返回了嵌套 data（双重包装）
      else if ('data' in res && (res as any).data && typeof (res as any).data.completion === 'string') {
        completion = (res as any).data.completion
      }
      // 防御：如果后端返回了其他字段名（如 content, text, suggestion）
      else if ('content' in res && typeof (res as any).content === 'string') {
        completion = (res as any).content
      }
      else if ('text' in res && typeof (res as any).text === 'string') {
        completion = (res as any).text
      }
      else if ('suggestion' in res && typeof (res as any).suggestion === 'string') {
        completion = (res as any).suggestion
      }
    }

    debug('extracted completion:', completion)
    debug('completion length:', completion?.length)

    if (!completion || typeof completion !== 'string' || completion.trim().length === 0) {
      debug('completion is empty or invalid, returning null')
      return null
    }

    // 去除首尾空白，避免显示异常
    const trimmed = completion.trim()

    // 过滤掉太短的补全（单个字符或标点通常不是有意义的补全）
    if (trimmed.length < 2) {
      debug('completion too short (length < 2), ignoring:', trimmed)
      return null
    }

    debug('fetch success, trimmed completion length=', trimmed.length)
    return trimmed
  } catch (err: any) {
    // 主动取消：返回 null，不上报错误
    if (signal.aborted || err?.name === 'AbortError' || err?.code === 'ERR_CANCELED') {
      debug('fetch canceled/aborted')
      return null
    }
    // 其他错误（超时/网络/服务端）：静默失败，避免内联补全打扰输入
    debug('fetch error', err?.message, err?.response?.data)
    return null
  }
}

/**
 * 获取内联补全结果（带防抖、缓存、频率限制）
 */
export async function getInlineCompletions(
  connectionId: number,
  database: string,
  sqlPrefix: string,
  sqlSuffix: string,
  cursorLine: number,
  cursorColumn: number,
  context: AiContextSnapshot
): Promise<InlineCompletionItem[]> {
  if (!enabled.value) return []

  // 频率限制检查
  if (!checkRateLimit()) {
    return []
  }

  // 退避延迟
  const backoff = getCurrentBackoffMs()
  if (backoff > 0) {
    await new Promise(r => setTimeout(r, backoff))
  }

  // 缓存检查
  const cacheKey = getCacheKey(connectionId, database, sqlPrefix, sqlSuffix, context)
  const cached = getCached(cacheKey)
  if (cached) {
    return cached
  }

  // 取消之前的请求
  cancelPending()

  return new Promise((resolve) => {
    state.debounceTimer = setTimeout(async () => {
      state.debounceTimer = null

      // 再次检查频率限制（防抖后可能已重置）
      if (!checkRateLimit()) {
        resolve([])
        return
      }

      state.abortCtrl = new AbortController()
      const signal = state.abortCtrl.signal

      // 超时处理
      const timeoutTimer = setTimeout(() => {
        state.abortCtrl?.abort()
        recordTimeout()
        resolve([])
      }, TIMEOUT_MS)

      try {
        recordRequest()
        // 裁剪上下文以控制成本
        const { prefix: truncatedPrefix, suffix: truncatedSuffix } = truncateSqlContext(sqlPrefix, sqlSuffix)
        const truncatedContext = truncateAiContext(context)
        debug('requesting inline completion')
        const completion = await fetchInlineCompletion(truncatedPrefix, truncatedSuffix, truncatedContext, signal)
        clearTimeout(timeoutTimer)

        if (!completion || signal.aborted) {
          debug('no completion or signal aborted')
          resolve([])
          return
        }

        recordSuccess()

        const item: InlineCompletionItem = {
          insertText: completion,
          range: {
            startLineNumber: cursorLine,
            startColumn: cursorColumn,
            endLineNumber: cursorLine,
            endColumn: cursorColumn
          }
        }

        const result = [item]
        setCache(cacheKey, result)
        debug('resolved with completion, length=', completion.length)
        resolve(result)
      } catch (e: any) {
        clearTimeout(timeoutTimer)
        if (e.name === 'AbortError') {
          debug('caught AbortError')
          resolve([])
          return
        }
        recordTimeout()
        debug('caught error', e?.message)
        resolve([])
      } finally {
        state.abortCtrl = null
      }
    }, DEBOUNCE_MS)
  })
}

/**
 * 注册 Monaco Inline Completions Provider
 */
export function registerAiInlineCompletionProvider(
  monacoInstance: typeof import('monaco-editor'),
  getContext: () => {
    connectionId: number
    database: string
    context: AiContextSnapshot
  }
) {
  const provider = {
    provideInlineCompletions: async (
      model: import('monaco-editor').editor.ITextModel,
      position: import('monaco-editor').Position,
      _context: import('monaco-editor').languages.InlineCompletionContext,
      token: import('monaco-editor').CancellationToken
    ) => {
      debug('provideInlineCompletions called', {
        languageId: model.getLanguageId(),
        line: position.lineNumber,
        column: position.column
      })

      if (model.getLanguageId() !== 'sql') {
        debug('language is not sql, skipping')
        return { items: [] }
      }

      const text = model.getValue()
      const offset = model.getOffsetAt(position)
      const prefix = text.slice(0, offset)
      const suffix = text.slice(offset)

      debug('context lengths:', { prefixLen: prefix.length, suffixLen: suffix.length })

      const { connectionId, database, context } = getContext()

      debug('getting inline completions...')
      const items = await getInlineCompletions(
        connectionId,
        database,
        prefix,
        suffix,
        position.lineNumber,
        position.column,
        context
      )

      // Monaco CancellationToken 处理：如果 token 已被取消，丢弃结果
      if (token.isCancellationRequested) {
        debug('Monaco token cancelled, discarding', items.length, 'items')
        return { items: [] }
      }

      debug('providing', items.length, 'inline completions')
      if (items.length > 0) {
        debug('first item insertText:', items[0].insertText)
        debug('first item range:', items[0].range)
      }

      // 适配 Monaco Editor Inline Completions API
      // 注意：不同版本的 Monaco 对 inline completion 的格式要求不同
      const monacoItems = items.map(item => {
        // 使用完整的 range 对象，确保 Monaco 能正确定位 ghost text
        const range = new monacoInstance.Range(
          item.range.startLineNumber,
          item.range.startColumn,
          item.range.endLineNumber,
          item.range.endColumn
        )
        return {
          insertText: item.insertText,
          range: range,
          // 添加 command 可以在用户接受补全时执行（可选）
          // command: { id: '', title: '' }
        }
      })

      // Monaco 0.34.0+ 格式：返回 { items: InlineCompletion[] }
      // 旧版本可能需要返回 { items: InlineCompletion[], commands?: ... }
      const result = {
        items: monacoItems
      }
      debug('returning result to Monaco:', { itemCount: monacoItems.length })
      return result
    },
    freeInlineCompletions: (_completions: any) => {
      // 清理资源
      debug('freeInlineCompletions called')
    }
  }

  return monacoInstance.languages.registerInlineCompletionsProvider('sql', provider)
}

export function setInlineCompletionEnabled(value: boolean) {
  enabled.value = value
  if (!value) {
    cancelPending()
    clearCache()
  }
}

export function isInlineCompletionEnabled(): boolean {
  return enabled.value
}

// 暴露 enabled ref，供外部监听状态变化
export { enabled as inlineCompletionEnabled }
