/**
 * Measures SQL-syntax-check cold start inside the INSTALLED Electron build.
 *
 * The concern this answers: the first validate() per dialect pays a one-time
 * ANTLR ATN deserialization cost, and in the Vitest environment that spiked past
 * 5s. This drives the real packaged renderer (bundled/minified chunk, Electron's
 * V8, real disk) and reports:
 *   - chunkLoadMs   : dynamic import of the parser chunk (network/disk + parse)
 *   - firstValidateMs: first validate() call — the ATN deserialization hit
 *   - warmValidateMs : median of subsequent calls (steady-state typing cost)
 *
 * Usage: node e2e/scripts/installed-syntax-check-coldstart.mjs
 *   TEST_INSTALLED_ELECTRON_EXE overrides the executable path.
 */
import { _electron as electron } from 'playwright'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
const repoRoot = path.resolve(import.meta.dirname, '..', '..')
const artifactDir = path.join(repoRoot, 'logs', 'installed-electron-audit')

function resolveExecutable() {
  if (process.env.TEST_INSTALLED_ELECTRON_EXE) return path.resolve(process.env.TEST_INSTALLED_ELECTRON_EXE)
  const candidates = [
    path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
      'Programs', 'magic-sql-ai-client', 'MagicDB Studio.exe'),
  ]
  // installer.nsh redirects the default install to the first fixed non-system drive.
  for (const drive of 'DEFGHIJKLMNOPQRSTUVWXYZ') {
    candidates.push(`${drive}:\\magic-db\\MagicDB Studio\\MagicDB Studio.exe`)
  }
  return candidates.find(fs.existsSync) || candidates[0]
}

const executablePath = resolveExecutable()
const unlockPassword = String.fromCharCode(49, 50, 51, 52)
const result = {
  timestamp: new Date().toISOString(),
  executablePath,
  executableExists: fs.existsSync(executablePath),
  parserChunk: null,
  measurements: null,
  errors: [],
}

fs.mkdirSync(artifactDir, { recursive: true })
const resultPath = path.join(artifactDir, `syntax-coldstart-${timestamp}.json`)
const persist = () => fs.writeFileSync(resultPath, `${JSON.stringify(result, null, 2)}\n`, 'utf8')

/**
 * Reads an asar archive's header. Format: an 8-byte pickle holding the header
 * size, then the header pickle itself (a JSON string), then the file payloads.
 */
function readAsar(asarPath) {
  const fd = fs.openSync(asarPath, 'r')
  try {
    const sizeBuf = Buffer.alloc(8)
    fs.readSync(fd, sizeBuf, 0, 8, 0)
    const headerSize = sizeBuf.readUInt32LE(4)
    const headerBuf = Buffer.alloc(headerSize)
    fs.readSync(fd, headerBuf, 0, headerSize, 8)
    const strLen = headerBuf.readUInt32LE(4)
    const header = JSON.parse(headerBuf.subarray(8, 8 + strLen).toString('utf8'))
    return { header, baseOffset: 8 + headerSize, asarPath }
  } finally {
    fs.closeSync(fd)
  }
}

function readAsarFile(archive, entry) {
  const fd = fs.openSync(archive.asarPath, 'r')
  try {
    const size = Number(entry.size)
    const buf = Buffer.alloc(size)
    fs.readSync(fd, buf, 0, size, archive.baseOffset + Number(entry.offset))
    return buf
  } finally {
    fs.closeSync(fd)
  }
}

/**
 * Finds the built chunk carrying the dt-sql-parser exports *inside the installed
 * app*. Asset hashes differ between local and packaged builds, so the local
 * dist/ is not a usable stand-in.
 */
function findParserChunk() {
  const root = path.dirname(executablePath)
  const distAssets = path.join(root, 'resources', 'app', 'dist', 'assets')
  if (fs.existsSync(distAssets)) {
    for (const name of fs.readdirSync(distAssets)) {
      if (!name.endsWith('.js')) continue
      const body = fs.readFileSync(path.join(distAssets, name), 'utf8')
      if (/as MySQL\b/.test(body) && /as PostgreSQL\b/.test(body)) return name
    }
  }
  const asarPath = path.join(root, 'resources', 'app.asar')
  if (!fs.existsSync(asarPath)) throw new Error(`Neither unpacked dist nor app.asar found under ${root}`)
  const archive = readAsar(asarPath)
  const assets = archive.header?.files?.dist?.files?.assets?.files
  if (!assets) throw new Error('app.asar has no dist/assets directory')
  for (const [name, entry] of Object.entries(assets)) {
    if (!name.endsWith('.js') || entry.size == null) continue
    const body = readAsarFile(archive, entry).toString('utf8')
    if (/as MySQL\b/.test(body) && /as PostgreSQL\b/.test(body)) return name
  }
  throw new Error('Could not locate the dt-sql-parser chunk in app.asar')
}

async function waitForMainWindow(app, timeoutMs = 180_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    for (const page of app.windows()) {
      try {
        if (!page.url().includes('splash.html')) {
          await page.waitForLoadState('domcontentloaded', { timeout: 5_000 }).catch(() => {})
          if (await page.locator('body').count()) return page
        }
      } catch { /* splash can close mid-enumeration */ }
    }
    await new Promise(r => setTimeout(r, 500))
  }
  throw new Error('Timed out waiting for the installed application main window')
}

async function unlockIfNeeded(page) {
  await page.waitForFunction(() => document.body?.innerText?.trim().length > 0, null, { timeout: 120_000 })
  const setupTitle = page.getByText('首次使用向导', { exact: true })
  const unlockTitle = page.getByText('解锁 MagicDB Studio', { exact: true })
  const workbench = page.getByText('工作台', { exact: true }).first()

  let mode = null
  const deadline = Date.now() + 60_000
  while (!mode && Date.now() < deadline) {
    if (await setupTitle.isVisible().catch(() => false)) mode = 'setup'
    else if (await unlockTitle.isVisible().catch(() => false)) mode = 'unlock'
    else if (await workbench.isVisible().catch(() => false)) mode = 'already-unlocked'
    else await page.waitForTimeout(500)
  }
  if (mode === 'setup') {
    // Skip access protection entirely — we only need the renderer running.
    const skip = page.getByRole('button', { name: /跳过|稍后|直接进入|完成/ }).first()
    if (await skip.isVisible().catch(() => false)) await skip.click().catch(() => {})
  } else if (mode === 'unlock') {
    await page.locator('input[type="password"]').first().fill(unlockPassword)
    await page.getByRole('button', { name: /解锁|进入/ }).first().click().catch(() => {})
  }
  await page.waitForTimeout(1_000)
  return mode
}

let app
try {
  if (!result.executableExists) throw new Error(`Installed executable not found: ${executablePath}`)
  result.parserChunk = findParserChunk()

  app = await electron.launch({ executablePath, timeout: 180_000 })
  const page = await waitForMainWindow(app)
  result.authMode = await unlockIfNeeded(page)

  result.rendererLocation = await page.evaluate(() => ({
    href: location.href,
    baseURI: document.baseURI,
    // script.src re-resolves against the current baseURI; the app pushState'd to
    // /workspace, so this is NOT the URL the script was actually fetched from.
    entryScriptSrcAttr: document.querySelector('script[type="module"][src]')?.src || null,
    fetchedScripts: performance.getEntriesByType('resource')
      .filter(e => e.name.endsWith('.js')).map(e => e.name).slice(0, 5),
    navigation: performance.getEntriesByType('navigation').map(e => e.name),
  }))

  result.measurements = await page.evaluate(async (chunkName) => {
    // Resource timing records the URL as actually fetched, before the SPA's
    // pushState moved document.baseURI to /workspace.
    const fetched = performance.getEntriesByType('resource')
      .map(e => e.name).find(n => n.includes('/assets/') && n.endsWith('.js'))
    const navName = performance.getEntriesByType('navigation')[0]?.name
    const base = fetched
      || (navName ? new URL('assets/', navName).href : null)
    if (!base) throw new Error('Could not derive the assets base URL inside the renderer')
    const url = new URL(chunkName, base).href

    const t0 = performance.now()
    const mod = await import(/* @vite-ignore */ url)
    const t1 = performance.now()

    const out = { chunkUrl: url, chunkLoadMs: +(t1 - t0).toFixed(1), dialects: {} }
    const typical = "SELECT id, name FROM users u JOIN orders o ON o.uid = u.id WHERE u.status = 1 GROUP BY u.id HAVING COUNT(*) > 2 ORDER BY u.id LIMIT 50;"

    for (const [label, Ctor] of [['mysql', mod.MySQL], ['postgresql', mod.PostgreSQL]]) {
      const ctorStart = performance.now()
      const parser = new Ctor()
      const ctorMs = performance.now() - ctorStart

      const firstStart = performance.now()
      parser.validate('SELECT 1;')
      const firstValidateMs = performance.now() - firstStart

      // dt-sql-parser caches the parse tree keyed by the exact input string, so
      // repeating one statement measures the cache, not the parser. Real typing
      // mutates the text on every keystroke — vary the input to force a reparse.
      const warm = []
      for (let i = 0; i < 20; i++) {
        const sql = typical.replace('LIMIT 50', `LIMIT ${50 + i}`)
        const s = performance.now()
        parser.validate(sql)
        warm.push(performance.now() - s)
      }
      const sorted = [...warm].sort((a, b) => a - b)
      const pct = p => +sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))].toFixed(2)

      // Incremental typing: each prefix of a statement, as the editor would see it.
      const typing = []
      const target = 'SELECT id, name FROM users WHERE status = 1 ORDER BY id'
      for (let n = 8; n <= target.length; n += 4) {
        const s = performance.now()
        parser.validate(target.slice(0, n))
        typing.push(performance.now() - s)
      }
      const typingSorted = [...typing].sort((a, b) => a - b)

      out.dialects[label] = {
        constructMs: +ctorMs.toFixed(1),
        firstValidateMs: +firstValidateMs.toFixed(1),
        coldTotalMs: +(ctorMs + firstValidateMs).toFixed(1),
        warmFirstMs: +warm[0].toFixed(2),
        warmMedianMs: pct(0.5),
        warmP95Ms: pct(0.95),
        warmMaxMs: +sorted[sorted.length - 1].toFixed(2),
        typingMedianMs: +typingSorted[Math.floor(typingSorted.length / 2)].toFixed(2),
        typingMaxMs: +typingSorted[typingSorted.length - 1].toFixed(2),
        typingSamples: typing.length,
      }
    }
    return out
  }, result.parserChunk)
} catch (error) {
  result.errors.push(error instanceof Error ? error.message : String(error))
  persist()
  throw error
} finally {
  if (app) await app.close().catch(() => {})
  persist()
}

console.log(JSON.stringify({ resultPath, ...result }, null, 2))
