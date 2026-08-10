import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useSessionStore } from './session'
import * as userApi from '../api/user'

vi.mock('../api/user')

describe('session store', () => {
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    setActivePinia(createPinia())
    vi.resetAllMocks()
  })

  it('starts in loading state', () => {
    const store = useSessionStore()
    expect(store.authMode).toBe('loading')
    expect(store.authReady).toBe(false)
  })

  it('initializeAuth switches to setup when not initialized', async () => {
    const store = useSessionStore()
    vi.mocked(userApi.getLocalAuthStatus).mockResolvedValue({
      initialized: false,
      hasPassword: false,
      username: 'admin'
    } as any)

    await store.initializeAuth()

    expect(store.authMode).toBe('setup')
    expect(store.authReady).toBe(true)
  })

  it('loginLocal switches to unlocked', async () => {
    const store = useSessionStore()
    vi.mocked(userApi.loginLocalAccount).mockResolvedValue({
      user: { id: 1, username: 'admin', hasPassword: true },
      workspace: { id: 'local', name: 'Local', type: 'personal' }
    } as any)

    await store.loginLocal({ username: 'admin', password: 'admin123' } as any)

    expect(store.isUnlocked).toBe(true)
    expect(store.user.username).toBe('admin')
  })

  it('does not persist the unlocked state across app restarts', async () => {
    const store = useSessionStore()
    vi.mocked(userApi.loginLocalAccount).mockResolvedValue({
      user: { id: 1, username: 'admin', hasPassword: true },
      workspace: { id: 'local', name: 'Local', type: 'personal' }
    } as any)

    await store.loginLocal({ username: 'admin', password: 'admin123' } as any)

    expect(sessionStorage.getItem('session.localUnlocked')).toBe('1')
    expect(localStorage.getItem('session.localUnlockedBackup')).toBeNull()
  })

  it('ignores and removes the legacy persistent unlock marker', async () => {
    localStorage.setItem('session.localUnlockedBackup', '1')
    const store = useSessionStore()
    vi.mocked(userApi.getLocalAuthStatus).mockResolvedValue({
      initialized: true,
      hasPassword: true,
      username: 'admin'
    } as any)

    await store.initializeAuth()

    expect(store.authMode).toBe('login')
    expect(localStorage.getItem('session.localUnlockedBackup')).toBeNull()
    expect(userApi.getLocalSession).not.toHaveBeenCalled()
  })

  it('optimistically unlocks before backend responds when cache says no password', async () => {
    localStorage.setItem('session.authShape', JSON.stringify({ initialized: true, hasPassword: false }))
    const store = useSessionStore()
    let resolveStatus: (v: any) => void = () => {}
    vi.mocked(userApi.getLocalAuthStatus).mockReturnValue(
      new Promise((r) => { resolveStatus = r }) as any
    )
    vi.mocked(userApi.getLocalSession).mockResolvedValue({
      user: { id: 1, username: 'admin', hasPassword: false },
      workspace: { id: 'local', name: 'Local', type: 'personal' }
    } as any)

    const pending = store.initializeAuth()
    // 后端尚未应答，界面已乐观进入 unlocked（工作台立即渲染，不再整屏骨架）。
    expect(store.authReady).toBe(true)
    expect(store.isUnlocked).toBe(true)

    resolveStatus({ initialized: true, hasPassword: false, username: 'admin' })
    await pending
    expect(store.isUnlocked).toBe(true)
  })

  it('optimistically shows login before backend responds when cache says has password', () => {
    localStorage.setItem('session.authShape', JSON.stringify({ initialized: true, hasPassword: true }))
    const store = useSessionStore()
    vi.mocked(userApi.getLocalAuthStatus).mockReturnValue(new Promise(() => {}) as any)

    store.initializeAuth()
    // 用户可立即输入密码，无需先看骨架。
    expect(store.authReady).toBe(true)
    expect(store.needsAuth).toBe(true)
    expect(store.authMode).toBe('login')
  })

  it('stays in loading skeleton on a true first launch (no cache)', () => {
    const store = useSessionStore()
    vi.mocked(userApi.getLocalAuthStatus).mockReturnValue(new Promise(() => {}) as any)

    store.initializeAuth()
    expect(store.authMode).toBe('loading')
    expect(store.authReady).toBe(false)
  })

  it('reconciles a wrong optimistic unlock back to login when backend says has password', async () => {
    // 缓存说无密码 → 乐观 unlocked；但真实状态是有密码 → 必须拽回登录页，不得越过密码门。
    localStorage.setItem('session.authShape', JSON.stringify({ initialized: true, hasPassword: false }))
    const store = useSessionStore()
    vi.mocked(userApi.getLocalAuthStatus).mockResolvedValue({
      initialized: true,
      hasPassword: true,
      username: 'admin'
    } as any)

    const pending = store.initializeAuth()
    expect(store.isUnlocked).toBe(true)

    await pending
    expect(store.authMode).toBe('login')
    expect(userApi.getLocalSession).not.toHaveBeenCalled()
  })

  it('caches auth shape after status resolves for next launch', async () => {
    const store = useSessionStore()
    vi.mocked(userApi.getLocalAuthStatus).mockResolvedValue({
      initialized: true,
      hasPassword: true,
      username: 'admin'
    } as any)

    await store.initializeAuth()

    expect(JSON.parse(localStorage.getItem('session.authShape') || '{}')).toEqual({
      initialized: true,
      hasPassword: true
    })
  })

  it('lock returns false when no password', () => {
    const store = useSessionStore()
    store.authMode = 'unlocked'
    store.user = { ...store.user, hasPassword: false }
    expect(store.lock()).toBe(false)
    expect(store.authMode).toBe('unlocked')
  })
})
