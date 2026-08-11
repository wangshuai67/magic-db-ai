import { _electron as electron } from 'playwright'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// 全新安装后启动应用，捕获启动页（splash.html）截图用于验证视觉效果。
const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
const repoRoot = path.resolve(import.meta.dirname, '..', '..')
const artifactDir = path.join(repoRoot, 'logs', 'splash-preview')
fs.mkdirSync(artifactDir, { recursive: true })

const defaultExe = path.join(
  process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
  'Programs',
  'magic-sql-ai-client',
  'MagicDB Studio.exe',
)
const executablePath = path.resolve(process.env.TEST_INSTALLED_ELECTRON_EXE || defaultExe)

async function waitForSplash(app, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    for (const page of app.windows()) {
      try {
        if (page.url().includes('splash.html')) return page
      } catch {
        // 窗口可能在枚举间隙被销毁，重试即可
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  throw new Error('Timed out waiting for the splash window')
}

let app
try {
  if (!fs.existsSync(executablePath)) throw new Error(`Installed executable not found: ${executablePath}`)
  app = await electron.launch({ executablePath, timeout: 120_000 })
  const splash = await waitForSplash(app)
  const shots = []
  for (let i = 0; i < 4; i += 1) {
    const shotPath = path.join(artifactDir, `splash-${timestamp}-${i}.png`)
    try {
      await splash.screenshot({ path: shotPath, timeout: 10_000 })
      shots.push(shotPath)
    } catch (err) {
      console.error(`screenshot ${i} failed: ${err.message}; splash url=${splash.url()} closed=${splash.isClosed()}`)
    }
    await new Promise((resolve) => setTimeout(resolve, 1500))
  }
  console.log(JSON.stringify({ executablePath, shots }, null, 2))
} finally {
  if (app) await app.close().catch(() => {})
}
