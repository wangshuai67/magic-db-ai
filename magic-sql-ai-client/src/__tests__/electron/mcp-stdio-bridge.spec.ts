import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
// @ts-expect-error - CJS Electron 主进程模块，无类型声明
import { DEFAULT_PROTOCOL_VERSION, DEV_DEFAULT_ENDPOINT, ERROR_CODES, RUNTIME_STATUS, BridgeSession, LineAssembler, buildHeaders, classifyEndpointProblem, describeHttpFailure, isNotification, mapResponse, messageId, parseArgv, redactText, resolveEndpoint, runSelfTest } from '../../../electron/mcp-bridge/mcp-stdio.cjs'

const TOKEN = 'a1b2c3d4e5f60718'
let tmpRoot = ''

beforeEach(() => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-bridge-'))
})

afterEach(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true })
})

function writeEndpointFile(port: number, extra: Record<string, unknown> = {}, homeDir = tmpRoot) {
  const file = path.join(homeDir, '.magic-sql-ai', 'mcp-endpoint.json')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const record = {
    schemaVersion: 1,
    transport: 'streamable-http',
    pid: process.pid,
    instanceId: 'inst-test',
    port,
    endpoint: `http://127.0.0.1:${port}/api/mcp`,
    authToken: TOKEN,
    serverVersion: '2026.7.3001',
    startedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...extra,
  }
  fs.writeFileSync(file, JSON.stringify(record), 'utf8')
  return file
}

// ---------------------------------------------------------------------------

describe('LineAssembler', () => {
  it('一行拆成多个 chunk 时只在收齐后产出', () => {
    const a = new LineAssembler()
    expect(a.push('{"jsonrpc":"2.0"').lines).toEqual([])
    expect(a.push(',"id":1}').lines).toEqual([])
    expect(a.push('\n').lines).toEqual(['{"jsonrpc":"2.0","id":1}'])
  })

  it('一个 chunk 含多行时全部产出', () => {
    const a = new LineAssembler()
    expect(a.push('{"id":1}\n{"id":2}\n').lines).toEqual(['{"id":1}', '{"id":2}'])
  })

  it('一个 chunk 含多行加半行时保留残段', () => {
    const a = new LineAssembler()
    expect(a.push('{"id":1}\n{"id":2}\n{"id":').lines).toEqual(['{"id":1}', '{"id":2}'])
    expect(a.push('3}\n').lines).toEqual(['{"id":3}'])
  })

  it('接受 CRLF', () => {
    const a = new LineAssembler()
    expect(a.push('{"id":1}\r\n{"id":2}\r\n').lines).toEqual(['{"id":1}', '{"id":2}'])
  })

  it('忽略空行与纯空白行', () => {
    const a = new LineAssembler()
    expect(a.push('\n   \n{"id":1}\n\r\n').lines).toEqual(['{"id":1}'])
  })

  it('无换行的超限内容被丢弃并标记 overflow', () => {
    const a = new LineAssembler(64)
    const r1 = a.push('x'.repeat(100))
    expect(r1.overflow).toBe(true)
    expect(r1.lines).toEqual([])
    // 超限行的尾巴不能被当成新消息
    const r2 = a.push('tail-of-huge-line\n{"id":1}\n')
    expect(r2.lines).toEqual(['{"id":1}'])
  })

  it('单个 chunk 内自带换行的超限行同样被丢弃', () => {
    const a = new LineAssembler(64)
    const r = a.push(`${'x'.repeat(200)}\n{"id":1}\n`)
    expect(r.overflow).toBe(true)
    expect(r.lines).toEqual(['{"id":1}'])
  })

  it('flush 取出无换行结尾的最后一段', () => {
    const a = new LineAssembler()
    a.push('{"id":9}')
    expect(a.flush()).toBe('{"id":9}')
    expect(a.flush()).toBe('')
  })
})

describe('parseArgv', () => {
  it('解析 --url / --url= 两种写法', () => {
    expect(parseArgv(['--url', 'http://127.0.0.1:1/api/mcp']).url).toBe('http://127.0.0.1:1/api/mcp')
    expect(parseArgv(['--url=http://127.0.0.1:2/api/mcp']).url).toBe('http://127.0.0.1:2/api/mcp')
  })

  it('解析开关与 endpoint-file，忽略未知参数', () => {
    const o = parseArgv(['--self-test', '--diagnose', '--dev', '--endpoint-file=C:\\x.json', '--unknown'])
    expect(o).toMatchObject({ selfTest: true, diagnose: true, dev: true, endpointFile: 'C:\\x.json' })
  })

  it('非数组输入不抛异常', () => {
    expect(parseArgv(undefined as never).url).toBe('')
  })
})

describe('resolveEndpoint 优先级', () => {
  it('env MAGIC_MCP_URL 优先于 --url 与文件', () => {
    writeEndpointFile(19001)
    const r = resolveEndpoint({
      argv: ['--url', 'http://127.0.0.1:19002/api/mcp'],
      env: { MAGIC_MCP_URL: 'http://127.0.0.1:19003/api/mcp' },
      homeDir: tmpRoot,
    })
    expect(r.endpoint).toBe('http://127.0.0.1:19003/api/mcp')
    expect(r.endpointSource).toBe('env')
  })

  it('--url 优先于文件', () => {
    writeEndpointFile(19001)
    const r = resolveEndpoint({ argv: ['--url', 'http://127.0.0.1:19002/api/mcp'], env: {}, homeDir: tmpRoot })
    expect(r.endpointSource).toBe('argv')
    expect(r.endpoint).toBe('http://127.0.0.1:19002/api/mcp')
  })

  it('无 env/argv 时用文件', () => {
    writeEndpointFile(19452)
    const r = resolveEndpoint({ env: {}, homeDir: tmpRoot })
    expect(r.endpointSource).toBe('file')
    expect(r.endpoint).toBe('http://127.0.0.1:19452/api/mcp')
  })

  it('无文件且非开发态时不回落默认端点', () => {
    const r = resolveEndpoint({ env: {}, homeDir: tmpRoot })
    expect(r.endpoint).toBe('')
    expect(r.endpointSource).toBe('none')
  })

  it('开发态才回落 18080 默认端点', () => {
    expect(resolveEndpoint({ argv: ['--dev'], env: {}, homeDir: tmpRoot }).endpoint).toBe(DEV_DEFAULT_ENDPOINT)
    expect(resolveEndpoint({ env: { MAGIC_MCP_DEV: '1' }, homeDir: tmpRoot }).endpoint).toBe(DEV_DEFAULT_ENDPOINT)
  })

  it('token 优先级 env > 文件', () => {
    writeEndpointFile(19452)
    expect(resolveEndpoint({ env: {}, homeDir: tmpRoot }).token).toBe(TOKEN)
    expect(resolveEndpoint({ env: { MAGIC_MCP_TOKEN: 'from-env' }, homeDir: tmpRoot }).token).toBe('from-env')
  })

  it('文件无 authToken 时 hasToken 为 false', () => {
    const file = path.join(tmpRoot, '.magic-sql-ai', 'mcp-endpoint.json')
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const record = JSON.parse(fs.readFileSync(writeEndpointFile(19452), 'utf8'))
    delete record.authToken
    fs.writeFileSync(file, JSON.stringify(record), 'utf8')
    const r = resolveEndpoint({ env: {}, homeDir: tmpRoot })
    expect(r.hasToken).toBe(false)
  })

  it('坏文件视为不可用，但 endpointFileExists 仍为 true（区分等待与 stale）', () => {
    const file = path.join(tmpRoot, '.magic-sql-ai', 'mcp-endpoint.json')
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, '{ broken', 'utf8')
    const r = resolveEndpoint({ env: {}, homeDir: tmpRoot })
    expect(r.endpointFileExists).toBe(true)
    expect(r.endpointFileValid).toBe(false)
    expect(r.endpoint).toBe('')
  })

  it('MAGIC_MCP_ENDPOINT_FILE 可改写文件位置', () => {
    const custom = path.join(tmpRoot, 'custom', 'ep.json')
    fs.mkdirSync(path.dirname(custom), { recursive: true })
    fs.writeFileSync(
      custom,
      JSON.stringify({
        schemaVersion: 1,
        transport: 'streamable-http',
        pid: process.pid,
        instanceId: 'i',
        port: 19999,
        endpoint: 'http://127.0.0.1:19999/api/mcp',
      }),
      'utf8',
    )
    const r = resolveEndpoint({ env: { MAGIC_MCP_ENDPOINT_FILE: custom }, homeDir: tmpRoot })
    expect(r.endpoint).toBe('http://127.0.0.1:19999/api/mcp')
  })
})

describe('classifyEndpointProblem', () => {
  it('无文件无端点 → waiting_for_app', () => {
    const r = resolveEndpoint({ env: {}, homeDir: tmpRoot })
    expect(classifyEndpointProblem(r)).toBe(RUNTIME_STATUS.WAITING_FOR_APP)
  })

  it('文件存在但无效 → stale_endpoint', () => {
    const file = path.join(tmpRoot, '.magic-sql-ai', 'mcp-endpoint.json')
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, '{ broken', 'utf8')
    expect(classifyEndpointProblem(resolveEndpoint({ env: {}, homeDir: tmpRoot }))).toBe(
      RUNTIME_STATUS.STALE_ENDPOINT,
    )
  })

  it('pid 明确不存在 → stale_endpoint', () => {
    // 4 字节内不可能存在的 pid；Windows/POSIX 都会给 ESRCH
    writeEndpointFile(19452, { pid: 999_999_998 })
    expect(classifyEndpointProblem(resolveEndpoint({ env: {}, homeDir: tmpRoot }))).toBe(
      RUNTIME_STATUS.STALE_ENDPOINT,
    )
  })

  it('pid 存活 → ready', () => {
    writeEndpointFile(19452, { pid: process.pid })
    expect(classifyEndpointProblem(resolveEndpoint({ env: {}, homeDir: tmpRoot }))).toBe(RUNTIME_STATUS.READY)
  })

  it('非回环 endpoint → protocol_error', () => {
    const r = resolveEndpoint({ env: { MAGIC_MCP_URL: 'http://198.51.100.9/api/mcp' }, homeDir: tmpRoot })
    expect(classifyEndpointProblem(r)).toBe(RUNTIME_STATUS.PROTOCOL_ERROR)
  })
})

describe('buildHeaders', () => {
  it('固定头齐全', () => {
    const h = buildHeaders({ protocolVersion: '2025-06-18', token: TOKEN, bodyLength: 12 })
    expect(h['Content-Type']).toBe('application/json')
    expect(h.Accept).toBe('application/json, text/event-stream')
    expect(h['MCP-Protocol-Version']).toBe('2025-06-18')
    expect(h['Content-Length']).toBe('12')
    expect(h.Authorization).toBe(`Bearer ${TOKEN}`)
  })

  it('无 token 时完全省略 Authorization，而不是发空 Bearer', () => {
    const h = buildHeaders({ token: '', bodyLength: 2 })
    expect('Authorization' in h).toBe(false)
  })

  it('未指定版本时用默认协商版本', () => {
    expect(buildHeaders({ bodyLength: 2 })['MCP-Protocol-Version']).toBe(DEFAULT_PROTOCOL_VERSION)
  })
})

describe('isNotification / messageId', () => {
  it('无 id 是 notification', () => {
    expect(isNotification({ jsonrpc: '2.0', method: 'notifications/initialized' })).toBe(true)
    expect(isNotification({ jsonrpc: '2.0', id: 1, method: 'tools/list' })).toBe(false)
  })

  it('id 为 0 或 null 不算 notification', () => {
    expect(isNotification({ id: 0 })).toBe(false)
    expect(isNotification({ id: null })).toBe(false)
    expect(messageId({ id: 0 })).toBe(0)
  })

  it('字符串 id 原样保留', () => {
    expect(messageId({ id: 'req-7' })).toBe('req-7')
  })
})

describe('mapResponse 状态码矩阵', () => {
  const request = { jsonrpc: '2.0', id: 7, method: 'tools/list' }
  const notification = { jsonrpc: '2.0', method: 'notifications/initialized' }
  const json = { 'content-type': 'application/json' }

  it('200 + JSON 原样转回', () => {
    const payload = { jsonrpc: '2.0', id: 7, result: { tools: [] } }
    const r = mapResponse({
      response: { status: 200, headers: json, body: JSON.stringify(payload) },
      request,
      requestId: 7,
    })
    expect(r.line).toEqual(payload)
  })

  it('200 的 initialize 响应带出协商版本', () => {
    const r = mapResponse({
      response: {
        status: 200,
        headers: json,
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, result: { protocolVersion: '2025-11-25' } }),
      },
      request: { jsonrpc: '2.0', id: 1, method: 'initialize' },
      requestId: 1,
    })
    expect(r.protocolVersion).toBe('2025-11-25')
  })

  it('202 不输出', () => {
    const r = mapResponse({ response: { status: 202, headers: {}, body: '' }, request: notification, requestId: null })
    expect(r.line).toBeNull()
  })

  it('200 + SSE 明确失败而非静默截断', () => {
    const r = mapResponse({
      response: { status: 200, headers: { 'content-type': 'text/event-stream' }, body: 'data: {}\n\n' },
      request,
      requestId: 7,
    })
    expect(r.line.error.data.code).toBe(ERROR_CODES.INVALID_RESPONSE)
    expect(r.line.id).toBe(7)
  })

  it('200 + 非 JSON content type → INVALID_RESPONSE', () => {
    const r = mapResponse({
      response: { status: 200, headers: { 'content-type': 'text/html' }, body: '<html>' },
      request,
      requestId: 7,
    })
    expect(r.line.error.data.code).toBe(ERROR_CODES.INVALID_RESPONSE)
  })

  it('200 + 坏 JSON → INVALID_RESPONSE', () => {
    const r = mapResponse({ response: { status: 200, headers: json, body: '{ broken' }, request, requestId: 7 })
    expect(r.line.error.data.code).toBe(ERROR_CODES.INVALID_RESPONSE)
  })

  it.each([
    [401, ERROR_CODES.AUTH_FAILED],
    [403, ERROR_CODES.AUTH_FAILED],
    [404, ERROR_CODES.BACKEND_UNAVAILABLE],
    [405, ERROR_CODES.INVALID_REQUEST],
    [415, ERROR_CODES.INVALID_REQUEST],
    [400, ERROR_CODES.INVALID_REQUEST],
    [500, ERROR_CODES.UPSTREAM_ERROR],
  ])('HTTP %i → JSON-RPC error，data.code=%s', (status, code) => {
    const r = mapResponse({ response: { status, headers: json, body: '{}' }, request, requestId: 7 })
    expect(r.line.jsonrpc).toBe('2.0')
    expect(r.line.id).toBe(7)
    expect(r.line.error.code).toBe(-32603)
    expect(r.line.error.data.code).toBe(code)
    expect(r.line.error.data.httpStatus).toBe(status)
  })

  it('notification 遇到错误状态码不输出响应', () => {
    for (const status of [400, 401, 403, 500]) {
      const r = mapResponse({ response: { status, headers: json, body: '{}' }, request: notification, requestId: null })
      expect(r.line).toBeNull()
    }
  })

  it('错误消息里的 token 被脱敏', () => {
    const r = mapResponse({
      response: { status: 400, headers: json, body: `{"authorization":"Bearer ${TOKEN}"}` },
      request,
      requestId: 7,
    })
    expect(JSON.stringify(r.line)).not.toContain(TOKEN)
  })
})

describe('describeHttpFailure 文案', () => {
  it('401 指向重启应用或设置 MAGIC_MCP_TOKEN', () => {
    expect(describeHttpFailure(401, '').message).toMatch(/MAGIC_MCP_TOKEN/)
  })

  it('404 指出后端可能过旧', () => {
    expect(describeHttpFailure(404, '').message).toMatch(/too old/)
  })
})

describe('redactText', () => {
  it.each([
    ['Bearer 令牌', `Authorization: Bearer ${TOKEN}`],
    ['token= 形式', `token=${TOKEN}`],
    ['JSON authToken', `{"authToken":"${TOKEN}"}`],
    ['X-MCP-Token 头', `X-MCP-Token: ${TOKEN}`],
  ])('%s 被脱敏', (_label, text) => {
    expect(redactText(text)).not.toContain(TOKEN)
  })

  it('sk- 开头的 AI key 被脱敏', () => {
    expect(redactText('key sk-abcdef1234567890')).not.toContain('sk-abcdef1234567890')
  })

  it('连接串密码被脱敏', () => {
    expect(redactText('jdbc:mysql://root:s3cr3tPass@host:3306/db')).not.toContain('s3cr3tPass')
  })

  it('长文本快速返回（无灾难性回溯）', () => {
    const start = Date.now()
    redactText('a'.repeat(60_000))
    expect(Date.now() - start).toBeLessThan(1_000)
  })

  it('null/undefined 返回空串', () => {
    expect(redactText(null)).toBe('')
    expect(redactText(undefined)).toBe('')
  })
})

describe('runSelfTest', () => {
  it('报告 RunAsNode 与 endpoint 解析结果，且不含 token', () => {
    writeEndpointFile(19452)
    const report = runSelfTest({ argv: [], env: { ELECTRON_RUN_AS_NODE: '1' }, homeDir: tmpRoot })
    expect(report.runAsNode).toBe(true)
    expect(report.endpointResolved).toBe(true)
    expect(report.hasAuthToken).toBe(true)
    expect(JSON.stringify(report)).not.toContain(TOKEN)
  })

  it('说明自检不等于 initialize 握手', () => {
    expect(runSelfTest({ argv: [], env: {}, homeDir: tmpRoot }).note).toMatch(/does not perform/)
  })
})

// ---------------------------------------------------------------------------
// 集成：真实临时 HTTP 服务（§19.2）
// ---------------------------------------------------------------------------

interface Captured {
  headers: http.IncomingHttpHeaders
  body: string
}

async function startServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse, body: string) => void,
): Promise<{ port: number; captured: Captured[]; close: () => Promise<void> }> {
  const captured: Captured[] = []
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c) => chunks.push(c as Buffer))
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8')
      captured.push({ headers: req.headers, body })
      handler(req, res, body)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as { port: number }).port
  return {
    port,
    captured,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

function jsonReply(res: http.ServerResponse, status: number, payload: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(payload))
}

// port 不进 BridgeSession：endpoint 由 tmpRoot 下的 endpoint 文件发现。
// 仍保留该形参，让每个调用点显式写出连的是哪个服务器。
function makeSession(_port: number, out: string[], env: Record<string, string> = {}) {
  return new BridgeSession({
    argv: [],
    env: { ...env },
    homeDir: tmpRoot,
    write: (line: string) => out.push(line),
    timeoutMs: 3_000,
  })
}

describe('BridgeSession 集成', () => {
  it('转发请求并把响应写回 stdout 单行', async () => {
    const srv = await startServer((_req, res) => jsonReply(res, 200, { jsonrpc: '2.0', id: 1, result: { tools: [] } }))
    writeEndpointFile(srv.port)
    const out: string[] = []
    const session = makeSession(srv.port, out)
    await session.handleChunk('{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n')
    await srv.close()

    expect(out).toHaveLength(1)
    expect(out[0]).not.toContain('\n')
    expect(JSON.parse(out[0])).toEqual({ jsonrpc: '2.0', id: 1, result: { tools: [] } })
    expect(session.status).toBe(RUNTIME_STATUS.READY)
  })

  it('携带 endpoint 文件里的 token 与固定协议头', async () => {
    const srv = await startServer((_req, res) => jsonReply(res, 200, { jsonrpc: '2.0', id: 1, result: {} }))
    writeEndpointFile(srv.port)
    await makeSession(srv.port, []).handleChunk('{"jsonrpc":"2.0","id":1,"method":"ping"}\n')
    await srv.close()

    const h = srv.captured[0].headers
    expect(h.authorization).toBe(`Bearer ${TOKEN}`)
    expect(h.accept).toBe('application/json, text/event-stream')
    expect(h['content-type']).toBe('application/json')
    expect(h['mcp-protocol-version']).toBe(DEFAULT_PROTOCOL_VERSION)
  })

  it('initialize 协商到的版本用于后续请求头', async () => {
    const srv = await startServer((_req, res) =>
      jsonReply(res, 200, { jsonrpc: '2.0', id: 1, result: { protocolVersion: '2025-11-25' } }),
    )
    writeEndpointFile(srv.port)
    const session = makeSession(srv.port, [])
    await session.handleChunk('{"jsonrpc":"2.0","id":1,"method":"initialize"}\n')
    await session.handleChunk('{"jsonrpc":"2.0","id":2,"method":"tools/list"}\n')
    await srv.close()

    expect(srv.captured[0].headers['mcp-protocol-version']).toBe(DEFAULT_PROTOCOL_VERSION)
    expect(srv.captured[1].headers['mcp-protocol-version']).toBe('2025-11-25')
  })

  it('202 不产生 stdout 输出', async () => {
    const srv = await startServer((_req, res) => {
      res.writeHead(202)
      res.end()
    })
    writeEndpointFile(srv.port)
    const out: string[] = []
    await makeSession(srv.port, out).handleChunk('{"jsonrpc":"2.0","method":"notifications/initialized"}\n')
    await srv.close()
    expect(out).toEqual([])
  })

  it('多行一次到达时按序转发且响应有序', async () => {
    const srv = await startServer((_req, res, body) => {
      const id = JSON.parse(body).id
      jsonReply(res, 200, { jsonrpc: '2.0', id, result: { seq: id } })
    })
    writeEndpointFile(srv.port)
    const out: string[] = []
    await makeSession(srv.port, out).handleChunk(
      '{"jsonrpc":"2.0","id":1,"method":"a"}\n{"jsonrpc":"2.0","id":2,"method":"b"}\n{"jsonrpc":"2.0","id":3,"method":"c"}\n',
    )
    await srv.close()
    expect(out.map((l) => JSON.parse(l).id)).toEqual([1, 2, 3])
  })

  it('stdin 上的坏 JSON 回 -32700 且不发 HTTP 请求', async () => {
    const srv = await startServer((_req, res) => jsonReply(res, 200, {}))
    writeEndpointFile(srv.port)
    const out: string[] = []
    await makeSession(srv.port, out).handleChunk('{ not json\n')
    await srv.close()
    expect(JSON.parse(out[0]).error.code).toBe(-32700)
    expect(srv.captured).toHaveLength(0)
  })

  it('401 → auth_failed 状态 + 可诊断错误', async () => {
    const srv = await startServer((_req, res) => {
      res.writeHead(401, { 'Content-Type': 'application/json', 'WWW-Authenticate': 'Bearer realm="mcp"' })
      res.end('{}')
    })
    writeEndpointFile(srv.port)
    const out: string[] = []
    const session = makeSession(srv.port, out)
    await session.handleChunk('{"jsonrpc":"2.0","id":5,"method":"tools/list"}\n')
    await srv.close()

    const err = JSON.parse(out[0])
    expect(err.id).toBe(5)
    expect(err.error.data.code).toBe(ERROR_CODES.AUTH_FAILED)
    expect(session.status).toBe(RUNTIME_STATUS.AUTH_FAILED)
    expect(session.diagnostics().lastErrorCode).toBe(ERROR_CODES.AUTH_FAILED)
  })

  it('连接被拒 → MCP_BACKEND_UNAVAILABLE', async () => {
    // 先起再关，拿到一个确定没人监听的端口
    const srv = await startServer((_req, res) => jsonReply(res, 200, {}))
    const deadPort = srv.port
    await srv.close()
    writeEndpointFile(deadPort)

    const out: string[] = []
    const session = makeSession(deadPort, out)
    await session.handleChunk('{"jsonrpc":"2.0","id":8,"method":"tools/list"}\n')

    const err = JSON.parse(out[0])
    expect(err.error.data.code).toBe(ERROR_CODES.BACKEND_UNAVAILABLE)
    expect(session.status).toBe(RUNTIME_STATUS.BACKEND_UNREACHABLE)
  })

  it('请求超时 → MCP_BACKEND_UNAVAILABLE', async () => {
    const srv = await startServer(() => {
      /* 永不响应 */
    })
    writeEndpointFile(srv.port)
    const out: string[] = []
    const session = new BridgeSession({
      env: {},
      homeDir: tmpRoot,
      write: (l: string) => out.push(l),
      timeoutMs: 150,
    })
    await session.handleChunk('{"jsonrpc":"2.0","id":9,"method":"tools/list"}\n')
    await srv.close()
    expect(JSON.parse(out[0]).error.data.code).toBe(ERROR_CODES.BACKEND_UNAVAILABLE)
  })

  it('endpoint 缺失时给出已检查路径且不阻塞', async () => {
    const out: string[] = []
    const session = new BridgeSession({
      env: {},
      homeDir: tmpRoot,
      write: (l: string) => out.push(l),
    })
    await session.ensureEndpoint({ waitMs: 0 })
    await session.handleLine('{"jsonrpc":"2.0","id":1,"method":"tools/list"}')

    const err = JSON.parse(out[0])
    expect(err.error.data.code).toBe(ERROR_CODES.BACKEND_UNAVAILABLE)
    expect(err.error.message).toContain('mcp-endpoint.json')
    expect(session.status).toBe(RUNTIME_STATUS.WAITING_FOR_APP)
  })

  it('endpoint 文件晚于 bridge 出现时能等到', async () => {
    const srv = await startServer((_req, res) => jsonReply(res, 200, { jsonrpc: '2.0', id: 1, result: {} }))
    const session = new BridgeSession({ env: {}, homeDir: tmpRoot, write: () => {} })
    setTimeout(() => writeEndpointFile(srv.port), 200)
    const resolved = await session.ensureEndpoint({ waitMs: 5_000 })
    await srv.close()
    expect(resolved.endpoint).toBe(`http://127.0.0.1:${srv.port}/api/mcp`)
  })

  it('超限行被丢弃并回 LINE_TOO_LARGE，后续消息仍可用', async () => {
    const srv = await startServer((_req, res) => jsonReply(res, 200, { jsonrpc: '2.0', id: 2, result: {} }))
    writeEndpointFile(srv.port)
    const out: string[] = []
    const session = new BridgeSession({
      env: {},
      homeDir: tmpRoot,
      write: (l: string) => out.push(l),
      maxLineBytes: 128,
    })
    await session.handleChunk(`{"jsonrpc":"2.0","id":1,"padding":"${'x'.repeat(500)}"}\n`)
    await session.handleChunk('{"jsonrpc":"2.0","id":2,"method":"ping"}\n')
    await srv.close()

    expect(JSON.parse(out[0]).error.data.code).toBe(ERROR_CODES.LINE_TOO_LARGE)
    expect(JSON.parse(out[1]).id).toBe(2)
  })

  it('finish 处理无换行结尾的最后一条消息', async () => {
    const srv = await startServer((_req, res) => jsonReply(res, 200, { jsonrpc: '2.0', id: 42, result: {} }))
    writeEndpointFile(srv.port)
    const out: string[] = []
    const session = makeSession(srv.port, out)
    await session.handleChunk('{"jsonrpc":"2.0","id":42,"method":"ping"}')
    expect(out).toEqual([])
    await session.finish()
    await srv.close()
    expect(JSON.parse(out[0]).id).toBe(42)
  })

  it('diagnostics 不含 token', async () => {
    writeEndpointFile(19452)
    const session = new BridgeSession({ env: {}, homeDir: tmpRoot, write: () => {} })
    const diag = session.diagnostics()
    expect(diag.hasAuthToken).toBe(true)
    expect(JSON.stringify(diag)).not.toContain(TOKEN)
    expect(diag).toMatchObject({ endpointFile: expect.stringContaining('mcp-endpoint.json') })
    expect(diag.checkedAt).toBeTruthy()
  })

  it('MAGIC_MCP_URL 可绕过文件直连（开发/诊断路径）', async () => {
    const srv = await startServer((_req, res) => jsonReply(res, 200, { jsonrpc: '2.0', id: 1, result: { ok: true } }))
    const out: string[] = []
    const session = new BridgeSession({
      env: { MAGIC_MCP_URL: `http://127.0.0.1:${srv.port}/api/mcp` },
      homeDir: tmpRoot,
      write: (l: string) => out.push(l),
    })
    await session.handleChunk('{"jsonrpc":"2.0","id":1,"method":"ping"}\n')
    await srv.close()
    expect(JSON.parse(out[0]).result.ok).toBe(true)
    expect('authorization' in srv.captured[0].headers).toBe(false)
  })
})
