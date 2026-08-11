import type { APIRequestContext } from '@playwright/test'
import {
  apiEvictMetadataCache,
  apiExecuteSelect,
  apiExecuteSql,
  apiGetDatabases,
  apiGetTableDetail,
  apiGetTables,
  apiGetViews,
  type SqlResult,
} from './api-helpers'
import { getDatabaseCapabilities, type DatabaseCapabilities } from '../config/database-capabilities'

export interface RealDatabaseTarget {
  dataSourceId: number
  databaseName?: string
  schemaName?: string
  dbType: string
}

export interface PollOptions {
  timeoutMs?: number
  intervalMs?: number
  description?: string
}

export interface CleanupFailure {
  label: string
  error: string
}

type CleanupAction = { label: string; run: () => Promise<void> }

type RuntimeSqlResult = SqlResult & {
  hasErrors?: boolean
  batchItems?: Array<{ success: boolean; message?: string }>
}

export function assertSuccessfulSqlResult(result: SqlResult | null | undefined, sql: string): SqlResult {
  if (!result || typeof result.success !== 'boolean') {
    throw new Error(`SQL 执行响应格式异常，未返回可识别结果：${sql.slice(0, 200)}`)
  }
  const runtimeResult = result as RuntimeSqlResult
  const failedBatch = runtimeResult.batchItems?.find(item => !item.success)
  if (!result.success || runtimeResult.hasErrors || failedBatch) {
    throw new Error(failedBatch?.message || result.message || `SQL 执行失败：${sql.slice(0, 200)}`)
  }
  return result
}

export function createRunId(now = new Date()): string {
  const compact = now.toISOString().replace(/[-:TZ.]/g, '').slice(0, 14)
  const suffix = Math.random().toString(36).slice(2, 6)
  return `${compact}_${suffix}`
}

export class RealDbTestContext {
  readonly runId: string
  private target: RealDatabaseTarget
  private readonly cleanupActions: CleanupAction[] = []

  constructor(
    private readonly request: APIRequestContext,
    target: RealDatabaseTarget,
    runId = createRunId(),
  ) {
    this.target = { ...target }
    this.runId = runId
  }

  get context(): Readonly<RealDatabaseTarget> {
    return this.target
  }

  get capabilities(): DatabaseCapabilities {
    return getDatabaseCapabilities(this.target.dbType)
  }

  switchContext(next: Partial<RealDatabaseTarget>): void {
    this.target = { ...this.target, ...next }
  }

  objectName(prefix: string): string {
    const safePrefix = prefix.replace(/[^a-zA-Z0-9_]/g, '_')
    return `${safePrefix}_${this.runId}`
  }

  async execute(sql: string): Promise<SqlResult> {
    const result = await apiExecuteSql(this.request, { ...this.sqlContext(), sql })
    return assertSuccessfulSqlResult(result, sql)
  }

  async executeMany(statements: string[], options: { stopOnError?: boolean } = {}): Promise<SqlResult[]> {
    const results: SqlResult[] = []
    for (const statement of statements) {
      try {
        results.push(await this.execute(statement))
      } catch (error) {
        if (options.stopOnError !== false) throw error
        results.push({
          success: false,
          message: error instanceof Error ? error.message : String(error),
          columns: [],
          data: [],
          rowCount: 0,
          executionTime: 0,
        })
      }
    }
    return results
  }

  async query(sql: string): Promise<SqlResult> {
    const result = await apiExecuteSelect(this.request, { ...this.sqlContext(), sql })
    return assertSuccessfulSqlResult(result, sql)
  }

  async scalar<T = unknown>(sql: string): Promise<T> {
    const result = await this.query(sql)
    const firstRow = result.data?.[0]
    if (!firstRow) throw new Error(`标量查询未返回数据: ${sql}`)
    const firstKey = result.columns?.[0] ?? Object.keys(firstRow)[0]
    return firstRow[firstKey] as T
  }

  async databases(): Promise<string[]> {
    return apiGetDatabases(this.request, this.target.dataSourceId)
  }

  async tables(): Promise<string[]> {
    return apiGetTables(this.request, this.target.dataSourceId, this.target.databaseName, this.target.schemaName)
  }

  async views(): Promise<string[]> {
    return apiGetViews(this.request, this.target.dataSourceId, this.target.databaseName, this.target.schemaName)
  }

  async tableDetail(tableName: string): Promise<unknown> {
    return apiGetTableDetail(
      this.request,
      this.target.dataSourceId,
      tableName,
      this.target.databaseName,
      this.target.schemaName,
    )
  }

  async refreshMetadata(): Promise<void> {
    await apiEvictMetadataCache(this.request, this.target.dataSourceId)
  }

  async waitFor<T>(probe: () => Promise<T>, accept: (value: T) => boolean, options: PollOptions = {}): Promise<T> {
    const timeoutMs = options.timeoutMs ?? 30_000
    const intervalMs = options.intervalMs ?? 500
    const deadline = Date.now() + timeoutMs
    let lastValue: T | undefined
    let lastError: unknown
    while (Date.now() <= deadline) {
      try {
        lastValue = await probe()
        if (accept(lastValue)) return lastValue
        lastError = undefined
      } catch (error) {
        lastError = error
      }
      await new Promise(resolve => setTimeout(resolve, intervalMs))
    }
    const detail = lastError instanceof Error ? lastError.message : JSON.stringify(lastValue)
    throw new Error(`等待数据库条件超时（${options.description ?? '未命名条件'}，${timeoutMs}ms）: ${detail ?? '无结果'}`)
  }

  registerCleanup(label: string, action: () => Promise<void>): void {
    this.cleanupActions.push({ label, run: action })
  }

  registerDropTable(tableName: string, qualifiedName = tableName): void {
    const cleanupTarget = { ...this.target }
    this.registerCleanup(`DROP TABLE ${tableName}`, async () => {
      const sql = `DROP TABLE IF EXISTS ${qualifiedName}`
      const result = await apiExecuteSql(this.request, {
        dataSourceId: cleanupTarget.dataSourceId,
        databaseName: cleanupTarget.databaseName,
        schemaName: cleanupTarget.schemaName,
        sql,
      })
      assertSuccessfulSqlResult(result, sql)
      await apiEvictMetadataCache(this.request, cleanupTarget.dataSourceId)
    })
  }

  async cleanup(): Promise<CleanupFailure[]> {
    const failures: CleanupFailure[] = []
    for (const action of [...this.cleanupActions].reverse()) {
      try {
        await action.run()
      } catch (error) {
        failures.push({
          label: action.label,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }
    this.cleanupActions.length = 0
    return failures
  }

  private sqlContext() {
    return {
      dataSourceId: this.target.dataSourceId,
      databaseName: this.target.databaseName,
      schemaName: this.target.schemaName,
    }
  }
}
