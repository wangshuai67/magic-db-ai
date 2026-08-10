import { describe, expect, it } from 'vitest'
import {
  DEFAULT_MCP_TOKEN_ENV_VAR,
  buildMcpClientConfig,
  type McpClientConfigInput
} from '../utils/mcpClientConfig'

const WIN_EXEC = 'C:\\Program Files\\MagicDB Studio\\MagicDB Studio.exe'
const WIN_BRIDGE = 'C:\\Program Files\\MagicDB Studio\\resources\\mcp-bridge\\mcp-stdio.cjs'
const CN_EXEC = 'C:\\用户\\测试\\MagicDB Studio\\MagicDB Studio.exe'
const CN_BRIDGE = 'C:\\用户\\测试\\MagicDB Studio\\resources\\mcp-bridge\\mcp-stdio.cjs'
const MAC_EXEC = '/Applications/MagicDB Studio.app/Contents/MacOS/MagicDB Studio'
const MAC_BRIDGE = '/Applications/MagicDB Studio.app/Contents/Resources/mcp-bridge/mcp-stdio.cjs'

function http(overrides: Partial<McpClientConfigInput> = {}): McpClientConfigInput {
  return {
    serverName: 'magic-db-ai',
    transport: 'http',
    endpoint: 'http://127.0.0.1:19452/api/mcp',
    ...overrides
  }
}

function stdio(overrides: Partial<McpClientConfigInput> = {}): McpClientConfigInput {
  return {
    serverName: 'magic-db-ai',
    transport: 'stdio',
    execPath: WIN_EXEC,
    bridgePath: WIN_BRIDGE,
    ...overrides
  }
}

describe('MCP 配置生成 — HTTP 动态端口', () => {
  it('Claude Code 用官方 --transport http 命令并带上实际端口', () => {
    const output = buildMcpClientConfig('claude-code', http())

    expect(output.format).toBe('command')
    expect(output.text).toBe(
      'claude mcp add --transport http magic-db-ai http://127.0.0.1:19452/api/mcp'
    )
  })

  it('端口变化时命令里的 URL 同步变化', () => {
    const first = buildMcpClientConfig('codex', http({ endpoint: 'http://127.0.0.1:18080/api/mcp' }))
    const second = buildMcpClientConfig('codex', http({ endpoint: 'http://127.0.0.1:20001/api/mcp' }))

    expect(first.text).toBe('codex mcp add magic-db-ai --url http://127.0.0.1:18080/api/mcp')
    expect(second.text).toBe('codex mcp add magic-db-ai --url http://127.0.0.1:20001/api/mcp')
  })

  it('缺少 endpoint 时给出警告而不是静默产出错配置', () => {
    const output = buildMcpClientConfig('claude-code', http({ endpoint: '' }))

    expect(output.warnings.some((w) => w.includes('缺少 endpoint'))).toBe(true)
  })
})

describe('MCP 配置生成 — token 只用环境变量名', () => {
  it('Codex 用 --bearer-token-env-var 传环境变量名', () => {
    const output = buildMcpClientConfig('codex', http({ tokenMode: 'bearer-env' }))

    expect(output.text).toBe(
      `codex mcp add magic-db-ai --url http://127.0.0.1:19452/api/mcp --bearer-token-env-var ${DEFAULT_MCP_TOKEN_ENV_VAR}`
    )
  })

  it('自定义环境变量名生效', () => {
    const output = buildMcpClientConfig('codex', http({ tokenMode: 'bearer-env', tokenEnvVar: 'MY_TOKEN' }))

    expect(output.text).toContain('--bearer-token-env-var MY_TOKEN')
  })

  it('复制内容里不出现 token 明文，只出现变量引用', () => {
    const targets = ['claude-code', 'codex', 'cursor', 'vscode', 'trae', 'generic'] as const

    for (const target of targets) {
      const output = buildMcpClientConfig(target, http({ tokenMode: 'header' }))
      expect(output.text).not.toMatch(/secret-token-value/)
      expect(output.text).not.toMatch(/Bearer\s+[A-Za-z0-9]{8,}/)
    }
  })

  it('Claude Code 用 header 传 token 时提示会落盘', () => {
    const output = buildMcpClientConfig('claude-code', http({ tokenMode: 'header' }))

    expect(output.text).toContain('--header')
    expect(output.text).toContain(`Bearer \${${DEFAULT_MCP_TOKEN_ENV_VAR}}`)
    expect(output.warnings.some((w) => w.includes('原样写入配置文件'))).toBe(true)
  })

  it('tokenMode 默认为 none，不产出任何鉴权参数', () => {
    const output = buildMcpClientConfig('claude-code', http())

    expect(output.text).not.toContain('--header')
    expect(output.text).not.toContain('Authorization')
  })
})

describe('MCP 配置生成 — 各 target 顶层字段', () => {
  it('VS Code HTTP 用 servers + type http', () => {
    const output = buildMcpClientConfig('vscode', http())
    const parsed = JSON.parse(output.text)

    expect(output.format).toBe('json')
    expect(Object.keys(parsed)).toEqual(['servers'])
    expect(parsed.servers['magic-db-ai']).toEqual({
      type: 'http',
      url: 'http://127.0.0.1:19452/api/mcp'
    })
  })

  it('VS Code 带 token 时 headers 用环境变量引用', () => {
    const output = buildMcpClientConfig('vscode', http({ tokenMode: 'header' }))
    const parsed = JSON.parse(output.text)

    expect(parsed.servers['magic-db-ai'].headers).toEqual({
      Authorization: `Bearer \${${DEFAULT_MCP_TOKEN_ENV_VAR}}`
    })
  })

  it('Cursor / TRAE / 通用保留 mcpServers + url 形态', () => {
    for (const target of ['cursor', 'trae', 'generic'] as const) {
      const parsed = JSON.parse(buildMcpClientConfig(target, http()).text)

      expect(Object.keys(parsed)).toEqual(['mcpServers'])
      expect(parsed.mcpServers['magic-db-ai']).toEqual({
        url: 'http://127.0.0.1:19452/api/mcp'
      })
    }
  })

  it('未实测格式的 target 带上未验证提示，已实测的 CLI 不带', () => {
    expect(buildMcpClientConfig('cursor', http()).warnings.some((w) => w.includes('尚未用已安装版本实测'))).toBe(true)
    expect(buildMcpClientConfig('claude-code', http()).warnings).toEqual([])
    expect(buildMcpClientConfig('codex', http()).warnings).toEqual([])
  })

  it('serverName 为空时回落到默认名', () => {
    const output = buildMcpClientConfig('codex', http({ serverName: '   ' }))

    expect(output.text).toContain('codex mcp add magic-db-ai --url')
  })
})

describe('MCP 配置生成 — stdio 路径转义', () => {
  it('Windows Program Files 路径在命令里被正确引用', () => {
    const output = buildMcpClientConfig('claude-code', stdio())

    expect(output.text).toBe(
      'claude mcp add magic-db-ai -e ELECTRON_RUN_AS_NODE=1 -- ' +
        `"${WIN_EXEC}" "${WIN_BRIDGE}"`
    )
  })

  it('JSON 输出 parse 后 command/args/env 与输入完全相等', () => {
    const parsed = JSON.parse(buildMcpClientConfig('generic', stdio()).text)

    expect(parsed.mcpServers['magic-db-ai']).toEqual({
      command: WIN_EXEC,
      args: [WIN_BRIDGE],
      env: { ELECTRON_RUN_AS_NODE: '1' }
    })
  })

  it('中文路径 parse 回来不丢字符', () => {
    const parsed = JSON.parse(
      buildMcpClientConfig('generic', stdio({ execPath: CN_EXEC, bridgePath: CN_BRIDGE })).text
    )

    expect(parsed.mcpServers['magic-db-ai'].command).toBe(CN_EXEC)
    expect(parsed.mcpServers['magic-db-ai'].args).toEqual([CN_BRIDGE])
  })

  it('macOS .app 路径含空格，parse 后完全相等', () => {
    const parsed = JSON.parse(
      buildMcpClientConfig('generic', stdio({ execPath: MAC_EXEC, bridgePath: MAC_BRIDGE })).text
    )

    expect(parsed.mcpServers['magic-db-ai'].command).toBe(MAC_EXEC)
    expect(parsed.mcpServers['magic-db-ai'].args).toEqual([MAC_BRIDGE])
  })

  it('路径含引号时 JSON 与命令两种输出都保持可还原', () => {
    const weird = 'C:\\dir "quoted"\\MagicDB Studio.exe'
    const parsed = JSON.parse(buildMcpClientConfig('generic', stdio({ execPath: weird })).text)
    expect(parsed.mcpServers['magic-db-ai'].command).toBe(weird)

    const command = buildMcpClientConfig('claude-code', stdio({ execPath: weird })).text
    expect(command).toContain('C:\\dir \\"quoted\\"\\MagicDB Studio.exe')
  })

  it('VS Code stdio 用 servers + type stdio', () => {
    const parsed = JSON.parse(buildMcpClientConfig('vscode', stdio()).text)

    expect(Object.keys(parsed)).toEqual(['servers'])
    expect(parsed.servers['magic-db-ai']).toEqual({
      type: 'stdio',
      command: WIN_EXEC,
      args: [WIN_BRIDGE],
      env: { ELECTRON_RUN_AS_NODE: '1' }
    })
  })

  it('缺少 execPath / bridgePath 时逐项警告', () => {
    const output = buildMcpClientConfig('generic', stdio({ execPath: '', bridgePath: '' }))

    expect(output.warnings.some((w) => w.includes('execPath'))).toBe(true)
    expect(output.warnings.some((w) => w.includes('bridgePath'))).toBe(true)
  })
})

describe('MCP 配置生成 — Codex TOML 精确文本', () => {
  it('stdio 输出 command / args / env 三段精确文本', () => {
    const output = buildMcpClientConfig('codex', stdio())

    expect(output.format).toBe('toml')
    expect(output.text).toBe(
      [
        '[mcp_servers.magic-db-ai]',
        'command = "C:\\\\Program Files\\\\MagicDB Studio\\\\MagicDB Studio.exe"',
        'args = ["C:\\\\Program Files\\\\MagicDB Studio\\\\resources\\\\mcp-bridge\\\\mcp-stdio.cjs"]',
        '',
        '[mcp_servers.magic-db-ai.env]',
        'ELECTRON_RUN_AS_NODE = "1"'
      ].join('\n')
    )
  })

  it('TOML 里的反斜杠是转义写法，读回后等于原始路径', () => {
    const output = buildMcpClientConfig('codex', stdio())
    const commandLine = output.text.split('\n').find((line) => line.startsWith('command = '))!
    const rawValue = commandLine.slice('command = '.length)

    expect(JSON.parse(rawValue)).toBe(WIN_EXEC)
  })

  it('中文路径 TOML 不做 unicode 转义，直接可读', () => {
    const output = buildMcpClientConfig('codex', stdio({ execPath: CN_EXEC, bridgePath: CN_BRIDGE }))

    expect(output.text).toContain('用户')
    expect(output.text).toContain('测试')
  })
})

describe('MCP 配置生成 — 传输方式互不污染', () => {
  it('HTTP 输出不含 ELECTRON_RUN_AS_NODE', () => {
    const targets = ['claude-code', 'codex', 'cursor', 'vscode', 'trae', 'claude-desktop', 'generic'] as const

    for (const target of targets) {
      const output = buildMcpClientConfig(target, http({ tokenMode: 'header' }))
      expect(output.text).not.toContain('ELECTRON_RUN_AS_NODE')
    }
  })

  it('HTTP 输出不含 stdio 的 command / args 字段', () => {
    for (const target of ['cursor', 'vscode', 'trae', 'generic'] as const) {
      const parsed = JSON.parse(buildMcpClientConfig(target, http()).text)
      const server = (parsed.servers ?? parsed.mcpServers)['magic-db-ai']

      expect(server.command).toBeUndefined()
      expect(server.args).toBeUndefined()
    }
  })

  it('stdio 输出不含 HTTP header 与 url', () => {
    const targets = ['claude-code', 'codex', 'cursor', 'vscode', 'trae', 'generic'] as const

    for (const target of targets) {
      const output = buildMcpClientConfig(target, stdio({ tokenMode: 'header' }))
      expect(output.text).not.toContain('Authorization')
      expect(output.text).not.toContain('headers')
      expect(output.text).not.toContain('http://')
    }
  })
})
