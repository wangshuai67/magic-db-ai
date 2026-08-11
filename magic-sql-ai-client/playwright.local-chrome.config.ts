import { defineConfig, devices } from '@playwright/test'
import base from './playwright.config'

/**
 * 临时配置：用系统已装的 Chrome 跑 E2E，绕开 Playwright 自带 chromium 的下载。
 *
 * 背景：`npx playwright install chromium` 在这台机器上反复失败
 * （__dirlock 僵尸锁 + 下载停在 3.7M 不再增长），而 Windows 上本来就有
 * C:\Program Files\Google\Chrome。`channel: 'chrome'` 让 Playwright 直接
 * 驱动它，不需要下载任何东西。
 *
 * 用法：npx playwright test --config=playwright.local-chrome.config.ts --project=chrome
 *
 * 注意：这不能替代 chromium/firefox/webkit 三浏览器矩阵，只用来在
 * chromium 装不上时先把真实数据库 E2E 跑通。下载修好后应删掉本文件。
 */
export default defineConfig({
  ...base,
  projects: [
    {
      name: 'chrome',
      use: { ...devices['Desktop Chrome'], channel: 'chrome' },
    },
  ],
})
