import { defineConfig, devices } from '@playwright/test'

const webBaseURL = process.env.TEST_WEB_BASE_URL || 'http://localhost:3000'
const webServerCommand = process.env.TEST_WEB_SERVER_COMMAND || 'npm run dev'
const headless = process.env.TEST_HEADLESS == null
  ? !!process.env.CI
  : !/^(0|false|no)$/i.test(process.env.TEST_HEADLESS)
const reuseExistingServer = process.env.TEST_REUSE_EXISTING_SERVER == null
  ? !process.env.CI
  : /^(1|true|yes)$/i.test(process.env.TEST_REUSE_EXISTING_SERVER)

/**
 * Magic-DB-AI E2E 测试配置
 * 覆盖前端所有功能，支持多数据库集成测试
 */
const explicitlyEnabledRealSpecs = /^(1|true|yes|on)$/i.test(
  process.env.INCLUDE_DEEP_REAL_SPECS?.trim() || '',
)

export default defineConfig({
  testDir: './e2e/tests',
  testIgnore: explicitlyEnabledRealSpecs
    ? undefined
    : [
        '**/51-test-server-object-tree-real.spec.ts',
        '**/52-mysql-object-lifecycle-real.spec.ts',
        '**/53-mysql-data-tools-real.spec.ts',
        '**/54-mysql-ops-real.spec.ts',
        '**/mysql-ai-real.spec.ts',
        '**/mysql-mcp-real.spec.ts',
      ],
  globalSetup: './e2e/global-setup',
  globalTeardown: './e2e/global-teardown',
  fullyParallel: false, // 数据库测试需要串行避免冲突
  forbidOnly: !!process.env.CI,
  retries: 0, // 核心真实 E2E 不允许 retry 掩盖首次失败
  workers: 1, // 数据库 E2E 串行，避免共享后端上下文互相干扰
  /**
   * 整轮上限。单用例的 `timeout` 管不住"卡在 globalSetup 或后端假死"这类场景 ——
   * 曾经因为 :18080 的 JVM 卡在关闭中（端口还 LISTEN、TCP 能连上、但 Tomcat 不再派发），
   * 一个 spec 单跑 10.3 小时没结束、只能人工停。没有整轮上限时这种卡死没有任何天花板。
   * 需要跑三浏览器全量时用 `--global-timeout` 显式放大。
   */
  globalTimeout: Number(process.env.TEST_GLOBAL_TIMEOUT || 40 * 60 * 1000),
  reporter: [
    ['html', { outputFolder: 'e2e/report' }],
    ['list'],
    ['json', { outputFile: 'e2e/report/results.json' }],
  ],
  timeout: 60000, // 数据库操作需要更长的超时
  expect: {
    timeout: 15000,
  },
  use: {
    baseURL: webBaseURL,
    storageState: './e2e/.auth/state.json',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    headless,
    actionTimeout: 15000,
    navigationTimeout: 15000,
  },
  projects: [
    {
      name: 'chromium',
      // 与 global-setup 用同一个环境变量口径：自带 chromium 装不上的机器可以
      // TEST_BROWSER_CHANNEL=chrome|msedge 复用本机浏览器。不设置时行为不变。
      use: { ...devices['Desktop Chrome'], channel: process.env.TEST_BROWSER_CHANNEL || undefined },
    },
    {
      name: 'firefox',
      use: { ...devices['Desktop Firefox'] },
    },
    {
      name: 'webkit',
      use: { ...devices['Desktop Safari'] },
    },
  ],
  webServer: {
    command: webServerCommand,
    url: webBaseURL,
    reuseExistingServer,
    timeout: 60000,
  },
})