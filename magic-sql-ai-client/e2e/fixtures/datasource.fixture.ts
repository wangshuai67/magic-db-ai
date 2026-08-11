/**
 * Playwright Fixture：数据源自动创建与清理
 *
 * 用法：
 *   test('xxx', async ({ page, createDataSource }) => { ... })
 */

import { test as base, expect, type Page, type APIRequestContext, type TestInfo } from './authenticated.fixture'
import { DatabaseConfig, getActiveDatabases } from '../config/databases'

// --- API 类型定义（与前端 api/datasource.ts 对应）---

export interface DataSource {
  id?: number
  name: string
  dbType: string
  host?: string
  port?: number
  databaseName: string
  username?: string
  password?: string
  url?: string
  driverClass?: string
  properties?: string
  createTime?: string
  updateTime?: string
}

export interface TestResult {
  success: boolean
  message: string
}

// --- 辅助函数 ---

const BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:18080'

async function apiPost<T>(request: APIRequestContext, path: string, data: unknown): Promise<T> {
  const res = await request.post(`${BASE_URL}/api${path}`, {
    data,
    headers: { 'Content-Type': 'application/json' },
  })
  if (!res.ok()) {
    const text = await res.text()
    throw new Error(`API POST ${path} failed: ${res.status()} ${text}`)
  }
  const json = await res.json()
  if (json.code !== 0 && json.code !== 200) {
    throw new Error(`API ${path} business error: ${json.message}`)
  }
  return json.data as T
}

async function apiDelete(request: APIRequestContext, path: string): Promise<void> {
  const res = await request.delete(`${BASE_URL}/api${path}`, {
    headers: { 'Content-Type': 'application/json' },
  })
  if (!res.ok() && res.status() !== 404) {
    const text = await res.text()
    throw new Error(`API DELETE ${path} failed: ${res.status()} ${text}`)
  }
}

async function apiGet<T>(request: APIRequestContext, path: string): Promise<T> {
  const res = await request.get(`${BASE_URL}/api${path}`, {
    headers: { 'Content-Type': 'application/json' },
  })
  if (!res.ok()) {
    const text = await res.text()
    throw new Error(`API GET ${path} failed: ${res.status()} ${text}`)
  }
  const json = await res.json()
  if (json.code !== 0 && json.code !== 200) {
    throw new Error(`API ${path} business error: ${json.message}`)
  }
  return json.data as T
}

// --- Fixture 类型扩展 ---

export interface DsFixture {
  /** 通过 UI 创建数据源并返回 id */
  createDataSource: (cfg: DatabaseConfig) => Promise<number>
  /** 通过 API 创建数据源并返回 id（更快，适合前置准备） */
  createDataSourceApi: (cfg: DatabaseConfig) => Promise<number>
  /** 通过 API 删除数据源 */
  deleteDataSourceApi: (id: number) => Promise<void>
  /** 获取现有数据源列表 */
  getDataSourceList: () => Promise<DataSource[]>
  /** 清理所有本 fixture 创建的数据源 */
  cleanupCreatedDataSources: () => Promise<void>
}

// 测试级存储：记录本测试创建的数据源 id
type WorkerStorage = {
  createdIds: Set<number>
}

export const test = base.extend<DsFixture>({
  // 每个测试用例独立的 createdIds
  createDataSource: async ({ page, request }, use) => {
    const created = new Set<number>()

    const fn = async (cfg: DatabaseConfig): Promise<number> => {
      await page.goto('/')
      await page.waitForLoadState('networkidle')

      // 打开连接中心对话框
      await page.locator('.menu-btn:has(.menu-label:has-text("连接中心"))').first().click()
      const centerDialog = page.locator('.connections-dialog, .el-dialog').first()
      await centerDialog.waitFor({ state: 'visible', timeout: 10000 })

      // 点击新建连接
      await centerDialog.locator('button:has-text("新建连接"), button:has-text("创建")').first().click()

      // 等待新建连接对话框
      const dialog = page.locator('.conn-dialog').last()
      await dialog.waitFor({ state: 'visible', timeout: 10000 })

      // 填写表单（使用可访问名称选择器，适配自定义连接表单）
      await dialog.getByRole('textbox', { name: '名称' }).fill(cfg.name)

      // 选择数据库类型（下拉框）
      // 默认常为 MySQL；若当前已匹配则跳过
      const currentType = await dialog.getByRole('combobox', { name: '数据库类型' }).evaluate((el) => {
        const select = el.closest('.el-select')
        return select?.textContent || ''
      })
      if (!currentType.includes(cfg.dbType)) {
        // 点击对应的 .el-select 包装器，绕过内部 placeholder 的遮挡
        const dbTypeSelect = dialog.getByRole('combobox', { name: '数据库类型' }).locator('xpath=ancestor::div[contains(concat(" ",normalize-space(@class)," ")," el-select ")][1]')
        await dbTypeSelect.click()
        await page.waitForTimeout(300)
        await page.locator('.el-select-dropdown__item').filter({ hasText: cfg.dbType }).first().click()
      }

      // 填写主机
      await dialog.getByRole('group', { name: '主机' }).getByRole('textbox').first().fill(cfg.host)
      // 填写端口
      await dialog.getByRole('textbox', { name: '3306' }).fill(String(cfg.port))
      // 填写数据库
      await dialog.getByRole('textbox', { name: '默认数据库' }).fill(cfg.databaseName)
      // 填写用户名
      await dialog.getByRole('textbox', { name: '用户名' }).fill(cfg.username || '')
      // 填写密码
      await dialog.getByRole('textbox', { name: '密码' }).fill(cfg.password || '')

      // 测试连接
      const testBtn = dialog.locator('button:has-text("测试连接"), button:has-text("测试")').first()
      await testBtn.click()

      // 等待测试结果
      await page.waitForTimeout(1000)
      const successTip = page.locator('.el-message--success, .el-message:has-text("成功")').first()
      try {
        await successTip.waitFor({ state: 'visible', timeout: 15000 })
      } catch {
        // 有些数据库连接可能失败，继续尝试保存
      }

      // 保存
      const saveBtn = dialog.locator('button:has-text("保存"), button:has-text("确认")').first()
      await saveBtn.click()

      // 等待对话框关闭
      await dialog.waitFor({ state: 'hidden', timeout: 15000 })

      // 从列表中获取刚创建的数据源 id
      await page.waitForTimeout(500)
      const row = centerDialog.locator('.el-table__row').filter({ hasText: cfg.name }).first()
      await row.waitFor({ state: 'visible', timeout: 10000 })

      // 尝试从 DOM 提取 id（如果表格行有 data-id 属性）
      const idAttr = await row.getAttribute('data-id')
      let id: number
      if (idAttr) {
        id = parseInt(idAttr, 10)
      } else {
        // 备选：通过 API 查询最新创建的同名数据源
        const resp = await page.evaluate(async (name) => {
          const res = await fetch('/api/datasource/list')
          const json = await res.json()
          const ds = json.data?.find((d: any) => d.name === name)
          return ds?.id
        }, cfg.name)
        id = resp || 0
      }

      created.add(id)
      return id
    }

    await use(fn)

    // 测试结束后自动清理通过 UI 创建的数据源
    for (const id of created) {
      try {
        await apiDelete(request, `/datasource/${id}`)
      } catch {
        // ignore cleanup errors
      }
    }
  },

  createDataSourceApi: async ({ request }, use, testInfo: TestInfo) => {
    const created = new Set<number>()
    // 与 cleanupCreatedDataSources 共享同一测试的创建记录，便于手动统一清理
    const allCreated = ((testInfo as any).__dsCreatedIds = ((testInfo as any).__dsCreatedIds || new Set<number>())) as Set<number>

    const fn = async (cfg: DatabaseConfig): Promise<number> => {
      const ds: DataSource = {
        name: cfg.name,
        dbType: cfg.dbType,
        host: cfg.host,
        port: cfg.port,
        databaseName: cfg.databaseName,
        username: cfg.username,
        password: cfg.password,
        url: cfg.url,
        driverClass: cfg.driverClass,
        properties: cfg.properties,
      }
      const result = await apiPost<DataSource>(request, '/datasource', ds)
      const id = result.id!
      created.add(id)
      allCreated.add(id)
      return id
    }

    await use(fn)

    // 测试结束后自动清理
    for (const id of created) {
      try {
        await apiDelete(request, `/datasource/${id}`)
      } catch {
        // ignore cleanup errors
      }
    }
  },

  deleteDataSourceApi: async ({ request }, use) => {
    await use(async (id: number) => {
      await apiDelete(request, `/datasource/${id}`)
    })
  },

  getDataSourceList: async ({ request }, use) => {
    await use(async () => {
      return apiGet<DataSource[]>(request, '/datasource/list')
    })
  },

  cleanupCreatedDataSources: async ({ request }, use, testInfo: TestInfo) => {
    await use(async () => {
      const created = ((testInfo as any).__dsCreatedIds as Set<number>) || new Set<number>()
      for (const id of created) {
        try {
          await apiDelete(request, `/datasource/${id}`)
        } catch {
          // ignore
        }
      }
      created.clear()
    })
  },
})

export { expect }
