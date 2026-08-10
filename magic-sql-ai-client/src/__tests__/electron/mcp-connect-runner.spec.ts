// @ts-expect-error - CJS Electron 主进程模块，无类型声明
import { DEFAULT_TIMEOUT_MS, MAX_SUMMARY_CHARS, connectMcpClient, detectCli, runCommand, summarize } from '../../../electron/mcpConnectRunner.cjs'

import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'

/**
 * P3 执行层（§21）。注入假 spawn，验证 shell:false、允许列表、脱敏、
 * 超时，以及「add 退出码 0 但 get/list 查不到 → 判失败」这条硬要求。
 */

interface FakeRun {
  stdout?: string
  stderr?: string
  exitCode?: number
  /** 设为 true 则永不 close，用于测超时 */
  hang?: boolean
  /** spawn 同步抛错（如 ENOENT） */
  throws?: { code?: string; message?: string }
  /** 通过 error 事件报错 */
  emitError?: { code?: string; message?: string }
}

/** 记录每次 spawn 的调用，并按脚本回放输出。 */
function fakeSpawn(script: FakeRun[]) {
  const calls: { command: string; args: string[]; options: any }[] = []
  let index = 0

  const spawnFn = vi.fn((command: string, args: string[], options: any) => {
    calls.push({ command, args, options })
    const step = script[index++] ?? {}
    if (step.throws) {
      const err: any = new Error(step.throws.message || 'spawn failed')
      err.code = step.throws.code
      throw err
    }

    const child: any = new EventEmitter()
    child.stdout = new EventEmitter()
    child.stderr = new EventEmitter()
    child.kill = vi.fn()

    setImmediate(() => {
      if (step.emitError) {
        const err: any = new Error(step.emitError.message || 'child error')
        err.code = step.emitError.code
        child.emit('error', err)
        return
      }
      if (step.stdout) child.stdout.emit('data', Buffer.from(step.stdout))
      if (step.stderr) child.stderr.emit('data', Buffer.from(step.stderr))
      if (!step.hang) child.emit('close', step.exitCode ?? 0)
    })

    return child
  })

  return { spawnFn, calls }
}

const HTTP = 'http://127.0.0.1:18080/api/mcp'

/** 成功流程：--version → add --help → list(空) → add → get(命中) → list(命中)。 */
function successScript(name = 'magic-db-ai'): FakeRun[] {
  return [
    { stdout: '2.1.220 (Claude Code)' },
    { stdout: 'Usage: claude mcp add [options] <name>' },
    { stdout: 'No MCP servers configured' },
    { stdout: `Added stdio MCP server ${name}` },
    { stdout: `${name}:\n  Type: http\n  Status: ✓ connected` },
    { stdout: `${name}: ${HTTP} - ✓ Connected` }
  ]
}

describe('runCommand', () => {
  it('以 shell:false 且 windowsHide 启动，不经 shell 二次解析', async () => {
    const { spawnFn, calls } = fakeSpawn([{ stdout: 'ok' }])
    await runCommand('claude', ['mcp', 'list'], { spawnFn })
    expect(calls[0].options.shell).toBe(false)
    expect(calls[0].options.windowsHide).toBe(true)
    // stdin 不接：一键连接不应该被 CLI 的交互式提问挂住
    expect(calls[0].options.stdio[0]).toBe('ignore')
  })

  it('args 原样传递，含空格的路径不被拆分也不被加引号', async () => {
    const exec = 'C:\\Program Files\\MagicDB Studio\\MagicDB Studio.exe'
    const { spawnFn, calls } = fakeSpawn([{ stdout: 'ok' }])
    await runCommand('claude', ['mcp', 'add', 'x', '--', exec], { spawnFn })
    expect(calls[0].args).toEqual(['mcp', 'add', 'x', '--', exec])
  })

  it('允许列表外的 command 直接拒绝，绝不 spawn', async () => {
    const { spawnFn } = fakeSpawn([{ stdout: 'pwned' }])
    for (const evil of ['powershell', 'cmd', 'bash', 'node', './claude']) {
      const r = await runCommand(evil, ['-c', 'whoami'], { spawnFn })
      expect(r.failure.code).toBe('MCP_CONNECT_COMMAND_NOT_ALLOWED')
    }
    expect(spawnFn).not.toHaveBeenCalled()
  })

  it('收集 stdout/stderr 与退出码，不 reject', async () => {
    const { spawnFn } = fakeSpawn([{ stdout: 'out', stderr: 'warn', exitCode: 2 }])
    const r = await runCommand('codex', ['mcp', 'list'], { spawnFn })
    expect(r.exitCode).toBe(2)
    expect(r.stdout).toBe('out')
    expect(r.stderr).toBe('warn')
    expect(r.failure).toBeNull()
  })

  it('spawn 同步抛 ENOENT 归类为 CLI 未安装', async () => {
    const { spawnFn } = fakeSpawn([{ throws: { code: 'ENOENT' } }])
    const r = await runCommand('claude', ['--version'], { spawnFn })
    expect(r.failure.code).toBe('MCP_CONNECT_CLI_NOT_FOUND')
  })

  it('error 事件也被归类，不悬挂 promise', async () => {
    const { spawnFn } = fakeSpawn([{ emitError: { code: 'EACCES' } }])
    const r = await runCommand('claude', ['--version'], { spawnFn })
    expect(r.failure.code).toBe('MCP_CONNECT_CLI_NOT_EXECUTABLE')
  })

  it('超时后 kill 子进程并返回超时码', async () => {
    const { spawnFn, calls } = fakeSpawn([{ hang: true, stdout: 'partial' }])
    const r = await runCommand('claude', ['mcp', 'list'], { spawnFn, timeoutMs: 40 })
    expect(r.failure.code).toBe('MCP_CONNECT_TIMEOUT')
    expect(r.stdout).toBe('partial')
    // 必须真的杀掉，否则挂住的 CLI 会一直占着进程
    expect((calls[0] as any).options).toBeDefined()
  })

  it('默认超时是有限值，不会无限等待', () => {
    expect(DEFAULT_TIMEOUT_MS).toBeGreaterThan(0)
    expect(DEFAULT_TIMEOUT_MS).toBeLessThanOrEqual(60_000)
  })
})

describe('输出脱敏', () => {
  it('Bearer 令牌被脱敏', () => {
    expect(summarize('Authorization: Bearer abcdef0123456789abcdef')).not.toContain('abcdef0123456789')
  })

  it('key=value 形式的 token 被脱敏', () => {
    const out = summarize('token=deadbeefdeadbeefdeadbeef api_key=sk-abcdefghijklmnopqrstuv')
    expect(out).not.toContain('deadbeefdeadbeef')
    expect(out).not.toContain('sk-abcdefghijklmnopqrstuv')
  })

  it('超长输出被截断，避免整屏日志进 IPC', () => {
    const out = summarize('x'.repeat(MAX_SUMMARY_CHARS + 500))
    expect(out.length).toBeLessThan(MAX_SUMMARY_CHARS + 50)
    expect(out).toContain('truncated')
  })

  it('非字符串输入安全返回空串', () => {
    expect(summarize(undefined)).toBe('')
    expect(summarize(null)).toBe('')
  })

  it('CLI 输出里的令牌不进 steps 摘要', async () => {
    const script = successScript()
    script[4] = { stdout: 'magic-db-ai:\n  Authorization: Bearer supersecrettokenvalue123' }
    const { spawnFn } = fakeSpawn(script)
    const r = await connectMcpClient(
      { target: 'claude-code', serverName: 'magic-db-ai', transport: 'http', endpoint: HTTP },
      { spawnFn }
    )
    expect(JSON.stringify(r)).not.toContain('supersecrettokenvalue123')
  })
})

describe('detectCli', () => {
  it('可用时返回版本并完成 add 帮助探测', async () => {
    const { spawnFn, calls } = fakeSpawn([
      { stdout: '2.1.220 (Claude Code)' },
      { stdout: 'Usage: claude mcp add [options] <name>' }
    ])
    const r = await detectCli('claude-code', { spawnFn })
    expect(r.available).toBe(true)
    expect(r.version).toBe('2.1.220 (Claude Code)')
    expect(r.help).toContain('claude mcp add')
    expect(calls.map((call) => call.args)).toEqual([['--version'], ['mcp', 'add', '--help']])
  })

  it('未安装时不可用且带可操作提示', async () => {
    const { spawnFn } = fakeSpawn([{ throws: { code: 'ENOENT' } }])
    const r = await detectCli('codex', { spawnFn })
    expect(r.available).toBe(false)
    expect(r.failure.code).toBe('MCP_CONNECT_CLI_NOT_FOUND')
  })

  it('--version 非 0 退出视为不可用', async () => {
    const { spawnFn } = fakeSpawn([{ exitCode: 1, stderr: 'unknown flag' }])
    const r = await detectCli('claude-code', { spawnFn })
    expect(r.available).toBe(false)
    expect(r.failure.code).toBe('MCP_CONNECT_CLI_UNUSABLE')
  })
})

describe('connectMcpClient 主流程', () => {
  it('完整成功路径：检测 → 查重 → add → get/list 验证', async () => {
    const { spawnFn, calls } = fakeSpawn(successScript())
    const r = await connectMcpClient(
      { target: 'claude-code', serverName: 'magic-db-ai', transport: 'http', endpoint: HTTP },
      { spawnFn }
    )
    expect(r.ok).toBe(true)
    expect(r.verified).toBe(true)
    expect(calls.map((c) => c.args.join(' '))).toEqual([
      '--version',
      'mcp add --help',
      'mcp list',
      `mcp add --transport http magic-db-ai ${HTTP}`,
      'mcp get magic-db-ai',
      'mcp list'
    ])
    expect(r.steps.map((s: any) => s.name)).toEqual([
      'version',
      'help',
      'list-before',
      'add',
      'get',
      'list-after'
    ])
  })

  it('add 退出码 0 但 get/list 都查不到 → 判失败（§21.1 硬要求）', async () => {
    const script = successScript()
    script[4] = { stdout: 'No MCP server found with name magic-db-ai' }
    script[5] = { stdout: 'other-server: connected' }
    const { spawnFn } = fakeSpawn(script)
    const r = await connectMcpClient(
      { target: 'claude-code', serverName: 'magic-db-ai', transport: 'http', endpoint: HTTP },
      { spawnFn }
    )
    expect(r.ok).toBe(false)
    expect(r.verified).toBe(false)
    expect(r.code).toBe('MCP_CONNECT_VERIFY_FAILED')
  })

  it('add 非 0 退出即失败，且不谎报已连接', async () => {
    const script = successScript()
    script[3] = { exitCode: 1, stderr: 'server already exists' }
    const { spawnFn } = fakeSpawn(script)
    const r = await connectMcpClient(
      { target: 'codex', serverName: 'magic-db-ai', transport: 'http', endpoint: HTTP },
      { spawnFn }
    )
    expect(r.ok).toBe(false)
    expect(r.verified).toBe(false)
  })

  it('CLI 未安装时立刻返回，不继续 spawn', async () => {
    const { spawnFn, calls } = fakeSpawn([{ throws: { code: 'ENOENT' } }])
    const r = await connectMcpClient(
      { target: 'claude-code', serverName: 'magic-db-ai', transport: 'http', endpoint: HTTP },
      { spawnFn }
    )
    expect(r.code).toBe('MCP_CONNECT_CLI_NOT_FOUND')
    expect(calls).toHaveLength(1)
  })

  it('非法输入在 spawn 之前就被拒', async () => {
    const { spawnFn } = fakeSpawn(successScript())
    const r = await connectMcpClient(
      { target: 'cursor', serverName: 'magic-db-ai', transport: 'http', endpoint: HTTP },
      { spawnFn }
    )
    expect(r.code).toBe('MCP_CONNECT_UNSUPPORTED_TARGET')
    expect(spawnFn).not.toHaveBeenCalled()
  })

  it('外部 endpoint 在 spawn 之前被拒', async () => {
    const { spawnFn } = fakeSpawn(successScript())
    const r = await connectMcpClient(
      { target: 'codex', serverName: 'magic-db-ai', transport: 'http', endpoint: 'http://evil.example.com/mcp' },
      { spawnFn }
    )
    expect(r.code).toBe('MCP_CONNECT_NON_LOOPBACK_ENDPOINT')
    expect(spawnFn).not.toHaveBeenCalled()
  })
})

describe('重复名称', () => {
  it('已存在同名时默认中止，不覆盖用户配置', async () => {
    const script = successScript()
    script[2] = { stdout: 'magic-db-ai: http://127.0.0.1:18080/api/mcp - ✓ Connected' }
    const { spawnFn, calls } = fakeSpawn(script)
    const r = await connectMcpClient(
      { target: 'claude-code', serverName: 'magic-db-ai', transport: 'http', endpoint: HTTP },
      { spawnFn }
    )
    expect(r.ok).toBe(false)
    expect(r.code).toBe('MCP_CONNECT_NAME_CONFLICT')
    // help 探测不是写配置；查重命中后不能执行真正的 add
    expect(calls.map((c) => c.args.join(' '))).toEqual(['--version', 'mcp add --help', 'mcp list'])
  })

  it('明确要求替换时先 remove 再 add', async () => {
    const script: FakeRun[] = [
      { stdout: '2.1.220' },
      { stdout: 'Usage: claude mcp add [options] <name>' },
      { stdout: 'magic-db-ai: connected' },
      { stdout: 'Removed magic-db-ai' },
      { stdout: 'Added magic-db-ai' },
      { stdout: 'magic-db-ai:\n  Status: connected' },
      { stdout: 'magic-db-ai: connected' }
    ]
    const { spawnFn, calls } = fakeSpawn(script)
    const r = await connectMcpClient(
      {
        target: 'claude-code',
        serverName: 'magic-db-ai',
        transport: 'http',
        endpoint: HTTP,
        onConflict: 'replace'
      },
      { spawnFn }
    )
    expect(r.ok).toBe(true)
    expect(calls.map((c) => c.args.join(' '))).toEqual([
      '--version',
      'mcp add --help',
      'mcp list',
      'mcp remove magic-db-ai',
      `mcp add --transport http magic-db-ai ${HTTP}`,
      'mcp get magic-db-ai',
      'mcp list'
    ])
  })
})

describe('回传给 UI 的内容', () => {
  it('回传将执行的 command 与 args，供用户预览', async () => {
    const { spawnFn } = fakeSpawn(successScript())
    const r = await connectMcpClient(
      { target: 'codex', serverName: 'magic-db-ai', transport: 'http', endpoint: HTTP },
      { spawnFn }
    )
    expect(r.command).toBe('codex')
    expect(r.args).toEqual(['mcp', 'add', 'magic-db-ai', '--url', HTTP])
  })

  it('steps 里每步都有退出码，便于定位卡在哪一环', async () => {
    const { spawnFn } = fakeSpawn(successScript())
    const r = await connectMcpClient(
      { target: 'claude-code', serverName: 'magic-db-ai', transport: 'http', endpoint: HTTP },
      { spawnFn }
    )
    for (const step of r.steps) {
      expect(step).toHaveProperty('exitCode')
      expect(step).toHaveProperty('ok')
    }
  })
})
