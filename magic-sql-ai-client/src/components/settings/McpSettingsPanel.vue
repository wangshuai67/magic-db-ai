<template>
  <div class="settings-section card mcp-settings-section">
    <div class="mcp-section-head">
      <h3 class="section-title">{{ translateOr('settings.mcp.title', 'MCP 服务') }}</h3>
      <div class="section-subtitle">{{ translateOr('settings.mcp.subtitle', '将 MagicDB Studio 的数据库能力接入支持 HTTP MCP 的 AI 客户端。') }}</div>
    </div>

    <div class="mcp-summary">
      <div class="mcp-summary-main">
        <el-tag :type="mcpStatusTagType" effect="light">{{ mcpStatusText }}</el-tag>
        <div class="mcp-server-identity">
          <span class="mcp-server-name">{{ mcpInfo?.name || 'magic-sql-ai-mcp' }}</span>
          <span class="mcp-version">v{{ mcpInfo?.version || '1.0.0' }}</span>
        </div>
        <div class="mcp-summary-meta">
          <span>HTTP JSON-RPC</span>
          <span>{{ translateOrWith('settings.mcp.toolCount', `${mcpTools.length || mcpInfo?.tools || 0} 个工具`, { count: mcpTools.length || mcpInfo?.tools || 0 }) }}</span>
          <el-tag v-if="mcpWriteDisabled" type="warning" effect="plain" size="small">{{ translateOr('settings.mcp.readOnlyMode', '只读模式') }}</el-tag>
        </div>
      </div>
      <el-button size="small" :icon="Refresh" :loading="mcpLoading" @click="loadMcpStatus">{{ translateOr('settings.mcp.refreshStatus', '刷新状态') }}</el-button>
    </div>

    <!-- 接入配置 -->
    <div class="mcp-access-panel">
      <div class="mcp-panel-head">
        <div class="mcp-panel-title">接入配置</div>
      </div>

      <div class="mcp-copy-row">
        <el-input class="mcp-endpoint-input" :model-value="mcpEndpoint" readonly />
        <el-button type="primary" @click="copyMcpEndpoint">复制 URL</el-button>
      </div>

      <div class="mcp-config-select-row">
        <el-select v-model="mcpConfigTarget" class="mcp-client-select" size="small">
          <el-option v-for="opt in MCP_CLIENT_OPTIONS" :key="opt.value" :label="opt.label" :value="opt.value" />
        </el-select>
        <el-radio-group v-model="mcpConfigTransport" size="small" class="mcp-transport-group">
          <el-radio-button
            v-for="opt in mcpTransportOptions"
            :key="opt.value"
            :value="opt.value"
            :disabled="opt.disabled"
          >{{ opt.label }}</el-radio-button>
        </el-radio-group>
        <span v-if="mcpStdioHint" class="mcp-transport-hint">{{ mcpStdioHint }}</span>
      </div>

      <pre class="mcp-config-preview">{{ mcpClientConfigText }}</pre>

      <div class="mcp-config-actions">
        <el-button size="small" type="primary" @click="copyMcpTargetConfig">复制配置</el-button>
        <el-button size="small" :loading="mcpDiagnosing" @click="runMcpDiagnose">诊断</el-button>
        <template v-if="mcpOneClickVisible">
          <el-select
            v-if="mcpConfigTarget === 'claude-code'"
            v-model="mcpConnectScope"
            size="small"
            class="mcp-scope-select"
          >
            <el-option label="当前项目（local）" value="local" />
            <el-option label="当前用户（user）" value="user" />
            <el-option label="项目共享（project）" value="project" />
          </el-select>
          <el-button
            size="small"
            :loading="mcpConnectLoading"
            :disabled="!mcpOneClickReady"
            @click="handleMcpClientConnect"
          >一键连接并验证</el-button>
        </template>
      </div>
      <div v-if="mcpOneClickNote" class="mcp-config-note">{{ mcpOneClickNote }}</div>

      <div
        v-for="warning in mcpClientConfigWarnings"
        :key="warning"
        class="mcp-config-warning"
      >{{ warning }}</div>
      <div v-if="mcpConfigTransport === 'stdio'" class="mcp-config-note">
        令牌不写入配置文件：bridge 启动时自行从本机 endpoint 文件读取。需要覆盖时用环境变量 MAGIC_MCP_TOKEN。
      </div>

      <div v-if="mcpConnectResult" class="mcp-connect-result" :class="{ 'is-error': !mcpConnectResult.ok }">
        <strong>{{ mcpConnectResultText }}</strong>
        <code v-if="mcpConnectResult.command">{{ formatConnectCommand(mcpConnectResult) }}</code>
      </div>

      <div v-if="mcpDiagnostics" class="mcp-diagnostics">
        <div class="mcp-diagnostics-head">诊断结果：{{ mcpDiagnostics.status }}</div>
        <div
          v-for="check in mcpDiagnostics.checks"
          :key="check.name"
          class="mcp-diagnostics-item"
          :class="{ 'is-bad': !check.ok }"
        >
          <span class="mcp-diagnostics-name">{{ check.ok ? '✓' : '✗' }} {{ check.name }}</span>
          <span class="mcp-diagnostics-detail">{{ check.detail }}</span>
        </div>
      </div>
    </div>

    <!-- 可用工具 -->
    <div class="mcp-tool-panel">
      <div class="mcp-panel-head">
        <div class="mcp-panel-title">可用工具 ({{ mcpTools.length || mcpInfo?.tools || 0 }})</div>
        <div class="mcp-panel-desc">当前 MCP 服务对外提供的能力。</div>
      </div>
      <div v-if="mcpError" class="mcp-error">{{ mcpError }}</div>
      <div v-else-if="mcpToolGroups.length" class="mcp-tool-groups">
        <div v-for="group in mcpToolGroups" :key="group.prefix" class="mcp-tool-group">
          <button type="button" class="mcp-tool-group-head" @click="toggleMcpToolGroup(group.prefix)">
            <span class="mcp-tool-group-arrow" :class="{ collapsed: isMcpGroupCollapsed(group.prefix) }">▾</span>
            <span class="mcp-tool-group-name">{{ group.prefix }}</span>
            <span class="mcp-tool-group-count">({{ group.tools.length }})</span>
          </button>
          <div v-show="!isMcpGroupCollapsed(group.prefix)" class="mcp-tool-rows">
            <div v-for="tool in group.tools" :key="tool.name" class="mcp-tool-row">
              <span class="mcp-tool-name">{{ tool.name }}</span>
              <span class="mcp-tool-desc" :title="tool.description">{{ tool.description }}</span>
            </div>
          </div>
        </div>
      </div>
      <div v-else class="mcp-empty">暂无工具信息</div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { translateOr, translateOrWith } from '../../utils/i18nText'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Refresh } from '@element-plus/icons-vue'
import {
  getMcpEndpoint,
  getMcpInfo,
  listMcpTools,
  type McpInfo,
  type McpTool
} from '../../api/mcp'
import {
  buildMcpClientConfig as buildMcpTargetConfig,
  availableTransportsFor,
  defaultTransportFor,
  reconcileTransport,
  type McpClientTarget,
  type McpTransport
} from '../../utils/mcpClientConfig'
import { runMcpDiagnostics, useMcpRuntimeInfo } from '../../composables/useMcpRuntimeInfo'
import {
  connectMcpClient as runMcpClientConnect,
  hasMcpClientConnect,
  previewMcpClientConnect,
  type McpConnectRequest,
  type McpConnectResult,
  type McpConnectScope
} from '../../composables/useMcpClientConnect'

const mcpLoading = ref(false)
const mcpInfo = ref<McpInfo | null>(null)
const mcpTools = ref<McpTool[]>([])
const mcpError = ref('')
const mcpEndpoint = computed(() => getMcpEndpoint(mcpInfo.value?.endpoint))
const mcpStatusText = computed(() => {
  if (mcpLoading.value) return '检测中'
  if (mcpError.value) return mcpError.value.includes('token') ? '需要 Token' : '不可用'
  return mcpInfo.value ? '已启用' : '未检测'
})
const mcpStatusTagType = computed(() => {
  if (mcpError.value) return 'danger'
  if (mcpInfo.value) return 'success'
  return 'info'
})

/**
 * 写工具总开关关闭时标出只读模式（§20.1）。
 *
 * 只在确实拿到服务端信息后才判断：writeEnabled 缺省（老服务端 / 未检测）时
 * 不显示，避免把「不知道」渲染成「只读」。工具数由 tools/list 自然反映
 * （关闭写工具时服务端少返回一个），不在前端另算。
 */
const mcpWriteDisabled = computed(() => mcpInfo.value?.writeEnabled === false)

async function loadMcpStatus() {
  mcpLoading.value = true
  mcpError.value = ''
  // runtime 信息与后端状态并行取，且其失败不影响 HTTP 区域（stdio 不可选而已）
  void loadMcpRuntime()
  try {
    const [info, tools] = await Promise.all([getMcpInfo(), listMcpTools()])
    mcpInfo.value = info
    mcpTools.value = tools
  } catch (e: any) {
    mcpInfo.value = null
    mcpTools.value = []
    mcpError.value = e?.message || 'MCP 服务不可用'
  } finally {
    mcpLoading.value = false
  }
}

async function copyTextToClipboard(text: string, successMessage = '已复制') {
  try {
    await navigator.clipboard.writeText(text)
    ElMessage.success(successMessage)
  } catch {
    ElMessage.error('复制失败')
  }
}

function copyMcpEndpoint() {
  copyTextToClipboard(mcpEndpoint.value, 'MCP 地址已复制')
}

const MCP_CLIENT_OPTIONS: { value: McpClientTarget; label: string }[] = [
  { value: 'claude-code', label: 'Claude Code' },
  { value: 'codex', label: 'Codex CLI' },
  { value: 'cursor', label: 'Cursor' },
  { value: 'vscode', label: 'VS Code' },
  { value: 'trae', label: 'TRAE' },
  { value: 'claude-desktop', label: 'Claude Desktop' },
  { value: 'generic', label: '通用' }
]
const MCP_TRANSPORT_LABELS: Record<McpTransport, string> = {
  http: 'HTTP（直连后端）',
  stdio: 'stdio（本地进程）'
}
const mcpConfigTarget = ref<McpClientTarget>('claude-code')
const mcpConfigTransport = ref<McpTransport>('http')

/* runtime 信息只为 stdio 服务：HTTP 片段不依赖它，拿不到也照样能复制。 */
const { runtime: mcpRuntime, load: loadMcpRuntime } = useMcpRuntimeInfo()

/** 该平台是否已用安装版验证过 stdio（未验证就不放出，避免给出必然连不上的配置）。 */
const mcpStdioVerified = computed(() => mcpRuntime.value?.stdioVerified === true)

const mcpTransportOptions = computed(() => {
  const available = availableTransportsFor(mcpConfigTarget.value, {
    stdioVerified: mcpStdioVerified.value
  })
  return (['http', 'stdio'] as McpTransport[])
    .filter((t) => available.includes(t) || t === 'stdio')
    .map((value) => ({
      value,
      label: MCP_TRANSPORT_LABELS[value],
      disabled: !available.includes(value)
    }))
})

/** stdio 被禁用的原因，直接显示给用户，不要让选项静默变灰。 */
const mcpStdioHint = computed(() => {
  if (mcpStdioVerified.value) return ''
  if (!mcpRuntime.value) return 'stdio 配置仅在桌面端可用，浏览器中请使用 HTTP。'
  return `当前平台（${mcpRuntime.value.platform}）的 stdio 接入尚未通过安装版验证，暂不提供配置。`
})

// 切客户端后把传输收敛到合法值：Claude Desktop 只有 stdio，stdio 未验证时
// 它没有任何可用传输，此时保留 http 让预览给出明确警告而不是空白。
watch([mcpConfigTarget, mcpStdioVerified], () => {
  const next = reconcileTransport(mcpConfigTarget.value, mcpConfigTransport.value, {
    stdioVerified: mcpStdioVerified.value
  })
  mcpConfigTransport.value = next ?? defaultTransportFor(mcpConfigTarget.value)
})

const mcpClientConfigResult = computed(() =>
  buildMcpTargetConfig(mcpConfigTarget.value, {
    serverName: 'magic-db-ai',
    transport: mcpConfigTransport.value,
    endpoint: mcpEndpoint.value,
    execPath: mcpRuntime.value?.execPath,
    bridgePath: mcpRuntime.value?.bridgePath
  })
)
const mcpClientConfigText = computed(() => mcpClientConfigResult.value.text)
const mcpClientConfigWarnings = computed(() => {
  const warnings = [...mcpClientConfigResult.value.warnings]
  // Claude Desktop 没有 HTTP 传输，选到 http 时必须说清而不是给一份用不了的 JSON
  if (mcpConfigTransport.value === 'http' && mcpConfigTarget.value === 'claude-desktop') {
    warnings.unshift('Claude Desktop 仅支持 stdio 传输，请切换到 stdio 后复制。')
  }
  return warnings
})

function copyMcpTargetConfig() {
  copyTextToClipboard(mcpClientConfigText.value, 'MCP 客户端配置已复制')
}

const mcpConnectScope = ref<McpConnectScope>('local')
const mcpConnectLoading = ref(false)
const mcpConnectResult = ref<McpConnectResult | null>(null)
const mcpOneClickSupported = computed(() =>
  mcpConfigTarget.value === 'claude-code' || mcpConfigTarget.value === 'codex'
)
const mcpOneClickReady = computed(() => {
  if (!mcpOneClickSupported.value || !hasMcpClientConnect()) return false
  if (mcpConfigTransport.value === 'stdio') {
    return mcpStdioVerified.value && mcpRuntime.value?.bridgeExists === true
  }
  return Boolean(mcpEndpoint.value)
})
/** 一键连接按钮只在桌面端渲染；非桌面只给一行说明，不放禁用按钮占视觉。 */
const mcpOneClickVisible = computed(() => mcpOneClickSupported.value && hasMcpClientConnect())
const mcpOneClickNote = computed(() => {
  if (!mcpOneClickSupported.value) return '该客户端尚未完成官方一键入口实测，本轮仅提供配置复制。'
  if (!hasMcpClientConnect()) return '桌面端可调用官方 CLI 一键连接并自动验证。'
  return ''
})
const mcpConnectResultText = computed(() => {
  const result = mcpConnectResult.value
  if (!result) return ''
  if (result.ok && result.verified) return `连接成功，已通过 ${result.foundIn || 'get/list'} 验证`
  if (result.code === 'MCP_CONNECT_CLI_NOT_FOUND') return '未找到官方 CLI，请先安装后重试'
  return result.message || result.code || '连接失败'
})

function buildMcpConnectRequest(onConflict?: 'replace'): McpConnectRequest {
  return {
    target: mcpConfigTarget.value as 'claude-code' | 'codex',
    transport: mcpConfigTransport.value,
    scope: mcpConfigTarget.value === 'claude-code' ? mcpConnectScope.value : undefined,
    onConflict
  }
}

function formatConnectCommand(value: { command?: string; args?: string[] }): string {
  const command = value.command || ''
  return `${command} ${(value.args || []).map((arg) => JSON.stringify(arg)).join(' ')}`.trim()
}

async function executeMcpClientConnect(request: McpConnectRequest): Promise<McpConnectResult | null> {
  const result = await runMcpClientConnect(request)
  if (result?.code !== 'MCP_CONNECT_NAME_CONFLICT') return result

  try {
    await ElMessageBox.confirm(
      '客户端中已存在同名 magic-db-ai 服务。是否先移除旧配置，再执行当前命令？',
      '同名服务已存在',
      { confirmButtonText: '替换并验证', cancelButtonText: '保留原配置', type: 'warning' }
    )
  } catch {
    return result
  }
  return runMcpClientConnect(buildMcpConnectRequest('replace'))
}

async function handleMcpClientConnect() {
  if (!mcpOneClickReady.value) {
    ElMessage.info('一键连接仅在支持的桌面端可用')
    return
  }

  mcpConnectLoading.value = true
  mcpConnectResult.value = null
  try {
    const request = buildMcpConnectRequest()
    const preview = await previewMcpClientConnect(request)
    if (!preview) {
      ElMessage.info('一键连接仅在桌面端可用')
      return
    }
    await ElMessageBox.confirm(
      `即将调用官方 CLI（不经 shell）：\n\n${formatConnectCommand(preview)}\n\n传输：${preview.transport}${preview.scope ? `\nScope：${preview.scope}` : ''}\n\n执行后将自动运行 get/list 验证。`,
      '确认 MCP 一键连接',
      { confirmButtonText: '执行并验证', cancelButtonText: '取消', type: 'info' }
    )
    const result = await executeMcpClientConnect(request)
    if (!result) {
      ElMessage.info('一键连接仅在桌面端可用')
      return
    }
    mcpConnectResult.value = result
    if (result.ok && result.verified) ElMessage.success('MCP 客户端连接并验证成功')
    else if (result.code !== 'MCP_CONNECT_NAME_CONFLICT') ElMessage.error(mcpConnectResultText.value)
  } catch (e: any) {
    // 用户取消确认不是失败，不弹错误。
    if (e === 'cancel' || e === 'close') return
    ElMessage.error(e?.message || 'MCP 客户端连接失败')
  } finally {
    mcpConnectLoading.value = false
  }
}

watch([mcpConfigTarget, mcpConfigTransport], () => {
  mcpConnectResult.value = null
})

/* ---- 诊断（§17.4）：runtime 状态 + 逐项检查，输出不含令牌 ---- */
const mcpDiagnosing = ref(false)
const mcpDiagnostics = ref<{ status: string; checks: { name: string; ok: boolean; detail: string }[] } | null>(null)

async function runMcpDiagnose() {
  mcpDiagnosing.value = true
  try {
    await loadMcpRuntime()
    const report = await runMcpDiagnostics()
    if (!report) {
      mcpDiagnostics.value = null
      ElMessage.info('诊断仅在桌面端可用')
      return
    }
    mcpDiagnostics.value = { status: report.status, checks: report.checks ?? [] }
  } catch (e: any) {
    mcpDiagnostics.value = null
    ElMessage.error(e?.message || 'MCP 诊断失败')
  } finally {
    mcpDiagnosing.value = false
  }
}

/* ---- 可用工具：按工具名第一段分组，可折叠的单行列表 ---- */
const collapsedMcpGroups = ref<Set<string>>(new Set())

const mcpToolGroups = computed(() => {
  const groups = new Map<string, McpTool[]>()
  for (const tool of mcpTools.value) {
    const dotIndex = tool.name.indexOf('.')
    const prefix = dotIndex > 0 ? tool.name.slice(0, dotIndex) : tool.name
    const list = groups.get(prefix)
    if (list) list.push(tool)
    else groups.set(prefix, [tool])
  }
  return Array.from(groups, ([prefix, tools]) => ({ prefix, tools }))
})

function isMcpGroupCollapsed(prefix: string): boolean {
  return collapsedMcpGroups.value.has(prefix)
}

function toggleMcpToolGroup(prefix: string) {
  const next = new Set(collapsedMcpGroups.value)
  if (next.has(prefix)) next.delete(prefix)
  else next.add(prefix)
  collapsedMcpGroups.value = next
}

onMounted(() => {
  loadMcpStatus()
})
</script>

<style scoped>
.mcp-settings-section {
  max-width: 980px;
  padding-bottom: 24px;
  color: var(--text-primary);
}
.mcp-section-head {
  margin-bottom: 16px;
}
.mcp-section-head .section-title {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
}
.section-subtitle {
  margin-top: 5px;
  color: var(--text-muted);
  font-size: 12px;
  line-height: 1.5;
}

/* 顶部状态条：一行放下状态 / 名称版本 / 传输 / 工具数，右侧刷新按钮 */
.mcp-summary {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 16px;
  padding: 14px 16px;
  border: 1px solid var(--border-color);
  border-radius: 10px;
  background: var(--bg-elevated);
}
.mcp-summary-main,
.mcp-server-identity,
.mcp-summary-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.mcp-summary-main {
  gap: 12px;
  flex: 1;
}
.mcp-server-name {
  overflow: hidden;
  font-weight: 600;
  color: var(--text-primary);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mcp-version,
.mcp-summary-meta {
  color: var(--text-muted);
  font-size: 12px;
}
.mcp-summary-meta {
  gap: 12px;
  white-space: nowrap;
}

/* 段落面板 */
.mcp-access-panel,
.mcp-tool-panel {
  margin-top: 14px;
  padding: 16px;
  border: 1px solid var(--border-color);
  border-radius: 10px;
  background: var(--bg-elevated);
}
.mcp-panel-head {
  margin-bottom: 12px;
}
.mcp-panel-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}
.mcp-panel-desc {
  margin-top: 4px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-muted);
}

.mcp-copy-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.mcp-copy-row .el-button {
  flex: 0 0 auto;
}
.mcp-endpoint-input {
  flex: 1;
  min-width: 0;
}
.mcp-endpoint-input :deep(.el-input__inner) {
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 12px;
}

/* 客户端下拉 + 传输单选同一行 */
.mcp-config-select-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  margin-top: 12px;
}
.mcp-client-select {
  flex: 0 0 auto;
  width: 132px;
}
.mcp-transport-hint {
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-secondary);
}

/* 预览全宽，操作按钮收在预览下方一行 */
.mcp-config-preview {
  margin: 12px 0 0;
  padding: 10px 12px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--border-color) 22%, transparent);
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 12px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-all;
  max-height: 180px;
  overflow: auto;
}
.mcp-config-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 10px;
}
.mcp-config-actions .el-button {
  margin-left: 0;
}
.mcp-scope-select {
  width: 148px;
  margin-left: auto;
}
.mcp-scope-select + .el-button {
  margin-left: 0;
}
.mcp-config-warning {
  margin-top: 8px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--el-color-warning);
}
.mcp-config-note {
  margin-top: 8px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-muted);
}
.mcp-connect-result {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 8px;
  color: var(--el-color-success);
  font-size: 12px;
}
.mcp-connect-result.is-error {
  color: var(--el-color-danger);
}
.mcp-connect-result code {
  padding: 7px 9px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--border-color) 24%, transparent);
  color: var(--text-secondary);
  overflow-wrap: anywhere;
}
.mcp-diagnostics {
  margin-top: 10px;
  padding: 10px 12px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--border-color) 16%, transparent);
}
.mcp-diagnostics-head {
  font-size: 12px;
  font-weight: 600;
  margin-bottom: 6px;
}
.mcp-diagnostics-item {
  display: flex;
  gap: 8px;
  font-size: 12px;
  line-height: 1.6;
}
.mcp-diagnostics-item.is-bad {
  color: var(--el-color-danger);
}
.mcp-diagnostics-name {
  flex: 0 0 auto;
  font-weight: 500;
}
.mcp-diagnostics-detail {
  color: var(--text-secondary);
  word-break: break-all;
}
.mcp-diagnostics-item.is-bad .mcp-diagnostics-detail {
  color: inherit;
}

/* 可用工具：按前缀分组的可折叠单行列表 */
.mcp-tool-group + .mcp-tool-group {
  margin-top: 4px;
}
.mcp-tool-group-head {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 6px 4px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-primary);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  text-align: left;
}
.mcp-tool-group-head:hover {
  background: color-mix(in srgb, var(--border-color) 18%, transparent);
}
.mcp-tool-group-arrow {
  display: inline-block;
  color: var(--text-muted);
  transition: transform 0.15s ease;
}
.mcp-tool-group-arrow.collapsed {
  transform: rotate(-90deg);
}
.mcp-tool-group-count {
  color: var(--text-muted);
  font-weight: 400;
}
.mcp-tool-rows {
  padding: 0 4px 4px 22px;
}
.mcp-tool-row {
  display: flex;
  align-items: baseline;
  gap: 12px;
  min-width: 0;
  padding: 4px 0;
}
.mcp-tool-row + .mcp-tool-row {
  border-top: 1px solid color-mix(in srgb, var(--border-color) 40%, transparent);
}
.mcp-tool-name {
  flex: 0 0 auto;
  font-family: ui-monospace, Consolas, monospace;
  font-size: 12px;
  font-weight: 700;
  color: var(--text-primary);
}
.mcp-tool-desc {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  color: var(--text-muted);
  font-size: 11px;
  line-height: 1.45;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mcp-error,
.mcp-empty {
  padding: 20px 14px;
  color: var(--text-muted);
  font-size: 12px;
  text-align: center;
}
.mcp-error {
  color: var(--danger);
}

@media (max-width: 720px) {
  .mcp-summary,
  .mcp-copy-row,
  .mcp-config-select-row {
    align-items: stretch;
    flex-direction: column;
  }
  .mcp-summary-meta {
    white-space: normal;
  }
}
</style>
