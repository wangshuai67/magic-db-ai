/**
 * 迁移工具 hermetic 用户旅程：从真实插件市场分别完成评估、执行与一致性校验。
 */
import {
  test,
  expect,
  type Locator,
  type Page,
} from '../fixtures/authenticated.fixture'
import {
  fulfill,
  openToolCard,
  openToolsPage,
} from '../helpers/tools-helpers'

const SOURCE = {
  id: 4301,
  name: 'E2E 源 MySQL',
  dbType: 'MySQL',
  databaseName: 'legacy_orders',
}

const TARGET = {
  id: 4302,
  name: 'E2E 目标达梦',
  dbType: 'DM',
  databaseName: 'dm_orders',
}

const TABLES = ['orders_4301', 'audit_4301']

type ApiCall = {
  method: string
  path: string
  query: Record<string, string>
  payload: unknown
}

function visibleToolHost(page: Page, title: string) {
  return page.locator('.tool-host-dialog:visible').filter({ hasText: title }).last()
}

async function chooseFormOption(
  page: Page,
  host: Locator,
  formLabel: string,
  selectIndex: number,
  optionText: string,
) {
  const formItem = host.locator('.el-form-item').filter({ hasText: formLabel }).first()
  const select = formItem.locator('.el-select').nth(selectIndex)
  await expect(select, `${formLabel} 第 ${selectIndex + 1} 个选择器必须可用`).toBeVisible()
  await expect(select).not.toHaveClass(/is-disabled/)
  await select.click()

  const option = page
    .locator('.el-select-dropdown__item:visible')
    .filter({ hasText: optionText })
    .last()
  await expect(option, `${formLabel} 必须提供选项 ${optionText}`).toBeVisible()
  await option.click()
  await expect(select).toContainText(optionText)
}

async function closeToolAndReopenMarket(page: Page, host: Locator) {
  await page.keyboard.press('Escape')
  await expect(host).toBeHidden()

  await page.getByRole('button', { name: '插件市场', exact: true }).click()
  await expect(page.locator('.tool-launcher-dialog')).toBeVisible()
}

test('从插件市场依次完成迁移评估、执行向导和一致性校验，并精确遵守 API 契约', async ({
  page,
  errorMonitor,
  browserName,
}) => {
  const calls: ApiCall[] = []
  const unexpectedCalls: ApiCall[] = []

  if (browserName === 'webkit') {
    errorMonitor.allow({
      kind: 'pageerror',
      text: 'ResizeObserver loop completed with undelivered notifications.',
    })
  }

  // 后端存活状态走桌面端 IPC，避免 HTTP 探针按退避周期污染精确 API 计数。
  await page.addInitScript(() => {
    localStorage.setItem('magicdb.release.lastCheckAt', String(Date.now()))
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        getBackendStatus: async () => ({ running: true }),
      },
    })
  })

  // 所有 API 都在单一 hermetic 路由内显式响应，测试过程不会访问真实后端。
  await page.route(/^https?:\/\/[^/]+\/api(?:\/|$)/, async route => {
    const request = route.request()
    const url = new URL(request.url())
    const method = request.method()
    let payload: unknown = null
    if (request.postData() !== null) {
      try {
        payload = request.postDataJSON()
      } catch {
        payload = request.postData()
      }
    }

    calls.push({
      method,
      path: url.pathname,
      query: Object.fromEntries(url.searchParams.entries()),
      payload,
    })

    if (method === 'GET' && url.pathname === '/api/settings'
      && (url.searchParams.get('key') === 'global' || url.searchParams.get('key') === 'shortcuts')) {
      await fulfill(route, '{}')
      return
    }

    // app shell 在 main.ts 里无条件拉一次能力清单，与迁移无关，给空数组即可
    if (method === 'GET' && url.pathname === '/api/db-types/capabilities') {
      await fulfill(route, [])
      return
    }

    if (method === 'GET' && url.pathname === '/api/users/bootstrap') {
      await fulfill(route, {
        initialized: true,
        hasPassword: true,
        username: 'e2e-migration-43',
        displayName: 'E2E 迁移用户 43',
        workspace: { id: 1, name: 'E2E 迁移工作区 43', type: 'local', memberCount: 1 },
      })
      return
    }

    if (method === 'GET' && url.pathname === '/api/users/me') {
      await fulfill(route, {
        user: {
          id: 1,
          tenantId: 1,
          username: 'e2e-migration-43',
          displayName: 'E2E 迁移用户 43',
          role: 'owner',
          hasPassword: true,
        },
        workspace: { id: 1, name: 'E2E 迁移工作区 43', type: 'local', memberCount: 1 },
      })
      return
    }

    if (method === 'GET' && url.pathname === '/api/import/tasks') {
      await fulfill(route, [])
      return
    }

    if (method === 'GET' && url.pathname === '/api/drivers/download-tasks') {
      await fulfill(route, [])
      return
    }

    if (method === 'GET' && url.pathname === '/api/plugins/tools/catalog') {
      await fulfill(route, [])
      return
    }

    if (method === 'GET' && url.pathname === '/api/saved-queries') {
      await fulfill(route, [])
      return
    }

    if (method === 'GET' && url.pathname === '/api/datasource/list') {
      await fulfill(route, [SOURCE, TARGET])
      return
    }

    if (method === 'GET' && url.pathname === '/api/metadata/databases') {
      const dataSourceId = url.searchParams.get('dataSourceId')
      await fulfill(route, dataSourceId === String(SOURCE.id)
        ? [SOURCE.databaseName]
        : dataSourceId === String(TARGET.id)
          ? [TARGET.databaseName]
          : [])
      return
    }

    if (method === 'GET' && url.pathname === '/api/metadata/tables') {
      await fulfill(route, TABLES)
      return
    }

    if (method === 'POST' && url.pathname === '/api/migration/assess') {
      await fulfill(route, {
        overallRisk: 'CRITICAL',
        estimatedEffort: 'E2E 评估工期 43 人日',
        totalObjects: 43,
        partial: true,
        scanWarnings: ['E2E-ASSESS-4301：触发器正文仅完成静态扫描'],
        typeIssues: [{
          sourceType: 'DECIMAL(65,30)',
          targetType: 'DECIMAL(38,30)',
          risk: 'CRITICAL',
          warning: 'E2E-ASSESS-RISK-4301：金额精度可能截断',
          affectedCount: 2,
          affectedTableCount: 1,
          affectedColumns: ['orders_4301.total_amount', 'orders_4301.tax_amount'],
          truncated: false,
        }],
        objectIssues: [{
          category: 'OBJECT',
          objectType: 'TRIGGER',
          objectName: 'trg_orders_4301',
          risk: 'HIGH',
          reason: 'E2E-ASSESS-OBJECT-4301：使用 MySQL NEW 行语法',
          recommendation: '改写为达梦行级触发器',
        }],
        recommendations: [{
          priority: 'P0',
          title: 'E2E-ASSESS-REC-4301：迁移前调整金额列',
          detail: '先确认业务允许的目标精度，再生成 DDL。',
          relatedItems: ['orders_4301.total_amount'],
          targetSection: 'types',
        }],
      })
      return
    }

    if (method === 'POST' && url.pathname === '/api/migration/execute') {
      await fulfill(route, {
        phase: 'FAILED',
        totalTables: 2,
        completedTables: 1,
        currentTable: 'audit_4301',
        currentTableTotalRows: 43,
        currentTableMigratedRows: 43,
        overallProgress: 75,
        successTables: ['orders_4301'],
        failedTables: [{
          tableName: 'audit_4301',
          phase: 'INDEX',
          reason: 'E2E-EXEC-FAIL-4302：目标索引名称超长',
        }],
        resumeTable: 'audit_4301',
        resumeOffset: 43,
        logs: [
          'E2E-EXEC-LOG-4301：orders_4301 数据迁移完成',
          'E2E-EXEC-LOG-4302：audit_4301 索引创建失败',
        ],
      })
      return
    }

    if (method === 'POST' && url.pathname === '/api/migration/validate') {
      await fulfill(route, {
        totalTables: 2,
        consistentTables: 1,
        inconsistentTables: 1,
        tableResults: [
          {
            tableName: 'orders_4301',
            consistent: true,
            sourceRowCount: 4301,
            targetRowCount: 4301,
            rowCountDiff: 0,
            diffSummary: 'E2E-VALIDATE-OK-4301：抽样数据完全一致',
            sampleInconsistentRows: 0,
          },
          {
            tableName: 'audit_4301',
            consistent: false,
            sourceRowCount: 43,
            targetRowCount: 41,
            rowCountDiff: 2,
            diffSummary: 'E2E-VALIDATE-DIFF-4302：目标缺少 2 行审计记录',
            sampleInconsistentRows: 2,
          },
        ],
      })
      return
    }

    const unexpected = calls[calls.length - 1]
    unexpectedCalls.push(unexpected)
    await route.fulfill({
      status: 501,
      contentType: 'application/json',
      body: JSON.stringify({
        code: 501,
        message: `未声明的 E2E API：${method} ${url.pathname}${url.search}`,
        data: null,
        timestamp: Date.now(),
      }),
    })
  })

  await openToolsPage(page)

  // 阶段一：从插件市场重新选择兼容性评估，不假定工具间存在自动串联。
  await openToolCard(page, '迁移兼容性评估')
  const assessmentHost = visibleToolHost(page, '迁移兼容性评估')
  await expect(assessmentHost, '迁移兼容性评估必须从真实插件市场打开').toBeVisible()
  await chooseFormOption(page, assessmentHost, '源数据库', 0, SOURCE.name)
  await chooseFormOption(page, assessmentHost, '源数据库', 1, SOURCE.databaseName)
  await chooseFormOption(page, assessmentHost, '目标数据库', 0, '达梦 (DM)')
  await chooseFormOption(page, assessmentHost, '目标数据库', 1, 'DM8 (兼容 Oracle 12c+)')
  await assessmentHost.getByRole('button', { name: '开始评估', exact: true }).click()

  const assessmentReport = assessmentHost.locator('.assessment-report')
  await expect(assessmentReport).toContainText('CRITICAL')
  await expect(assessmentReport).toContainText('E2E 评估工期 43 人日')
  await expect(assessmentReport).toContainText('E2E-ASSESS-4301：触发器正文仅完成静态扫描')
  await expect(assessmentReport).toContainText('E2E-ASSESS-RISK-4301：金额精度可能截断')
  await assessmentHost.getByRole('tab', { name: '对象兼容性' }).click()
  await expect(assessmentReport).toContainText('trg_orders_4301')
  await expect(assessmentReport).toContainText('E2E-ASSESS-OBJECT-4301：使用 MySQL NEW 行语法')

  await closeToolAndReopenMarket(page, assessmentHost)

  // 阶段二：用户从市场重新选择执行向导，并完整走完四步配置。
  await openToolCard(page, '迁移执行向导')
  const wizardHost = visibleToolHost(page, '迁移执行向导')
  await expect(wizardHost, '迁移执行向导必须由用户重新从插件市场打开').toBeVisible()
  await chooseFormOption(page, wizardHost, '源数据库', 0, SOURCE.name)
  await chooseFormOption(page, wizardHost, '源数据库', 1, SOURCE.databaseName)
  await chooseFormOption(page, wizardHost, '目标数据库', 0, TARGET.name)
  await chooseFormOption(page, wizardHost, '目标数据库', 1, TARGET.databaseName)
  await chooseFormOption(page, wizardHost, '目标数据库', 2, 'DM8')
  await wizardHost.getByRole('button', { name: '下一步', exact: true }).click()

  await expect(wizardHost.locator('.table-list')).toContainText('orders_4301')
  await expect(wizardHost.locator('.table-list')).toContainText('audit_4301')
  await wizardHost.getByRole('button', { name: '全选', exact: true }).click()
  await expect(wizardHost).toContainText('已选 2 / 2 个表')
  await wizardHost.getByRole('button', { name: '下一步', exact: true }).click()

  await wizardHost.locator('.el-checkbox').filter({ hasText: '迁移外键（最后执行）' }).click()
  await wizardHost.locator('.el-radio').filter({ hasText: '跳过冲突行' }).click()
  const batchSize = wizardHost.locator('.el-form-item').filter({ hasText: '数据批次大小' }).getByRole('spinbutton')
  await batchSize.fill('1500')
  await batchSize.press('Tab')
  await expect(batchSize).toHaveValue('1500')
  await wizardHost.getByRole('button', { name: '下一步', exact: true }).click()

  await expect(wizardHost.locator('.execute-summary')).toContainText(`源：${SOURCE.name} / ${SOURCE.databaseName}`)
  await expect(wizardHost.locator('.execute-summary')).toContainText(`目标：${TARGET.name} / ${TARGET.databaseName}`)
  await expect(wizardHost.locator('.execute-summary')).toContainText('表数量：2')
  await wizardHost.getByRole('button', { name: '开始迁移', exact: true }).click()

  const executeResult = wizardHost.locator('.execute-result')
  await expect(executeResult).toContainText('迁移失败')
  await expect(executeResult.locator('.failed-tables')).toContainText('audit_4301')
  await expect(executeResult.locator('.failed-tables')).toContainText('E2E-EXEC-FAIL-4302：目标索引名称超长')
  await expect(executeResult.locator('.migration-logs')).toContainText('E2E-EXEC-LOG-4301：orders_4301 数据迁移完成')
  await expect(executeResult.locator('.migration-logs')).toContainText('E2E-EXEC-LOG-4302：audit_4301 索引创建失败')

  await closeToolAndReopenMarket(page, wizardHost)

  // 阶段三：再次从市场选择一致性校验，独立重选源、目标和表。
  await openToolCard(page, '迁移一致性校验')
  const validationHost = visibleToolHost(page, '迁移一致性校验')
  await expect(validationHost, '迁移一致性校验必须由用户重新从插件市场打开').toBeVisible()
  await chooseFormOption(page, validationHost, '源数据库', 0, SOURCE.name)
  await chooseFormOption(page, validationHost, '源数据库', 1, SOURCE.databaseName)
  await chooseFormOption(page, validationHost, '目标数据库', 0, TARGET.name)
  await chooseFormOption(page, validationHost, '目标数据库', 1, TARGET.databaseName)
  await validationHost.getByRole('button', { name: '加载表列表', exact: true }).click()
  await expect(validationHost.locator('.table-list')).toContainText('orders_4301')
  await expect(validationHost.locator('.table-list')).toContainText('audit_4301')
  await validationHost.getByRole('button', { name: '全选', exact: true }).click()
  await expect(validationHost).toContainText('已选 2 / 2 个表')
  await expect(validationHost.getByRole('slider')).toHaveAttribute('aria-valuenow', '100')
  await validationHost.getByRole('button', { name: '开始校验', exact: true }).click()

  const validationResult = validationHost.locator('.validation-result')
  await expect(validationResult).toContainText('总表数')
  await expect(validationResult).toContainText('不一致')
  const validationRows = validationResult.locator('.result-table .el-table__row')
  await expect(validationRows).toHaveCount(2)
  await expect(validationRows.nth(0)).toContainText('orders_4301')
  await expect(validationRows.nth(0)).toContainText('E2E-VALIDATE-OK-4301：抽样数据完全一致')
  await expect(validationRows.nth(1)).toContainText('audit_4301')
  await expect(validationRows.nth(1)).toContainText('E2E-VALIDATE-DIFF-4302：目标缺少 2 行审计记录')
  await expect(validationRows.nth(1)).toContainText('+2')

  const callsFor = (path: string) => calls.filter(call => call.path === path)

  // app shell 必须按真实契约各自启动一次，市场目录还会随三次显式打开重复刷新。
  expect(callsFor('/api/settings').filter(call => call.query.key === 'global')).toEqual([{
    method: 'GET',
    path: '/api/settings',
    query: { key: 'global' },
    payload: null,
  }])
  expect(callsFor('/api/settings').filter(call => call.query.key === 'shortcuts')).toEqual([{
    method: 'GET',
    path: '/api/settings',
    query: { key: 'shortcuts' },
    payload: null,
  }])
  expect(callsFor('/api/users/bootstrap')).toEqual([{
    method: 'GET',
    path: '/api/users/bootstrap',
    query: {},
    payload: null,
  }])
  expect(callsFor('/api/users/me')).toEqual([{
    method: 'GET',
    path: '/api/users/me',
    query: {},
    payload: null,
  }])
  expect(callsFor('/api/import/tasks')).toEqual([{
    method: 'GET',
    path: '/api/import/tasks',
    query: { limit: '20' },
    payload: null,
  }])
  expect(callsFor('/api/drivers/download-tasks')).toEqual([{
    method: 'GET',
    path: '/api/drivers/download-tasks',
    query: { limit: '20' },
    payload: null,
  }])
  expect(callsFor('/api/saved-queries')).toEqual([{
    method: 'GET',
    path: '/api/saved-queries',
    query: {},
    payload: null,
  }])
  expect(callsFor('/api/plugins/tools/catalog')).toEqual(Array.from({ length: 5 }, () => ({
    method: 'GET',
    path: '/api/plugins/tools/catalog',
    query: {},
    payload: null,
  })))

  // 工作台一次、三个工具各一次；每次都必须读取同一组 hermetic 数据源。
  expect(callsFor('/api/datasource/list')).toEqual(Array.from({ length: 4 }, () => ({
    method: 'GET',
    path: '/api/datasource/list',
    query: {},
    payload: null,
  })))

  // app shell 恢复源连接一次，随后三个工具按各自 UI 选择独立请求 metadata。
  expect(calls.filter(call => call.path.startsWith('/api/metadata/'))).toEqual([
    { method: 'GET', path: '/api/metadata/databases', query: { dataSourceId: '4301' }, payload: null },
    { method: 'GET', path: '/api/metadata/databases', query: { dataSourceId: '4301' }, payload: null },
    { method: 'GET', path: '/api/metadata/databases', query: { dataSourceId: '4301' }, payload: null },
    { method: 'GET', path: '/api/metadata/databases', query: { dataSourceId: '4302' }, payload: null },
    {
      method: 'GET',
      path: '/api/metadata/tables',
      query: { dataSourceId: '4301', databaseName: 'legacy_orders', schemaName: '' },
      payload: null,
    },
    { method: 'GET', path: '/api/metadata/databases', query: { dataSourceId: '4301' }, payload: null },
    { method: 'GET', path: '/api/metadata/databases', query: { dataSourceId: '4302' }, payload: null },
    {
      method: 'GET',
      path: '/api/metadata/tables',
      query: { dataSourceId: '4301', databaseName: 'legacy_orders', schemaName: '' },
      payload: null,
    },
  ])

  expect(callsFor('/api/migration/assess')).toEqual([{
    method: 'POST',
    path: '/api/migration/assess',
    query: {},
    payload: {
      sourceConnectionId: 4301,
      sourceDatabase: 'legacy_orders',
      targetDbType: 'DM',
      targetVersion: '8.1',
    },
  }])

  expect(callsFor('/api/migration/execute')).toEqual([{
    method: 'POST',
    path: '/api/migration/execute',
    query: {},
    payload: {
      sourceConnectionId: 4301,
      sourceDatabase: 'legacy_orders',
      // MigrationExecuteRequest 携带可选 sourceSchema/targetSchema（PG 等按 Schema 组织的源/目标），
      // 向导默认空串随表单整体提交——契约需如实断言
      sourceSchema: '',
      targetConnectionId: 4302,
      targetDatabase: 'dm_orders',
      targetSchema: '',
      targetVersion: '8.1',
      tables: TABLES,
      migrateStructure: true,
      migrateData: true,
      migrateIndexes: true,
      migrateForeignKeys: true,
      batchSize: 1500,
      conflictStrategy: 'SKIP',
    },
  }])

  expect(callsFor('/api/migration/validate')).toEqual([{
    method: 'POST',
    path: '/api/migration/validate',
    query: {},
    payload: {
      sourceConnectionId: 4301,
      sourceDatabase: 'legacy_orders',
      targetConnectionId: 4302,
      targetDatabase: 'dm_orders',
      tables: TABLES,
      samplingRate: 1,
    },
  }])

  expect(unexpectedCalls, '所有 app shell 与迁移 API 都必须有显式 hermetic handler').toEqual([])
})
