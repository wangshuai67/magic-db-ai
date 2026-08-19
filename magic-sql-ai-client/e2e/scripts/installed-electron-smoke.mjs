import { _electron as electron } from 'playwright'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const repoRoot = path.resolve(import.meta.dirname, '..', '..')
const unlockPassword = String.fromCharCode(49, 50, 51, 52)
const invalidPassword = String.fromCharCode(48, 48, 48, 48)
const smokeSql = 'SELECT id, name, category, price FROM product ORDER BY id'
const smokeColumns = ['id', 'name', 'category', 'price']
const uiGlyphSample = '工作台连接中心驱动设置'
const smokeRows = [
  { id: 1, name: '\u65e0\u7ebf\u9f20\u6807', category: '\u5916\u8bbe', price: 89 },
  { id: 2, name: '\u673a\u68b0\u952e\u76d8', category: '\u5916\u8bbe', price: 399 },
  { id: 3, name: '27\u5bf8\u663e\u793a\u5668', category: '\u663e\u793a', price: 1299 },
  { id: 4, name: 'USB-C \u6269\u5c55\u575e', category: '\u5916\u8bbe', price: 259 },
]

function printable(value) {
  return value === undefined ? 'undefined' : JSON.stringify(value)
}

// 安装后可执行文件的默认位置按平台解析。
// 历史上这里只有 Windows 分支（硬编码 LOCALAPPDATA），导致 `verify:packaging`
// 在 macOS 上必然失败、从未真正跑过——mac 侧的打包缺陷因此只能靠用户反馈发现。
export function resolveDefaultExecutable({
  platform = process.platform,
  arch = process.arch,
  env = process.env,
  homeDir = os.homedir(),
  rootDir = repoRoot,
  exists = fs.existsSync,
} = {}) {
  if (platform === 'darwin') {
    // 优先取已安装到 /Applications 的版本（用户真实路径）；
    // 找不到再回退到本次构建产物，便于发布前在本机直接验证。
    const installed = '/Applications/MagicDB Studio.app/Contents/MacOS/MagicDB Studio'
    if (exists(installed)) return installed
    const archDir = arch === 'arm64' ? 'mac-arm64' : 'mac'
    return path.join(rootDir, 'dist-electron', archDir, 'MagicDB Studio.app', 'Contents', 'MacOS', 'MagicDB Studio')
  }

  if (platform === 'linux') {
    return path.join(rootDir, 'dist-electron', 'linux-unpacked', 'magic-sql-ai-client')
  }

  return path.join(
    env.LOCALAPPDATA || path.join(homeDir, 'AppData', 'Local'),
    'Programs',
    'magic-sql-ai-client',
    'MagicDB Studio.exe',
  )
}

export function selectAuthenticationMode({
  authShape,
  setupVisible,
  unlockVisible,
  workbenchVisible,
}) {
  // session store 会根据上次缓存先乐观渲染界面，后端返回真实认证状态后再校正。
  // 因此任何可见界面都不能单独作为依据，必须与 /users/bootstrap 的结果一致。
  if (!authShape) return null
  if (!authShape.initialized) return setupVisible ? 'setup' : null
  if (authShape.hasPassword) return unlockVisible ? 'unlock' : null
  return workbenchVisible ? 'already-unlocked' : null
}

export function validateAuthenticationResult(result) {
  if (result.authMode === 'unlock' && result.invalidPasswordRejected !== true) {
    throw new Error(
      `Authentication invalidPasswordRejected expected true for authMode "unlock", received ${printable(result.invalidPasswordRejected)}`,
    )
  }
}

export function validateBackendResult(backend) {
  if (!backend || typeof backend !== 'object') {
    throw new Error(`Backend result expected an object, received ${printable(backend)}`)
  }
  if (backend.status !== 200) {
    throw new Error(`Backend HTTP status expected 200, received ${printable(backend.status)}`)
  }
  if (backend.ok !== true) {
    throw new Error(`Backend HTTP ok expected true, received ${printable(backend.ok)}`)
  }
  if (backend.code !== 200) {
    throw new Error(`Backend business code expected 200, received ${printable(backend.code)}`)
  }
  if (!Number.isFinite(backend.typeCount) || backend.typeCount <= 0) {
    throw new Error(`Backend typeCount expected a positive number, received ${printable(backend.typeCount)}`)
  }
}

export function validateMainWindowState(windowState) {
  if (windowState.mainWindowCount !== 1) {
    throw new Error(`Main window count expected 1, received ${printable(windowState.mainWindowCount)}`)
  }
  if (windowState.splashWindowCount !== 0) {
    throw new Error(`Splash window count expected 0 after startup, received ${printable(windowState.splashWindowCount)}`)
  }
  if (windowState.openWindowCount !== 1) {
    throw new Error(`Open window count expected 1 after startup, received ${printable(windowState.openWindowCount)}`)
  }
  if (!Array.isArray(windowState.urls) || windowState.urls.length !== 1 || !windowState.urls[0] || windowState.urls[0].includes('splash.html')) {
    throw new Error(`Main window URL expected one non-splash URL, received ${printable(windowState.urls)}`)
  }
  if (!Number.isFinite(windowState.viewportWidth) || windowState.viewportWidth < 800) {
    throw new Error(`Main window viewportWidth expected at least 800, received ${printable(windowState.viewportWidth)}`)
  }
  if (!Number.isFinite(windowState.viewportHeight) || windowState.viewportHeight < 500) {
    throw new Error(`Main window viewportHeight expected at least 500, received ${printable(windowState.viewportHeight)}`)
  }
  if (!Number.isFinite(windowState.horizontalOverflow) || windowState.horizontalOverflow > 1) {
    throw new Error(`Main window horizontalOverflow expected at most 1, received ${printable(windowState.horizontalOverflow)}`)
  }
  if (!Number.isFinite(windowState.bodyTextLength) || windowState.bodyTextLength <= 0) {
    throw new Error(`Main window bodyTextLength expected a positive number, received ${printable(windowState.bodyTextLength)}`)
  }
}

export function validateUiLegibility(uiState) {
  if (!uiState || typeof uiState !== 'object') {
    throw new Error(`UI legibility result expected an object, received ${printable(uiState)}`)
  }
  if (uiState.cjkFallbackDeclared !== true) {
    throw new Error(`Body font stack must declare MagicDB CJK Fallback, received ${printable(uiState.bodyFontFamily)}`)
  }
  if (!Number.isFinite(uiState.bundledCjkFontFaceCount) || uiState.bundledCjkFontFaceCount < 1) {
    throw new Error(`Bundled CJK font expected at least one loaded face, received ${printable(uiState.bundledCjkFontFaceCount)}`)
  }
  if (uiState.cjkGlyphSample !== uiGlyphSample) {
    throw new Error(`CJK glyph sample mismatch, received ${printable(uiState.cjkGlyphSample)}`)
  }
  if (!Array.isArray(uiState.cjkGlyphInkPixels) || uiState.cjkGlyphInkPixels.length !== [...uiGlyphSample].length) {
    throw new Error(`CJK glyph ink samples expected ${[...uiGlyphSample].length} entries, received ${printable(uiState.cjkGlyphInkPixels)}`)
  }
  if (uiState.cjkGlyphInkPixels.some(value => !Number.isFinite(value) || value <= 0)) {
    throw new Error(`Every CJK glyph must render visible ink, received ${printable(uiState.cjkGlyphInkPixels)}`)
  }
  const minimumUniqueGlyphs = Math.ceil([...uiGlyphSample].length * 0.6)
  if (!Number.isFinite(uiState.cjkGlyphUniqueSignatures) || uiState.cjkGlyphUniqueSignatures < minimumUniqueGlyphs) {
    throw new Error(`CJK glyph signatures expected at least ${minimumUniqueGlyphs} unique shapes, received ${printable(uiState.cjkGlyphUniqueSignatures)}`)
  }
  if (!Number.isFinite(uiState.cjkGlyphMaxDuplicateCount) || uiState.cjkGlyphMaxDuplicateCount > 2) {
    throw new Error(`CJK glyph duplicate shape count expected at most 2, received ${printable(uiState.cjkGlyphMaxDuplicateCount)}`)
  }
  if (!Number.isFinite(uiState.visibleCjkTextNodeCount) || uiState.visibleCjkTextNodeCount < 8) {
    throw new Error(`Visible CJK text audit expected at least 8 nodes, received ${printable(uiState.visibleCjkTextNodeCount)}`)
  }
  if (!Number.isFinite(uiState.visibleCjkGlyphCount) || uiState.visibleCjkGlyphCount < 20) {
    throw new Error(`Visible CJK glyph audit expected at least 20 glyphs, received ${printable(uiState.visibleCjkGlyphCount)}`)
  }
  if (!Array.isArray(uiState.visibleCjkMissingFallbackSamples)) {
    throw new Error(`Visible CJK fallback samples expected an array, received ${printable(uiState.visibleCjkMissingFallbackSamples)}`)
  }
  if (uiState.visibleCjkMissingFallbackSamples.length > 0) {
    throw new Error(`Visible CJK text must use the bundled fallback in its computed font stack, received ${printable(uiState.visibleCjkMissingFallbackSamples)}`)
  }
  if (!Array.isArray(uiState.visibleCjkTofuSamples)) {
    throw new Error(`Visible CJK tofu samples expected an array, received ${printable(uiState.visibleCjkTofuSamples)}`)
  }
  if (uiState.visibleCjkTofuSamples.length > 0) {
    throw new Error(`Visible CJK text rendered missing-glyph boxes, received ${printable(uiState.visibleCjkTofuSamples)}`)
  }
}

export function validateSmokeQueryResult(query) {
  if (!query || typeof query !== 'object') {
    throw new Error(`Smoke query result expected an object, received ${printable(query)}`)
  }
  if (query.dataSourceListStatus !== 200) {
    throw new Error(`Datasource list HTTP status expected 200, received ${printable(query.dataSourceListStatus)}`)
  }
  if (query.dataSourceListOk !== true) {
    throw new Error(`Datasource list HTTP ok expected true, received ${printable(query.dataSourceListOk)}`)
  }
  if (query.dataSourceListCode !== 200) {
    throw new Error(`Datasource list business code expected 200, received ${printable(query.dataSourceListCode)}`)
  }
  if (!Number.isFinite(query.dataSourceId) || query.dataSourceId <= 0) {
    throw new Error(`Built-in SQLite datasource id expected a positive number, received ${printable(query.dataSourceId)}`)
  }
  if (query.dataSourceName !== '\u6f14\u793a\uff1aSQLite \u793a\u4f8b\u5e93\uff08\u5185\u7f6e\uff09') {
    throw new Error(`Built-in SQLite datasource name mismatch, received ${printable(query.dataSourceName)}`)
  }
  if (query.sql !== smokeSql) {
    throw new Error(`Smoke SQL expected ${printable(smokeSql)}, received ${printable(query.sql)}`)
  }
  if (query.status !== 200) {
    throw new Error(`Smoke query HTTP status expected 200, received ${printable(query.status)}`)
  }
  if (query.ok !== true) {
    throw new Error(`Smoke query HTTP ok expected true, received ${printable(query.ok)}`)
  }
  if (query.code !== 200) {
    throw new Error(`Smoke query business code expected 200, received ${printable(query.code)}`)
  }
  if (query.success !== true) {
    throw new Error(`Smoke query success expected true, received ${printable(query.success)}`)
  }
  if (!Array.isArray(query.columns)) {
    throw new Error(`Smoke query columns expected an array, received ${printable(query.columns)}`)
  }
  const normalizedColumns = query.columns.map(column => String(column).toLowerCase())
  if (printable(normalizedColumns) !== printable(smokeColumns)) {
    throw new Error(`Smoke query columns expected ${printable(smokeColumns)}, received ${printable(query.columns)}`)
  }
  if (!Array.isArray(query.rows) || query.rows.length !== smokeRows.length) {
    throw new Error(`Smoke query rows expected exactly ${smokeRows.length} rows, received ${printable(query.rows)}`)
  }
  if (query.rowCount !== smokeRows.length) {
    throw new Error(`Smoke query rowCount expected ${smokeRows.length}, received ${printable(query.rowCount)}`)
  }

  const columnKeys = Object.fromEntries(smokeColumns.map((column, index) => [column, query.columns[index]]))
  const normalizedRows = query.rows.map(row => ({
    id: Number(row?.[columnKeys.id]),
    name: row?.[columnKeys.name],
    category: row?.[columnKeys.category],
    price: Number(row?.[columnKeys.price]),
  }))
  if (printable(normalizedRows) !== printable(smokeRows)) {
    throw new Error(`Built-in SQLite product rows mismatch, received ${printable(normalizedRows)}`)
  }
}

export function validateCloseResult(closeResult) {
  if (closeResult.closeTimedOut !== false) {
    throw new Error(`Electron closeTimedOut expected false, received ${printable(closeResult.closeTimedOut)}`)
  }
  if (closeResult.closeError !== null) {
    throw new Error(`Electron closeError expected null, received ${printable(closeResult.closeError)}`)
  }
  if (closeResult.remainingWindowCount !== 0) {
    throw new Error(`Remaining window count after close expected 0, received ${printable(closeResult.remainingWindowCount)}`)
  }
}

function persist(resultPath, result) {
  fs.writeFileSync(resultPath, `${JSON.stringify(result, null, 2)}\n`, 'utf8')
}

function inspectWindows(app) {
  const openWindows = app.windows().filter(page => !page.isClosed())
  const mainWindows = openWindows.filter(page => !page.url().includes('splash.html'))
  return {
    openWindowCount: openWindows.length,
    mainWindowCount: mainWindows.length,
    splashWindowCount: openWindows.length - mainWindows.length,
    urls: openWindows.map(page => page.url()),
    mainWindows,
  }
}

async function waitForMainWindow(app, timeoutMs = 150_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const windowState = inspectWindows(app)
    if (windowState.mainWindowCount > 1) {
      throw new Error(`Main window count expected at most 1 during startup, received ${windowState.mainWindowCount}`)
    }
    const page = windowState.mainWindows[0]
    if (page) {
      try {
        await page.waitForLoadState('domcontentloaded', { timeout: 5_000 }).catch(() => {})
        if (await page.locator('body').count()) return page
      } catch {
        // A transient splash window can close between enumeration and inspection.
      }
    }
    await new Promise(resolve => setTimeout(resolve, 500))
  }
  throw new Error('Timed out waiting for the installed application main window')
}

async function waitForSingleMainWindow(app, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs
  let windowState = inspectWindows(app)
  while (Date.now() < deadline) {
    windowState = inspectWindows(app)
    if (windowState.mainWindowCount > 1) break
    if (windowState.mainWindowCount === 1 && windowState.splashWindowCount === 0 && windowState.openWindowCount === 1) {
      break
    }
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  const mainPage = windowState.mainWindows[0]
  const uiState = mainPage
    ? await mainPage.evaluate(async () => {
      await document.fonts.ready
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const cjkGlyphSample = '工作台连接中心驱动设置'
      const bodyFontFamily = getComputedStyle(document.body).fontFamily
      const loadedCjkFaces = await document.fonts.load('32px "MagicDB CJK Fallback"', cjkGlyphSample)
      const glyphs = [...cjkGlyphSample]
      const signatures = []
      const cjkGlyphInkPixels = []
      for (const glyph of glyphs) {
        const canvas = document.createElement('canvas')
        canvas.width = 64
        canvas.height = 64
        const context = canvas.getContext('2d', { willReadFrequently: true })
        if (!context) throw new Error('Canvas 2D context unavailable for CJK legibility audit')
        context.clearRect(0, 0, canvas.width, canvas.height)
        context.fillStyle = '#fff'
        context.font = `32px ${bodyFontFamily}`
        context.textBaseline = 'top'
        context.fillText(glyph, 4, 4)
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data
        let hash = 2166136261
        let inkPixels = 0
        for (let index = 3; index < pixels.length; index += 4) {
          const alpha = pixels[index]
          if (alpha > 0) inkPixels += 1
          hash ^= alpha
          hash = Math.imul(hash, 16777619)
        }
        signatures.push(`${inkPixels}:${hash >>> 0}`)
        cjkGlyphInkPixels.push(inkPixels)
      }
      const signatureCounts = new Map()
      for (const signature of signatures) {
        signatureCounts.set(signature, (signatureCounts.get(signature) || 0) + 1)
      }

      const visibleCjkTextNodes = []
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
      while (walker.nextNode() && visibleCjkTextNodes.length < 300) {
        const node = walker.currentNode
        const text = node.textContent?.replace(/\s+/g, ' ').trim() || ''
        if (!/[\u3400-\u9fff\uf900-\ufaff]/u.test(text)) continue
        const element = node.parentElement
        if (!element) continue
        const style = getComputedStyle(element)
        const rect = element.getBoundingClientRect()
        if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0 || rect.width <= 0 || rect.height <= 0) continue
        visibleCjkTextNodes.push({ element, text, style })
      }

      function rasterGlyph(glyph, font) {
        const canvas = document.createElement('canvas')
        canvas.width = 72
        canvas.height = 72
        const context = canvas.getContext('2d', { willReadFrequently: true })
        if (!context) throw new Error('Canvas 2D context unavailable for visible CJK audit')
        context.clearRect(0, 0, canvas.width, canvas.height)
        context.fillStyle = '#fff'
        context.font = font
        context.textBaseline = 'top'
        context.fillText(glyph, 4, 4)
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data
        let hash = 2166136261
        let inkPixels = 0
        for (let index = 3; index < pixels.length; index += 4) {
          const alpha = pixels[index]
          if (alpha > 0) inkPixels += 1
          hash ^= alpha
          hash = Math.imul(hash, 16777619)
        }
        return `${inkPixels}:${hash >>> 0}`
      }

      const visibleCjkMissingFallbackSamples = []
      const visibleCjkTofuSamples = []
      let visibleCjkGlyphCount = 0
      for (const { element, text, style } of visibleCjkTextNodes) {
        const family = style.fontFamily
        const font = `${style.fontStyle} ${style.fontVariant} ${style.fontWeight} ${style.fontSize} ${family}`
        const glyphsInNode = [...new Set(text.match(/[\u3400-\u9fff\uf900-\ufaff]/gu) || [])]
        visibleCjkGlyphCount += glyphsInNode.length
        if (!family.includes('MagicDB CJK Fallback') && visibleCjkMissingFallbackSamples.length < 12) {
          visibleCjkMissingFallbackSamples.push({
            text: text.slice(0, 40),
            tagName: element.tagName,
            className: String(element.className || '').slice(0, 100),
            fontFamily: family,
          })
        }
        const missingGlyphSignature = rasterGlyph('\u0378', font)
        for (const glyph of glyphsInNode) {
          if (rasterGlyph(glyph, font) === missingGlyphSignature && visibleCjkTofuSamples.length < 12) {
            visibleCjkTofuSamples.push({
              glyph,
              text: text.slice(0, 40),
              tagName: element.tagName,
              className: String(element.className || '').slice(0, 100),
              fontFamily: family,
              fontWeight: style.fontWeight,
            })
          }
        }
      }
      return {
        viewportWidth: innerWidth,
        viewportHeight: innerHeight,
        horizontalOverflow: Math.max(0, document.documentElement.scrollWidth - innerWidth),
        bodyTextLength: document.body?.innerText?.trim().length ?? 0,
        bodyFontFamily,
        cjkFallbackDeclared: bodyFontFamily.includes('MagicDB CJK Fallback'),
        bundledCjkFontFaceCount: loadedCjkFaces.length,
        cjkGlyphSample,
        cjkGlyphInkPixels,
        cjkGlyphUniqueSignatures: signatureCounts.size,
        cjkGlyphMaxDuplicateCount: Math.max(...signatureCounts.values()),
        visibleCjkTextNodeCount: visibleCjkTextNodes.length,
        visibleCjkGlyphCount,
        visibleCjkMissingFallbackSamples,
        visibleCjkTofuSamples,
      }
    })
    : {}
  const result = {
    openWindowCount: windowState.openWindowCount,
    mainWindowCount: windowState.mainWindowCount,
    splashWindowCount: windowState.splashWindowCount,
    urls: windowState.urls,
    ...uiState,
  }
  validateMainWindowState(result)
  validateUiLegibility(result)
  return result
}

async function unlockOrInitialize(page, result) {
  await page.waitForFunction(() => document.body?.innerText?.trim().length > 0, null, { timeout: 120_000 })
  const setupTitle = page.getByText('首次使用向导', { exact: true })
  const unlockTitle = page.getByText('解锁 MagicDB Studio', { exact: true })
  // 不按翻译文案定位：用户设置可能在认证初始化期间把界面从中文切为英文。
  // 工作台路由稳定地渲染 MainLayout 的根节点，认证页与启动骨架均不包含它。
  const workbench = page.locator('.layout-container').first()

  // 启动页现在一直展示到后端就绪才显示主窗口，页面可能仍在渲染；
  // 单次 isVisible 检查存在时序竞争，轮询等待界面落地。
  const authShape = await page.evaluate(async ({ timeoutMs, retryIntervalMs }) => {
    const params = new URLSearchParams(location.search)
    let port = Number(params.get('backendPort') || 0)
    if (!port && window.electronAPI?.getBackendPort) {
      port = Number(await window.electronAPI.getBackendPort())
    }
    if (!port) throw new Error('Backend port was not exposed before authentication')

    const deadline = Date.now() + timeoutMs
    let lastError = null
    while (Date.now() < deadline) {
      try {
        const response = await fetch(`http://127.0.0.1:${port}/api/users/bootstrap`)
        const body = await response.json().catch(() => null)
        if (response.ok && body?.code === 200 && typeof body?.data?.initialized === 'boolean') {
          return {
            initialized: body.data.initialized,
            hasPassword: body.data.hasPassword === true,
          }
        }
        lastError = `HTTP ${response.status}, business code ${body?.code ?? 'unknown'}`
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error)
      }
      await new Promise(resolve => setTimeout(resolve, retryIntervalMs))
    }
    throw new Error(`Authentication status did not become ready within ${timeoutMs}ms (${lastError || 'unknown error'})`)
  }, { timeoutMs: 60_000, retryIntervalMs: 250 })

  let mode = null
  const deadline = Date.now() + 15_000
  while (!mode && Date.now() < deadline) {
    mode = selectAuthenticationMode({
      authShape,
      setupVisible: await setupTitle.isVisible().catch(() => false),
      unlockVisible: await unlockTitle.isVisible().catch(() => false),
      workbenchVisible: await workbench.isVisible().catch(() => false),
    })
    if (!mode) await page.waitForTimeout(250)
  }

  if (mode === 'setup') {
    result.authMode = 'setup'
    // 开启「访问保护」开关后填写密码；el-switch 的可点击区域是 .el-switch 根节点，
    // getByRole('switch') 会命中内部隐藏的原生 input 导致点击超时。
    const protectionSwitch = page.locator('.el-switch').first()
    if (await protectionSwitch.isVisible().catch(() => false)) await protectionSwitch.click()
    const passwordInputs = page.locator('input[type="password"]')
    await passwordInputs.nth(0).fill(unlockPassword)
    await passwordInputs.nth(1).fill(unlockPassword)
    await page.locator('.setup-actions .submit-btn').click()
  } else if (mode === 'unlock') {
    result.authMode = 'unlock'
    const passwordInput = page.locator('input[type="password"]').first()
    await passwordInput.fill(invalidPassword)
    await page.getByRole('button', { name: '解锁', exact: true }).click()
    await page.waitForTimeout(800)
    result.invalidPasswordRejected = await unlockTitle.isVisible().catch(() => false)
    validateAuthenticationResult(result)
    await passwordInput.fill(unlockPassword)
    await page.getByRole('button', { name: '解锁', exact: true }).click()
  } else {
    result.authMode = 'already-unlocked'
  }

  await workbench.waitFor({ state: 'visible', timeout: 60_000 })
  result.unlocked = true
  result.workbenchVisible = true
  await workbench.click().catch(() => {})
}

async function verifyBackend(page) {
  return page.evaluate(async ({ timeoutMs, retryIntervalMs, requestTimeoutMs }) => {
    const params = new URLSearchParams(location.search)
    let port = Number(params.get('backendPort') || 0)
    if (!port && window.electronAPI?.getBackendPort) {
      port = Number(await window.electronAPI.getBackendPort())
    }
    if (!port) throw new Error('Backend port was not exposed to the renderer')

    const deadline = Date.now() + timeoutMs
    let lastStatus = null
    let lastError = null
    while (Date.now() < deadline) {
      const controller = new AbortController()
      const requestTimeout = setTimeout(() => controller.abort(), requestTimeoutMs)
      try {
        const response = await fetch(`http://127.0.0.1:${port}/api/db-types`, {
          signal: controller.signal,
        })
        const body = await response.json().catch(() => null)
        const backend = {
          port,
          status: response.status,
          ok: response.ok,
          code: body?.code ?? null,
          typeCount: Array.isArray(body?.data) ? body.data.length : null,
        }
        if (response.ok) return backend
        lastStatus = response.status
        lastError = null
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error)
      } finally {
        clearTimeout(requestTimeout)
      }
      await new Promise(resolve => setTimeout(resolve, retryIntervalMs))
    }

    const detail = lastStatus == null
      ? `last error: ${lastError || 'unknown'}`
      : `last HTTP status: ${lastStatus}`
    throw new Error(`Backend did not become ready within ${timeoutMs}ms on port ${port} (${detail})`)
  }, {
    timeoutMs: 60_000,
    retryIntervalMs: 500,
    requestTimeoutMs: 5_000,
  })
}

async function executeSmokeQuery(page, port) {
  return page.evaluate(async ({ port: backendPort, sql, expectedRowCount }) => {
    const baseUrl = `http://127.0.0.1:${backendPort}`
    const dataSourceResponse = await fetch(`${baseUrl}/api/datasource/list`)
    const dataSourceBody = await dataSourceResponse.json().catch(() => null)
    const sources = Array.isArray(dataSourceBody?.data) ? dataSourceBody.data : []
    const builtIn = sources.find(source => {
      const sqlite = String(source?.dbType || '').toUpperCase() === 'SQLITE'
      const builtInName = String(source?.name || '').includes('内置')
        || String(source?.name || '').includes('SQLite 示例库')
      const builtInUrl = source?.url === 'jdbc:sqlite::resource:demo/magic-demo.db'
      return sqlite && (builtInName || builtInUrl)
    })

    const baseResult = {
      sql,
      dataSourceListStatus: dataSourceResponse.status,
      dataSourceListOk: dataSourceResponse.ok,
      dataSourceListCode: dataSourceBody?.code ?? null,
      dataSourceId: builtIn?.id ?? null,
      dataSourceName: builtIn?.name ?? null,
    }
    if (!builtIn) return baseResult

    const response = await fetch(`${baseUrl}/api/sql/execute/select`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dataSourceId: builtIn.id,
        sql,
        offset: 0,
        limit: expectedRowCount,
        timeoutSecs: 10,
      }),
    })
    const body = await response.json().catch(() => null)
    return {
      ...baseResult,
      status: response.status,
      ok: response.ok,
      code: body?.code ?? null,
      success: body?.data?.success ?? null,
      columns: body?.data?.columns ?? null,
      rows: body?.data?.data ?? null,
      rowCount: body?.data?.rowCount ?? null,
    }
  }, { port, sql: smokeSql, expectedRowCount: smokeRows.length })
}

async function closeApplication(app) {
  const closeOutcome = await Promise.race([
    app.close()
      .then(() => ({ timedOut: false, error: null }))
      .catch(error => ({
        timedOut: false,
        error: error instanceof Error ? error.message : String(error),
      })),
    new Promise(resolve => setTimeout(() => resolve({ timedOut: true, error: null }), 15_000)),
  ])
  return {
    closeTimedOut: closeOutcome.timedOut,
    closeError: closeOutcome.error,
    remainingWindowCount: app.windows().filter(page => !page.isClosed()).length,
  }
}

export async function runInstalledElectronSmoke() {
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
  const artifactDir = process.env.TEST_ELECTRON_ARTIFACT_DIR
    ? path.resolve(process.env.TEST_ELECTRON_ARTIFACT_DIR)
    : path.join(repoRoot, 'logs', 'installed-electron-audit')
  const executablePath = path.resolve(process.env.TEST_INSTALLED_ELECTRON_EXE || resolveDefaultExecutable())
  // 应用持有单实例锁：开发者本机若已开着一个正式实例，验证进程会被 app.quit() 秒退，
  // 表现为 "Target page ... has been closed"。传 --user-data-dir=<临时目录> 可拿到独立的锁，
  // 配合 BACKEND_PORT 换端口即可与正在运行的实例并存。
  const extraArgs = (process.env.TEST_ELECTRON_EXTRA_ARGS || '')
    .split('\n')
    .map(arg => arg.trim())
    .filter(Boolean)
  const result = {
    timestamp: new Date().toISOString(),
    platform: process.platform,
    arch: process.arch,
    executablePath,
    executableExists: fs.existsSync(executablePath),
    extraArgs,
    phase: process.env.TEST_ELECTRON_PHASE || 'installed-smoke',
    authMode: null,
    invalidPasswordRejected: null,
    unlocked: false,
    workbenchVisible: false,
    backend: null,
    smokeQuery: null,
    windowState: null,
    screenshot: null,
    processId: null,
    closeTimedOut: false,
    closeError: null,
    remainingWindowCount: null,
    errors: [],
  }

  fs.mkdirSync(artifactDir, { recursive: true })
  const resultPath = path.join(artifactDir, `${result.phase}-${timestamp}.json`)
  let app
  let failure = null
  try {
    if (!result.executableExists) throw new Error(`Installed executable not found: ${executablePath}`)
    app = await electron.launch({ executablePath, args: extraArgs, timeout: 120_000 })
    result.processId = app.process()?.pid ?? null
    const page = await waitForMainWindow(app)
    await unlockOrInitialize(page, result)
    validateAuthenticationResult(result)
    result.backend = await verifyBackend(page)
    validateBackendResult(result.backend)
    result.smokeQuery = await executeSmokeQuery(page, result.backend.port)
    validateSmokeQueryResult(result.smokeQuery)
    result.windowState = await waitForSingleMainWindow(app)
    const screenshotPath = path.join(artifactDir, `${result.phase}-${timestamp}.png`)
    await page.screenshot({ path: screenshotPath, fullPage: true })
    result.screenshot = screenshotPath
  } catch (error) {
    failure = error
    result.errors.push(error instanceof Error ? error.message : String(error))
  } finally {
    if (app) {
      const closeResult = await closeApplication(app)
      Object.assign(result, closeResult)
      try {
        validateCloseResult(closeResult)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        result.errors.push(message)
        failure ??= error
      }
    }
    persist(resultPath, result)
  }

  console.log(JSON.stringify({
    resultPath,
    phase: result.phase,
    authMode: result.authMode,
    invalidPasswordRejected: result.invalidPasswordRejected,
    unlocked: result.unlocked,
    workbenchVisible: result.workbenchVisible,
    backendStatus: result.backend?.status ?? null,
    backendCode: result.backend?.code ?? null,
    backendTypeCount: result.backend?.typeCount ?? null,
    smokeQueryCode: result.smokeQuery?.code ?? null,
    smokeQueryRowCount: result.smokeQuery?.rowCount ?? null,
    smokeQueryFirstProduct: result.smokeQuery?.rows?.[0]?.[result.smokeQuery?.columns?.[1]] ?? null,
    mainWindowCount: result.windowState?.mainWindowCount ?? null,
    bundledCjkFontFaceCount: result.windowState?.bundledCjkFontFaceCount ?? null,
    cjkGlyphUniqueSignatures: result.windowState?.cjkGlyphUniqueSignatures ?? null,
    cjkGlyphMaxDuplicateCount: result.windowState?.cjkGlyphMaxDuplicateCount ?? null,
    visibleCjkTextNodeCount: result.windowState?.visibleCjkTextNodeCount ?? null,
    visibleCjkGlyphCount: result.windowState?.visibleCjkGlyphCount ?? null,
    visibleCjkMissingFallbackCount: result.windowState?.visibleCjkMissingFallbackSamples?.length ?? null,
    visibleCjkTofuCount: result.windowState?.visibleCjkTofuSamples?.length ?? null,
    closeTimedOut: result.closeTimedOut,
    remainingWindowCount: result.remainingWindowCount,
    errorCount: result.errors.length,
  }, null, 2))

  if (failure) throw failure
  return result
}

export function isDirectExecution(entryPath = process.argv[1]) {
  return Boolean(entryPath && import.meta.url === pathToFileURL(path.resolve(entryPath)).href)
}

if (isDirectExecution()) {
  runInstalledElectronSmoke()
    .then(() => process.exit(0))
    .catch(error => {
      console.error(error instanceof Error ? error.message : String(error))
      process.exit(1)
    })
}
