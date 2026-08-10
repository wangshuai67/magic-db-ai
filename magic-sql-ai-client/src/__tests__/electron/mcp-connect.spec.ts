// @ts-expect-error - CJS Electron 主进程模块，无类型声明
import { CLAUDE_SCOPES, COMMAND_ALLOWLIST, CONNECT_TARGETS, DEFAULT_SERVER_NAME, McpConnectError, buildAddArgs, buildHelpArgs, buildRemoveArgs, buildVerifyArgs, buildVersionArgs, classifySpawnFailure, evaluateConnectResult, isAllowedCommand, isConnectTarget, mentionsServer, planForExistingServer, resolveCommand } from '../../../electron/mcpConnect.cjs'

import { describe, expect, it } from 'vitest'

/**
 * P3 一键连接纯函数（§21.2）。
 *
 * 参数形态基线来自实测 `--help`（claude 2.1.220 / codex-cli 0.132.0）：
 *   claude mcp add [options] <name> <commandOrUrl> [args...]
 *   codex  mcp add [OPTIONS] <NAME> (--url <URL> | -- <COMMAND>...)
 */

const HTTP = 'http://127.0.0.1:18080/api/mcp'
const EXEC_WIN = 'C:\\Users\\me\\AppData\\Local\\Programs\\magic-sql-ai-client\\MagicDB Studio.exe'
const BRIDGE_WIN =
  'C:\\Users\\me\\AppData\\Local\\Programs\\magic-sql-ai-client\\resources\\mcp-bridge\\mcp-stdio.cjs'

describe('command 允许列表', () => {
  it('只放出已实测官方入口的两个 target', () => {
    expect(CONNECT_TARGETS).toEqual(['claude-code', 'codex'])
  })

  it('Cursor / VS Code 未实测，不在允许列表内', () => {
    for (const target of ['cursor', 'vscode', 'claude-desktop', 'trae', 'generic']) {
      expect(isConnectTarget(target)).toBe(false)
      expect(() => resolveCommand(target)).toThrow(/unsupported connect target/)
    }
  })

  it('target 映射到裸命令名，由 PATH 解析', () => {
    expect(resolveCommand('claude-code')).toBe('claude')
    expect(resolveCommand('codex')).toBe('codex')
    expect(Object.values(COMMAND_ALLOWLIST)).toEqual(['claude', 'codex'])
  })

  it('renderer 传任意可执行文件名都不被接受', () => {
    for (const evil of ['powershell', 'cmd', 'bash', 'node', 'C:\\Windows\\System32\\cmd.exe', '', null, undefined]) {
      expect(isAllowedCommand(evil)).toBe(false)
      expect(() => resolveCommand(evil)).toThrow(McpConnectError)
    }
  })

  it('允许列表判定不被大小写或路径前缀绕过', () => {
    expect(isAllowedCommand('Claude')).toBe(false)
    expect(isAllowedCommand('./claude')).toBe(false)
    expect(isAllowedCommand('/usr/local/bin/claude')).toBe(false)
  })

  it('错误码稳定，便于 UI 分支', () => {
    try {
      resolveCommand('cursor')
      expect.unreachable('should have thrown')
    } catch (e: any) {
      expect(e.code).toBe('MCP_CONNECT_UNSUPPORTED_TARGET')
    }
  })
})

describe('Claude Code add 参数', () => {
  it('HTTP：选项在 name 之前，URL 作为 commandOrUrl', () => {
    const { command, args } = buildAddArgs({
      target: 'claude-code',
      serverName: 'magic-db-ai',
      transport: 'http',
      endpoint: HTTP
    })
    expect(command).toBe('claude')
    expect(args).toEqual(['mcp', 'add', '--transport', 'http', 'magic-db-ai', HTTP])
  })

  it('stdio：-e 传 RunAsNode，-- 之后是 exec 与 bridge', () => {
    const { args } = buildAddArgs({
      target: 'claude-code',
      serverName: 'magic-db-ai',
      transport: 'stdio',
      execPath: EXEC_WIN,
      bridgePath: BRIDGE_WIN
    })
    expect(args).toEqual([
      'mcp',
      'add',
      '--transport',
      'stdio',
      '-e',
      'ELECTRON_RUN_AS_NODE=1',
      'magic-db-ai',
      '--',
      EXEC_WIN,
      BRIDGE_WIN
    ])
  })

  it('含空格的路径原样传入，不预加引号（shell:false 下引号会变成路径的一部分）', () => {
    const { args } = buildAddArgs({
      target: 'claude-code',
      serverName: 'magic-db-ai',
      transport: 'stdio',
      execPath: EXEC_WIN,
      bridgePath: BRIDGE_WIN
    })
    expect(args).toContain(EXEC_WIN)
    expect(args.every((a: string) => !a.startsWith('"'))).toBe(true)
  })

  it('scope 只接受官方三个值，且位于 name 之前', () => {
    expect(CLAUDE_SCOPES).toEqual(['local', 'user', 'project'])
    const { args } = buildAddArgs({
      target: 'claude-code',
      serverName: 'magic-db-ai',
      transport: 'http',
      endpoint: HTTP,
      scope: 'user'
    })
    expect(args.slice(0, 4)).toEqual(['mcp', 'add', '--scope', 'user'])
    expect(args.indexOf('--scope')).toBeLessThan(args.indexOf('magic-db-ai'))
  })

  it('非法 scope 被拒', () => {
    expect(() =>
      buildAddArgs({ target: 'claude-code', serverName: 'x', transport: 'http', endpoint: HTTP, scope: 'global' })
    ).toThrow(/unsupported scope/)
  })
})

describe('Codex add 参数', () => {
  it('HTTP：--url 形态', () => {
    const { command, args } = buildAddArgs({
      target: 'codex',
      serverName: 'magic-db-ai',
      transport: 'http',
      endpoint: HTTP
    })
    expect(command).toBe('codex')
    expect(args).toEqual(['mcp', 'add', 'magic-db-ai', '--url', HTTP])
  })

  it('stdio：--env 在 NAME 之前（实测 usage 要求选项前置）', () => {
    const { args } = buildAddArgs({
      target: 'codex',
      serverName: 'magic-db-ai',
      transport: 'stdio',
      execPath: EXEC_WIN,
      bridgePath: BRIDGE_WIN
    })
    expect(args).toEqual([
      'mcp',
      'add',
      '--env',
      'ELECTRON_RUN_AS_NODE=1',
      'magic-db-ai',
      '--',
      EXEC_WIN,
      BRIDGE_WIN
    ])
    expect(args.indexOf('--env')).toBeLessThan(args.indexOf('magic-db-ai'))
  })

  it('Codex 不接受 scope', () => {
    expect(() =>
      buildAddArgs({ target: 'codex', serverName: 'x', transport: 'http', endpoint: HTTP, scope: 'user' })
    ).toThrow(/does not accept a scope/)
  })
})

describe('令牌绝不进 argv', () => {
  // argv 在同机对其他进程可见，且会进入 CLI 自身日志
  it('HTTP add 参数里没有 Authorization / Bearer / 令牌值', () => {
    for (const target of CONNECT_TARGETS) {
      const { args } = buildAddArgs({ target, serverName: 'magic-db-ai', transport: 'http', endpoint: HTTP })
      const joined = args.join(' ')
      expect(joined).not.toContain('Authorization')
      expect(joined).not.toContain('Bearer')
      expect(joined).not.toContain('token')
    }
  })

  it('stdio add 参数里只有 RunAsNode 一个环境变量', () => {
    for (const target of CONNECT_TARGETS) {
      const { args } = buildAddArgs({
        target,
        serverName: 'magic-db-ai',
        transport: 'stdio',
        execPath: EXEC_WIN,
        bridgePath: BRIDGE_WIN
      })
      const envValues = args.filter((a: string) => a.includes('='))
      expect(envValues).toEqual(['ELECTRON_RUN_AS_NODE=1'])
    }
  })
})

describe('server name 校验', () => {
  it('缺省用 magic-db-ai', () => {
    expect(DEFAULT_SERVER_NAME).toBe('magic-db-ai')
    const { args } = buildAddArgs({ target: 'codex', transport: 'http', endpoint: HTTP })
    expect(args).toContain('magic-db-ai')
  })

  it('拒绝会被 shell 或配置键误解的名字', () => {
    for (const bad of [
      'magic db',
      'magic;rm -rf /',
      'magic$(whoami)',
      'magic`id`',
      '--transport',
      '-e',
      'magic/../evil',
      'magic\nadd',
      '.hidden',
      'a'.repeat(65)
    ]) {
      expect(() => buildAddArgs({ target: 'codex', serverName: bad, transport: 'http', endpoint: HTTP })).toThrow(
        /server name/
      )
    }
  })

  it('接受常规名字', () => {
    for (const ok of ['magic-db-ai', 'magic_db_ai', 'MagicDB2', 'a']) {
      expect(() =>
        buildAddArgs({ target: 'codex', serverName: ok, transport: 'http', endpoint: HTTP })
      ).not.toThrow()
    }
  })
})

describe('endpoint 校验', () => {
  it('只接受本机回环地址', () => {
    for (const ok of [
      'http://127.0.0.1:18080/api/mcp',
      'http://localhost:18080/api/mcp',
      'https://127.0.0.1:18443/api/mcp'
    ]) {
      expect(() =>
        buildAddArgs({ target: 'codex', serverName: 'x', transport: 'http', endpoint: ok })
      ).not.toThrow()
    }
  })

  it('拒绝外部地址：一键连接不能把查询指向别人的服务器', () => {
    for (const bad of [
      'http://evil.example.com/api/mcp',
      'http://198.51.100.5:18080/api/mcp',
      'http://127.0.0.1.evil.com/api/mcp'
    ]) {
      expect(() => buildAddArgs({ target: 'codex', serverName: 'x', transport: 'http', endpoint: bad })).toThrow(
        /local backend/
      )
    }
  })

  it('拒绝非 http(s) 协议', () => {
    for (const bad of ['file:///etc/passwd', 'ws://127.0.0.1:18080/api/mcp', 'javascript:alert(1)']) {
      expect(() => buildAddArgs({ target: 'codex', serverName: 'x', transport: 'http', endpoint: bad })).toThrow(
        McpConnectError
      )
    }
  })

  it('缺失或非法 URL 有独立错误码', () => {
    try {
      buildAddArgs({ target: 'codex', serverName: 'x', transport: 'http' })
      expect.unreachable('should have thrown')
    } catch (e: any) {
      expect(e.code).toBe('MCP_CONNECT_MISSING_ENDPOINT')
    }
    try {
      buildAddArgs({ target: 'codex', serverName: 'x', transport: 'http', endpoint: 'not a url' })
      expect.unreachable('should have thrown')
    } catch (e: any) {
      expect(e.code).toBe('MCP_CONNECT_INVALID_ENDPOINT')
    }
  })
})

describe('stdio 路径校验', () => {
  it('缺 execPath / bridgePath 各有错误码', () => {
    try {
      buildAddArgs({ target: 'codex', serverName: 'x', transport: 'stdio', bridgePath: BRIDGE_WIN })
      expect.unreachable('should have thrown')
    } catch (e: any) {
      expect(e.code).toBe('MCP_CONNECT_MISSING_EXEC_PATH')
    }
    try {
      buildAddArgs({ target: 'codex', serverName: 'x', transport: 'stdio', execPath: EXEC_WIN })
      expect.unreachable('should have thrown')
    } catch (e: any) {
      expect(e.code).toBe('MCP_CONNECT_MISSING_BRIDGE_PATH')
    }
  })

  it('拒绝 AppImage 临时挂载路径（每次启动都变）', () => {
    expect(() =>
      buildAddArgs({
        target: 'codex',
        serverName: 'x',
        transport: 'stdio',
        execPath: '/tmp/.mount_Magic123/magic-sql-ai-client',
        bridgePath: '/tmp/.mount_Magic123/resources/mcp-bridge/mcp-stdio.cjs'
      })
    ).toThrow(/AppImage temp mount/)
  })

  it('固定安装路径通过', () => {
    expect(() =>
      buildAddArgs({
        target: 'codex',
        serverName: 'x',
        transport: 'stdio',
        execPath: '/opt/magic-sql-ai-client/magic-sql-ai-client',
        bridgePath: '/opt/magic-sql-ai-client/resources/mcp-bridge/mcp-stdio.cjs'
      })
    ).not.toThrow()
  })
})

describe('transport 校验', () => {
  it('缺省 http', () => {
    const { args } = buildAddArgs({ target: 'codex', serverName: 'x', endpoint: HTTP })
    expect(args).toContain('--url')
  })

  it('拒绝未支持的 transport（本轮不做 SSE）', () => {
    for (const bad of ['sse', 'websocket', 'ws', 'tcp']) {
      expect(() => buildAddArgs({ target: 'codex', serverName: 'x', transport: bad, endpoint: HTTP })).toThrow(
        /unsupported transport/
      )
    }
  })
})

describe('二次验证参数', () => {
  it('get 带 name，list 不带', () => {
    expect(buildVerifyArgs({ target: 'claude-code', serverName: 'magic-db-ai', subcommand: 'get' })).toEqual({
      command: 'claude',
      args: ['mcp', 'get', 'magic-db-ai']
    })
    expect(buildVerifyArgs({ target: 'codex', serverName: 'magic-db-ai', subcommand: 'list' })).toEqual({
      command: 'codex',
      args: ['mcp', 'list']
    })
  })

  it('只接受 get / list', () => {
    for (const bad of ['add', 'remove', 'login', '', undefined]) {
      expect(() => buildVerifyArgs({ target: 'codex', serverName: 'x', subcommand: bad })).toThrow(
        /unsupported verify subcommand/
      )
    }
  })

  it('版本探测与移除参数', () => {
    expect(buildVersionArgs('claude-code')).toEqual({ command: 'claude', args: ['--version'] })
    expect(buildRemoveArgs({ target: 'codex', serverName: 'magic-db-ai' })).toEqual({
      command: 'codex',
      args: ['mcp', 'remove', 'magic-db-ai']
    })
  })
})

describe('成功判定：add 退出码 0 不足以判成功（§21.1）', () => {
  it('add 非 0 直接失败', () => {
    const r = evaluateConnectResult({ serverName: 'magic-db-ai', addExitCode: 1, getOutput: '', listOutput: '' })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('MCP_CONNECT_ADD_FAILED')
    expect(r.verified).toBe(false)
  })

  it('add 成功但 get/list 都看不到 server，判失败', () => {
    const r = evaluateConnectResult({
      serverName: 'magic-db-ai',
      addExitCode: 0,
      getOutput: 'No MCP server found',
      listOutput: 'other-server: connected'
    })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('MCP_CONNECT_VERIFY_FAILED')
  })

  it('get 中出现即算验证通过', () => {
    const r = evaluateConnectResult({
      serverName: 'magic-db-ai',
      addExitCode: 0,
      getOutput: 'magic-db-ai:\n  Type: http\n  Status: connected',
      listOutput: ''
    })
    expect(r.ok).toBe(true)
    expect(r.verified).toBe(true)
    expect(r.foundIn).toBe('get')
  })

  it('仅 list 中出现也算通过', () => {
    const r = evaluateConnectResult({
      serverName: 'magic-db-ai',
      addExitCode: 0,
      getOutput: '',
      listOutput: 'magic-db-ai: http://127.0.0.1:18080/api/mcp - ✓ Connected'
    })
    expect(r.ok).toBe(true)
    expect(r.foundIn).toBe('list')
  })
})

describe('server 名匹配按词边界', () => {
  it('不把 magic-db-ai-2 误判成 magic-db-ai', () => {
    expect(mentionsServer('magic-db-ai-2: connected', 'magic-db-ai')).toBe(false)
    expect(mentionsServer('my-magic-db-ai: connected', 'magic-db-ai')).toBe(false)
  })

  it('常见输出形态都能识别', () => {
    for (const out of [
      'magic-db-ai: connected',
      '  magic-db-ai  http  ✓',
      'Server: magic-db-ai\nType: stdio',
      'magic-db-ai'
    ]) {
      expect(mentionsServer(out, 'magic-db-ai')).toBe(true)
    }
  })

  it('空输出与非字符串安全返回 false', () => {
    for (const out of ['', null, undefined, 42, {}]) {
      expect(mentionsServer(out, 'magic-db-ai')).toBe(false)
    }
  })

  it('名字里的正则元字符被转义，不当成模式', () => {
    expect(mentionsServer('a+b: connected', 'a+b')).toBe(true)
    expect(mentionsServer('axb: connected', 'a+b')).toBe(false)
  })
})

describe('重复名称策略', () => {
  it('不存在则直接 add', () => {
    expect(planForExistingServer({ serverName: 'magic-db-ai', listOutput: 'other: ok' })).toEqual({
      action: 'add',
      reason: ''
    })
  })

  it('已存在且未明确要求替换时中止，不静默覆盖用户配置', () => {
    const plan = planForExistingServer({ serverName: 'magic-db-ai', listOutput: 'magic-db-ai: ok' })
    expect(plan.action).toBe('abort')
    expect(plan.reason).toContain('already exists')
  })

  it('明确要求替换时才 replace', () => {
    const plan = planForExistingServer({
      serverName: 'magic-db-ai',
      listOutput: 'magic-db-ai: ok',
      onConflict: 'replace'
    })
    expect(plan.action).toBe('replace')
  })
})

describe('spawn 失败分类', () => {
  it('CLI 未安装给出可操作提示', () => {
    const r = classifySpawnFailure({ code: 'ENOENT' }, 'claude')
    expect(r.code).toBe('MCP_CONNECT_CLI_NOT_FOUND')
    expect(r.message).toContain('install the official CLI')
  })

  it('不可执行 / 超时 / 兜底各有稳定码', () => {
    expect(classifySpawnFailure({ code: 'EACCES' }, 'codex').code).toBe('MCP_CONNECT_CLI_NOT_EXECUTABLE')
    expect(classifySpawnFailure({ code: 'ETIMEDOUT' }, 'codex').code).toBe('MCP_CONNECT_TIMEOUT')
    expect(classifySpawnFailure({ killed: true }, 'codex').code).toBe('MCP_CONNECT_TIMEOUT')
    expect(classifySpawnFailure({ message: 'boom' }, 'codex').code).toBe('MCP_CONNECT_SPAWN_FAILED')
  })

  it('缺失 error 对象也不抛', () => {
    expect(classifySpawnFailure(null, 'claude').code).toBe('MCP_CONNECT_SPAWN_FAILED')
    expect(classifySpawnFailure(undefined, 'claude').message).toContain('claude')
  })
})
