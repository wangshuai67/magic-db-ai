import { expect, test, type Page, type Route } from '../fixtures/authenticated.fixture'
import { closeToolDialogs, fulfill, installCommonToolMocks } from '../helpers/tools-helpers'

async function mockExplain(page: Page, responseText: string) {
  let requestPrompt = ''
  await page.route('**/api/ai/explain-sql', async route => {
    const payload = route.request().postDataJSON() as { sql?: string }
    requestPrompt = String(payload.sql || '')
    await fulfill(route, responseText)
  })
  return () => requestPrompt
}

async function runTextAiTool(page: Page, toolName: string, scenario: string) {
  await openToolsRoute(page)
  await openPageToolCard(page, toolName)
  const dialog = page.locator('.el-dialog.tool-form-dialog').filter({ hasText: toolName }).last()
  await expect(dialog).toBeVisible()
  await dialog.locator('textarea').fill(scenario)
  await dialog.getByRole('button', { name: '生成建议' }).click()
  return dialog
}

async function openToolsRoute(page: Page) {
  await page.goto('/tools')
  await expect(page.locator('.tools-page')).toBeVisible({ timeout: 20000 })
}

async function openPageToolCard(page: Page, toolName: string) {
  const card = page.locator('.tools-page .tool-card').filter({ hasText: toolName }).first()
  await expect(card).toBeVisible({ timeout: 15000 })
  await card.click()
}

async function chooseGeneratorOption(page: Page, dialog: ReturnType<Page['locator']>, index: number, optionText: string) {
  await dialog.locator('.el-select').nth(index).click()
  await page.locator('.el-select-dropdown__item:visible').filter({ hasText: optionText }).last().click()
}

test.describe('工具中心 - AI 工具用户闭环', () => {
  test.beforeEach(async ({ page }) => {
    await installCommonToolMocks(page)
  })

  test.afterEach(async ({ page }) => {
    await closeToolDialogs(page)
  })

  test('AI 推荐同步策略会携带同步上下文并展示可执行建议', async ({ page }) => {
    const prompt = await mockExplain(page, '推荐增量同步；使用 updated_at 水位；主键冲突时目标覆盖；上线前执行行数校验。')
    const scenario = 'orders 从 MySQL 同步到 PostgreSQL，每小时执行，允许覆盖同主键数据。'

    const dialog = await runTextAiTool(page, 'AI 推荐同步策略', scenario)

    await expect(dialog.locator('.ai-tool-result')).toContainText('推荐增量同步')
    await expect(dialog.locator('.ai-tool-result')).toContainText('行数校验')
    expect(prompt()).toContain('数据库同步方案顾问')
    expect(prompt()).toContain('推荐同步模式：全量、增量、CDC 或混合')
    expect(prompt()).toContain(scenario)
  })

  test('AI 解释差异原因会携带差异摘要并展示排查步骤', async ({ page }) => {
    const prompt = await mockExplain(page, '最可能原因是同步延迟。验证步骤：检查 updated_at 水位和时区转换，再核对软删除过滤条件。')
    const scenario = '目标库 orders 比源库少 128 行，缺失记录集中在 status=PAID。'

    const dialog = await runTextAiTool(page, 'AI 解释差异原因', scenario)

    await expect(dialog.locator('.ai-tool-result')).toContainText('同步延迟')
    await expect(dialog.locator('.ai-tool-result')).toContainText('时区转换')
    expect(prompt()).toContain('数据库数据对比诊断助手')
    expect(prompt()).toContain('可能原因按概率排序')
    expect(prompt()).toContain(scenario)
  })

  test('AI 推断生成规则会应用规则并用于创建最终生成任务', async ({ page }) => {
    let aiPayload: Record<string, unknown> | undefined
    let taskPayload: Record<string, unknown> | undefined

    await page.route(/\/api\/data-generator\/infer-rules(?:\?|$)/, route => fulfill(route, [
      { columnName: 'id', ruleType: 'SEQUENCE', params: { start: '1', step: '1' } },
      { columnName: 'name', ruleType: 'RANDOM_NAME', params: {} },
    ]))
    await page.route('**/api/ai/infer-generator-rules', async route => {
      aiPayload = route.request().postDataJSON()
      await fulfill(route, {
        rules: [
          { columnName: 'id', ruleType: 'SEQUENCE', params: { start: '100', step: '1' }, reason: '保持唯一递增' },
          { columnName: 'name', ruleType: 'FIXED', params: { value: 'AI_USER' }, reason: '便于验证' },
        ],
        rawResponse: 'ok',
      })
    })
    await page.route(/\/api\/data-generator\/tasks(?:\?|$)/, async route => {
      if (route.request().method() === 'POST') {
        taskPayload = route.request().postDataJSON()
        await fulfill(route, { taskId: 'ai-task-1', status: 'RUNNING', tableName: 'users', totalRows: 3, insertedRows: 0, progress: 0 })
        return
      }
      await fulfill(route, [])
    })
    await page.route('**/api/data-generator/tasks/ai-task-1', route => fulfill(route, {
      taskId: 'ai-task-1',
      status: 'SUCCESS',
      tableName: 'users',
      totalRows: 3,
      insertedRows: 3,
      progress: 100,
      message: 'completed',
    }))

    await openToolsRoute(page)
    await openPageToolCard(page, 'AI 推断生成规则')
    const dialog = page.locator('.tool-host-dialog').filter({ hasText: '数据生成器' }).last()
    await expect(dialog).toBeVisible()

    await chooseGeneratorOption(page, dialog, 0, 'E2E Mock MySQL')
    await chooseGeneratorOption(page, dialog, 1, 'test_db')
    await chooseGeneratorOption(page, dialog, 2, 'users')
    await expect(dialog.locator('.gen-rules .el-table__row')).toHaveCount(2)

    await Promise.all([
      page.waitForResponse(response => response.url().endsWith('/api/ai/infer-generator-rules')),
      dialog.getByRole('button', { name: /AI推断规则/ }).click(),
    ])
    expect(aiPayload).toMatchObject({ tableName: 'users', dbType: 'MySQL' })
    expect(aiPayload?.columns).toEqual([
      { name: 'id', dataType: 'INT', comment: '主键', nullable: false },
      { name: 'name', dataType: 'VARCHAR', comment: '姓名', nullable: false },
    ])
    await expect(dialog.locator('.gen-rules .el-table__row').nth(0).locator('input[placeholder=起始值]')).toHaveValue('100')
    await expect(dialog.locator('.gen-rules .el-table__row').nth(1).locator('input[placeholder=固定值]')).toHaveValue('AI_USER')

    await dialog.locator('.el-form-item').filter({ hasText: '生成行数' }).locator('input').fill('3')
    await dialog.getByRole('button', { name: '生成并插入' }).click()
    const confirm = page.locator('.el-message-box').filter({ hasText: '确认向 users 插入 3 行数据？' })
    await expect(confirm).toBeVisible()
    await confirm.getByRole('button', { name: '确定' }).click()

    await expect(dialog.locator('.gen-task')).toContainText('已完成', { timeout: 10000 })
    expect(taskPayload).toMatchObject({ dataSourceId: 9001, databaseName: 'test_db', tableName: 'users', rowCount: 3 })
    expect(taskPayload?.rules).toEqual([
      { columnName: 'id', ruleType: 'SEQUENCE', params: { start: '100', step: '1' } },
      { columnName: 'name', ruleType: 'FIXED', params: { value: 'AI_USER' } },
    ])
  })
})
