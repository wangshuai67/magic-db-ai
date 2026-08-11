import { test, expect } from '../fixtures/authenticated.fixture'
import { getDatabaseByType, type DatabaseConfig } from '../config/databases'

interface ConnectionTypeSpec {
  key: string
  dbType: string
  label: string
}

interface FormConfig {
  name: string
  host: string
  port: string
  user: string
  pass: string
  db: string
}

const DB_TYPE_ORDER: ConnectionTypeSpec[] = [
  { key: 'mysql', dbType: 'MySQL', label: 'MySQL' },
  { key: 'postgresql', dbType: 'PostgreSQL', label: 'PostgreSQL' },
  { key: 'mariadb', dbType: 'MariaDB', label: 'MariaDB' },
  { key: 'clickhouse', dbType: 'ClickHouse', label: 'ClickHouse' },
  { key: 'sqlserver', dbType: 'SQLServer', label: 'SQL Server' },
  { key: 'oracle', dbType: 'Oracle', label: 'Oracle' },
  { key: 'dm', dbType: 'DM', label: 'DM8' },
  { key: 'kingbase', dbType: 'KingbaseES', label: 'KingbaseES' },
  { key: 'tidb', dbType: 'TiDB', label: 'TiDB' },
]

function toFormConfig(spec: ConnectionTypeSpec, config: DatabaseConfig): FormConfig {
  return {
    name: `测试：${spec.label}`,
    host: config.host,
    port: String(config.port),
    user: config.username,
    pass: config.password,
    db: config.databaseName,
  }
}

function getConfiguredConnections() {
  return DB_TYPE_ORDER.flatMap((spec) => {
    const config = getDatabaseByType(spec.dbType)
    return config ? [{ spec, config: toFormConfig(spec, config) }] : []
  })
}

async function openConnectionsDialog(page: any) {
  await page.goto('/')
  await page.click('.menu-btn:has(.menu-label:has-text("连接中心"))')
  await page.waitForSelector('.connections-dialog', { state: 'visible', timeout: 10000 })
  await page.waitForTimeout(500)
}

async function deleteTestConnections(page: any) {
  // Keep deleting rows with name starting with "测试："
  let deleted = 0
  while (true) {
    const row = page.locator('.el-table__row:has-text("测试：")').first()
    const count = await row.count()
    if (count === 0) break

    const name = await row.locator('.el-table__cell').nth(2).textContent().catch(() => 'unknown')
    const deleteBtn = row.locator('button.is-danger, button.danger, button[aria-label="删除"]').first()
    await deleteBtn.click()

    await page.waitForSelector('.el-message-box, .el-overlay', { state: 'visible', timeout: 5000 })
    await page.waitForTimeout(300)

    const confirmBtn = page.locator('.el-message-box__btns .el-button--danger, .el-message-box .el-button--danger, .el-overlay .el-button--danger').filter({ hasText: '删除' }).first()
    await confirmBtn.click()

    await page.waitForSelector('.el-message-box, .el-overlay', { state: 'hidden', timeout: 5000 }).catch(() => {})
    await page.waitForTimeout(600)
    deleted++
    console.log(`Deleted: ${name}`)
  }
  return deleted
}

async function createConnection(page: any, key: string, cfg: FormConfig) {
  const newBtn = page.locator('.connections-dialog button:has-text("新建连接")').first()
  await newBtn.click()

  await page.waitForSelector('.conn-dialog, .el-dialog:has-text("新建连接")', { state: 'visible', timeout: 10000 })
  await page.waitForTimeout(300)

  const dbTypeBtn = page.locator(`.db-type-item:has-text("${key.toUpperCase()}")`).first()
  if (await dbTypeBtn.count() > 0) {
    await dbTypeBtn.click()
  } else {
    await page.click('.el-form-item:has-text("数据库类型") .el-select')
    await page.waitForTimeout(200)
    await page.click(`.el-select-dropdown__item:has-text("${key.toUpperCase()}")`)
  }
  await page.waitForTimeout(300)

  await page.fill('.el-form-item:has-text("名称") input', cfg.name)
  await page.fill('.el-form-item:has-text("主机") input', cfg.host)

  const portInput = page.locator('.el-form-item:has-text("主机") .inline-two-port input, .el-form-item:has-text("端口") input').first()
  await portInput.fill(cfg.port)

  const userInput = page.locator('.el-form-item:has-text("用户名") input, .el-form-item:has-text("账号") input').first()
  await userInput.fill(cfg.user)

  const pwdInput = page.locator('.el-form-item:has-text("密码") input').first()
  await pwdInput.fill(cfg.pass)

  if (cfg.db) {
    const dbInput = page.locator('.el-form-item:has-text("数据库") input, .el-form-item:has-text("Database") input, .el-form-item:has-text("Schema") input').first()
    if (await dbInput.count() > 0) {
      await dbInput.fill(cfg.db)
    }
  }

  await page.waitForTimeout(200)

  const saveBtn = page.locator('.el-dialog__footer button:has-text("保存"), .el-dialog__footer button:has-text("确定"), .el-dialog__footer button:has-text("创建")').first()
  await saveBtn.click()
  await page.waitForTimeout(1000)

  console.log(`Created: ${cfg.name}`)
}

test('delete old test connections and recreate from private E2E config', async ({ page }) => {
  test.skip(process.env.TEST_RUN_CONNECTION_RECREATE !== 'true', 'Destructive maintenance flow; opt in with TEST_RUN_CONNECTION_RECREATE=true')
  test.setTimeout(300000)

  const configuredConnections = getConfiguredConnections()
  test.skip(configuredConnections.length === 0, 'No complete private E2E database configurations are active')

  await openConnectionsDialog(page)

  const deleted = await deleteTestConnections(page)
  console.log(`Total deleted: ${deleted}`)

  for (const { spec, config } of configuredConnections) {
    await createConnection(page, spec.key, config)
  }

  await page.reload()
  await openConnectionsDialog(page)

  for (const { config } of configuredConnections) {
    const row = page.locator(`.el-table__row:has-text("${config.name}")`).first()
    await expect(row).toBeVisible({ timeout: 5000 })
  }

  console.log('All configured connections recreated successfully')
})
