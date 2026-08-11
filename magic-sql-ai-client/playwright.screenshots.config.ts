import { defineConfig, devices } from '@playwright/test'

const webBaseURL = process.env.TEST_WEB_BASE_URL || 'http://localhost:3000'

export default defineConfig({
  testDir: './e2e/screenshots',
  globalSetup: './e2e/global-setup',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 1,
  reporter: [['list'], ['html', { outputFolder: 'e2e/report-screenshots' }]],
  timeout: 60000,
  expect: { timeout: 15000 },
  use: {
    baseURL: webBaseURL,
    storageState: './e2e/.auth/state.json',
    trace: 'off',
    screenshot: 'off',
    video: 'off',
    headless: process.env.CI ? true : false,
    actionTimeout: 15000,
    navigationTimeout: 15000,
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
      },
    },
  ],
  webServer: {
    command: 'npm run dev',
    url: webBaseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 60000,
  },
})
