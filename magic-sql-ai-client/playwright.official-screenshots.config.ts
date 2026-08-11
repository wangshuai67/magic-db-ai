import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './e2e/official-screenshots',
  globalSetup: './e2e/global-setup',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 1,
  reporter: [['list'], ['html', { outputFolder: 'e2e/report-official-screenshots' }]],
  timeout: 120000,
  expect: { timeout: 20000 },
  use: {
    baseURL: 'http://localhost:3000',
    storageState: './e2e/.auth/state.json',
    trace: 'off',
    screenshot: 'off',
    video: 'off',
    headless: process.env.CI ? true : false,
    actionTimeout: 20000,
    navigationTimeout: 20000,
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
    url: 'http://localhost:3000',
    reuseExistingServer: !process.env.CI,
    timeout: 120000,
  },
})
