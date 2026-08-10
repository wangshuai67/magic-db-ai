/**
 * P2 运行时信息与诊断（§20.1）。
 *
 * 两条硬约束：
 * 1. 非桌面端拿不到 runtime info 不是故障——HTTP 传输不依赖它，必须优雅降级；
 * 2. 过 IPC 的 endpoint 视图里只允许有 hasAuthToken 布尔，没有令牌本体。
 *    令牌剥离由主进程 publicEndpointView 负责，已在 electron/mcp-endpoint-file.spec.ts
 *    覆盖；这里只断言渲染侧消费的确实是那个「无令牌」形状。
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  hasMcpRuntimeBridge,
  runMcpDiagnostics,
  useMcpRuntimeInfo,
  type McpRuntimeInfo
} from '../composables/useMcpRuntimeInfo'

const REAL_RUNTIME: McpRuntimeInfo = {
  httpEndpoint: 'http://127.0.0.1:18080/api/mcp',
  backendPort: 18080,
  backendReady: true,
  packaged: true,
  execPath: 'C:\\Users\\me\\AppData\\Local\\Programs\\magic-sql-ai-client\\MagicDB Studio.exe',
  bridgePath:
    'C:\\Users\\me\\AppData\\Local\\Programs\\magic-sql-ai-client\\resources\\mcp-bridge\\mcp-stdio.cjs',
  bridgeExists: true,
  endpointFile: 'C:\\Users\\me\\.magic-sql-ai\\mcp-endpoint.json',
  endpointRecord: {
    schemaVersion: 1,
    transport: 'http',
    pid: 4242,
    instanceId: 'inst-1',
    port: 18080,
    endpoint: 'http://127.0.0.1:18080/api/mcp',
    hasAuthToken: true
  },
  platform: 'win32-x64',
  stdioVerified: true,
  appVersion: '2026.7.2802',
  lastEndpointError: ''
}

function stubElectronApi(api: unknown) {
  ;(window as unknown as { electronAPI?: unknown }).electronAPI = api
}

afterEach(() => {
  delete (window as unknown as { electronAPI?: unknown }).electronAPI
  vi.restoreAllMocks()
})

describe('桥接可用性探测', () => {
  it('没有 electronAPI 时报告不可用', () => {
    expect(hasMcpRuntimeBridge()).toBe(false)
  })

  it('有 electronAPI 但缺 getMcpRuntimeInfo 时同样不可用', () => {
    stubElectronApi({ runMcpDiagnostics: vi.fn() })
    expect(hasMcpRuntimeBridge()).toBe(false)
  })

  it('通道齐全时可用', () => {
    stubElectronApi({ getMcpRuntimeInfo: vi.fn() })
    expect(hasMcpRuntimeBridge()).toBe(true)
  })
})

describe('非桌面端优雅降级', () => {
  it('没有 electronAPI：runtime 为 null 且不产生错误态', async () => {
    const { runtime, error, load } = useMcpRuntimeInfo()
    await expect(load()).resolves.toBeNull()
    expect(runtime.value).toBeNull()
    // 关键：不能把「浏览器里没有 stdio」渲染成故障
    expect(error.value).toBe('')
  })

  it('IPC 抛错时记录错误但不抛出，HTTP 区域仍可用', async () => {
    stubElectronApi({
      getMcpRuntimeInfo: vi.fn().mockRejectedValue(new Error('ipc channel closed'))
    })
    const { runtime, error, load } = useMcpRuntimeInfo()
    await expect(load()).resolves.toBeNull()
    expect(runtime.value).toBeNull()
    expect(error.value).toContain('ipc channel closed')
  })

  it('非 Error 拒绝值也能转成字符串错误信息', async () => {
    stubElectronApi({ getMcpRuntimeInfo: vi.fn().mockRejectedValue('plain string failure') })
    const { error, load } = useMcpRuntimeInfo()
    await load()
    expect(error.value).toBe('plain string failure')
  })

  it('loading 在完成后复位，不会卡住按钮', async () => {
    stubElectronApi({ getMcpRuntimeInfo: vi.fn().mockResolvedValue(REAL_RUNTIME) })
    const { loading, load } = useMcpRuntimeInfo()
    const pending = load()
    expect(loading.value).toBe(true)
    await pending
    expect(loading.value).toBe(false)
  })

  it('失败后 loading 同样复位', async () => {
    stubElectronApi({ getMcpRuntimeInfo: vi.fn().mockRejectedValue(new Error('boom')) })
    const { loading, load } = useMcpRuntimeInfo()
    await load()
    expect(loading.value).toBe(false)
  })

  it('重试成功会清掉上一次的错误信息', async () => {
    const fn = vi
      .fn()
      .mockRejectedValueOnce(new Error('first attempt failed'))
      .mockResolvedValueOnce(REAL_RUNTIME)
    stubElectronApi({ getMcpRuntimeInfo: fn })
    const { runtime, error, load } = useMcpRuntimeInfo()
    await load()
    expect(error.value).toContain('first attempt failed')
    await load()
    expect(error.value).toBe('')
    expect(runtime.value?.platform).toBe('win32-x64')
  })
})

describe('runtime info 读取', () => {
  it('读回平台与路径，供 builder 生成 stdio 片段', async () => {
    stubElectronApi({ getMcpRuntimeInfo: vi.fn().mockResolvedValue(REAL_RUNTIME) })
    const { runtime, load } = useMcpRuntimeInfo()
    await load()
    expect(runtime.value?.platform).toBe('win32-x64')
    expect(runtime.value?.execPath).toBe(REAL_RUNTIME.execPath)
    expect(runtime.value?.bridgePath).toBe(REAL_RUNTIME.bridgePath)
    expect(runtime.value?.stdioVerified).toBe(true)
  })

  it('未验证平台的 stdioVerified 为 false，UI 据此禁用 stdio', async () => {
    stubElectronApi({
      getMcpRuntimeInfo: vi
        .fn()
        .mockResolvedValue({ ...REAL_RUNTIME, platform: 'linux-x64', stdioVerified: false })
    })
    const { runtime, load } = useMcpRuntimeInfo()
    await load()
    expect(runtime.value?.stdioVerified).toBe(false)
  })

  it('bridge 缺失时如实上报，不假装可用', async () => {
    stubElectronApi({
      getMcpRuntimeInfo: vi
        .fn()
        .mockResolvedValue({ ...REAL_RUNTIME, bridgeExists: false, stdioVerified: false })
    })
    const { runtime, load } = useMcpRuntimeInfo()
    await load()
    expect(runtime.value?.bridgeExists).toBe(false)
  })

  it('endpointRecord 只有 hasAuthToken 布尔，没有令牌本体', async () => {
    stubElectronApi({ getMcpRuntimeInfo: vi.fn().mockResolvedValue(REAL_RUNTIME) })
    const { runtime, load } = useMcpRuntimeInfo()
    await load()
    const record = runtime.value?.endpointRecord
    expect(record?.hasAuthToken).toBe(true)
    expect(JSON.stringify(record)).not.toContain('authToken')
  })

  it('后端未就绪时 endpointRecord 可为 null，不视为异常', async () => {
    stubElectronApi({
      getMcpRuntimeInfo: vi.fn().mockResolvedValue({
        ...REAL_RUNTIME,
        backendReady: false,
        endpointRecord: null,
        lastEndpointError: 'endpoint file not found'
      })
    })
    const { runtime, error, load } = useMcpRuntimeInfo()
    await load()
    expect(runtime.value?.endpointRecord).toBeNull()
    expect(error.value).toBe('')
  })
})

describe('诊断输出', () => {
  const DIAGNOSTICS = {
    status: 'degraded',
    checks: [
      { name: 'bridge 文件存在', ok: true, detail: 'resources/mcp-bridge/mcp-stdio.cjs' },
      { name: 'endpoint 文件可读', ok: true, detail: 'port 18080, 令牌已配置' },
      { name: '后端可达', ok: false, detail: 'connect ECONNREFUSED 127.0.0.1:18080' }
    ]
  }

  it('逐项返回检查结果，失败项可定位', async () => {
    stubElectronApi({ runMcpDiagnostics: vi.fn().mockResolvedValue(DIAGNOSTICS) })
    const result = await runMcpDiagnostics()
    expect(result?.status).toBe('degraded')
    expect(result?.checks).toHaveLength(3)
    expect(result?.checks.filter((c) => !c.ok).map((c) => c.name)).toEqual(['后端可达'])
  })

  it('诊断文本里没有令牌明文，只说「已配置」', async () => {
    stubElectronApi({ runMcpDiagnostics: vi.fn().mockResolvedValue(DIAGNOSTICS) })
    const text = JSON.stringify(await runMcpDiagnostics())
    expect(text).not.toContain('authToken')
    expect(text).not.toMatch(/[0-9a-f]{32}/i)
  })

  it('通道缺失时返回 null，让调用方提示「仅桌面端可用」', async () => {
    await expect(runMcpDiagnostics()).resolves.toBeNull()
    stubElectronApi({ getMcpRuntimeInfo: vi.fn() })
    await expect(runMcpDiagnostics()).resolves.toBeNull()
  })

  it('诊断失败时向上抛出，由调用方转成错误提示', async () => {
    stubElectronApi({
      runMcpDiagnostics: vi.fn().mockRejectedValue(new Error('diagnose failed'))
    })
    await expect(runMcpDiagnostics()).rejects.toThrow('diagnose failed')
  })
})
