'use strict'

// MCP endpoint 发现文件（主进程侧，纯函数为主，便于单测）。
//
// 为什么需要这个文件：stdio bridge 是一个独立子进程，由 MCP 客户端（Claude Desktop 等）
// 拉起，它无法知道本次 Electron 启动时后端落在哪个端口——端口是动态重试出来的，
// 也无法从命令行拿 token（命令行对同机其他进程可见，且客户端配置是用户手抄的静态文本）。
// 所以主进程在后端 ready 后把"当前 endpoint + 启动凭据"落到用户目录的一个 JSON 文件，
// bridge 启动时读它。
//
// authToken 只是本机启动凭据，这个文件不构成安全边界（同用户进程都能读）。目标是
// 可靠发现 + 避免把 token 写进命令行，不是构建隔离。因此：
// - 不进诊断包（diagnosticBundle 不收集该文件）
// - 不暴露给 renderer（IPC 只回不含 token 的字段）
// - 不进任何日志（写失败只记录路径与错误码）

const fs = require('fs')
const os = require('os')
const path = require('path')
const crypto = require('crypto')

const SCHEMA_VERSION = 1
const ENDPOINT_DIR_NAME = '.magic-sql-ai'
const ENDPOINT_FILE_NAME = 'mcp-endpoint.json'
const TRANSPORT = 'streamable-http'

/** 默认 endpoint 文件路径。homeDir 可注入，便于测试中文/空格路径。 */
function mcpEndpointFilePath(homeDir) {
  const base = homeDir || os.homedir()
  return path.join(base, ENDPOINT_DIR_NAME, ENDPOINT_FILE_NAME)
}

/** 每次 Electron 启动生成一次，用于判定 endpoint 文件归属。 */
function generateInstanceId() {
  return crypto.randomUUID()
}

function isPositiveInt(value) {
  return Number.isInteger(value) && value > 0
}

/**
 * 构造 endpoint 记录。
 *
 * port 与 pid 必须是正整数：写一条 port=0 或 pid=NaN 的记录，bridge 侧只会得到
 * 一个"看起来有效但连不上"的 endpoint，比没有文件更难诊断，所以在写入前就拒绝。
 */
function buildMcpEndpointRecord({
  port,
  pid,
  instanceId,
  authToken,
  serverVersion,
  startedAt,
  now,
} = {}) {
  if (!isPositiveInt(port)) {
    throw new Error(`invalid mcp endpoint port: ${port}`)
  }
  if (!isPositiveInt(pid)) {
    throw new Error(`invalid mcp endpoint pid: ${pid}`)
  }
  if (!instanceId) {
    throw new Error('mcp endpoint instanceId is required')
  }
  const nowIso = (now instanceof Date ? now : new Date()).toISOString()
  const record = {
    schemaVersion: SCHEMA_VERSION,
    transport: TRANSPORT,
    pid,
    instanceId: String(instanceId),
    port,
    endpoint: `http://127.0.0.1:${port}/api/mcp`,
    serverVersion: serverVersion ? String(serverVersion) : '',
    startedAt: startedAt || nowIso,
    updatedAt: nowIso,
  }
  // 无 token 时不写空字符串字段：bridge 的 token 解析按"字段存在即使用"处理，
  // 空串会让它发出 `Authorization: Bearer `（空值）而不是省略该头。
  if (authToken) {
    record.authToken = String(authToken)
  }
  return record
}

/**
 * 原子写入：先写同目录临时文件再 rename。
 *
 * 必须同目录——跨卷 rename 在 Windows 上会失败退化成 copy，失去原子性。
 * bridge 可能在任意时刻读这个文件，非原子写会让它读到半条 JSON。
 */
function writeMcpEndpointAtomic(filePath, record) {
  const dir = path.dirname(filePath)
  fs.mkdirSync(dir, { recursive: true })
  const tmpPath = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${Date.now()}.tmp`)
  const json = `${JSON.stringify(record, null, 2)}\n`
  try {
    fs.writeFileSync(tmpPath, json, { encoding: 'utf8', mode: 0o600 })
    fs.renameSync(tmpPath, filePath)
  } catch (e) {
    try {
      fs.unlinkSync(tmpPath)
    } catch {
      // 临时文件清理失败不掩盖原始错误
    }
    throw e
  }
  return filePath
}

/**
 * 读取并校验 endpoint 文件。无效一律返回 null，不抛异常——
 * 调用方（bridge / 诊断）关心的是"能不能用"，不是"为什么坏"，
 * 而坏 JSON 与缺字段在这里没有可区分的处理方式。
 */
function readMcpEndpoint(filePath) {
  let raw
  try {
    raw = fs.readFileSync(filePath, 'utf8')
  } catch {
    return null
  }
  return parseMcpEndpoint(raw)
}

/** 从文本解析记录，便于不落盘测试。 */
function parseMcpEndpoint(raw) {
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  if (parsed.schemaVersion !== SCHEMA_VERSION) return null
  if (!isPositiveInt(parsed.port)) return null
  if (!isPositiveInt(parsed.pid)) return null
  if (!parsed.instanceId || typeof parsed.instanceId !== 'string') return null
  if (!isLoopbackHttpEndpoint(parsed.endpoint)) return null
  return parsed
}

/**
 * endpoint 必须是本机回环 HTTP URL。
 *
 * 解析出 hostname 后精确比对，不做 includes('localhost')——
 * `http://localhost.evil.com/api/mcp` 会通过 includes 检查。
 */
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

/** 归属判定：instanceId 与 pid 都必须匹配才算当前实例的文件。 */
function isMcpEndpointOwnedBy(record, instanceId, pid) {
  if (!record || !instanceId) return false
  if (record.instanceId !== instanceId) return false
  if (pid != null && record.pid !== pid) return false
  return true
}

/**
 * 只在文件属于当前实例时删除。
 *
 * 旧实例退出时不能删掉新实例刚写的文件：用户重启应用时新旧进程有重叠窗口，
 * 旧进程的退出清理如果无条件删除，会把新实例的 endpoint 一并删掉，
 * bridge 随后只能报 waiting_for_app。
 */
function removeMcpEndpointIfOwned(filePath, instanceId, pid) {
  const record = readMcpEndpoint(filePath)
  if (!record) {
    // 文件不存在或已损坏：没有可归属的记录，不动它。损坏文件留给 bridge 做 stale 判定。
    return false
  }
  if (!isMcpEndpointOwnedBy(record, instanceId, pid)) return false
  try {
    fs.unlinkSync(filePath)
    return true
  } catch {
    return false
  }
}

/** 去掉 token 的公开视图，可给 renderer / 诊断使用。 */
function publicEndpointView(record) {
  if (!record) return null
  const { authToken, ...rest } = record
  return { ...rest, hasAuthToken: Boolean(authToken) }
}

module.exports = {
  SCHEMA_VERSION,
  ENDPOINT_DIR_NAME,
  ENDPOINT_FILE_NAME,
  TRANSPORT,
  mcpEndpointFilePath,
  generateInstanceId,
  buildMcpEndpointRecord,
  writeMcpEndpointAtomic,
  readMcpEndpoint,
  parseMcpEndpoint,
  isLoopbackHttpEndpoint,
  isMcpEndpointOwnedBy,
  removeMcpEndpointIfOwned,
  publicEndpointView,
}
