import { beforeEach, describe, expect, it } from 'vitest'
import { buildMcpClientConfig, getMcpEndpoint } from '../api/mcp'

describe('MCP 客户端地址', () => {
  beforeEach(() => {
    ;(window as any).happyDOM.setURL('http://127.0.0.1:3000/settings')
  })

  it('把后端返回的相对路径补成包含 Web 端口的完整 URL', () => {
    expect(getMcpEndpoint('/api/mcp')).toBe('http://127.0.0.1:3000/api/mcp')
  })

  it('Electron 模式使用 backendPort 查询参数生成完整 URL', () => {
    ;(window as any).happyDOM.setURL('file:///C:/MagicDB/resources/app/index.html?backendPort=19452#/settings')

    expect(getMcpEndpoint('/api/mcp')).toBe('http://localhost:19452/api/mcp')
  })

  it('保留后端返回的绝对地址', () => {
    expect(getMcpEndpoint('https://mcp.example.com:9443/api/mcp')).toBe(
      'https://mcp.example.com:9443/api/mcp'
    )
  })

  it('复制客户端配置时写入同一个带端口完整地址', () => {
    const endpoint = getMcpEndpoint('/api/mcp')

    expect(buildMcpClientConfig(endpoint)).toEqual({
      mcpServers: {
        'magic-sql-ai': {
          url: 'http://127.0.0.1:3000/api/mcp'
        }
      }
    })
  })
})
