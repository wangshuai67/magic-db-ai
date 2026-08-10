import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

describe('MCP 设置面板布局', () => {
  const source = readFileSync(resolve(__dirname, '../components/settings/McpSettingsPanel.vue'), 'utf-8')
  const settingsView = readFileSync(resolve(__dirname, '../views/SettingsView.vue'), 'utf-8')

  it('SettingsView 只负责挂载面板，MCP 实现全部迁入独立组件', () => {
    expect(settingsView).toContain(`<McpSettingsPanel v-if="activeSection === 'mcp'" />`)
    expect(settingsView).toContain(`import McpSettingsPanel from '../components/settings/McpSettingsPanel.vue'`)
    // 迁出后视图里不再残留 MCP 状态与处理函数
    expect(settingsView).not.toContain('loadMcpStatus')
    expect(settingsView).not.toContain('copyMcpClientConfig')
    expect(settingsView).not.toContain('../api/mcp')
    expect(settingsView).not.toContain('mcpClientConfig')
  })

  it('面板挂载时自行加载状态，不再依赖外部触发', () => {
    expect(source).toContain('onMounted(() => {')
    expect(source).toContain('loadMcpStatus()')
  })

  it('顶部 summary 条一行展示状态信息，右侧只有刷新状态按钮', () => {
    expect(source).toContain('class="mcp-summary"')
    expect(source).toContain('@click="loadMcpStatus"')
    expect(source).toContain("translateOr('settings.mcp.refreshStatus'")
    expect(source).toContain('HTTP JSON-RPC')
    expect(source).toContain("translateOrWith('settings.mcp.toolCount'")
    // 「重新检测」与「刷新状态」功能重复，已删除
    expect(source).not.toContain('重新检测')
  })

  it('全宽纵向三段式：summary → 接入配置 → 可用工具，不再有左右双栏', () => {
    expect(source).toContain('class="mcp-access-panel"')
    expect(source).toContain('class="mcp-tool-panel"')
    expect(source).not.toContain('mcp-content-grid')
    expect(source).not.toContain('mcp-connect-panel')
  })

  it('接入配置第一行是 URL 输入 + 复制 URL，不再堆砌重复说明文字', () => {
    expect(source).toContain(':model-value="mcpEndpoint" readonly')
    expect(source).toContain('@click="copyMcpEndpoint">复制 URL</el-button>')
    // 说明文字已精简：URL 含义自明，不再重复解释「含端口可直接粘贴」
    expect(source).not.toContain('复制的 URL 已包含当前后端端口')
    expect(source).not.toContain('按客户端和传输方式生成接入配置')
  })

  it('客户端下拉与传输单选在同一行，stdio 不可用时置灰并给出原因', () => {
    expect(source).toContain('class="mcp-config-select-row"')
    expect(source).toContain('v-model="mcpConfigTarget"')
    expect(source).toContain('v-for="opt in MCP_CLIENT_OPTIONS"')
    expect(source).toContain('v-model="mcpConfigTransport"')
    expect(source).toContain('v-for="opt in mcpTransportOptions"')
    // stdio 不可用时置灰而非隐藏，并给出原因，避免选项静默消失
    expect(source).toContain(':disabled="opt.disabled"')
    expect(source).toContain('{{ mcpStdioHint }}')
  })

  it('配置预览全宽展示，操作按钮收在预览下方同一行', () => {
    expect(source).toContain('class="mcp-config-preview"')
    expect(source).toContain('class="mcp-config-actions"')
    expect(source).toContain('{{ mcpClientConfigText }}')
    expect(source).toContain('@click="copyMcpTargetConfig">复制配置</el-button>')
    expect(source).toContain('v-for="warning in mcpClientConfigWarnings"')
    // 预览与操作列不再左右排列，避免短预览与高侧栏的留白失衡
    expect(source).not.toContain('mcp-config-body')
    expect(source).not.toContain('mcp-config-side')
  })

  it('独立 TRAE 配置块已删除，TRAE 走客户端下拉的统一生成路径', () => {
    expect(source).not.toContain('TRAE MCP 配置')
    expect(source).not.toContain('copyMcpClientConfig')
    // api/mcp 的 buildMcpClientConfig（TRAE 形态）不再被引用
    const apiImport = source.slice(source.indexOf(`} from '../../api/mcp'`) - 400, source.indexOf(`} from '../../api/mcp'`))
    expect(apiImport).not.toContain('buildMcpClientConfig')
    // trae 仍在客户端选项里，与 utils 的统一构建函数等价产出
    expect(source).toContain(`{ value: 'trae', label: 'TRAE' }`)
    expect(source).toContain(`buildMcpClientConfig as buildMcpTargetConfig`)
  })

  it('两个复制入口各有独立成功提示，且共用同一失败分支', () => {
    // 提示文案必须区分复制的是什么，否则用户无法判断点中了哪个按钮
    expect(source).toContain(`copyTextToClipboard(mcpEndpoint.value, 'MCP 地址已复制')`)
    expect(source).toContain(
      `copyTextToClipboard(mcpClientConfigText.value, 'MCP 客户端配置已复制')`
    )
    // 剪贴板 API 在非安全上下文会抛错，必须落到明确的失败提示而非静默
    expect(source).toContain(`ElMessage.error('复制失败')`)
  })

  it('stdio 片段说明令牌不写入配置文件', () => {
    expect(source).toContain(`v-if="mcpConfigTransport === 'stdio'"`)
    expect(source).toContain('令牌不写入配置文件')
    expect(source).toContain('MAGIC_MCP_TOKEN')
  })

  it('写工具总开关关闭时标出只读模式', () => {
    expect(source).toContain('v-if="mcpWriteDisabled"')
    expect(source).toContain("translateOr('settings.mcp.readOnlyMode'")
    // 工具数仍由服务端 tools/list 决定，前端不另算
    expect(source).toContain("translateOrWith('settings.mcp.toolCount'")
  })

  it('诊断结果逐项展示，失败项可视化区分', () => {
    expect(source).toContain('@click="runMcpDiagnose"')
    expect(source).toContain('v-for="check in mcpDiagnostics.checks"')
    expect(source).toContain(`:class="{ 'is-bad': !check.ok }"`)
  })

  it('一键连接只对已实测 Claude/Codex 开放，且仅在桌面端渲染按钮', () => {
    expect(source).toContain('v-if="mcpOneClickVisible"')
    expect(source).toContain('mcpOneClickSupported.value && hasMcpClientConnect()')
    expect(source).toContain('@click="handleMcpClientConnect"')
    expect(source).toContain('一键连接并验证')
    expect(source).toContain(`mcpConfigTarget.value === 'claude-code' || mcpConfigTarget.value === 'codex'`)
    expect(source).toContain('previewMcpClientConnect(request)')
    expect(source).toContain('确认 MCP 一键连接')
    expect(source).toContain('执行后将自动运行 get/list 验证')
    // 非桌面端不放禁用按钮占视觉，只给一行说明
    expect(source).toContain('桌面端可调用官方 CLI 一键连接并自动验证')
  })

  it('重复名称必须再次确认替换，不能静默覆盖用户配置', () => {
    expect(source).toContain(`result?.code !== 'MCP_CONNECT_NAME_CONFLICT'`)
    expect(source).toContain('同名服务已存在')
    expect(source).toContain('替换并验证')
    expect(source).toContain(`buildMcpConnectRequest('replace')`)
  })

  it('显示二次验证结果，未验证不声称连接成功', () => {
    expect(source).toContain('mcpConnectResult.ok')
    expect(source).toContain('result.ok && result.verified')
    expect(source).toContain('连接成功，已通过')
  })

  it('未实测客户端只提供复制，不显示一键入口', () => {
    expect(source).toContain('该客户端尚未完成官方一键入口实测')
    expect(source).toContain('本轮仅提供配置复制')
  })

  it('可用工具按前缀分组为可折叠单行列表，不再是卡片网格', () => {
    expect(source).toContain('class="mcp-tool-groups"')
    expect(source).toContain('v-for="group in mcpToolGroups"')
    expect(source).toContain('{{ group.prefix }}')
    expect(source).toContain('{{ group.tools.length }}')
    expect(source).toContain('@click="toggleMcpToolGroup(group.prefix)"')
    expect(source).toContain(':title="tool.description"')
    expect(source).not.toContain('mcp-tool-grid')
    expect(source).not.toContain('mcp-tool-item')
  })

  it('窄窗口下状态条与配置行纵向堆叠', () => {
    const mobileStart = source.indexOf('@media (max-width: 720px)')
    const mobileRules = source.slice(mobileStart, source.indexOf('</style>', mobileStart))

    expect(mobileStart).toBeGreaterThan(-1)
    expect(mobileRules).toContain('.mcp-summary')
    expect(mobileRules).toContain('.mcp-config-select-row')
    expect(mobileRules).toContain('flex-direction: column')
    // 预览已是全宽布局，不再需要 900px 的双栏降级规则
    expect(source).not.toContain('@media (max-width: 900px)')
  })
})
