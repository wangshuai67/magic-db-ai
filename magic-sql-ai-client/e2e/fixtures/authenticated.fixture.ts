/**
 * Playwright 本地认证与全局浏览器错误门禁 fixture。
 *
 * MagicDB Studio 的解锁标志保存在 sessionStorage，Playwright storageState
 * 无法持久化它，因此每个 BrowserContext 都需要在页面脚本执行前写入该标志。
 * 同一个自动 fixture 入口还会收集页面异常、console.error、请求失败和 HTTP 错误，
 * 并在每个用例结束时集中报告未被精确认领的失败。
 */
import { test as base, expect } from '@playwright/test'
import {
  createErrorMonitor,
  existingNegativeTestAllowlist,
  formatBrowserErrors,
  installErrorMonitor,
  type ErrorAllowRule,
  type ErrorMonitor,
} from './error-monitor'

type LocalAuthFixtures = {
  localAuthSession: void
  errorMonitor: ErrorMonitor
  errorAllowlist: ErrorAllowRule[]
}

const UNLOCKED_KEY = 'session.localUnlocked'

/**
 * `NotificationCenter.vue` 的 `RELEASE_CHECK_STORAGE_KEY`。启动时若该时间戳距今超过
 * `RELEASE_CHECK_INTERVAL_MS`，就会请求 `https://magic-db-official-site.pages.dev/release.json`。
 * 该域名在测试环境不可达，请求以 `net::ERR_ABORTED` 结束，被上面的错误门禁记为未认领失败 ——
 * 而它落在**哪个用例**上取决于哪个用例恰好在检查发起时在跑，于是表现为"单跑绿、混跑红"的假 flake。
 *
 * 这里预先盖上时间戳让检查直接短路，而不是把这条 requestfailed 加进放行名单：
 * 放行只是让门禁闭嘴，每轮用例仍会真的向第三方域名发一次出网请求。
 */
const RELEASE_CHECK_KEY = 'magicdb.release.lastCheckAt'

export const test = base.extend<LocalAuthFixtures>({
  errorAllowlist: [[], { option: true }],

  localAuthSession: [async ({ context }, use) => {
    await context.addInitScript(([unlockedKey, releaseCheckKey]: [string, string]) => {
      sessionStorage.setItem(unlockedKey, '1')
      localStorage.setItem(releaseCheckKey, String(Date.now()))
    }, [UNLOCKED_KEY, RELEASE_CHECK_KEY] as [string, string])
    await use()
  }, { auto: true }],

  errorMonitor: [async ({ context, page, errorAllowlist }, use, testInfo) => {
    const monitor = createErrorMonitor([
      ...existingNegativeTestAllowlist(testInfo.title),
      ...errorAllowlist,
    ])
    const detach = installErrorMonitor(context, page, monitor)
    try {
      await use(monitor)
    } finally {
      detach()
    }

    const failures = monitor.failures()
    if (failures.length > 0) {
      throw new Error(formatBrowserErrors(failures))
    }
  }, { auto: true }],
})

export { expect }
export type { ErrorAllowRule, ErrorMonitor } from './error-monitor'
export type {
  APIRequestContext,
  APIResponse,
  Download,
  Locator,
  Page,
  Route,
  TestInfo,
} from '@playwright/test'
