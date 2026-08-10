/**
 * P2 传输选择与 stdio 门禁（§20.1）。
 *
 * 核心不变量：stdio 只在「该平台已用安装版验证过」时才可选。未验证平台放出
 * stdio 配置，用户复制到的是一份必然连不上的配置，比不给更糟。
 */

import { describe, expect, it } from 'vitest'
import {
  availableTransportsFor,
  buildMcpClientConfig,
  defaultTransportFor,
  isTransportAvailable,
  reconcileTransport,
  type McpClientTarget
} from '../utils/mcpClientConfig'

const VERIFIED = { stdioVerified: true }
const UNVERIFIED = { stdioVerified: false }

const HTTP_DEFAULT_TARGETS: McpClientTarget[] = [
  'claude-code',
  'codex',
  'cursor',
  'vscode',
  'trae',
  'generic'
]

describe('默认传输', () => {
  it.each(HTTP_DEFAULT_TARGETS)('%s 默认走 HTTP（不依赖 bridge）', (target) => {
    expect(defaultTransportFor(target)).toBe('http')
  })

  it('Claude Desktop 默认 stdio（它没有 HTTP 传输）', () => {
    expect(defaultTransportFor('claude-desktop')).toBe('stdio')
  })
})

describe('stdio 门禁', () => {
  it.each(HTTP_DEFAULT_TARGETS)('%s 未验证平台只剩 HTTP', (target) => {
    expect(availableTransportsFor(target, UNVERIFIED)).toEqual(['http'])
    expect(isTransportAvailable(target, 'stdio', UNVERIFIED)).toBe(false)
  })

  it.each(HTTP_DEFAULT_TARGETS)('%s 已验证平台可二选一', (target) => {
    expect(availableTransportsFor(target, VERIFIED)).toEqual(['http', 'stdio'])
    expect(isTransportAvailable(target, 'stdio', VERIFIED)).toBe(true)
  })

  it('缺省视为未验证：不传 stdioVerified 时不放出 stdio', () => {
    expect(availableTransportsFor('claude-code')).toEqual(['http'])
  })

  it('Claude Desktop 在未验证平台上没有任何可用传输', () => {
    expect(availableTransportsFor('claude-desktop', UNVERIFIED)).toEqual([])
    expect(reconcileTransport('claude-desktop', 'http', UNVERIFIED)).toBeNull()
  })
})

describe('切换客户端时收敛传输', () => {
  it('原传输仍可用则保留，尊重用户选择', () => {
    expect(reconcileTransport('codex', 'stdio', VERIFIED)).toBe('stdio')
    expect(reconcileTransport('codex', 'http', VERIFIED)).toBe('http')
  })

  it('stdio 变不可用时退回 HTTP，而不是停在非法值', () => {
    expect(reconcileTransport('codex', 'stdio', UNVERIFIED)).toBe('http')
  })

  it('切到 Claude Desktop 时从 HTTP 收敛到 stdio', () => {
    expect(reconcileTransport('claude-desktop', 'http', VERIFIED)).toBe('stdio')
  })

  it('不把客户端永久绑定一种传输：Claude Code 可切到 stdio', () => {
    expect(isTransportAvailable('claude-code', 'stdio', VERIFIED)).toBe(true)
  })
})

describe('HTTP 片段不依赖 bridge runtime 信息', () => {
  it.each(HTTP_DEFAULT_TARGETS)('%s 不传 execPath/bridgePath 也无警告', (target) => {
    const out = buildMcpClientConfig(target, {
      serverName: 'magic-db-ai',
      transport: 'http',
      endpoint: 'http://127.0.0.1:18080/api/mcp'
    })
    expect(out.text).toContain('127.0.0.1:18080')
    expect(out.warnings.join(' ')).not.toContain('execPath')
    expect(out.warnings.join(' ')).not.toContain('bridgePath')
  })
})

describe('stdio 片段带入 runtime path', () => {
  const WIN = {
    serverName: 'magic-db-ai',
    transport: 'stdio' as const,
    execPath: 'C:\\Users\\me\\AppData\\Local\\Programs\\magic-sql-ai-client\\MagicDB Studio.exe',
    bridgePath: 'C:\\Users\\me\\AppData\\Local\\Programs\\magic-sql-ai-client\\resources\\mcp-bridge\\mcp-stdio.cjs'
  }
  const MAC = {
    serverName: 'magic-db-ai',
    transport: 'stdio' as const,
    execPath: '/Applications/MagicDB Studio.app/Contents/MacOS/MagicDB Studio',
    bridgePath: '/Applications/MagicDB Studio.app/Contents/Resources/mcp-bridge/mcp-stdio.cjs'
  }

  it('Windows 路径原样进 JSON，反斜杠由 JSON.stringify 转义', () => {
    const out = buildMcpClientConfig('generic', WIN)
    expect(out.format).toBe('json')
    const parsed = JSON.parse(out.text)
    expect(parsed.mcpServers['magic-db-ai'].command).toBe(WIN.execPath)
    expect(parsed.mcpServers['magic-db-ai'].args).toEqual([WIN.bridgePath])
    expect(parsed.mcpServers['magic-db-ai'].env.ELECTRON_RUN_AS_NODE).toBe('1')
  })

  it('macOS 含空格路径在 command 形态里被正确引用', () => {
    const out = buildMcpClientConfig('claude-code', MAC)
    expect(out.format).toBe('command')
    expect(out.text).toContain(`"${MAC.execPath}"`)
    expect(out.text).toContain('ELECTRON_RUN_AS_NODE=1')
  })

  it('Codex stdio 产出 TOML，且 env 段带 RunAsNode', () => {
    const out = buildMcpClientConfig('codex', WIN)
    expect(out.format).toBe('toml')
    expect(out.text).toContain('[mcp_servers.magic-db-ai]')
    expect(out.text).toContain('[mcp_servers.magic-db-ai.env]')
    expect(out.text).toContain('ELECTRON_RUN_AS_NODE = "1"')
  })

  it('缺少 runtime path 时给出明确警告而不是静默产出坏配置', () => {
    const out = buildMcpClientConfig('generic', { serverName: 'x', transport: 'stdio' })
    expect(out.warnings.some((w) => w.includes('execPath'))).toBe(true)
    expect(out.warnings.some((w) => w.includes('bridgePath'))).toBe(true)
  })
})

describe('路径风险提示', () => {
  it('AppImage 临时挂载路径被拦下（每次启动都变，写进配置即死配置）', () => {
    const out = buildMcpClientConfig('generic', {
      serverName: 'magic-db-ai',
      transport: 'stdio',
      execPath: '/tmp/.mount_MagicAbc123/magic-sql-ai-client',
      bridgePath: '/tmp/.mount_MagicAbc123/resources/mcp-bridge/mcp-stdio.cjs'
    })
    expect(out.warnings.some((w) => w.includes('/tmp/.mount_'))).toBe(true)
  })

  it('固定安装路径不触发临时挂载警告', () => {
    const out = buildMcpClientConfig('generic', {
      serverName: 'magic-db-ai',
      transport: 'stdio',
      execPath: '/opt/magic-sql-ai-client/magic-sql-ai-client',
      bridgePath: '/opt/magic-sql-ai-client/resources/mcp-bridge/mcp-stdio.cjs'
    })
    expect(out.warnings.some((w) => w.includes('/tmp/.mount_'))).toBe(false)
  })

  // TRAE 会按空格拆分 Windows 可执行文件路径，而默认安装路径恰好含空格
  //（MagicDB Studio.exe），必须显式告知而不是让它静默失败。
  it('TRAE + 含空格路径给出拆分警告', () => {
    const out = buildMcpClientConfig('trae', {
      serverName: 'magic-db-ai',
      transport: 'stdio',
      execPath: 'C:\\Programs\\magic-sql-ai-client\\MagicDB Studio.exe',
      bridgePath: 'C:\\Programs\\magic-sql-ai-client\\resources\\mcp-bridge\\mcp-stdio.cjs'
    })
    expect(out.warnings.some((w) => w.includes('TRAE'))).toBe(true)
  })

  it('TRAE + 无空格路径不误报', () => {
    const out = buildMcpClientConfig('trae', {
      serverName: 'magic-db-ai',
      transport: 'stdio',
      execPath: 'C:\\magicdb\\magicdb.exe',
      bridgePath: 'C:\\magicdb\\resources\\mcp-bridge\\mcp-stdio.cjs'
    })
    expect(out.warnings.some((w) => w.includes('TRAE'))).toBe(false)
  })

  it('其他客户端不因空格路径报 TRAE 警告', () => {
    const out = buildMcpClientConfig('claude-code', {
      serverName: 'magic-db-ai',
      transport: 'stdio',
      execPath: 'C:\\Programs\\magic-sql-ai-client\\MagicDB Studio.exe',
      bridgePath: 'C:\\Programs\\magic-sql-ai-client\\resources\\mcp-bridge\\mcp-stdio.cjs'
    })
    expect(out.warnings.some((w) => w.includes('TRAE'))).toBe(false)
  })
})

/*
 * 令牌绝不进配置文本。这里不能用「造一个假令牌再断言它不在输出里」的写法：
 * 输入里根本没有令牌字段可传，那种断言永真、测不到任何东西。
 * 真正的不变量是结构性的——输出只允许出现环境变量占位符。
 */
describe('令牌永不进配置文本', () => {
  it('stdio 配置里没有令牌通道：bridge 自己读 endpoint 文件', () => {
    const out = buildMcpClientConfig('generic', {
      serverName: 'magic-db-ai',
      transport: 'stdio',
      execPath: 'C:\\magicdb\\magicdb.exe',
      bridgePath: 'C:\\magicdb\\resources\\mcp-bridge\\mcp-stdio.cjs'
    })
    const parsed = JSON.parse(out.text)
    const server = parsed.mcpServers['magic-db-ai']
    expect(out.text).not.toContain('Authorization')
    expect(out.text).not.toContain('Bearer')
    // env 里只有 RunAsNode，没有任何令牌相关键
    expect(Object.keys(server.env)).toEqual(['ELECTRON_RUN_AS_NODE'])
  })

  it('HTTP + header 模式只输出未展开的环境变量占位符', () => {
    const out = buildMcpClientConfig('vscode', {
      serverName: 'magic-db-ai',
      transport: 'http',
      endpoint: 'http://127.0.0.1:18080/api/mcp',
      tokenMode: 'header'
    })
    const header = JSON.parse(out.text).servers['magic-db-ai'].headers.Authorization
    // 占位符原样保留：`${MAGIC_MCP_TOKEN}` 而不是任何具体值
    expect(header).toBe('Bearer ${MAGIC_MCP_TOKEN}')
  })

  it('tokenMode 默认为 none：不主动引入令牌配置', () => {
    const out = buildMcpClientConfig('generic', {
      serverName: 'magic-db-ai',
      transport: 'http',
      endpoint: 'http://127.0.0.1:18080/api/mcp'
    })
    expect(JSON.parse(out.text).mcpServers['magic-db-ai'].headers).toBeUndefined()
  })
})
