import { request, type FullConfig } from '@playwright/test'
import {
  loadSqlSafetySnapshot,
  removeSqlSafetySnapshot,
  restoreSqlSafetySnapshot,
  type SqlSafetySettings,
} from './global-setup'

interface ApiResult<T> {
  code: number
  message: string
  data: T
}

async function restoreSettings(baseURL: string, settings: SqlSafetySettings): Promise<void> {
  const ctx = await request.newContext({ baseURL })
  try {
    const response = await ctx.put('/api/settings/sql-safety', { data: settings })
    const result = (await response.json()) as ApiResult<unknown>
    if (!response.ok() || result.code !== 200) {
      throw new Error(
        `Failed to restore SQL safety settings: HTTP ${response.status()} ${result.message}`,
      )
    }
  } finally {
    await ctx.dispose()
  }
}

export default async function globalTeardown(_config: FullConfig): Promise<void> {
  await restoreSqlSafetySnapshot({
    load: loadSqlSafetySnapshot,
    update: ({ baseURL, settings }) => restoreSettings(baseURL, settings),
    remove: removeSqlSafetySnapshot,
  })
}
