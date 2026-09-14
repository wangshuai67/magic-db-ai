import type { BrowserContext, ConsoleMessage, Page, Request, Response } from '@playwright/test'

export type BrowserErrorKind = 'pageerror' | 'console.error' | 'requestfailed' | 'http'
export type ErrorMatcher = string | RegExp

export interface BrowserErrorEvent {
  kind: BrowserErrorKind
  text: string
  url?: string
  status?: number
}

export interface ErrorAllowRule {
  kind: BrowserErrorKind
  text?: ErrorMatcher
  url?: ErrorMatcher
  status?: number
}

export interface ErrorMonitor {
  allow(rule: ErrorAllowRule): void
  allowHttp(url: ErrorMatcher, status: number): void
  allowConsole(text: ErrorMatcher, url?: ErrorMatcher): void
  allowRequestFailure(url: ErrorMatcher, text: ErrorMatcher): void
  events(): BrowserErrorEvent[]
  failures(): BrowserErrorEvent[]
}

function matches(value: string | undefined, matcher: ErrorMatcher | undefined): boolean {
  if (matcher === undefined) return true
  if (value === undefined) return false
  if (typeof matcher === 'string') return value === matcher
  matcher.lastIndex = 0
  return matcher.test(value)
}

export function validateAllowRule(rule: ErrorAllowRule): void {
  if (rule.kind === 'http' && (rule.url === undefined || rule.status === undefined)) {
    throw new Error('HTTP allow rules require both an exact URL matcher and status')
  }
  if (rule.kind === 'requestfailed' && (rule.url === undefined || rule.text === undefined)) {
    throw new Error('requestfailed allow rules require both URL and failure text matchers')
  }
  if ((rule.kind === 'pageerror' || rule.kind === 'console.error') && rule.text === undefined) {
    throw new Error(`${rule.kind} allow rules require a text matcher`)
  }
}

export function isAllowedBrowserError(event: BrowserErrorEvent, rules: readonly ErrorAllowRule[]): boolean {
  return rules.some((rule) => {
    if (rule.kind !== event.kind) return false
    if (rule.status !== undefined && rule.status !== event.status) return false
    return matches(event.url, rule.url) && matches(event.text, rule.text)
  })
}

export function createErrorMonitor(initialRules: readonly ErrorAllowRule[] = []): ErrorMonitor & {
  record(event: BrowserErrorEvent): void
} {
  const rules: ErrorAllowRule[] = []
  const recorded: BrowserErrorEvent[] = []

  const allow = (rule: ErrorAllowRule) => {
    validateAllowRule(rule)
    rules.push(rule)
  }
  initialRules.forEach(allow)

  return {
    allow,
    allowHttp: (url, status) => allow({ kind: 'http', url, status }),
    allowConsole: (text, url) => allow({ kind: 'console.error', text, url }),
    allowRequestFailure: (url, text) => allow({ kind: 'requestfailed', url, text }),
    record: (event) => recorded.push(event),
    events: () => [...recorded],
    failures: () => recorded.filter((event) => !isAllowedBrowserError(event, rules)),
  }
}

function consoleLocation(message: ConsoleMessage, page: Page): string {
  return message.location().url || page.url()
}

export function installErrorMonitor(
  context: BrowserContext,
  initialPage: Page,
  monitor: ReturnType<typeof createErrorMonitor>,
): () => void {
  const detachPageListeners = new Map<Page, () => void>()

  const attach = (page: Page) => {
    if (detachPageListeners.has(page)) return

    const onPageError = (error: Error) => {
      monitor.record({ kind: 'pageerror', text: error.message, url: page.url() })
    }
    const onConsole = (message: ConsoleMessage) => {
      if (message.type() !== 'error') return
      monitor.record({
        kind: 'console.error',
        text: message.text(),
        url: consoleLocation(message, page),
      })
    }
    const onRequestFailed = (request: Request) => {
      monitor.record({
        kind: 'requestfailed',
        text: request.failure()?.errorText || 'unknown request failure',
        url: request.url(),
      })
    }
    const onResponse = (response: Response) => {
      if (response.status() < 400) return
      monitor.record({
        kind: 'http',
        status: response.status(),
        text: response.statusText() || `HTTP ${response.status()}`,
        url: response.url(),
      })
    }

    page.on('pageerror', onPageError)
    page.on('console', onConsole)
    page.on('requestfailed', onRequestFailed)
    page.on('response', onResponse)
    detachPageListeners.set(page, () => {
      page.off('pageerror', onPageError)
      page.off('console', onConsole)
      page.off('requestfailed', onRequestFailed)
      page.off('response', onResponse)
    })
  }

  const onPage = (page: Page) => attach(page)
  attach(initialPage)
  context.on('page', onPage)

  return () => {
    context.off('page', onPage)
    detachPageListeners.forEach((detach) => detach())
    detachPageListeners.clear()
  }
}

const apiUrl = (path: string) => new RegExp(`^https?://[^/]+${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\?.*)?$`)
const genericHttp500Console = /Failed to load resource:.*(?:status of 500|500 \(Internal Server Error\))/i

const abortedRequest = /(?:ERR_ABORTED|aborted|cancelled|canceled)/i

/**
 * 与被测产品无关、由 Vite dev server 自身产生的噪声。
 *
 * 这些规则**对所有用例生效**，不挂在具体用例标题下 —— 因为触发它们的不是某个业务分支，
 * 而是"这个用例恰好挂载了 Monaco"。挂在标题下会导致每加一个用到编辑器的用例就要补一条。
 *
 * monaco-editor 的 web worker 走 `?worker_file&type=module` 由 dev server 现编译分发，
 * 组件卸载（关对话框、切 Tab、用例结束导航）时浏览器会中止这条尚未完成的请求，
 * 表现为 `[requestfailed] .../editor.worker.js?worker_file&type=module — net::ERR_ABORTED`。
 * 生产构建里 worker 是预打包静态资源，不存在这条路径，所以放行它不会掩盖线上问题。
 *
 * 内联补全会在用户继续输入时取消旧请求；旧请求的 requestfailed 是预期行为，
 * 但只允许放行这个精确 API 路径和 aborted/cancelled failure，不能覆盖其他 AI 请求。
 */
function devServerNoiseAllowlist(): ErrorAllowRule[] {
  return [
    {
      kind: 'requestfailed',
      url: /\/monaco-editor\/.*worker.*(?:\?|$)/i,
      text: abortedRequest,
    },
    {
      // Vite dep 缓存里的 sql parser 在组件卸载/导航时同样会被中止（50 号真实复验
      // 实测 `/node_modules/.vite/deps/dt-sql-parser.js?v=... — net::ERR_ABORTED`）。
      // 与 monaco worker 同理是 dev-server 现编译资源的预期中止，生产构建不存在此路径。
      kind: 'requestfailed',
      url: /\/node_modules\/\.vite\/deps\//i,
      text: abortedRequest,
    },
    {
      kind: 'requestfailed',
      url: apiUrl('/api/ai/inline-complete'),
      text: abortedRequest,
    },
  ]
}

export function existingNegativeTestAllowlist(title: string): ErrorAllowRule[] {
  const rules: ErrorAllowRule[] = [...devServerNoiseAllowlist()]
  const allowExpectedHttp500 = (path: string, expectedText: ErrorMatcher) => {
    const url = apiUrl(path)
    rules.push(
      { kind: 'http', url, status: 500 },
      { kind: 'console.error', url, text: genericHttp500Console },
      { kind: 'console.error', text: expectedText },
    )
  }

  if (title === 'HTTP 500 closes the dialog, reports failure, and refreshes the list') {
    allowExpectedHttp500('/api/backup/create', /forced backup failure/i)
  } else if (title === 'SSE 错误后恢复输入状态且不创建 SQL 窗口') {
    allowExpectedHttp500('/api/ai/design-table/stream', /设计表模型暂不可用/)
  } else if (title === 'Provider 未配置时显示业务错误、恢复按钮且不执行 SQL') {
    rules.push({ kind: 'console.error', text: /未配置 AI 提供商 API Key: test-provider/ })
  } else if (title === '指标可刷新、进程可终止，断线后恢复无需重新打开工具') {
    for (const path of [
      '/api/monitoring/status',
      '/api/monitoring/process-list',
      '/api/monitoring/slow-queries',
      '/api/monitoring/variables',
    ]) {
      const url = apiUrl(path)
      rules.push(
        { kind: 'http', url, status: 500 },
        { kind: 'console.error', url, text: genericHttp500Console },
      )
    }
    rules.push({ kind: 'console.error', text: /monitor unavailable/i })
  } else if (title === 'SET-015 [行为覆盖] 查询超时会中止工作台 SQL 请求并展示超时错误') {
    rules.push({
      kind: 'requestfailed',
      url: apiUrl('/api/sql/execute/select'),
      text: /(?:ERR_ABORTED|aborted|cancelled|canceled)/i,
    })
  }

  return rules
}

function eventKey(event: BrowserErrorEvent): string {
  return JSON.stringify([event.kind, event.status, event.url, event.text])
}

export function formatBrowserErrors(events: readonly BrowserErrorEvent[]): string {
  const unique = new Map<string, { event: BrowserErrorEvent; count: number }>()
  for (const event of events) {
    const key = eventKey(event)
    const current = unique.get(key)
    if (current) current.count += 1
    else unique.set(key, { event, count: 1 })
  }

  const lines = [...unique.values()].map(({ event, count }, index) => {
    const status = event.status === undefined ? '' : ` ${event.status}`
    const url = event.url ? ` ${event.url}` : ''
    const repeated = count > 1 ? ` (x${count})` : ''
    return `${index + 1}. [${event.kind}${status}]${url} — ${event.text}${repeated}`
  })
  return `[E2E error gate] ${events.length} unclaimed browser error(s):\n${lines.join('\n')}`
}
