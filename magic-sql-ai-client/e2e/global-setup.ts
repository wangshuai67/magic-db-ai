/**
 * Playwright 全局 setup：处理本地账号登录/初始化，并隔离共享 SQL 安全设置。
 *
 * 应用现在首次进入会要求设置本地管理员账号与密码；如果已经设置过密码，
 * 后续进入需要输入密码才能解锁。此 setup 在跑测试前统一完成认证，并把
 * session 状态写入 storage state，供所有测试复用。
 *
 * 环境变量：
 * - MAGIC_LOCAL_PASSWORD：本地管理员密码。若账号已初始化则用它登录；
 *   若账号未初始化则把它设为初始密码。未设置时，未初始化账号将使用空密码。
 */

import { chromium, request, type APIRequestContext, type FullConfig } from '@playwright/test'
import { promises as fs } from 'fs'
import * as path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const AUTH_DIR = path.join(__dirname, '.auth')
const STATE_FILE = path.join(AUTH_DIR, 'state.json')
export const SQL_SAFETY_STATE_FILE = path.join(AUTH_DIR, 'sql-safety-state.json')

interface LocalAuthStatus {
  initialized: boolean
  hasPassword: boolean
  username?: string
  displayName?: string
}

interface ApiResult<T> {
  code: number
  message: string
  data: T
}

export interface SqlSafetySettings {
  guardEnabled: boolean
  readOnlyDefault: boolean
}

export interface SqlSafetySnapshot {
  baseURL: string
  settings: SqlSafetySettings
}

export interface SqlSafetySnapshotDependencies {
  read(): Promise<SqlSafetySettings>
  save(snapshot: SqlSafetySnapshot): Promise<void>
  update(settings: SqlSafetySettings): Promise<void>
}

export interface SqlSafetyRestoreDependencies {
  load(): Promise<SqlSafetySnapshot | null>
  update(snapshot: SqlSafetySnapshot): Promise<void>
  remove(): Promise<void>
}

const DISABLED_SQL_SAFETY: SqlSafetySettings = {
  guardEnabled: false,
  readOnlyDefault: false,
}

export function resolveBaseURL(config: FullConfig): string {
  return String(config.projects[0]?.use?.baseURL || 'http://localhost:3000')
}

function isSqlSafetySnapshot(value: unknown): value is SqlSafetySnapshot {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Partial<SqlSafetySnapshot>
  return typeof candidate.baseURL === 'string'
    && typeof candidate.settings?.guardEnabled === 'boolean'
    && typeof candidate.settings.readOnlyDefault === 'boolean'
}

export async function saveSqlSafetySnapshot(
  snapshot: SqlSafetySnapshot,
  snapshotFile = SQL_SAFETY_STATE_FILE,
): Promise<void> {
  await fs.mkdir(path.dirname(snapshotFile), { recursive: true })
  await fs.writeFile(snapshotFile, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8')
}

export async function loadSqlSafetySnapshot(
  snapshotFile = SQL_SAFETY_STATE_FILE,
): Promise<SqlSafetySnapshot | null> {
  try {
    const parsed = JSON.parse(await fs.readFile(snapshotFile, 'utf8')) as unknown
    if (!isSqlSafetySnapshot(parsed)) {
      throw new Error(`Invalid SQL safety snapshot: ${snapshotFile}`)
    }
    return parsed
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

export async function removeSqlSafetySnapshot(
  snapshotFile = SQL_SAFETY_STATE_FILE,
): Promise<void> {
  await fs.rm(snapshotFile, { force: true })
}

export async function snapshotAndDisableSqlSafety(
  baseURL: string,
  dependencies: SqlSafetySnapshotDependencies,
): Promise<SqlSafetySnapshot> {
  const settings = await dependencies.read()
  const snapshot = { baseURL, settings }
  await dependencies.save(snapshot)
  await dependencies.update(DISABLED_SQL_SAFETY)
  return snapshot
}

export async function restoreSqlSafetySnapshot(
  dependencies: SqlSafetyRestoreDependencies,
): Promise<boolean> {
  const snapshot = await dependencies.load()
  if (!snapshot) return false
  try {
    await dependencies.update(snapshot)
  } finally {
    await dependencies.remove()
  }
  return true
}

async function readSqlSafety(ctx: APIRequestContext): Promise<SqlSafetySettings> {
  const response = await ctx.get('/api/settings/sql-safety')
  const result = (await response.json()) as ApiResult<SqlSafetySettings>
  if (!response.ok() || result.code !== 200) {
    throw new Error(`Failed to read SQL safety settings: HTTP ${response.status()} ${result.message}`)
  }
  return result.data
}

async function updateSqlSafety(ctx: APIRequestContext, settings: SqlSafetySettings): Promise<void> {
  const response = await ctx.put('/api/settings/sql-safety', { data: settings })
  const result = (await response.json()) as ApiResult<unknown>
  if (!response.ok() || result.code !== 200) {
    throw new Error(`Failed to update SQL safety settings: HTTP ${response.status()} ${result.message}`)
  }
}

export default async function globalSetup(config: FullConfig): Promise<void> {
  const baseURL = resolveBaseURL(config)
  const ctx = await request.newContext({ baseURL })

  try {
    const bootstrapRes = await ctx.get('/api/users/bootstrap')
    const bootstrap = (await bootstrapRes.json()) as ApiResult<LocalAuthStatus>
    if (bootstrap.code !== 200) {
      throw new Error(`获取本地认证状态失败: ${bootstrap.message}`)
    }
    const status = bootstrap.data

    if (!status.initialized) {
      const password = process.env.MAGIC_LOCAL_PASSWORD || ''
      const setupRes = await ctx.post('/api/users/setup', {
        data: {
          username: 'admin',
          displayName: '本地管理员',
          password: password || undefined,
          workspaceName: '本地工作区',
        },
      })
      const setup = (await setupRes.json()) as ApiResult<unknown>
      if (setup.code !== 200) {
        throw new Error(`初始化本地账号失败: ${setup.message}`)
      }
      console.log('[e2e global-setup] 本地账号已初始化')
    } else if (status.hasPassword) {
      const password = process.env.MAGIC_LOCAL_PASSWORD
      if (!password) {
        throw new Error(
          '本地账号已设置密码，请设置环境变量 MAGIC_LOCAL_PASSWORD 后再运行测试。' +
            '例如：$env:MAGIC_LOCAL_PASSWORD="1234"',
        )
      }
      const loginRes = await ctx.post('/api/users/login', {
        data: { username: status.username || 'admin', password },
      })
      const login = (await loginRes.json()) as ApiResult<unknown>
      if (login.code !== 200) {
        throw new Error(`本地账号登录失败: ${login.message}`)
      }
      console.log('[e2e global-setup] 本地账号已登录')
    } else {
      console.log('[e2e global-setup] 本地账号无密码，跳过登录')
    }

    let safetySnapshotSaved = false
    try {
      await snapshotAndDisableSqlSafety(baseURL, {
        read: () => readSqlSafety(ctx),
        save: async (snapshot) => {
          await saveSqlSafetySnapshot(snapshot)
          safetySnapshotSaved = true
        },
        update: (settings) => updateSqlSafety(ctx, settings),
      })

      // 应用把解锁状态存在 sessionStorage，Playwright 的 storageState 无法保存。
      // 通过 browser context 打开页面，将解锁标志写入 localStorage（会被 storageState 保存）。
      // TEST_BROWSER_CHANNEL 用来指定系统已装的浏览器（如 chrome / msedge）。
      const browser = await chromium.launch({
        headless: true,
        channel: process.env.TEST_BROWSER_CHANNEL || undefined,
      })
      try {
        const pageCtx = await browser.newContext({ baseURL })
        const page = await pageCtx.newPage()
        await page.goto('/', { waitUntil: 'networkidle' })
        await pageCtx.storageState({ path: STATE_FILE })
      } finally {
        await browser.close()
      }
    } catch (setupError) {
      if (safetySnapshotSaved) {
        try {
          await restoreSqlSafetySnapshot({
            load: loadSqlSafetySnapshot,
            update: ({ settings }) => updateSqlSafety(ctx, settings),
            remove: removeSqlSafetySnapshot,
          })
        } catch (restoreError) {
          throw new AggregateError(
            [setupError, restoreError],
            'E2E setup failed and SQL safety settings could not be restored',
          )
        }
      }
      throw setupError
    }
  } finally {
    await ctx.dispose()
  }
}
