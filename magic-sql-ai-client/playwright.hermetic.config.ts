import { defineConfig, devices } from '@playwright/test'

const baseURL = 'http://127.0.0.1:3000'

/**
 * CI-safe P0 browser tests. The selected specs mock every backend API request,
 * so this config intentionally has no global setup, storage state, or real DB.
 */
export default defineConfig({
  testDir: './e2e/tests',
  testMatch: [
    '42-ai-askdata-dashboard-persistence.spec.ts',
    '43-migration-assess-execute-validate.spec.ts',
    '45-network-proxy-persistence-rollback.spec.ts',
    '48-vector-database-connection-ui.spec.ts',
    '49-all-database-connection-ui.spec.ts',
    '50-connection-feedback-recovery-hermetic.spec.ts',
  ],
  fullyParallel: false,
  forbidOnly: true,
  retries: 0,
  workers: 1,
  reporter: [
    ['list'],
    ['html', { outputFolder: 'e2e/report-hermetic', open: 'never' }],
    ['json', { outputFile: 'e2e/report-hermetic/results.json' }],
  ],
  outputDir: 'e2e/test-results-hermetic',
  timeout: 90_000,
  expect: {
    timeout: 20_000,
  },
  use: {
    baseURL,
    headless: true,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    actionTimeout: 15_000,
    navigationTimeout: 20_000,
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: {
    command: 'npm run dev -- --host 127.0.0.1',
    url: baseURL,
    reuseExistingServer: false,
    timeout: 60_000,
  },
})
