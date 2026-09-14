import { readFile } from 'node:fs/promises'
import { expect, test, type APIRequestContext } from '../fixtures/authenticated.fixture'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiExecuteSelect,
  apiExecuteSql,
} from '../helpers/api-helpers'
import { runCleanupActions, runCleanupAllowingMissingObject } from '../helpers/cleanup-helpers'
import {
  FOUR_DB_DIALECTS,
  fourDbTableName,
  requireFourDbConfigs,
  selectedFourDbEngines,
} from '../config/four-db-matrix'
import { getDatabaseByType } from '../config/databases'

const ENABLED = /^(1|true|yes|on)$/i.test(process.env.ENABLE_FOUR_DB_MATRIX?.trim() || '')
const API_BASE_URL = `${process.env.TEST_BASE_URL || 'http://localhost:18080'}/api`
const RUN_ID = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
const TARGETS = selectedFourDbEngines()

type Dashboard = {
  id?: number
  name: string
  description?: string
  layout?: string
}

type DashboardWidget = {
  i: string
  x: number
  y: number
  w: number
  h: number
  title: string
  sql: string
  dataSourceId: number
  databaseName: string
  schemaName?: string
  dbType: string
  chartMode: 'bar' | 'column' | 'line' | 'pie' | 'table'
  showLabel: boolean
}

test.skip(!ENABLED, '四库真实矩阵需显式设置 ENABLE_FOUR_DB_MATRIX=1')
test.describe.configure({ mode: 'serial' })

test('四库 BI 配置门禁', () => {
  const configured = requireFourDbConfigs()
  expect(configured.map(target => target.engine)).toEqual(TARGETS)
  if (!process.env.E2E_FOUR_DB_ONLY) expect(configured).toHaveLength(4)
})

for (const engine of TARGETS) {
  test(`[${engine}] 查询 + 看板持久化 + 数据刷新 + 更新删除`, async ({ page, request }) => {
    test.setTimeout(180_000)
    const config = getDatabaseByType(engine)
    if (!config) throw new Error(`Four-database BI gate BLOCKED: ${engine} configuration is unavailable`)

    const dialect = FOUR_DB_DIALECTS[engine]
    const databaseName = dialect.executionDatabaseName(config)
    const tableName = fourDbTableName(engine, `bi_${RUN_ID}`)
    const connectionName = `E2E-FourDB-BI-${engine}-${RUN_ID}`
    const dashboardName = `E2E-FourDB-BI-${engine}-${RUN_ID}`
    let dataSourceId: number | undefined
    let dashboardId: number | undefined
    let tableCreated = false
    let primaryError: unknown

    try {
      dataSourceId = await apiCreateDataSource(request, { ...config, name: connectionName })
      const created = await apiExecuteSql(request, {
        dataSourceId,
        databaseName,
        schemaName: dialect.schemaName,
        sql: dialect.createTableSql(tableName),
      })
      expect(created.success, created.message).toBe(true)
      tableCreated = true
      for (const sql of dialect.insertRowsSql(tableName)) {
        const inserted = await apiExecuteSql(request, {
          dataSourceId,
          databaseName,
          schemaName: dialect.schemaName,
          sql,
        })
        expect(inserted.success, inserted.message).toBe(true)
      }

      const widgetSql = `${dialect.baseSelectSql(tableName)} ORDER BY ${dialect.quoteIdentifier('id')}`
      const initial = await apiExecuteSelect(request, {
        dataSourceId,
        databaseName,
        schemaName: dialect.schemaName,
        sql: widgetSql,
        maxRows: 100,
      })
      expect(initial.success, initial.message).toBe(true)
      expect(initial.data).toHaveLength(4)

      const widget: DashboardWidget = {
        i: `widget-${engine.toLowerCase()}-table`,
        x: 0,
        y: 0,
        w: 6,
        h: 4,
        title: `${engine} table widget`,
        sql: widgetSql,
        dataSourceId,
        databaseName,
        schemaName: dialect.schemaName,
        dbType: config.dbType,
        chartMode: 'table',
        showLabel: true,
      }
      const widgets: DashboardWidget[] = [
        widget,
        ...(['bar', 'column', 'line', 'pie'] as const).map((chartMode, index) => ({
          ...widget,
          i: `widget-${engine.toLowerCase()}-${chartMode}`,
          x: (index % 2) * 6,
          y: (index + 1) * 4,
          title: `${engine} ${chartMode} widget`,
          chartMode,
        })),
      ]
      const createdDashboard = await dashboardRequest<Dashboard>(request, 'POST', '', {
        name: dashboardName,
        description: `${engine} 四库真实 BI`,
        layout: JSON.stringify(widgets),
      })
      dashboardId = createdDashboard.id
      expect(dashboardId).toBeGreaterThan(0)

      const detail = await dashboardRequest<Dashboard>(request, 'GET', `/${dashboardId}`)
      expect(detail.name).toBe(dashboardName)
      const persistedWidgets = JSON.parse(detail.layout || '[]') as DashboardWidget[]
      expect(persistedWidgets).toHaveLength(5)
      expect(persistedWidgets[0]).toMatchObject({
        dataSourceId,
        databaseName,
        dbType: config.dbType,
        chartMode: 'table',
        sql: widgetSql,
      })
      if (dialect.schemaName) {
        expect(persistedWidgets[0].schemaName).toBe(dialect.schemaName)
      } else {
        expect(persistedWidgets[0]).not.toHaveProperty('schemaName')
      }

      const listed = await listDashboards(request, dashboardName)
      expect(listed.map(item => item.id)).toContain(dashboardId)

      await page.goto('/workspace')
      await page.getByRole('button', { name: '插件市场', exact: true }).click()
      await page.locator('.tool-launcher-dialog .tool-card').filter({ hasText: 'BI 仪表盘' }).click()
      const board = page.locator('.bi-dashboard:visible')
      await expect(board).toBeVisible()
      await board.locator('.dashboard-card').filter({ hasText: dashboardName }).click()
      await expect(board.locator('.chart-data-table tbody tr')).toHaveCount(4)
      await expect(board.locator('.chart-list')).toBeVisible()
      await expect(board.locator('.chart-column-list')).toBeVisible()
      await expect(board.locator('.chart-line-panel')).toBeVisible()
      await expect(board.locator('.chart-pie-panel')).toBeVisible()
      await expect(board.locator('.widget-error')).toHaveCount(0)

      const refreshInsert = await apiExecuteSql(request, {
        dataSourceId,
        databaseName,
        schemaName: dialect.schemaName,
        sql: `INSERT INTO ${dialect.qualifyTable(tableName)} (${dialect.quoteIdentifier('id')}, ${dialect.quoteIdentifier('name')}, ${dialect.quoteIdentifier('note')}) VALUES (5, 'refresh-value', 'BI refresh')`,
      })
      expect(refreshInsert.success, refreshInsert.message).toBe(true)

      const refreshed = await apiExecuteSelect(request, {
        dataSourceId: persistedWidgets[0].dataSourceId,
        databaseName: persistedWidgets[0].databaseName,
        schemaName: persistedWidgets[0].schemaName,
        sql: persistedWidgets[0].sql,
        maxRows: 100,
      })
      expect(refreshed.success, refreshed.message).toBe(true)
      expect(refreshed.data).toHaveLength(5)
      expect(refreshed.data.some(row => Object.values(row).includes('refresh-value'))).toBe(true)

      await board.getByRole('button', { name: '刷新', exact: true }).click()
      await expect(board.locator('.chart-data-table tbody tr')).toHaveCount(5)
      await expect(board.locator('.chart-data-table')).toContainText('refresh-value')
      await expect(board.locator('.widget-error')).toHaveCount(0)

      const downloadPromise = page.waitForEvent('download')
      await board.getByRole('button', { name: '导出 HTML', exact: true }).click()
      const download = await downloadPromise
      expect(download.suggestedFilename()).toBe(`${dashboardName}.html`)
      const downloadPath = await download.path()
      expect(downloadPath).toBeTruthy()
      const html = await readFile(downloadPath!, 'utf8')
      for (const mode of ['table', 'bar', 'column', 'line', 'pie']) {
        expect(html).toContain(`${engine} ${mode} widget`)
      }
      expect(html).toContain('refresh-value')
      expect(html).toContain('<!doctype html>')

      widget.chartMode = 'bar'
      const updated = await dashboardRequest<Dashboard>(request, 'PUT', `/${dashboardId}`, {
        name: dashboardName,
        description: `${engine} 已刷新`,
        layout: JSON.stringify(widgets),
      })
      expect(updated.description).toBe(`${engine} 已刷新`)
      expect((JSON.parse(updated.layout || '[]') as DashboardWidget[])[0]?.chartMode).toBe('bar')

      await dashboardRequest<null>(request, 'DELETE', `/${dashboardId}`)
      dashboardId = undefined
      expect((await listDashboards(request, dashboardName)).some(item => item.name === dashboardName)).toBe(false)
    } catch (error) {
      primaryError = error
      throw error
    } finally {
      const cleanup = []
      if (dashboardId) {
        cleanup.push({
          label: `${engine} delete dashboard ${dashboardId}`,
          run: () => dashboardRequest<null>(request, 'DELETE', `/${dashboardId}`),
        })
      }
      cleanup.push({
        label: `${engine} dashboard residue ${dashboardName}`,
        run: async () => {
          const residue = await listDashboards(request, dashboardName)
          if (residue.some(item => item.name === dashboardName)) {
            throw new Error(`${engine} BI dashboard cleanup residue for ${dashboardName}`)
          }
        },
      })
      if (dataSourceId && tableCreated) {
        cleanup.push({
          label: `${engine} drop ${tableName}`,
          run: () => runCleanupAllowingMissingObject(`drop ${tableName}`, () => apiExecuteSql(request, {
            dataSourceId: dataSourceId!,
            databaseName,
            schemaName: dialect.schemaName,
            sql: dialect.dropTableSql(tableName),
          })),
        })
        cleanup.push({
          label: `${engine} table residue ${tableName}`,
          run: async () => {
            const residue = await apiExecuteSql(request, {
              dataSourceId: dataSourceId!,
              databaseName,
              schemaName: dialect.schemaName,
              sql: dialect.residueSql(tableName),
            })
            if (!residue.success) throw new Error(residue.message)
            const count = Number(Object.values(residue.data?.[0] || {})[0] ?? Number.NaN)
            if (count !== 0) throw new Error(`${engine} BI table cleanup residue=${count} for ${tableName}`)
          },
        })
      }
      if (dataSourceId) {
        cleanup.push({
          label: `${engine} delete datasource ${dataSourceId}`,
          run: () => apiDeleteDataSource(request, dataSourceId!),
        })
      }
      try {
        await runCleanupActions(cleanup, `${engine} four-db BI`)
      } catch (cleanupError) {
        if (primaryError) throw new AggregateError([primaryError, cleanupError], `${engine} test and cleanup both failed`)
        throw cleanupError
      }
    }
  })
}

async function dashboardRequest<T>(
  request: APIRequestContext,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  data?: Dashboard,
): Promise<T> {
  const response = await request.fetch(`${API_BASE_URL}/bi/dashboard${path}`, { method, data })
  const body = await response.json() as { code?: number; message?: string; data?: T }
  expect(response.ok(), body.message).toBe(true)
  expect(body.code, body.message).toBe(200)
  return body.data as T
}

async function listDashboards(request: APIRequestContext, keyword: string): Promise<Dashboard[]> {
  const response = await request.get(`${API_BASE_URL}/bi/dashboard/list`, { params: { keyword } })
  const body = await response.json() as { code?: number; message?: string; data?: Dashboard[] }
  expect(response.ok(), body.message).toBe(true)
  expect(body.code, body.message).toBe(200)
  return Array.isArray(body.data) ? body.data : []
}
