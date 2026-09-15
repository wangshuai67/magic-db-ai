<template>
  <div class="layout-container" :style="{ fontSize: `${ui.fontSize}px` }">
    <header class="topbar">
      <div class="topbar-left">
        <router-link to="/workspace" class="brand">
          <img src="../assets/image/logo.png" alt="MagicDB Studio" class="brand-logo" />
        </router-link>
        <div class="brand-divider" />
        <nav class="top-menu">
          <el-tooltip
            v-for="item in menus"
            :key="item.path"
            :content="item.label"
            placement="bottom"
            :show-after="600"
          >
            <button
              v-if="item.path === '/tools' || item.path === '/settings' || item.path === '/sql-history' || item.path === '/connections' || item.path === '/ai-history'"
              type="button"
              class="menu-btn"
              :class="{ active: item.path === '/tools' ? showToolLauncher : item.path === '/settings' ? showSettings : item.path === '/sql-history' ? showSqlHistory : item.path === '/ai-history' ? showAiHistory : showConnections }"
              @click="item.path === '/tools' ? (showToolLauncher = true) : item.path === '/settings' ? (showSettings = true) : item.path === '/sql-history' ? (showSqlHistory = true) : item.path === '/ai-history' ? (showAiHistory = true) : openConnectionCenter('list')"
            >
              <DIcon :name="item.iconName" :size="16" />
              <span class="menu-label">{{ item.label }}</span>
            </button>
            <router-link
              v-else
              :to="item.path"
              class="menu-btn"
              :class="{ active: $route.path === item.path }"
            >
              <DIcon :name="item.iconName" :size="16" />
              <span class="menu-label">{{ item.label }}</span>
            </router-link>
          </el-tooltip>
        </nav>
      </div>
      <div class="actions">
        <el-dropdown trigger="click" popper-class="topbar-dropdown" @command="onWorkspaceCommand">
          <button type="button" class="ws-switcher" :title="translateOr('layout.switchWorkspace', '切换工作区')">
            <el-icon class="ws-icon">
              <component :is="session.currentWorkspace.type === 'team' ? UserFilled : User" />
            </el-icon>
            <span class="ws-name">{{ session.currentWorkspace.name }}</span>
            <el-icon class="ws-caret"><ArrowDown /></el-icon>
          </button>
          <template #dropdown>
            <el-dropdown-menu>
              <div class="dd-section-title">{{ translateOr('layout.switchWorkspace', '切换工作区') }}</div>
              <el-dropdown-item
                v-for="w in session.workspaces"
                :key="w.id"
                :command="`switch:${w.id}`"
                :class="{ 'is-current': w.id === session.currentWorkspaceId }"
              >
                <div class="ws-item">
                  <el-icon class="ws-item-ico">
                    <component :is="w.type === 'team' ? UserFilled : User" />
                  </el-icon>
                  <div class="ws-item-main">
                    <div class="ws-item-name">{{ w.name }}</div>
                    <div class="ws-item-sub">
                      {{
                        w.type === 'team'
                          ? translateOrWith('layout.workspaceTeam', `团队 · ${w.memberCount ?? 0} 位成员`, { count: w.memberCount ?? 0 })
                          : translateOr('layout.workspacePersonal', '仅你可见')
                      }}
                    </div>
                  </div>
                  <el-icon v-if="w.id === session.currentWorkspaceId" class="ws-item-check">
                    <Check />
                  </el-icon>
                </div>
              </el-dropdown-item>
              <!-- 工作区管理和新建团队工作区功能预留 -->
            </el-dropdown-menu>
          </template>
        </el-dropdown>

        <NotificationCenter />

        <div class="actions-divider" />

        <div class="theme-btns">
          <el-tooltip :content="translateOr('layout.themeAuto', '跟随系统')" placement="bottom">
            <button
              type="button"
              class="theme-btn"
              :aria-label="translateOr('layout.themeAuto', '跟随系统')"
              :class="{ active: ui.themeMode === 'auto' }"
              @click="onThemeChange('auto')"
            >
              <el-icon><Monitor /></el-icon>
            </button>
          </el-tooltip>
          <el-tooltip :content="translateOr('layout.themeDark', '暗色主题')" placement="bottom">
            <button
              type="button"
              class="theme-btn"
              :aria-label="translateOr('layout.themeDark', '暗色主题')"
              :class="{ active: ui.themeMode === 'dark' }"
              @click="onThemeChange('dark')"
            >
              <el-icon><Moon /></el-icon>
            </button>
          </el-tooltip>
          <el-tooltip :content="translateOr('layout.themeLight', '亮色主题')" placement="bottom">
            <button
              type="button"
              class="theme-btn"
              :aria-label="translateOr('layout.themeLight', '亮色主题')"
              :class="{ active: ui.themeMode === 'light' }"
              @click="onThemeChange('light')"
            >
              <el-icon><Sunny /></el-icon>
            </button>
          </el-tooltip>
        </div>

        <div class="actions-divider" />

        <el-dropdown trigger="click" popper-class="topbar-dropdown" @command="onUserCommand">
          <button type="button" class="user-avatar" :title="session.user.name">
            <span class="avatar-initials">{{ session.userInitials }}</span>
          </button>
          <template #dropdown>
            <el-dropdown-menu>
              <div class="user-card">
                <div class="user-card-avatar">{{ session.userInitials }}</div>
                <div class="user-card-main">
                  <div class="user-card-name">{{ session.user.name }}</div>
                  <div class="user-card-email">{{ session.user.email }}</div>
                  <div class="user-card-role">{{ roleLabel(session.user.role) }}</div>
                </div>
              </div>
              <el-dropdown-item command="security">
                <el-icon><Key /></el-icon>{{ session.hasPassword ? translateOr('layout.changePassword', '修改密码') : translateOr('layout.setPassword', '设置密码') }}
              </el-dropdown-item>
              <el-dropdown-item command="appearance">
                <el-icon><Brush /></el-icon>{{ translateOr('layout.userAppearance', '主题与外观') }}
              </el-dropdown-item>
              <el-dropdown-item command="preferences">
                <el-icon><Setting /></el-icon>{{ translateOr('layout.userPreferences', '更多设置') }}
              </el-dropdown-item>
              <!-- 帮助中心功能预留 -->
              <el-dropdown-item command="shortcuts">
                <el-icon><Document /></el-icon>{{ translateOr('layout.userShortcuts', '快捷键') }}
              </el-dropdown-item>
              <el-dropdown-item command="about">
                <el-icon><InfoFilled /></el-icon>{{ translateOr('layout.userAbout', '关于 MagicDB Studio') }}
              </el-dropdown-item>
              <el-dropdown-item v-if="session.hasPassword" divided command="lock">
                <el-icon><Lock /></el-icon>{{ translateOr('layout.userLock', '锁定') }}
              </el-dropdown-item>
              <el-dropdown-item v-if="session.hasPassword" divided command="signout">
                <el-icon><SwitchButton /></el-icon>{{ translateOr('layout.userSignOut', '退出登录') }}
              </el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
      </div>
    </header>
    <main class="content-area" :class="{ 'workspace-content': isWorkspace }">
      <router-view />
    </main>

    <ToolLauncherDialog
      v-model:visible="showToolLauncher"
      :requested-tool-id="requestedToolId"
      :requested-tool-request-id="requestedToolRequestId"
    />
    <el-dialog v-model="showSettings" :title="translateOr('layout.dialogSettings', '设置')" width="860px" top="6vh" class="settings-dialog" destroy-on-close>
      <SettingsView />
    </el-dialog>
    <el-dialog v-model="showAccountSettings" :title="translateOr('layout.accountTitle', '账户与外观')" width="520px" top="9vh" class="account-dialog">
      <div class="account-settings">
        <section class="account-section">
          <div class="account-section-head">
            <div>
              <div class="account-section-title">{{ translateOr('layout.accessProtection', '访问保护') }}</div>
              <div class="account-section-sub">{{ session.hasPassword ? translateOr('layout.passwordEnabled', '已启用密码') : translateOr('layout.passwordNotSet', '未设置密码') }}</div>
            </div>
            <el-tag :type="session.hasPassword ? 'success' : 'info'" effect="plain">
              {{ session.hasPassword ? translateOr('layout.protected', '已保护') : translateOr('layout.optional', '可选') }}
            </el-tag>
          </div>

          <el-form
            ref="passwordFormRef"
            :model="passwordForm"
            :rules="passwordRules"
            label-position="top"
            class="password-form"
          >
            <el-form-item v-if="session.hasPassword" :label="translateOr('layout.currentPassword', '当前密码')" prop="currentPassword">
              <el-input v-model="passwordForm.currentPassword" type="password" show-password autocomplete="current-password" />
            </el-form-item>
            <el-form-item :label="translateOr('layout.newPassword', '新密码')" prop="password">
              <el-input v-model="passwordForm.password" type="password" show-password autocomplete="new-password" />
            </el-form-item>
            <el-form-item :label="translateOr('layout.confirmPassword', '确认新密码')" prop="confirmPassword">
              <el-input v-model="passwordForm.confirmPassword" type="password" show-password autocomplete="new-password" />
            </el-form-item>
          </el-form>

          <el-button type="primary" :loading="passwordSaving" @click="savePassword">
            {{ session.hasPassword ? translateOr('layout.changePassword', '修改密码') : translateOr('layout.setPassword', '设置密码') }}
          </el-button>
        </section>

        <section class="account-section">
          <div class="account-section-head">
            <div>
              <div class="account-section-title">{{ translateOr('layout.themeAndAccent', '主题与配色') }}</div>
              <div class="account-section-sub">{{ themeLabel }} · {{ accentLabel }}</div>
            </div>
          </div>

          <div class="account-theme-row">
            <button
              v-for="option in accountThemeOptions"
              :key="option.value"
              type="button"
              class="account-theme-choice"
              :class="{ active: ui.themeMode === option.value }"
              @click="ui.applyTheme(option.value)"
            >
              <el-icon><component :is="option.icon" /></el-icon>
              <span>{{ option.label }}</span>
            </button>
          </div>

          <div class="account-accent-row">
            <button
              v-for="color in accountAccentOptions"
              :key="color.value"
              type="button"
              class="account-accent-swatch"
              :class="{ active: ui.accentColor === color.value }"
              :data-accent="color.value"
              :aria-label="color.label"
              :title="color.label"
              @click="ui.applyAccent(color.value)"
            >
              <el-icon v-if="ui.accentColor === color.value"><Check /></el-icon>
            </button>
          </div>
        </section>
      </div>
    </el-dialog>
    <el-dialog
      v-model="showSqlHistory"
      width="1200px"
      top="5vh"
      class="sql-history-dialog"
      destroy-on-close
      :show-close="false"
      :fullscreen="isSqlHistoryFullscreen"
    >
      <template #header>
        <div class="sql-history-header">
          <span class="sql-history-title">{{ translateOr('layout.dialogSqlHistory', 'SQL 执行历史') }}</span>
          <div class="sql-history-actions">
            <el-tooltip :content="isSqlHistoryFullscreen ? translateOr('layout.exitFullscreen', '退出全屏') : translateOr('layout.enterFullscreen', '全屏查看')" placement="bottom">
              <button type="button" class="dialog-header-btn" @click="isSqlHistoryFullscreen = !isSqlHistoryFullscreen">
                <DIcon :name="isSqlHistoryFullscreen ? 'fullscreen_exit' : 'fullscreen'" :size="14" />
              </button>
            </el-tooltip>
            <button type="button" class="dialog-header-btn" @click="showSqlHistory = false">
              <el-icon><Close /></el-icon>
            </button>
          </div>
        </div>
      </template>
      <SqlHistoryPage @open-ddl-changes="openSchemaChangeFromHistory" />
    </el-dialog>
    <el-dialog
      v-model="showAiHistory"
      width="1200px"
      top="5vh"
      class="ai-history-dialog"
      destroy-on-close
    >
      <AiHistoryPage />
    </el-dialog>
    <ToolHostDialog v-model="showSchemaChangeHistory" :title="schemaChangeTitle" layout="workspace" scroll="content">
      <SchemaChangeHistory
        :initial-data-source-id="schemaChangeContext.dataSourceId"
        :initial-database="schemaChangeContext.databaseName"
        :initial-start-time="schemaChangeContext.startTime"
        :initial-end-time="schemaChangeContext.endTime"
        :initial-keyword="schemaChangeContext.keyword"
      />
    </ToolHostDialog>
    <el-dialog v-model="showConnections" :title="translateOr('layout.dialogConnections', '连接中心')" width="1100px" top="5vh" class="connections-dialog" destroy-on-close>
      <ConnectionsView :initial-action="connectionCenterAction" :action-request-id="connectionCenterRequestId" />
    </el-dialog>

    <footer class="statusbar">
      <div class="sb-section sb-left">
        <template v-if="statusContext">
          <span class="sb-label">{{ wb.browserContext ? translateOr('layout.statusBrowse', '浏览') : 'SQL' }}</span>
          <span class="sb-dot" :class="`is-${statusContext.status || 'unknown'}`" />
          <span class="sb-text sb-conn-name">{{ statusContext.connectionName }}</span>
          <span
            v-if="statusContext.environment"
            class="sb-env"
            :data-env="statusContext.environment"
          >
            {{ statusContext.environment }}
          </span>
          <span class="sb-divider" />
          <span class="sb-text sb-db-type">{{ statusContext.dbType }}</span>
          <template v-if="statusContext.database">
            <span class="sb-divider" />
            <span class="sb-text">{{ statusContext.database }}</span>
          </template>
          <template v-if="statusContext.schemaName">
            <span class="sb-sep">/</span>
            <span class="sb-text">{{ statusContext.schemaName }}</span>
          </template>
        </template>
        <template v-else>
          <span class="sb-dot is-offline" />
          <span class="sb-text sb-muted">{{ translateOr('layout.statusNoDataSource', '未连接数据源') }}</span>
        </template>
      </div>

      <div class="sb-section sb-center">
        <template v-if="wb.running">
          <span class="sb-running-dot" />
          <span class="sb-text sb-accent">{{ translateOr('layout.statusRunning', '正在执行…') }}</span>
        </template>
        <template v-else-if="wb.lastExecution">
          <template v-if="wb.lastExecution.success">
            <el-icon class="sb-ok"><CircleCheckFilled /></el-icon>
            <span class="sb-text">{{ formatRows(wb.lastExecution.rowCount) }} {{ translateOr('layout.statusRows', '行') }}</span>
            <span class="sb-sep">·</span>
            <span class="sb-text">{{ formatElapsed(wb.lastExecution.elapsedMs) }}</span>
            <span class="sb-sep">·</span>
            <span class="sb-text sb-muted">{{ formatTime(wb.lastExecution.finishedAt) }}</span>
          </template>
          <template v-else>
            <el-icon class="sb-err"><CircleCloseFilled /></el-icon>
            <span class="sb-text sb-err-text" :title="wb.lastExecution.error">
              {{ wb.lastExecution.error || translateOr('layout.statusExecFailed', '执行失败') }}
            </span>
          </template>
        </template>
        <template v-else>
          <span class="sb-text sb-muted">{{ translateOr('layout.statusReady', '就绪') }}</span>
        </template>
      </div>

      <div class="sb-section sb-right">
        <template v-if="wb.executionContext">
          <span class="sb-label">SQL</span>
          <span class="sb-dot" :class="`is-${wb.executionContext.status || 'unknown'}`" />
          <span class="sb-text sb-conn-name">{{ wb.executionContext.connectionName }}</span>
          <span class="sb-divider" />
          <span class="sb-text sb-db-type">{{ wb.executionContext.dbType }}</span>
          <template v-if="wb.executionContext.database">
            <span class="sb-divider" />
            <span class="sb-text">{{ wb.executionContext.database }}</span>
          </template>
          <template v-if="wb.executionContext.schemaName">
            <span class="sb-sep">/</span>
            <span class="sb-text">{{ wb.executionContext.schemaName }}</span>
          </template>
        </template>
        <span v-else class="sb-text sb-muted">{{ translateOr('layout.statusSqlUnbound', 'SQL 未绑定连接') }}</span>
        <span class="sb-divider" />
        <span class="sb-text sb-muted">{{ APP_NAME }} · {{ APP_VERSION_LABEL }}</span>
      </div>
    </footer>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import {
  ArrowDown,
  Brush,
  Check,
  CircleCheckFilled,
  CircleCloseFilled,
  Close,
  Document,
  InfoFilled,
  Key,
  Lock,
  Monitor,
  Moon,
  // QuestionFilled, // 帮助中心功能预留
  Setting,
  Sunny,
  SwitchButton,
  User,
  UserFilled
} from '@element-plus/icons-vue'
import DIcon from '../components/DIcon.vue'
import NotificationCenter from '../components/NotificationCenter.vue'
import { ElMessage, type FormInstance, type FormRules } from 'element-plus'
import { useRoute, useRouter } from 'vue-router'
import { useUiStore, type AccentColor, type UiThemeMode } from '../stores/ui'
import { useSessionStore, type SessionUser } from '../stores/session'
import { useWorkbenchStore } from '../stores/workbench'
// import { useGlobalShortcut } from '../composables/useGlobalShortcut' // 命令面板功能预留
import ToolLauncherDialog from '../components/tools/ToolLauncherDialog.vue'
import ToolHostDialog from '../components/tools/ToolHostDialog.vue'
import SettingsView from '../views/SettingsView.vue'
import SqlHistoryPage from '../views/SqlHistoryPage.vue'
import AiHistoryPage from '../views/AiHistoryPage.vue'
import SchemaChangeHistory from '../views/SchemaChangeHistory.vue'
import ConnectionsView from '../views/ConnectionsView.vue'
import { TOOL_LAUNCH_EVENT, type ToolLaunchRequest } from '../tool-center/events'
import {
  CONNECTION_CENTER_EVENT,
  type ConnectionCenterMode,
  type ConnectionCenterRequest
} from '../utils/connectionCenterEvents'
import { APP_NAME, APP_VERSION_LABEL } from '../constants/appMeta'
import { translateOr, translateOrWith } from '../utils/i18nText'

const route = useRoute()
const router = useRouter()
const ui = useUiStore()
const session = useSessionStore()
const wb = useWorkbenchStore()

// 命令面板未实现，快捷键定义已从 stores/shortcuts.ts 移除（它原本占着 Ctrl+K，
// 与 AI 生成 SQL 冲突，且让设置页显示的键位与实际行为不一致）。
// 将来真要做的话用 Ctrl+Shift+P，别再占 Ctrl+K：
// const { register: registerShortcut } = useGlobalShortcut()
// registerShortcut('global.commandPalette', () => { ... })

const menus = computed(() => [
  { path: '/workspace', label: translateOr('nav.workspace', '工作台'), iconName: 'database_navigator' },
  { path: '/connections', label: translateOr('nav.connections', '连接中心'), iconName: 'connections' },
  { path: '/sql-history', label: translateOr('nav.sqlHistory', '执行历史'), iconName: 'clock_play' },
  { path: '/ai-history', label: translateOr('nav.aiHistory', 'AI 历史'), iconName: 'ai_assistant' },
  { path: '/driver-center', label: translateOr('nav.driverCenter', '驱动中心'), iconName: 'driver_manager' },
  { path: '/tools', label: translateOr('nav.tools', '插件市场'), iconName: 'tools' },
  { path: '/ask-data', label: translateOr('nav.askData', 'AI 问数'), iconName: 'ai_assistant' },
  { path: '/settings', label: translateOr('nav.settings', '设置'), iconName: 'configuration' }
])

const showToolLauncher = ref(false)
const requestedToolId = ref('')
const requestedToolRequestId = ref(0)

function onToolLaunchRequest(event: Event) {
  const detail = (event as CustomEvent<ToolLaunchRequest>).detail
  if (!detail?.toolId) return
  requestedToolId.value = detail.toolId
  requestedToolRequestId.value = detail.requestId || Date.now()
  showToolLauncher.value = true
}

onMounted(() => window.addEventListener(TOOL_LAUNCH_EVENT, onToolLaunchRequest))
onBeforeUnmount(() => window.removeEventListener(TOOL_LAUNCH_EVENT, onToolLaunchRequest))
const showSettings = ref(false)
const showAccountSettings = ref(false)
const showSqlHistory = ref(false)
const showSchemaChangeHistory = ref(false)
const schemaChangeTitle = computed(() => translateOr('layout.dialogSchemaChange', '\u7ed3\u6784\u53d8\u66f4\u8ffd\u8e2a'))
const schemaChangeContext = reactive<{
  dataSourceId?: number
  databaseName?: string
  startTime?: string
  endTime?: string
  keyword?: string
}>({})
const showConnections = ref(false)
const connectionCenterAction = ref<ConnectionCenterMode>('list')
const connectionCenterRequestId = ref(0)

function openConnectionCenter(mode: ConnectionCenterMode = 'list', requestId?: number) {
  connectionCenterAction.value = mode
  connectionCenterRequestId.value = requestId || Date.now()
  showConnections.value = true
}

function onConnectionCenterRequest(event: Event) {
  const detail = (event as CustomEvent<ConnectionCenterRequest>).detail
  openConnectionCenter(detail?.mode || 'list', detail?.requestId)
}

onMounted(() => window.addEventListener(CONNECTION_CENTER_EVENT, onConnectionCenterRequest))
onBeforeUnmount(() => window.removeEventListener(CONNECTION_CENTER_EVENT, onConnectionCenterRequest))

const isSqlHistoryFullscreen = ref(false)
const showAiHistory = ref(false)

function openSchemaChangeFromHistory(payload?: { dataSourceId?: number; databaseName?: string; startTime?: string; endTime?: string; keyword?: string }) {
  schemaChangeContext.dataSourceId = payload?.dataSourceId
  schemaChangeContext.databaseName = payload?.databaseName
  schemaChangeContext.startTime = payload?.startTime
  schemaChangeContext.endTime = payload?.endTime
  schemaChangeContext.keyword = payload?.keyword
  showSqlHistory.value = false
  showSchemaChangeHistory.value = true
}

const passwordFormRef = ref<FormInstance>()
const passwordSaving = ref(false)
const passwordForm = reactive({
  currentPassword: '',
  password: '',
  confirmPassword: ''
})

// 这几个下拉/选项数组必须是 computed：模块级常量只在首次求值，切语言不会重算。
const accountThemeOptions = computed<{ value: UiThemeMode; label: string; icon: typeof Monitor }[]>(() => [
  { value: 'auto', label: translateOr('layout.themeAuto', '跟随系统'), icon: Monitor },
  { value: 'dark', label: translateOr('layout.themeDarkShort', '深色'), icon: Moon },
  { value: 'light', label: translateOr('layout.themeLightShort', '浅色'), icon: Sunny }
])

const accountAccentOptions = computed<{ value: AccentColor; label: string }[]>(() => [
  { value: 'blue', label: translateOr('layout.accentBlue', '蓝色') },
  { value: 'cyan', label: translateOr('layout.accentCyan', '青色') },
  { value: 'green', label: translateOr('layout.accentGreen', '绿色') },
  { value: 'amber', label: translateOr('layout.accentAmber', '琥珀') },
  { value: 'purple', label: translateOr('layout.accentPurple', '紫色') },
  { value: 'pink', label: translateOr('layout.accentPink', '粉色') },
  { value: 'red', label: translateOr('layout.accentRed', '红色') }
])

const isWorkspace = computed(() => route.path === '/workspace')
const statusContext = computed(() => wb.browserContext || wb.executionContext)
const themeLabel = computed(() => accountThemeOptions.value.find(item => item.value === ui.themeMode)?.label || translateOr('layout.themeAuto', '跟随系统'))
const accentLabel = computed(() => accountAccentOptions.value.find(item => item.value === ui.accentColor)?.label || translateOr('layout.accentBlue', '蓝色'))

// 连接中心是布局级弹窗。工作台内切换连接只更新 query，导航完成后关闭弹窗，
// 避免旧的连接列表遮挡已经切换的工作台上下文。
watch(
  () => [route.path, route.query.connectionId] as const,
  ([path, connectionId], [previousPath, previousConnectionId]) => {
    if (
      showConnections.value &&
      path === '/workspace' &&
      (path !== previousPath || connectionId !== previousConnectionId)
    ) {
      showConnections.value = false
    }
  }
)

const passwordRules = computed<FormRules>(() => ({
  currentPassword: [
    {
      validator: (_rule, value, callback) => {
        if (session.hasPassword && !value) callback(new Error(translateOr('layout.validateCurrentPassword', '请输入当前密码')))
        else callback()
      },
      trigger: 'blur'
    }
  ],
  password: [
    { required: true, message: translateOr('layout.validateNewPassword', '请输入新密码'), trigger: 'blur' },
    { min: 4, message: translateOr('layout.validatePasswordMin', '密码至少 4 位'), trigger: 'blur' }
  ],
  confirmPassword: [
    { required: true, message: translateOr('layout.validateConfirmPassword', '请再次输入新密码'), trigger: 'blur' },
    {
      validator: (_rule, value, callback) => {
        if (value === passwordForm.password) callback()
        else callback(new Error(translateOr('layout.validatePasswordMismatch', '两次输入的密码不一致')))
      },
      trigger: 'blur'
    }
  ]
}))

watch(showAccountSettings, (visible) => {
  if (visible) resetPasswordForm()
})

function onThemeChange(v: UiThemeMode) {
  ui.applyTheme(v)
}

function roleLabel(role: SessionUser['role']) {
  const fallback = { owner: '所有者', admin: '管理员', member: '成员', viewer: '只读' }[role]
  const key = { owner: 'roleOwner', admin: 'roleAdmin', member: 'roleMember', viewer: 'roleViewer' }[role]
  return translateOr(`layout.${key}`, fallback)
}

function onWorkspaceCommand(cmd: string) {
  if (typeof cmd === 'string' && cmd.startsWith('switch:')) {
    const id = cmd.slice('switch:'.length)
    if (id !== session.currentWorkspaceId) {
      session.switchWorkspace(id)
      const name = session.currentWorkspace.name
      ElMessage.success(translateOrWith('layout.msgSwitched', `已切换到「${name}」`, { name }))
    }
    return
  }
  if (cmd === 'manage') {
    ElMessage.info(translateOr('layout.msgWorkspaceManage', '工作区管理将在后续版本开放'))
  } else if (cmd === 'create') {
    ElMessage.info(translateOr('layout.msgWorkspaceCreate', '新建团队工作区将在后续版本开放'))
  }
}

function onUserCommand(cmd: string) {
  switch (cmd) {
    case 'security':
    case 'appearance':
      openAccountSettings()
      break
    case 'preferences':
      showSettings.value = true
      break
    // case 'help': 帮助中心功能预留
    case 'shortcuts':
      router.push({ path: '/settings', query: { section: 'shortcuts' } })
      break
    case 'about':
      ElMessage.info(translateOrWith(
        'layout.aboutMessage',
        `${APP_NAME} · 数据库客户端 ${APP_VERSION_LABEL}`,
        { app: APP_NAME, version: APP_VERSION_LABEL }
      ))
      break
    case 'lock':
      if (session.lock()) ElMessage.success(translateOr('layout.msgLocked', '已锁定'))
      else ElMessage.info(translateOr('layout.msgNoPassword', '当前未设置密码'))
      break
    case 'signout':
      ElMessage.success(translateOr('layout.msgSignedOut', '已退出登录（占位交互）'))
      session.signOut()
      break
  }
}

function openAccountSettings() {
  resetPasswordForm()
  showAccountSettings.value = true
}

function resetPasswordForm() {
  passwordForm.currentPassword = ''
  passwordForm.password = ''
  passwordForm.confirmPassword = ''
  passwordFormRef.value?.clearValidate()
}

async function savePassword() {
  if (passwordSaving.value) return
  await passwordFormRef.value?.validate()
  passwordSaving.value = true
  const hadPassword = session.hasPassword
  try {
    await session.updatePassword({
      currentPassword: hadPassword ? passwordForm.currentPassword : undefined,
      password: passwordForm.password
    })
    ElMessage.success(hadPassword
      ? translateOr('layout.msgPasswordChanged', '密码已修改')
      : translateOr('layout.msgPasswordSet', '密码已设置'))
    showAccountSettings.value = false
    resetPasswordForm()
  } finally {
    passwordSaving.value = false
  }
}

function formatRows(n: number) {
  return n >= 10000 ? `${(n / 10000).toFixed(1)}w` : n.toLocaleString('zh-CN')
}
function formatElapsed(ms: number) {
  if (ms < 1000) return `${ms} ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(2)} s`
  const m = Math.floor(ms / 60_000)
  const s = Math.floor((ms % 60_000) / 1000)
  return `${m}m ${s}s`
}
function formatTime(ts: number) {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}
</script>

<style scoped>
.layout-container {
  height: 100vh;
  width: 100%;
  display: grid;
  grid-template-rows: 46px 1fr 24px;
  background: var(--bg-app);
  color: var(--text-primary);
  overflow: hidden;
}
.brand {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  display: flex;
  align-items: center;
  justify-content: center;
  text-decoration: none;
  flex-shrink: 0;
  overflow: hidden;
}
.brand-logo {
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.brand-divider {
  width: 1px;
  height: 16px;
  background: color-mix(in srgb, var(--border-color) 70%, transparent);
  flex-shrink: 0;
  margin: 0 2px;
}
.menu-btn {
  height: 26px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 0 6px;
  font-size: 11px;
  text-decoration: none;
  color: color-mix(in srgb, var(--text-primary) 62%, var(--text-secondary));
  background: color-mix(in srgb, var(--bg-panel) 88%, var(--bg-elevated));
  min-width: 0;
  flex-shrink: 0;
  transition: color 0.18s, background 0.18s, border-color 0.18s, box-shadow 0.18s;
}
.menu-btn :deep(.el-icon) {
  color: color-mix(in srgb, var(--text-primary) 55%, var(--text-secondary));
  transition: color 0.15s ease;
}
.menu-btn :deep(.d-icon) {
  color: color-mix(in srgb, var(--accent) 38%, var(--text-primary));
  transition: color 0.15s ease;
}
.menu-btn:hover { color: var(--text-primary); background: var(--bg-hover); }
.menu-btn:hover :deep(.el-icon) {
  color: color-mix(in srgb, var(--accent) 72%, var(--text-primary));
}
.menu-btn:hover :deep(.d-icon) {
  color: color-mix(in srgb, var(--accent) 72%, var(--text-primary));
}
.menu-btn.active {
  color: var(--text-primary);
  border-color: color-mix(in srgb, var(--accent) 55%, var(--border-color));
  background: color-mix(in srgb, var(--accent) 15%, var(--bg-elevated));
  box-shadow: var(--shadow-accent);
  border-left: 2px solid var(--accent);
}
.menu-btn.active :deep(.el-icon) {
  color: color-mix(in srgb, var(--accent) 86%, var(--text-primary));
}
.menu-btn.active :deep(.d-icon) {
  color: var(--accent);
}
.topbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 4px;
  padding: 0 6px;
  border-bottom: 1px solid var(--border-color);
  background: var(--bg-panel);
  min-width: 0;
  overflow: hidden;
}
.topbar-left {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  flex: 1;
  overflow: hidden;
}
.top-menu {
  display: flex;
  align-items: center;
  gap: 3px;
  min-width: 0;
  overflow-x: auto;
  padding: 2px 0;
  scrollbar-width: none;
  -ms-overflow-style: none;
}
.top-menu::-webkit-scrollbar {
  display: none;
}
.actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
  min-width: 0;
}
.actions-divider {
  width: 1px;
  height: 14px;
  background: color-mix(in srgb, var(--border-color) 65%, transparent);
}
.theme-btns {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border: 1px solid color-mix(in srgb, var(--border-color) 65%, transparent);
  border-radius: 6px;
  background: color-mix(in srgb, var(--bg-elevated) 75%, transparent);
}
.theme-btn {
  width: 22px;
  height: 20px;
  border: 1px solid transparent;
  border-radius: 4px;
  background: transparent;
  color: var(--text-secondary);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  font-size: 11px;
  transition: all 0.15s ease;
}
.theme-btn:hover {
  color: var(--text-primary);
  background: var(--bg-hover);
}
.theme-btn.active {
  background: var(--accent-gradient);
  border-color: var(--accent);
  color: #fff;
  box-shadow: var(--shadow-accent);
}
.menu-label {
  white-space: nowrap;
}

.ws-switcher {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 22px;
  max-width: 160px;
  padding: 0 6px 0 6px;
  border: 1px solid color-mix(in srgb, var(--border-color) 72%, transparent);
  border-radius: 5px;
  background: color-mix(in srgb, var(--bg-elevated) 82%, transparent);
  color: var(--text-secondary);
  font-size: 11px;
  cursor: pointer;
  transition: all 0.15s ease;
}
.ws-switcher:hover {
  color: var(--text-primary);
  border-color: color-mix(in srgb, var(--accent) 40%, var(--border-color));
  background: var(--bg-hover);
}
.ws-switcher .ws-icon {
  font-size: 12px;
  color: color-mix(in srgb, var(--accent) 70%, var(--text-secondary));
}
.ws-switcher .ws-name {
  max-width: 110px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ws-switcher .ws-caret {
  font-size: 10px;
  opacity: 0.7;
}

.user-avatar {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  border: 1px solid color-mix(in srgb, var(--accent) 40%, var(--border-color));
  background: linear-gradient(135deg, var(--accent), var(--accent-strong));
  color: #fff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  padding: 0;
  transition: transform 0.15s ease, box-shadow 0.15s ease;
}
.user-avatar:hover {
  transform: scale(1.05);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 32%, transparent);
}
.avatar-initials {
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.04em;
}

.account-settings {
  display: grid;
  gap: 14px;
}

.account-section {
  display: grid;
  gap: 12px;
  padding: 14px;
  border: 1px solid color-mix(in srgb, var(--border-color) 70%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--bg-elevated) 78%, transparent);
}

.account-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.account-section-title {
  color: var(--text-primary);
  font-size: 14px;
  font-weight: 700;
}

.account-section-sub {
  margin-top: 3px;
  color: var(--text-muted);
  font-size: 12px;
}

.password-form {
  display: grid;
  gap: 2px;
}

.password-form :deep(.el-form-item) {
  margin-bottom: 8px;
}

.account-theme-row {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}

.account-theme-choice {
  height: 34px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-panel);
  color: var(--text-secondary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  cursor: pointer;
}

.account-theme-choice:hover,
.account-theme-choice.active {
  color: var(--text-primary);
  border-color: color-mix(in srgb, var(--accent) 56%, var(--border-color));
  background: color-mix(in srgb, var(--accent) 12%, var(--bg-panel));
}

.account-accent-row {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  gap: 8px;
}

.account-accent-swatch {
  height: 28px;
  border: 1px solid color-mix(in srgb, #fff 40%, transparent);
  border-radius: 6px;
  cursor: pointer;
  color: #fff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.account-accent-swatch.active {
  outline: 2px solid color-mix(in srgb, var(--accent) 70%, #fff);
  outline-offset: 2px;
}

.account-accent-swatch[data-accent='blue'] { background: #3b82f6; }
.account-accent-swatch[data-accent='cyan'] { background: #06b6d4; }
.account-accent-swatch[data-accent='green'] { background: #10b981; }
.account-accent-swatch[data-accent='amber'] { background: #f59e0b; }
.account-accent-swatch[data-accent='purple'] { background: #8b5cf6; }
.account-accent-swatch[data-accent='pink'] { background: #ec4899; }
.account-accent-swatch[data-accent='red'] { background: #ef4444; }

.content-area {
  min-width: 0;
  min-height: 0;
  padding: 4px;
  overflow: auto;
}
.content-area.workspace-content {
  padding: 0;
}

.statusbar {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: 12px;
  padding: 0 10px;
  border-top: 1px solid var(--border-color);
  background: var(--bg-panel);
  color: var(--text-secondary);
  font-size: 11px;
  line-height: 1;
  user-select: none;
}
.sb-section {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  overflow: hidden;
}
.sb-center {
  justify-self: center;
}
.sb-right {
  justify-self: end;
}
.sb-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sb-label {
  display: inline-flex;
  align-items: center;
  padding: 1px 4px;
  border-radius: 3px;
  background: color-mix(in srgb, var(--accent) 12%, transparent);
  color: color-mix(in srgb, var(--accent) 86%, var(--text-primary));
  font-size: 10px;
  font-weight: 700;
}
.sb-conn-name {
  font-weight: 600;
  color: var(--text-primary);
  max-width: 180px;
}
.sb-db-type {
  color: var(--text-muted);
  font-variant: all-small-caps;
  letter-spacing: 0.05em;
}
.sb-muted {
  color: var(--text-muted);
}
.sb-accent {
  color: var(--accent);
  font-weight: 600;
}
.sb-divider {
  width: 1px;
  height: 10px;
  background: color-mix(in srgb, var(--border-color) 70%, transparent);
  margin: 0 2px;
}
.sb-sep {
  color: var(--text-muted);
  padding: 0 1px;
}
.sb-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex-shrink: 0;
  background: var(--text-muted);
}
.sb-dot.is-online {
  background: var(--success);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--success) 30%, transparent);
}
.sb-dot.is-warning {
  background: var(--warning);
}
.sb-dot.is-offline {
  background: var(--danger);
}
.sb-dot.is-unknown {
  background: var(--text-muted);
  opacity: 0.65;
}
.sb-env {
  display: inline-flex;
  align-items: center;
  padding: 1px 5px;
  border-radius: 3px;
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.08em;
  border: 1px solid transparent;
}
.sb-env[data-env='PROD'] {
  background: color-mix(in srgb, var(--danger) 20%, transparent);
  color: color-mix(in srgb, var(--danger) 80%, var(--text-primary));
  border-color: color-mix(in srgb, var(--danger) 42%, transparent);
}
.sb-env[data-env='STAGING'],
.sb-env[data-env='UAT'] {
  background: color-mix(in srgb, var(--warning) 18%, transparent);
  color: color-mix(in srgb, var(--warning) 80%, var(--text-primary));
  border-color: color-mix(in srgb, var(--warning) 40%, transparent);
}
.sb-env[data-env='TEST'],
.sb-env[data-env='SIT'],
.sb-env[data-env='DEV'] {
  background: color-mix(in srgb, var(--success) 14%, transparent);
  color: color-mix(in srgb, var(--success) 78%, var(--text-primary));
  border-color: color-mix(in srgb, var(--success) 34%, transparent);
}
.sb-running-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--accent);
  animation: sb-pulse 1.2s ease-in-out infinite;
}
@keyframes sb-pulse {
  0%, 100% { opacity: 0.35; transform: scale(0.9); }
  50% { opacity: 1; transform: scale(1.15); }
}
.sb-ok {
  color: var(--success);
  font-size: 12px;
}
.sb-err {
  color: var(--danger);
  font-size: 12px;
}
.sb-err-text {
  color: color-mix(in srgb, var(--danger) 82%, var(--text-primary));
  max-width: 360px;
}
.sb-chip {
  padding: 1px 6px;
  border-radius: 3px;
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.08em;
  border: 1px solid color-mix(in srgb, var(--border-color) 70%, transparent);
  background: var(--bg-elevated);
  color: var(--text-secondary);
}
.sb-chip-demo {
  background: color-mix(in srgb, var(--warning) 14%, var(--bg-elevated));
  color: color-mix(in srgb, var(--warning) 82%, var(--text-primary));
  border-color: color-mix(in srgb, var(--warning) 36%, transparent);
}
</style>

<style>
.settings-dialog .el-dialog__body {
  height: 70vh;
  padding: 0;
  overflow: hidden;
}
.sql-history-dialog .el-dialog__body {
  height: 75vh;
  padding: 0;
  overflow: hidden;
}
.sql-history-dialog .page-header { display: none; }
.sql-history-dialog .sql-history-page { padding: 0; max-width: none; }
.sql-history-dialog .history-card { border: none; border-radius: 0; padding: 12px; height: calc(75vh - 0px); display: flex; flex-direction: column; overflow: hidden; }
.sql-history-dialog .history-table { flex: 1; overflow: auto; }
.sql-history-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-right: 0;
}
.sql-history-title {
  font-size: 16px;
  font-weight: 600;
  color: var(--text-primary);
}
.sql-history-actions {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}
.dialog-header-btn {
  width: 28px;
  height: 28px;
  border: none;
  background: transparent;
  color: var(--text-secondary);
  border-radius: 4px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  font-size: 14px;
  transition: all 0.15s ease;
}
.dialog-header-btn:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}
.connections-dialog > .el-dialog__header {
  height: 44px;
  box-sizing: border-box;
  margin-right: 0;
  padding: 11px 16px;
  border-bottom: 1px solid color-mix(in srgb, var(--border-color) 74%, transparent);
}
.connections-dialog > .el-dialog__header .el-dialog__title {
  font-size: 16px;
  font-weight: 650;
  line-height: 22px;
}
.connections-dialog > .el-dialog__header .el-dialog__headerbtn {
  top: 0;
  width: 44px;
  height: 44px;
}
.connections-dialog > .el-dialog__body { height: 78vh; padding: 0; overflow: hidden; }
.account-dialog .el-dialog__body { padding: 14px 18px 18px; }
.connections-dialog .page { height: 100%; padding: 0; }
.connections-dialog .list-card {
  border-radius: 0;
  border: none;
  padding: 8px 10px 10px;
  gap: 8px;
  overflow-x: hidden;
}
.connections-dialog .connection-toolbar { min-width: 0; }
.connections-dialog .connection-toolbar > .card-title,
.connections-dialog .connection-toolbar > .toolbar-divider { display: none; }
.connections-dialog .filters {
  min-width: 0;
  grid-template-columns: minmax(160px, 1fr) 100px 100px;
  gap: 8px;
}

/* Wallpaper layout adaptations */
html[data-wallpaper] .layout-container {
  background: color-mix(in srgb, var(--bg-app) var(--wallpaper-opacity), transparent);
}
html[data-wallpaper] .topbar {
  background: color-mix(in srgb, var(--bg-panel) calc(var(--wallpaper-opacity) - 2%), transparent);
}
html[data-wallpaper] .content-area {
  background: transparent;
}
html[data-wallpaper] .statusbar {
  background: color-mix(in srgb, var(--bg-panel) calc(var(--wallpaper-opacity) - 2%), transparent);
}
</style>
