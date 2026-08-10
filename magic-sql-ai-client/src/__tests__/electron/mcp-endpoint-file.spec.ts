import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
// @ts-expect-error - CJS Electron 主进程模块，无类型声明
import { SCHEMA_VERSION, buildMcpEndpointRecord, generateInstanceId, isLoopbackHttpEndpoint, isMcpEndpointOwnedBy, mcpEndpointFilePath, parseMcpEndpoint, publicEndpointView, readMcpEndpoint, removeMcpEndpointIfOwned, writeMcpEndpointAtomic } from '../../../electron/mcpEndpoint.cjs'

let tmpRoot = ''

beforeEach(() => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-endpoint-'))
})

afterEach(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true })
})

function filePathIn(dir: string) {
  return path.join(dir, '.magic-sql-ai', 'mcp-endpoint.json')
}

describe('buildMcpEndpointRecord', () => {
  it('构造完整 schema 字段', () => {
    const now = new Date('2026-07-30T10:00:00.000Z')
    const record = buildMcpEndpointRecord({
      port: 18080,
      pid: 4242,
      instanceId: 'inst-1',
      authToken: 'abcdef0123456789',
      serverVersion: '2026.7.3001',
      now,
    })
    expect(record).toMatchObject({
      schemaVersion: SCHEMA_VERSION,
      transport: 'streamable-http',
      pid: 4242,
      instanceId: 'inst-1',
      port: 18080,
      endpoint: 'http://127.0.0.1:18080/api/mcp',
      authToken: 'abcdef0123456789',
      serverVersion: '2026.7.3001',
      startedAt: '2026-07-30T10:00:00.000Z',
      updatedAt: '2026-07-30T10:00:00.000Z',
    })
  })

  it('endpoint 由端口派生，始终指向回环地址', () => {
    const record = buildMcpEndpointRecord({ port: 19452, pid: 1, instanceId: 'i' })
    expect(record.endpoint).toBe('http://127.0.0.1:19452/api/mcp')
    expect(isLoopbackHttpEndpoint(record.endpoint)).toBe(true)
  })

  it('保留传入的 startedAt，只刷新 updatedAt', () => {
    const record = buildMcpEndpointRecord({
      port: 1,
      pid: 1,
      instanceId: 'i',
      startedAt: '2026-07-30T09:00:00.000Z',
      now: new Date('2026-07-30T09:30:00.000Z'),
    })
    expect(record.startedAt).toBe('2026-07-30T09:00:00.000Z')
    expect(record.updatedAt).toBe('2026-07-30T09:30:00.000Z')
  })

  it('无 token 时不写 authToken 字段（避免 bridge 发出空 Bearer 头）', () => {
    const record = buildMcpEndpointRecord({ port: 1, pid: 1, instanceId: 'i' })
    expect('authToken' in record).toBe(false)
  })

  it.each([
    ['port 为 0', { port: 0, pid: 1, instanceId: 'i' }],
    ['port 非整数', { port: 18080.5, pid: 1, instanceId: 'i' }],
    ['port 为 NaN', { port: Number.NaN, pid: 1, instanceId: 'i' }],
    ['pid 缺失', { port: 1, instanceId: 'i' }],
    ['instanceId 缺失', { port: 1, pid: 1 }],
  ])('%s 时拒绝构造', (_label, args) => {
    expect(() => buildMcpEndpointRecord(args as never)).toThrow()
  })
})

describe('writeMcpEndpointAtomic / readMcpEndpoint', () => {
  it('自动创建父目录并可回读', () => {
    const target = filePathIn(tmpRoot)
    const record = buildMcpEndpointRecord({ port: 18080, pid: 7, instanceId: 'i-1' })
    writeMcpEndpointAtomic(target, record)
    expect(fs.existsSync(target)).toBe(true)
    expect(readMcpEndpoint(target)).toEqual(record)
  })

  it('写入后目录里不残留临时文件（rename 而非 copy）', () => {
    const target = filePathIn(tmpRoot)
    writeMcpEndpointAtomic(target, buildMcpEndpointRecord({ port: 1, pid: 1, instanceId: 'i' }))
    const entries = fs.readdirSync(path.dirname(target))
    expect(entries).toEqual(['mcp-endpoint.json'])
  })

  it('端口重试后的第二次写入覆盖旧记录', () => {
    const target = filePathIn(tmpRoot)
    const instanceId = 'i-1'
    writeMcpEndpointAtomic(target, buildMcpEndpointRecord({ port: 18080, pid: 7, instanceId }))
    writeMcpEndpointAtomic(target, buildMcpEndpointRecord({ port: 19452, pid: 7, instanceId }))
    const record = readMcpEndpoint(target)
    expect(record.port).toBe(19452)
    expect(record.endpoint).toBe('http://127.0.0.1:19452/api/mcp')
  })

  it('落盘内容是完整可解析 JSON，不含半条记录', () => {
    const target = filePathIn(tmpRoot)
    const record = buildMcpEndpointRecord({ port: 18080, pid: 7, instanceId: 'i' })
    writeMcpEndpointAtomic(target, record)
    const raw = fs.readFileSync(target, 'utf8')
    expect(() => JSON.parse(raw)).not.toThrow()
    expect(raw.endsWith('\n')).toBe(true)
  })

  it.each([
    ['中文目录', '数据库工具'],
    ['含空格目录', 'Magic SQL AI'],
    ['类 Windows 用户目录', path.join('Users', 'example-user')],
  ])('%s 下可读写', (_label, segment) => {
    const home = path.join(tmpRoot, segment)
    const target = filePathIn(home)
    const record = buildMcpEndpointRecord({ port: 18080, pid: 9, instanceId: 'i' })
    writeMcpEndpointAtomic(target, record)
    expect(readMcpEndpoint(target)).toEqual(record)
  })

  it('文件不存在时返回 null 而非抛异常', () => {
    expect(readMcpEndpoint(filePathIn(tmpRoot))).toBeNull()
  })
})

describe('parseMcpEndpoint 校验', () => {
  function valid() {
    return buildMcpEndpointRecord({ port: 18080, pid: 7, instanceId: 'i' })
  }

  it('接受合法记录', () => {
    expect(parseMcpEndpoint(JSON.stringify(valid()))).not.toBeNull()
  })

  it.each([
    ['坏 JSON', '{ not json'],
    ['截断 JSON', '{"schemaVersion":1,"port":18'],
    ['空文本', ''],
    ['JSON 数组', '[]'],
    ['JSON null', 'null'],
  ])('%s 视为无效', (_label, raw) => {
    expect(parseMcpEndpoint(raw)).toBeNull()
  })

  it.each([
    ['未知 schemaVersion', { schemaVersion: 2 }],
    ['缺 port', { port: undefined }],
    ['port 为 0', { port: 0 }],
    ['缺 pid', { pid: undefined }],
    ['缺 instanceId', { instanceId: undefined }],
    ['instanceId 非字符串', { instanceId: 123 }],
    ['缺 endpoint', { endpoint: undefined }],
    ['endpoint 非回环', { endpoint: 'http://198.51.100.5:18080/api/mcp' }],
    ['endpoint 为 localhost 子域伪装', { endpoint: 'http://localhost.evil.com/api/mcp' }],
  ])('%s 视为无效', (_label, patch) => {
    const raw = JSON.stringify({ ...valid(), ...patch })
    expect(parseMcpEndpoint(raw)).toBeNull()
  })
})

describe('isLoopbackHttpEndpoint', () => {
  it.each(['http://127.0.0.1:18080/api/mcp', 'http://localhost:3000/api/mcp', 'http://[::1]:1/api/mcp'])(
    '接受 %s',
    (url) => {
      expect(isLoopbackHttpEndpoint(url)).toBe(true)
    },
  )

  it.each([
    'http://localhost.evil.com/api/mcp',
    'http://127.0.0.1.evil.com/api/mcp',
    'http://203.0.113.10:18080/api/mcp',
    'file:///C:/api/mcp',
    'not-a-url',
    '',
  ])('拒绝 %s', (url) => {
    expect(isLoopbackHttpEndpoint(url)).toBe(false)
  })
})

describe('归属判定与清理', () => {
  it('instanceId 与 pid 同时匹配才算归属', () => {
    const record = buildMcpEndpointRecord({ port: 1, pid: 100, instanceId: 'i-1' })
    expect(isMcpEndpointOwnedBy(record, 'i-1', 100)).toBe(true)
    expect(isMcpEndpointOwnedBy(record, 'i-1', 200)).toBe(false)
    expect(isMcpEndpointOwnedBy(record, 'i-2', 100)).toBe(false)
    expect(isMcpEndpointOwnedBy(null, 'i-1', 100)).toBe(false)
  })

  it('归属匹配时删除文件', () => {
    const target = filePathIn(tmpRoot)
    writeMcpEndpointAtomic(target, buildMcpEndpointRecord({ port: 1, pid: 100, instanceId: 'i-1' }))
    expect(removeMcpEndpointIfOwned(target, 'i-1', 100)).toBe(true)
    expect(fs.existsSync(target)).toBe(false)
  })

  it('旧实例退出不会删掉新实例写的文件', () => {
    const target = filePathIn(tmpRoot)
    // 新实例已覆盖写入
    writeMcpEndpointAtomic(target, buildMcpEndpointRecord({ port: 19452, pid: 222, instanceId: 'new' }))
    // 旧实例执行退出清理
    expect(removeMcpEndpointIfOwned(target, 'old', 111)).toBe(false)
    expect(readMcpEndpoint(target).instanceId).toBe('new')
  })

  it('文件不存在时清理返回 false 且不抛异常', () => {
    expect(removeMcpEndpointIfOwned(filePathIn(tmpRoot), 'i', 1)).toBe(false)
  })

  it('损坏文件不被清理，留给 bridge 做 stale 判定', () => {
    const target = filePathIn(tmpRoot)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, '{ broken', 'utf8')
    expect(removeMcpEndpointIfOwned(target, 'i', 1)).toBe(false)
    expect(fs.existsSync(target)).toBe(true)
  })

  it('generateInstanceId 每次不同', () => {
    expect(generateInstanceId()).not.toBe(generateInstanceId())
  })
})

describe('token 不外泄', () => {
  it('publicEndpointView 去掉 authToken，只留布尔标记', () => {
    const record = buildMcpEndpointRecord({
      port: 18080,
      pid: 7,
      instanceId: 'i',
      authToken: 'deadbeefdeadbeef',
    })
    const view = publicEndpointView(record)
    expect('authToken' in view).toBe(false)
    expect(view.hasAuthToken).toBe(true)
    expect(JSON.stringify(view)).not.toContain('deadbeefdeadbeef')
  })

  it('无 token 时 hasAuthToken 为 false', () => {
    const view = publicEndpointView(buildMcpEndpointRecord({ port: 1, pid: 1, instanceId: 'i' }))
    expect(view.hasAuthToken).toBe(false)
  })

  it('publicEndpointView(null) 返回 null', () => {
    expect(publicEndpointView(null)).toBeNull()
  })
})

describe('mcpEndpointFilePath', () => {
  it('拼到 .magic-sql-ai/mcp-endpoint.json', () => {
    expect(mcpEndpointFilePath('C:\\Users\\example-user')).toBe(
      path.join('C:\\Users\\example-user', '.magic-sql-ai', 'mcp-endpoint.json'),
    )
  })

  it('未传 homeDir 时回落到 os.homedir()', () => {
    expect(mcpEndpointFilePath()).toBe(
      path.join(os.homedir(), '.magic-sql-ai', 'mcp-endpoint.json'),
    )
  })
})
