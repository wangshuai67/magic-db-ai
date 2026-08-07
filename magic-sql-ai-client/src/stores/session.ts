import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import {
  getLocalAuthStatus,
  getLocalSession,
  loginLocalAccount,
  setupLocalAccount,
  updateLocalPassword,
  type LocalAuthStatus,
  type LocalAuthSession,
  type LocalAccountSetupPayload,
  type LocalLoginPayload,
  type LocalPasswordUpdatePayload
} from '../api/user'

export interface SessionUser {
  id: string
  username: string
  name: string
  email: string
  role: 'owner' | 'admin' | 'member' | 'viewer'
  hasPassword: boolean
}

export interface Workspace {
  id: string
  name: string
  type: 'personal' | 'team'
  memberCount?: number
}

type AuthMode = 'loading' | 'setup' | 'login' | 'unlocked' | 'error'

const UNLOCKED_KEY = 'session.localUnlocked'
const LEGACY_UNLOCKED_BACKUP_KEY = 'session.localUnlockedBackup'
// 上次启动确认过的认证形态（是否已初始化 / 是否设了密码）。
// 桌面端单机，认证形态只会由用户在应用内改动，跨启动缓存是安全的。
// 用途：启动时先据此乐观渲染正确界面，避免整屏骨架空等后端就绪
// （后端就绪闸门会把首屏 API 请求 park 到 JVM 起来，约 4 秒）。
const AUTH_SHAPE_KEY = 'session.authShape'

interface CachedAuthShape {
  initialized: boolean
  hasPassword: boolean
}

function readCachedAuthShape(): CachedAuthShape | null {
  try {
    const raw = localStorage.getItem(AUTH_SHAPE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (typeof parsed?.initialized === 'boolean' && typeof parsed?.hasPassword === 'boolean') {
      return { initialized: parsed.initialized, hasPassword: parsed.hasPassword }
    }
  } catch {
    // 损坏的缓存忽略即可，退回骨架路径。
  }
  return null
}

function writeCachedAuthShape(shape: CachedAuthShape) {
  try {
    localStorage.setItem(
      AUTH_SHAPE_KEY,
      JSON.stringify({ initialized: shape.initialized, hasPassword: shape.hasPassword })
    )
  } catch {
    // 写缓存失败不影响启动，下次启动退回骨架路径。
  }
}

const EMPTY_USER: SessionUser = {
  id: 'local-pending',
  username: 'admin',
  name: '本地管理员',
  email: 'local@magicdb',
  role: 'owner',
  hasPassword: false
}

const EMPTY_WORKSPACE: Workspace = {
  id: 'local-pending',
  name: '本地工作区',
  type: 'personal',
  memberCount: 1
}

export const useSessionStore = defineStore('session', () => {
  const authMode = ref<AuthMode>('loading')
  const authStatus = ref<LocalAuthStatus | null>(null)
  const authError = ref<string | null>(null)
  const user = ref<SessionUser>(EMPTY_USER)
  const workspaces = ref<Workspace[]>([EMPTY_WORKSPACE])
  const currentWorkspaceId = ref<string>(
    localStorage.getItem('session.workspaceId') || EMPTY_WORKSPACE.id
  )

  const authReady = computed(() => authMode.value !== 'loading')
  const isUnlocked = computed(() => authMode.value === 'unlocked')
  const needsAuth = computed(() => authMode.value === 'setup' || authMode.value === 'login')
  const authFailed = computed(() => authMode.value === 'error')
  const hasPassword = computed(() => user.value.hasPassword || authStatus.value?.hasPassword === true)

  const currentWorkspace = computed<Workspace>(
    () => workspaces.value.find(w => w.id === currentWorkspaceId.value) ?? workspaces.value[0]
  )

  const userInitials = computed(() => {
    const n = user.value.name.trim() || user.value.username.trim()
    if (!n) return '?'
    const parts = n.split(/\s+/)
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase()
    return n.slice(0, 2).toUpperCase()
  })

  // 依据上次启动缓存的认证形态，先乐观进入正确界面，避免整屏骨架空等后端就绪。
  // - 无缓存 / 上次未初始化：保持 loading（真·首启，后端需初始化数据库，无从预判）。
  // - 已初始化 + 无密码：直接进 unlocked，工作台外壳立刻渲染，数据待后端就绪后填充。
  // - 已初始化 + 有密码：直接进 login，用户可立即输密码，不必先看骨架。
  // 真实状态返回后由 reconcile 校正；桌面端常见（无密码）场景猜测命中，无闪烁。
  function applyOptimisticAuthMode() {
    const shape = readCachedAuthShape()
    if (!shape || !shape.initialized) {
      authMode.value = 'loading'
      return
    }
    authMode.value = shape.hasPassword ? 'login' : 'unlocked'
  }

  async function initializeAuth() {
    authError.value = null
    applyOptimisticAuthMode()
    // Older releases persisted an unlocked flag in localStorage, which survived a full app restart.
    // Remove it during migration so password-protected workspaces always require a fresh unlock.
    localStorage.removeItem(LEGACY_UNLOCKED_BACKUP_KEY)
    try {
      const status = await getLocalAuthStatus()
      authStatus.value = status
      applyStatus(status)
      writeCachedAuthShape({ initialized: status.initialized, hasPassword: status.hasPassword })

      if (!status.initialized) {
        sessionStorage.removeItem(UNLOCKED_KEY)
        authMode.value = 'setup'
        return
      }

      if (!status.hasPassword) {
        applySession(await getLocalSession())
        sessionStorage.setItem(UNLOCKED_KEY, '1')
        authMode.value = 'unlocked'
        return
      }

      if (sessionStorage.getItem(UNLOCKED_KEY) === '1') {
        try {
          applySession(await getLocalSession())
          authMode.value = 'unlocked'
          return
        } catch (e) {
          sessionStorage.removeItem(UNLOCKED_KEY)
          localStorage.removeItem(LEGACY_UNLOCKED_BACKUP_KEY)
        }
      }

      // 真实状态确认需要密码：即便乐观已进 unlocked 也要拽回登录页，防止越过密码门。
      authMode.value = 'login'
    } catch (e) {
      sessionStorage.removeItem(UNLOCKED_KEY)
      localStorage.removeItem(LEGACY_UNLOCKED_BACKUP_KEY)
      authError.value = getAuthErrorMessage(e)
      authMode.value = 'error'
    }
  }

  async function setupLocal(payload: LocalAccountSetupPayload) {
    applySession(await setupLocalAccount(payload))
    sessionStorage.setItem(UNLOCKED_KEY, '1')
    authMode.value = 'unlocked'
  }

  async function loginLocal(payload: LocalLoginPayload) {
    applySession(await loginLocalAccount(payload))
    sessionStorage.setItem(UNLOCKED_KEY, '1')
    authMode.value = 'unlocked'
  }

  async function updatePassword(payload: LocalPasswordUpdatePayload) {
    applySession(await updateLocalPassword(payload))
    sessionStorage.setItem(UNLOCKED_KEY, '1')
    authMode.value = 'unlocked'
  }

  function switchWorkspace(id: string) {
    if (!workspaces.value.some(w => w.id === id)) return
    currentWorkspaceId.value = id
    localStorage.setItem('session.workspaceId', id)
  }

  function lock() {
    if (!hasPassword.value) {
      authMode.value = 'unlocked'
      return false
    }
    sessionStorage.removeItem(UNLOCKED_KEY)
    localStorage.removeItem(LEGACY_UNLOCKED_BACKUP_KEY)
    authMode.value = authStatus.value?.initialized === false ? 'setup' : 'login'
    return true
  }

  function signOut() {
    lock()
  }

  function applyStatus(status: LocalAuthStatus) {
    user.value = {
      id: 'local-pending',
      username: status.username || 'admin',
      name: status.displayName || status.username || '本地管理员',
      email: 'local@magicdb',
      role: 'owner',
      hasPassword: status.hasPassword
    }
    applyWorkspace(status.workspace)
  }

  function applySession(session: LocalAuthSession) {
    user.value = {
      id: String(session.user.id),
      username: session.user.username,
      name: session.user.displayName || session.user.username,
      email: session.user.email || `${session.user.username}@local`,
      role: session.user.role || 'member',
      hasPassword: session.user.hasPassword
    }
    authStatus.value = {
      initialized: true,
      hasPassword: session.user.hasPassword,
      username: session.user.username,
      displayName: session.user.displayName || session.user.username,
      workspace: session.workspace
    }
    // 记住最新认证形态，供下次启动乐观渲染（如刚设/清密码后下次启动即命中）。
    writeCachedAuthShape({ initialized: true, hasPassword: session.user.hasPassword })
    applyWorkspace(session.workspace)
  }

  function applyWorkspace(workspace: LocalAuthSession['workspace']) {
    const mapped: Workspace = {
      id: String(workspace?.id ?? 'local-pending'),
      name: workspace?.name || '本地工作区',
      type: workspace?.type === 'team' || workspace?.type === 'enterprise' ? 'team' : 'personal',
      memberCount: workspace?.memberCount ?? 1
    }
    workspaces.value = [mapped]
    currentWorkspaceId.value = mapped.id
    localStorage.setItem('session.workspaceId', mapped.id)
  }

  return {
    authMode,
    authReady,
    authError,
    authStatus,
    authFailed,
    isUnlocked,
    hasPassword,
    needsAuth,
    user,
    workspaces,
    currentWorkspaceId,
    currentWorkspace,
    userInitials,
    initializeAuth,
    setupLocal,
    loginLocal,
    updatePassword,
    switchWorkspace,
    lock,
    signOut
  }
})

function getAuthErrorMessage(error: unknown) {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : ''
  if (/network|ECONNREFUSED|ERR_NETWORK|timeout/i.test(message)) {
    return '本地服务暂时不可用，请确认后端已启动后重试。'
  }
  return message || '认证初始化失败，请稍后重试。'
}
