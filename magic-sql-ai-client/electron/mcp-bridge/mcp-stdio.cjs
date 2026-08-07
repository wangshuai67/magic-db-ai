'use strict'

// MCP stdio → Streamable HTTP 桥。由 MCP 客户端（Claude Desktop 等只支持 stdio 的宿主）
// 以 `ELECTRON_RUN_AS_NODE=1 <Electron 可执行文件> <本文件>` 方式拉起，把 stdin 上的
// JSON-RPC 行逐条 POST 给本机后端 `/api/mcp`，再把响应写回 stdout。
//
// 约束（改动前务必读）：
// 1. 本目录整体经 electron-builder `extraResources` 拷到 `resources/mcp-bridge/`，
//    **目录外的模块在安装版里不存在**。所以不能 require('../redact.cjs') /
//    ('../mcpEndpoint.cjs')，端点读取与脱敏都在本文件内自带一份最小实现。
//    与 electron/mcpEndpoint.cjs 的 schema 保持同步是人工约定，schemaVersion 不匹配即拒绝。
// 2. stdout 只允许出现协议消息。任何 banner/日志/诊断写进 stdout 都会让客户端
//    的 JSON-RPC 解析直接失败，症状是"连上了但一句话也说不通"。日志一律 stderr。
// 3. stderr 也不能出现 token：客户端通常把 bridge stderr 收进自己的日志文件。

const fs = require('fs')
const os = require('os')
const path = require('path')
const http = require('http')
const https = require('https')

const SCHEMA_VERSION = 1
const DEV_DEFAULT_ENDPOINT = 'http://127.0.0.1:18080/api/mcp'
const DEFAULT_PROTOCOL_VERSION = '2025-06-18'
const DEFAULT_MAX_LINE_BYTES = 4 * 1024 * 1024
const DEFAULT_REQUEST_TIMEOUT_MS = 120_000
const ENDPOINT_WAIT_TIMEOUT_MS = 30_000
const ENDPOINT_WAIT_INTERVAL_MS = 500

/** 稳定错误码，出现在 JSON-RPC error.data.code 与诊断 lastErrorCode 中。 */
const ERROR_CODES = {
  BACKEND_UNAVAILABLE: 'MCP_BACKEND_UNAVAILABLE',
  AUTH_FAILED: 'MCP_BRIDGE_AUTH_FAILED',
  INVALID_RESPONSE: 'MCP_BRIDGE_INVALID_RESPONSE',
  INVALID_REQUEST: 'MCP_BRIDGE_INVALID_REQUEST',
  LINE_TOO_LARGE: 'MCP_BRIDGE_LINE_TOO_LARGE',
  ENDPOINT_MISSING: 'MCP_BRIDGE_ENDPOINT_MISSING',
  UPSTREAM_ERROR: 'MCP_BRIDGE_UPSTREAM_ERROR',
}

/** §17.4 runtime 状态模型。 */
const RUNTIME_STATUS = {
  READY: 'ready',
  WAITING_FOR_APP: 'waiting_for_app',
  STALE_ENDPOINT: 'stale_endpoint',
  BACKEND_UNREACHABLE: 'backend_unreachable',
  AUTH_FAILED: 'auth_failed',
  PROTOCOL_ERROR: 'protocol_error',
  PACKAGING_ERROR: 'packaging_error',
}

// ---------------------------------------------------------------------------
// 脱敏（electron/redact.cjs 的最小自带副本，见文件头约束 1）
// ---------------------------------------------------------------------------

const SENSITIVE_KEY_PATTERN = /(token|secret|password|passwd|pwd|apikey|api_key|authorization|auth|cookie)/i

/** 供 stderr 使用的脱敏。宁可多打 [REDACTED] 也不要漏一个 token。 */
function redactText(input) {
  if (input == null) return ''
  let text = typeof input === 'string' ? input : String(input)
  if (text.length > 8192) text = `${text.slice(0, 8192)}…`
  return (
    text
      // Bearer/Basic 必须最先处理：否则后面的 key=value 规则匹配不到它，token 会漏出去
      .replace(/\b(Bearer|Basic)\s+[\w\-._~+/=]+/gi, '$1 [REDACTED]')
      // 连接串里的密码。scheme 长度用 {0,15} 而不是 *：无界量词在长文本上会退化成 O(n²)
      .replace(/([a-z0-9+.-]{0,15}:\/\/[^\s:/@]+):[^\s@]+@/gi, '$1:[REDACTED]@')
      .replace(
        new RegExp(`(${SENSITIVE_KEY_PATTERN.source})(["']?\\s*[:=]\\s*["']?)([^\\s"',;&}]+)`, 'gi'),
        (_m, key, sep) => `${key}${sep}[REDACTED]`,
      )
      .replace(/\bsk-[A-Za-z0-9\-_]{8,}\b/g, '[REDACTED]')
  )
}

/** 所有 bridge 日志的唯一出口：永远 stderr，永远脱敏。 */
function logStderr(message) {
  try {
    process.stderr.write(`[mcp-bridge] ${redactText(message)}\n`)
  } catch {
    // stderr 已关闭（客户端提前收走管道）时不能反过来打断协议处理
  }
}

// ---------------------------------------------------------------------------
// endpoint 文件读取（electron/mcpEndpoint.cjs 的最小只读副本）
// ---------------------------------------------------------------------------

function defaultEndpointFilePath(homeDir) {
  return path.join(homeDir || os.homedir(), '.magic-sql-ai', 'mcp-endpoint.json')
}

/** endpoint 必须是本机回环 URL：解析 hostname 后精确比对，不用 includes。 */
function isLoopbackHttpEndpoint(endpoint) {
  if (!endpoint || typeof endpoint !== 'string') return false
  let url
  try {
    url = new URL(endpoint)
  } catch {
    return false
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  return host === '127.0.0.1' || host === 'localhost' || host === '::1'
}

function parseEndpointRecord(raw) {
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  if (parsed.schemaVersion !== SCHEMA_VERSION) return null
  if (!Number.isInteger(parsed.port) || parsed.port <= 0) return null
  if (!Number.isInteger(parsed.pid) || parsed.pid <= 0) return null
  if (!parsed.instanceId || typeof parsed.instanceId !== 'string') return null
  if (!isLoopbackHttpEndpoint(parsed.endpoint)) return null
  return parsed
}

function readEndpointRecord(filePath) {
  try {
    return parseEndpointRecord(fs.readFileSync(filePath, 'utf8'))
  } catch {
    return null
  }
}

/**
 * pid 存活探测。
 *
 * 返回 true/false/null——null 表示"查不出来"（权限不足等）。§16.3 要求跨平台 pid
 * 检查失败不能单独作为结论：把 null 当死会让 bridge 在受限环境里误报 stale_endpoint，
 * 所以只有明确 ESRCH 才判死。
 */
function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    if (e && e.code === 'ESRCH') return false
    if (e && e.code === 'EPERM') return true
    return null
  }
}

// ---------------------------------------------------------------------------
// 参数与解析优先级（§16.4）
// ---------------------------------------------------------------------------

/** 只认白名单参数，未知参数忽略而不是报错——宿主可能附加自己的调试开关。 */
function parseArgv(argv) {
  const options = { url: '', endpointFile: '', selfTest: false, diagnose: false, dev: false }
  const list = Array.isArray(argv) ? argv : []
  for (let i = 0; i < list.length; i += 1) {
    const arg = String(list[i])
    if (arg === '--self-test') options.selfTest = true
    else if (arg === '--diagnose') options.diagnose = true
    else if (arg === '--dev') options.dev = true
    else if (arg === '--url' && i + 1 < list.length) options.url = String(list[(i += 1)])
    else if (arg.startsWith('--url=')) options.url = arg.slice('--url='.length)
    else if (arg === '--endpoint-file' && i + 1 < list.length) options.endpointFile = String(list[(i += 1)])
    else if (arg.startsWith('--endpoint-file=')) options.endpointFile = arg.slice('--endpoint-file='.length)
  }
  return options
}

/**
 * 解析出本次要用的 endpoint 与 token。
 *
 * 优先级 env > --url > 文件 > 开发态默认（§16.4）：显式环境变量能覆盖文件，
 * 是为了让开发和现场诊断可以指向另一个后端而不必先把应用跑起来。
 * token 独立解析（env > 文件），因为存在"URL 来自 --url、token 来自文件"的组合。
 */
function resolveEndpoint({ argv = [], env = {}, homeDir, allowDevDefault = false } = {}) {
  const options = parseArgv(argv)
  const endpointFile = options.endpointFile || env.MAGIC_MCP_ENDPOINT_FILE || defaultEndpointFilePath(homeDir)
  const record = readEndpointRecord(endpointFile)
  const fileExists = fs.existsSync(endpointFile)

  let endpoint = ''
  let source = 'none'
  if (env.MAGIC_MCP_URL) {
    endpoint = String(env.MAGIC_MCP_URL)
    source = 'env'
  } else if (options.url) {
    endpoint = options.url
    source = 'argv'
  } else if (record) {
    endpoint = record.endpoint
    source = 'file'
  } else if (allowDevDefault || options.dev || env.MAGIC_MCP_DEV === '1') {
    endpoint = DEV_DEFAULT_ENDPOINT
    source = 'dev-default'
  }

  let token = ''
  if (env.MAGIC_MCP_TOKEN) token = String(env.MAGIC_MCP_TOKEN)
  else if (record && record.authToken) token = String(record.authToken)

  return {
    endpoint,
    endpointSource: source,
    endpointFile,
    // 只回布尔，避免调用方顺手把 record 整个打进日志时带出 authToken
    endpointFileExists: fileExists,
    endpointFileValid: Boolean(record),
    record,
    token,
    hasToken: Boolean(token),
    options,
  }
}

/** endpoint 无效时的 runtime 状态判定，供 --diagnose 与错误提示共用。 */
function classifyEndpointProblem(resolved) {
  if (!resolved.endpoint) {
    return resolved.endpointFileExists ? RUNTIME_STATUS.STALE_ENDPOINT : RUNTIME_STATUS.WAITING_FOR_APP
  }
  if (!isLoopbackHttpEndpoint(resolved.endpoint)) return RUNTIME_STATUS.PROTOCOL_ERROR
  if (resolved.endpointSource === 'file' && resolved.record) {
    // pid 明确不存在才判 stale；null（查不出来）继续往下走真实探测
    if (isProcessAlive(resolved.record.pid) === false) return RUNTIME_STATUS.STALE_ENDPOINT
  }
  return RUNTIME_STATUS.READY
}

// ---------------------------------------------------------------------------
// 行装配（§17.1）
// ---------------------------------------------------------------------------

/**
 * 把任意分块的 stdin 流切成完整行。
 *
 * 客户端写入边界与 JSON 边界无关：一条消息可能横跨多个 chunk，一个 chunk 也可能
 * 含多条消息 + 半条。所以必须自己维护缓冲，不能假设 chunk == 行。
 * 同时对单行设上限，否则一个不含换行的坏流会把内存吃光。
 */
class LineAssembler {
  constructor(maxLineBytes = DEFAULT_MAX_LINE_BYTES) {
    // 实际比较的是 UTF-16 字符数。UTF-8 下字符数 ≤ 字节数，所以这是偏保守的一侧：
    // 只会更早触发上限，不会放过真正超限的行
    this.maxLineBytes = maxLineBytes
    this.buffer = ''
    this.overflowed = false
  }

  /** 返回 { lines, overflow }。overflow 为 true 时该行已被丢弃。 */
  push(chunk) {
    const lines = []
    let overflow = false
    this.buffer += typeof chunk === 'string' ? chunk : String(chunk)

    for (;;) {
      const idx = this.buffer.indexOf('\n')
      if (idx === -1) break
      const raw = this.buffer.slice(0, idx)
      this.buffer = this.buffer.slice(idx + 1)
      if (this.overflowed) {
        // 超限行的尾巴：丢到换行为止，避免把残段当成新消息去解析
        this.overflowed = false
        overflow = true
        continue
      }
      // 完整超限行也要拦：只检查残留 buffer 的话，一个 chunk 里带完整换行的
      // 超大行会被原样放过去
      if (raw.length > this.maxLineBytes) {
        overflow = true
        continue
      }
      const line = raw.replace(/\r$/, '').trim()
      if (line) lines.push(line)
    }

    if (this.buffer.length > this.maxLineBytes) {
      this.buffer = ''
      this.overflowed = true
      overflow = true
    }
    return { lines, overflow }
  }

  /** stdin EOF 时取出最后一段没有换行结尾的内容。 */
  flush() {
    const line = this.buffer.replace(/\r$/, '').trim()
    this.buffer = ''
    if (this.overflowed) {
      this.overflowed = false
      return ''
    }
    return line
  }
}

// ---------------------------------------------------------------------------
// JSON-RPC 辅助
// ---------------------------------------------------------------------------

/** notification 没有 id，按协议不能有响应——错误也只能进 stderr。 */
function isNotification(message) {
  return Boolean(message) && typeof message === 'object' && !Array.isArray(message) && message.id === undefined
}

function messageId(message) {
  if (!message || typeof message !== 'object' || Array.isArray(message)) return null
  const { id } = message
  if (id === undefined) return null
  return id
}

function jsonRpcError(id, code, message, data) {
  const error = { code, message }
  if (data !== undefined) error.data = data
  return { jsonrpc: '2.0', id: id === undefined ? null : id, error }
}

/** 传输层故障统一映射成 -32603 + 稳定 data.code，便于客户端与用户对号入座。 */
function transportError(id, errorCode, message, extra) {
  return jsonRpcError(id, -32603, message, { code: errorCode, ...(extra || {}) })
}

// ---------------------------------------------------------------------------
// HTTP 映射（§17.2）
// ---------------------------------------------------------------------------

function buildHeaders({ protocolVersion, token, bodyLength }) {
  const headers = {
    'Content-Type': 'application/json',
    // 声明接受 SSE 是协议要求（服务端有权升级）；P1 不解析 SSE，真收到就明确失败
    Accept: 'application/json, text/event-stream',
    'MCP-Protocol-Version': protocolVersion || DEFAULT_PROTOCOL_VERSION,
    'Content-Length': String(bodyLength),
  }
  // 无 token 时必须整个省略该头，而不是发空 Bearer：后端会把空值当无效凭据直接 401
  if (token) headers.Authorization = `Bearer ${token}`
  return headers
}

/** 发一次 POST，返回 { status, headers, body }。网络层错误 reject。 */
function postJson({ endpoint, body, headers, timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS }) {
  return new Promise((resolve, reject) => {
    let url
    try {
      url = new URL(endpoint)
    } catch {
      reject(Object.assign(new Error(`invalid endpoint: ${endpoint}`), { bridgeCode: ERROR_CODES.ENDPOINT_MISSING }))
      return
    }
    const transport = url.protocol === 'https:' ? https : http
    const req = transport.request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port,
        path: `${url.pathname}${url.search}`,
        method: 'POST',
        headers,
      },
      (res) => {
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => {
          resolve({
            status: res.statusCode || 0,
            headers: res.headers || {},
            body: Buffer.concat(chunks).toString('utf8'),
          })
        })
      },
    )
    req.setTimeout(timeoutMs, () => {
      req.destroy(Object.assign(new Error('request timeout'), { bridgeCode: ERROR_CODES.BACKEND_UNAVAILABLE }))
    })
    req.on('error', (e) => {
      if (!e.bridgeCode) e.bridgeCode = ERROR_CODES.BACKEND_UNAVAILABLE
      reject(e)
    })
    req.end(body)
  })
}

/**
 * 把 HTTP 响应翻成"要写到 stdout 的一行 / 或不写"。
 *
 * 返回 { line, protocolVersion, status } —— line 为 null 表示不输出（202 或 notification）。
 * 拆成纯函数是因为状态码矩阵是这层最容易出错的地方，需要能不起 HTTP 服务就穷举测试。
 */
function mapResponse({ response, request, requestId }) {
  const { status, headers, body } = response
  const contentType = String((headers && headers['content-type']) || '').toLowerCase()

  if (status === 202) {
    // 后端接受了 notification，协议上不该有响应体
    return { line: null, status }
  }

  if (status === 200) {
    if (contentType.includes('text/event-stream')) {
      // P1 无 SSE parser。静默截断会变成"偶发丢消息"，必须显式报错
      if (isNotification(request)) return { line: null, status }
      return {
        line: transportError(
          requestId,
          ERROR_CODES.INVALID_RESPONSE,
          'Backend returned an SSE stream, which this bridge does not support. Update MagicDB Studio.',
          { httpStatus: status, contentType: 'text/event-stream' },
        ),
        status,
      }
    }
    if (!contentType.includes('application/json')) {
      if (isNotification(request)) return { line: null, status }
      return {
        line: transportError(requestId, ERROR_CODES.INVALID_RESPONSE, `Unexpected response content type: ${contentType || '(none)'}`, {
          httpStatus: status,
        }),
        status,
      }
    }
    let parsed
    try {
      parsed = JSON.parse(body)
    } catch {
      return {
        line: transportError(requestId, ERROR_CODES.INVALID_RESPONSE, 'Backend returned a malformed JSON body.', {
          httpStatus: status,
        }),
        status,
      }
    }
    const negotiated =
      parsed && parsed.result && typeof parsed.result.protocolVersion === 'string'
        ? parsed.result.protocolVersion
        : ''
    return { line: parsed, protocolVersion: negotiated, status }
  }

  // 非 2xx。notification 无 id，按协议不能回响应，只能记 stderr
  const detail = describeHttpFailure(status, body)
  if (isNotification(request)) {
    logStderr(`notification failed with HTTP ${status}: ${detail.message}`)
    return { line: null, status }
  }
  return { line: transportError(requestId, detail.code, detail.message, { httpStatus: status }), status }
}

/** 状态码 → 面向用户的可行动说明。403 与 401 都归 auth，但文案区分。 */
function describeHttpFailure(status, body) {
  const snippet = redactText(String(body || '').slice(0, 300))
  switch (status) {
    case 401:
      return {
        code: ERROR_CODES.AUTH_FAILED,
        message:
          'Backend rejected the bridge credentials (HTTP 401). Restart MagicDB Studio so a fresh endpoint file is written, or set MAGIC_MCP_TOKEN.',
      }
    case 403:
      return {
        code: ERROR_CODES.AUTH_FAILED,
        message: 'Backend refused the request (HTTP 403). Check the MCP Origin allowlist and write-tool switch in settings.',
      }
    case 404:
      return {
        code: ERROR_CODES.BACKEND_UNAVAILABLE,
        message: 'MCP endpoint not found (HTTP 404). The running backend may be too old to expose /api/mcp.',
      }
    case 405:
      return { code: ERROR_CODES.INVALID_REQUEST, message: 'Backend rejected the HTTP method (405).' }
    case 415:
      return { code: ERROR_CODES.INVALID_REQUEST, message: 'Backend rejected the content type (415).' }
    case 400:
      return { code: ERROR_CODES.INVALID_REQUEST, message: `Backend rejected the request (400): ${snippet}` }
    default:
      return {
        code: status >= 500 ? ERROR_CODES.UPSTREAM_ERROR : ERROR_CODES.INVALID_REQUEST,
        message: `Backend returned HTTP ${status}: ${snippet}`,
      }
  }
}

// ---------------------------------------------------------------------------
// Bridge 会话
// ---------------------------------------------------------------------------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * 一次 bridge 生命周期的状态与转发逻辑。
 *
 * 串行处理（§17.1）：每行 await 完再处理下一行。stdio 客户端按顺序读响应，
 * 并发转发在没有性能证据前只会引入乱序风险。
 */
class BridgeSession {
  constructor({ argv = [], env = {}, homeDir, write, timeoutMs, maxLineBytes } = {}) {
    this.argv = argv
    this.env = env
    this.homeDir = homeDir
    this.write = write || ((line) => process.stdout.write(`${line}\n`))
    this.timeoutMs = timeoutMs || Number(env.MAGIC_MCP_TIMEOUT_MS) || DEFAULT_REQUEST_TIMEOUT_MS
    this.assembler = new LineAssembler(maxLineBytes || Number(env.MAGIC_MCP_MAX_LINE_BYTES) || DEFAULT_MAX_LINE_BYTES)
    // 从 initialize 响应里学到的版本，仅是 bridge 侧连接状态，不要求后端 session
    this.protocolVersion = env.MAGIC_MCP_PROTOCOL_VERSION || DEFAULT_PROTOCOL_VERSION
    this.lastErrorCode = ''
    this.status = RUNTIME_STATUS.WAITING_FOR_APP
    this.resolved = null
  }

  /** 写一条协议消息。压缩成单行——stdout 的换行就是消息边界。 */
  emit(message) {
    if (message == null) return
    this.write(JSON.stringify(message))
  }

  /** 解析 endpoint；文件还没出现时在有限时间内重试（§16.3 等待竞争）。 */
  async ensureEndpoint({ waitMs = ENDPOINT_WAIT_TIMEOUT_MS } = {}) {
    const deadline = Date.now() + waitMs
    for (;;) {
      const resolved = resolveEndpoint({ argv: this.argv, env: this.env, homeDir: this.homeDir })
      this.resolved = resolved
      if (resolved.endpoint) {
        this.status = classifyEndpointProblem(resolved)
        // stale 也照样尝试连接：pid 判定可能因权限失真，真实探测比它更权威
        return resolved
      }
      if (Date.now() >= deadline) {
        this.status = resolved.endpointFileExists ? RUNTIME_STATUS.STALE_ENDPOINT : RUNTIME_STATUS.WAITING_FOR_APP
        this.lastErrorCode = ERROR_CODES.BACKEND_UNAVAILABLE
        return resolved
      }
      await sleep(ENDPOINT_WAIT_INTERVAL_MS)
    }
  }

  /** 处理一行输入，必要时输出一行。 */
  async handleLine(line) {
    let request
    try {
      request = JSON.parse(line)
    } catch {
      // 解析失败拿不到 id，只能按 null id 回 -32700
      this.emit(jsonRpcError(null, -32700, 'Parse error: bridge received invalid JSON on stdin.'))
      return
    }

    const resolved = this.resolved || (await this.ensureEndpoint())
    if (!resolved.endpoint) {
      if (isNotification(request)) return
      this.emit(
        transportError(
          messageId(request),
          ERROR_CODES.BACKEND_UNAVAILABLE,
          `MagicDB Studio is not running, or its MCP endpoint file was not found. Start MagicDB Studio and retry. Checked: ${resolved.endpointFile}`,
          { endpointFile: resolved.endpointFile, status: this.status },
        ),
      )
      this.lastErrorCode = ERROR_CODES.BACKEND_UNAVAILABLE
      return
    }

    const body = Buffer.from(JSON.stringify(request), 'utf8')
    let response
    try {
      response = await postJson({
        endpoint: resolved.endpoint,
        body,
        headers: buildHeaders({
          protocolVersion: this.protocolVersion,
          token: resolved.token,
          bodyLength: body.length,
        }),
        timeoutMs: this.timeoutMs,
      })
    } catch (e) {
      const code = (e && e.bridgeCode) || ERROR_CODES.BACKEND_UNAVAILABLE
      this.status = RUNTIME_STATUS.BACKEND_UNREACHABLE
      this.lastErrorCode = code
      logStderr(`request failed: ${(e && e.code) || ''} ${(e && e.message) || e}`)
      if (isNotification(request)) return
      this.emit(
        transportError(
          messageId(request),
          code,
          'Cannot reach the MagicDB Studio backend. It may have shut down or changed port; restart it and retry.',
          { endpointFile: resolved.endpointFile },
        ),
      )
      return
    }

    const mapped = mapResponse({ response, request, requestId: messageId(request) })
    if (mapped.protocolVersion) this.protocolVersion = mapped.protocolVersion
    if (response.status === 200 || response.status === 202) {
      this.status = RUNTIME_STATUS.READY
      this.lastErrorCode = ''
    } else if (response.status === 401 || response.status === 403) {
      this.status = RUNTIME_STATUS.AUTH_FAILED
      this.lastErrorCode = ERROR_CODES.AUTH_FAILED
    } else {
      this.status = RUNTIME_STATUS.PROTOCOL_ERROR
      this.lastErrorCode = describeHttpFailure(response.status, '').code
    }
    if (mapped.line) this.emit(mapped.line)
  }

  /** 供 stdin 的 data 事件调用：装配行并串行处理。 */
  async handleChunk(chunk) {
    const { lines, overflow } = this.assembler.push(chunk)
    if (overflow) {
      this.lastErrorCode = ERROR_CODES.LINE_TOO_LARGE
      logStderr(`dropped an input line exceeding ${this.assembler.maxLineBytes} bytes`)
      this.emit(transportError(null, ERROR_CODES.LINE_TOO_LARGE, 'Input line exceeded the bridge size limit and was dropped.'))
    }
    for (const line of lines) {
      await this.handleLine(line)
    }
  }

  async finish() {
    const tail = this.assembler.flush()
    if (tail) await this.handleLine(tail)
  }

  /** 诊断视图：不含 token、不含完整请求体（§17.4）。 */
  diagnostics() {
    const resolved = this.resolved || resolveEndpoint({ argv: this.argv, env: this.env, homeDir: this.homeDir })
    return {
      status: this.status,
      endpoint: resolved.endpoint || '',
      endpointSource: resolved.endpointSource,
      endpointFile: resolved.endpointFile,
      endpointFileExists: resolved.endpointFileExists,
      endpointFileValid: resolved.endpointFileValid,
      hasAuthToken: resolved.hasToken,
      protocolVersion: this.protocolVersion,
      lastErrorCode: this.lastErrorCode || '',
      checkedAt: new Date().toISOString(),
    }
  }
}

// ---------------------------------------------------------------------------
// 进程入口（§17.3）
// ---------------------------------------------------------------------------

/** --self-test：只验证模块加载 / endpoint 解析 / RunAsNode，不能代替真实 initialize。 */
function runSelfTest({ argv, env, homeDir } = {}) {
  const resolved = resolveEndpoint({ argv: argv || [], env: env || process.env, homeDir })
  const report = {
    ok: true,
    runAsNode: (env || process.env).ELECTRON_RUN_AS_NODE === '1',
    execPath: process.execPath,
    bridgePath: __filename,
    nodeVersion: process.versions.node,
    platform: `${process.platform}-${process.arch}`,
    endpointResolved: Boolean(resolved.endpoint),
    endpointSource: resolved.endpointSource,
    endpointFile: resolved.endpointFile,
    endpointFileExists: resolved.endpointFileExists,
    endpointFileValid: resolved.endpointFileValid,
    hasAuthToken: resolved.hasToken,
    note: 'self-test does not perform an MCP initialize handshake',
  }
  return report
}

function main() {
  const argv = process.argv.slice(2)
  const options = parseArgv(argv)

  // --self-test / --diagnose 不是 stdio 协议模式，此时 stdout 输出报告是预期行为
  if (options.selfTest) {
    process.stdout.write(`${JSON.stringify(runSelfTest({ argv, env: process.env }), null, 2)}\n`)
    return
  }
  if (options.diagnose) {
    const session = new BridgeSession({ argv, env: process.env })
    process.stdout.write(`${JSON.stringify(session.diagnostics(), null, 2)}\n`)
    return
  }

  const session = new BridgeSession({ argv, env: process.env })
  // 串行队列：stdin 的 data 事件不等待 async 处理，必须自己排队保证顺序
  let queue = Promise.resolve()
  let ended = false

  const enqueue = (task) => {
    queue = queue.then(task).catch((e) => {
      logStderr(`unhandled bridge failure: ${(e && e.stack) || e}`)
    })
    return queue
  }

  process.stdin.setEncoding('utf8')
  process.stdin.on('data', (chunk) => enqueue(() => session.handleChunk(chunk)))
  process.stdin.on('end', () => {
    if (ended) return
    ended = true
    // EOF 后等当前请求做完再退，避免截断最后一条响应
    enqueue(() => session.finish()).then(() => process.exit(0))
  })
  process.stdin.on('error', (e) => {
    logStderr(`stdin error: ${(e && e.message) || e}`)
    process.exit(1)
  })

  const shutdown = (signal) => {
    logStderr(`received ${signal}, shutting down`)
    try {
      process.stdin.pause()
    } catch {
      // stdin 已关闭
    }
    enqueue(() => Promise.resolve()).then(() => process.exit(0))
  }
  process.on('SIGINT', () => shutdown('SIGINT'))
  process.on('SIGTERM', () => shutdown('SIGTERM'))

  process.on('unhandledRejection', (reason) => {
    logStderr(`unhandled rejection: ${(reason && reason.stack) || reason}`)
    process.exit(1)
  })
  process.on('uncaughtException', (e) => {
    logStderr(`uncaught exception: ${(e && e.stack) || e}`)
    process.exit(1)
  })

  // endpoint 预热：失败不退出，后续每条消息会带出可诊断错误
  enqueue(() => session.ensureEndpoint())
}

module.exports = {
  SCHEMA_VERSION,
  DEV_DEFAULT_ENDPOINT,
  DEFAULT_PROTOCOL_VERSION,
  DEFAULT_MAX_LINE_BYTES,
  ERROR_CODES,
  RUNTIME_STATUS,
  BridgeSession,
  LineAssembler,
  buildHeaders,
  classifyEndpointProblem,
  defaultEndpointFilePath,
  describeHttpFailure,
  isLoopbackHttpEndpoint,
  isNotification,
  jsonRpcError,
  mapResponse,
  messageId,
  parseArgv,
  parseEndpointRecord,
  postJson,
  redactText,
  resolveEndpoint,
  runSelfTest,
  transportError,
  main,
}

// 只有被当作入口执行时才接管 stdio；被 require（单测）时保持纯模块
if (require.main === module) {
  main()
}
