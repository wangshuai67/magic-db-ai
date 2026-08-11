#!/usr/bin/env node
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(scriptDir, '..', '..', '..')
const siteDir = path.join(repoRoot, 'official-site')
const release = JSON.parse(fs.readFileSync(path.join(siteDir, 'release.json'), 'utf8'))
const outputDir = path.resolve(process.env.OFFICIAL_SITE_UI_OUTPUT || path.join(os.tmpdir(), `magicdb-official-site-ui-${release.version}`))
fs.mkdirSync(outputDir, { recursive: true })

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
}

function startServer() {
  return new Promise(resolve => {
    const server = http.createServer((req, res) => {
      const urlPath = decodeURIComponent(new URL(req.url || '/', 'http://localhost').pathname)
      const relative = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '')
      const file = path.resolve(siteDir, relative)
      if (!file.startsWith(`${siteDir}${path.sep}`) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404).end('Not found')
        return
      }
      res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' })
      fs.createReadStream(file).pipe(res)
    })
    server.listen(0, '127.0.0.1', () => resolve(server))
  })
}

async function activePlatform(page) {
  return page.locator('.dl-tab.active').getAttribute('data-dl')
}

async function assertPageFitsViewport(page, pageLabel) {
  const result = await page.evaluate(() => {
    const overflow = document.documentElement.scrollWidth - innerWidth
    const offenders = [...document.querySelectorAll('body *')]
      .map(element => {
        const rect = element.getBoundingClientRect()
        return {
          tag: element.tagName,
          className: String(element.className || ''),
          text: (element.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 80),
          left: Math.round(rect.left * 10) / 10,
          right: Math.round(rect.right * 10) / 10,
          width: Math.round(rect.width * 10) / 10,
        }
      })
      .filter(item => item.left < -1 || item.right > innerWidth + 1)
      .slice(0, 12)
    return {
      overflow,
      offenders,
      bodyTextLength: document.body.innerText.trim().length,
      mainHeight: document.querySelector('main')?.getBoundingClientRect().height || 0,
    }
  })
  assert.ok(result.bodyTextLength > 200, `${pageLabel} 页面必须呈现完整正文`)
  assert.ok(result.mainHeight > 100, `${pageLabel} 主内容区域必须可见`)
  assert.ok(result.overflow <= 1, `${pageLabel} 页面出现水平溢出 ${result.overflow}px：${JSON.stringify(result.offenders)}`)
}

async function assertRevealSectionsBecomeVisible(page, pageLabel) {
  const reveals = page.locator('.reveal')
  const count = await reveals.count()
  assert.ok(count > 0, `${pageLabel} 至少应包含一个滚动渐入区块`)

  const initiallyHidden = await reveals.evaluateAll(elements => elements.filter(element => {
    const style = getComputedStyle(element)
    return !element.classList.contains('visible') || Number.parseFloat(style.opacity) < 0.99
  }).length)
  assert.ok(initiallyHidden > 0, `${pageLabel} 必须真实覆盖滚动前隐藏态，不能只检查静态最终样式`)

  for (let index = 0; index < count; index += 1) {
    const reveal = reveals.nth(index)
    await reveal.scrollIntoViewIfNeeded()
    await page.waitForFunction(currentIndex => {
      const element = document.querySelectorAll('.reveal')[currentIndex]
      if (!element || !element.classList.contains('visible')) return false
      const rect = element.getBoundingClientRect()
      return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < innerHeight
    }, index, { timeout: 3000 })
  }

  await page.waitForTimeout(1000)
  const defects = await reveals.evaluateAll(elements => elements.map((element, index) => {
    const style = getComputedStyle(element)
    const rect = element.getBoundingClientRect()
    return {
      index,
      tag: element.tagName,
      className: String(element.className || ''),
      text: (element.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 80),
      opacity: Number.parseFloat(style.opacity),
      transform: style.transform,
      width: Math.round(rect.width * 10) / 10,
      height: Math.round(rect.height * 10) / 10,
    }
  }).filter(item => !item.className.split(/\s+/).includes('visible')
    || item.opacity < 0.99
    || (item.transform !== 'none' && item.transform !== 'matrix(1, 0, 0, 1, 0, 0)')
    || item.width <= 0
    || item.height <= 0))
  assert.deepEqual(defects, [], `${pageLabel} 滚动后仍有渐入区块不可见：${JSON.stringify(defects)}`)
}

async function screenshotSectionViewport(page, selector, file) {
  await page.locator(selector).evaluate(element => {
    const navHeight = document.querySelector('.site-nav')?.getBoundingClientRect().height || 0
    const absoluteTop = element.getBoundingClientRect().top + scrollY
    window.scrollTo({ top: Math.max(0, absoluteTop - navHeight - 16), behavior: 'instant' })
  })
  await page.waitForTimeout(100)
  const geometry = await page.locator(selector).evaluate(element => {
    const nav = document.querySelector('.site-nav')?.getBoundingClientRect()
    const rect = element.getBoundingClientRect()
    return { elementTop: rect.top, elementWidth: rect.width, elementHeight: rect.height, navBottom: nav?.bottom || 0 }
  })
  assert.ok(geometry.elementTop >= geometry.navBottom - 1, `关键区块 ${selector} 不应被固定导航遮挡：${JSON.stringify(geometry)}`)
  assert.ok(geometry.elementWidth > 0 && geometry.elementHeight > 0, `关键区块 ${selector} 必须有有效尺寸`)
  await page.screenshot({ path: file })
}

async function assertNoLayoutDefects(page, viewportLabel) {
  const result = await page.evaluate(() => {
    const visible = element => {
      const style = getComputedStyle(element)
      const rect = element.getBoundingClientRect()
      return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0
    }
    const activePanel = document.querySelector('.dl-panel.active')
    const rows = activePanel ? [...activePanel.querySelectorAll('.dl-row')] : []
    const buttons = rows.map(row => row.querySelector('.btn')).filter(Boolean)
    const overlaps = []
    for (const button of buttons) {
      const b = button.getBoundingClientRect()
      if (b.left < -0.5 || b.right > innerWidth + 0.5) overlaps.push(`button outside viewport: ${button.textContent.trim()}`)
      const main = button.closest('.dl-row')?.querySelector('.dl-row-main')
      if (main && innerWidth >= 700) {
        const m = main.getBoundingClientRect()
        if (Math.min(b.right, m.right) - Math.max(b.left, m.left) > 0.5) overlaps.push(`button overlaps text: ${button.textContent.trim()}`)
      }
    }
    return {
      diagnostics: rows.map(row => ({ text: row.textContent.trim().slice(0, 60), display: getComputedStyle(row).display, visibility: getComputedStyle(row).visibility, rect: row.getBoundingClientRect().toJSON() })),
      bodyOverflow: document.documentElement.scrollWidth - innerWidth,
      visibleRows: rows.filter(visible).length,
      visibleButtons: buttons.filter(visible).length,
      overlaps,
    }
  })
  assert.ok(result.bodyOverflow <= 1, `${viewportLabel} 页面出现水平溢出 ${result.bodyOverflow}px`)
  assert.equal(result.visibleRows, 3, `${viewportLabel} Linux 三个下载行必须全部可见：${JSON.stringify(result.diagnostics)}`)
  assert.equal(result.visibleButtons, 3, `${viewportLabel} Linux 三个下载按钮必须全部可见`)
  assert.deepEqual(result.overlaps, [], `${viewportLabel} 下载按钮存在遮挡或越界`)
}

const server = await startServer()
const address = server.address()
const baseURL = `http://127.0.0.1:${address.port}`
let browser
try {
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', headless: true })
  const context = await browser.newContext({
    userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/138 Safari/537.36',
    viewport: { width: 1440, height: 900 },
    reducedMotion: 'no-preference',
  })
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'platform', { configurable: true, get: () => 'Linux x86_64' })
    window.__copiedText = ''
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async text => { window.__copiedText = text } },
    })
  })
  const page = await context.newPage()
  await page.goto(`${baseURL}/download.html`, { waitUntil: 'networkidle' })

  assert.equal(await activePlatform(page), 'linux', 'Linux 浏览器应自动预选 Linux')
  assert.equal(await page.locator('.dl-tab[data-dl="linux"]').getAttribute('aria-selected'), 'true')
  assert.equal(await page.locator('.dl-panel.active').getAttribute('data-dl-panel'), 'linux')
  assert.match(await page.locator('.dl-detect').textContent(), /Linux/)
  assert.equal(await page.locator('.dl-detect').isHidden(), false)

  const hrefs = await page.locator('.dl-panel[data-dl-panel="linux"] .dl-row .btn').evaluateAll(links => links.map(link => link.getAttribute('href')))
  const releaseBase = 'https://pub-cd6bfe3c6d764740b9ebc627ba43443e.r2.dev/releases'
  assert.deepEqual(hrefs, [
    `${releaseBase}/Magic-DB-AI-${release.version}.AppImage`,
    `${releaseBase}/Magic-DB-AI-${release.version}-amd64.deb`,
    `${releaseBase}/Magic-DB-AI-${release.version}-x86_64.rpm`,
  ])

  await page.locator('.dl-copy[data-copy="sudo apt install libfuse2"]').click()
  assert.equal(await page.evaluate(() => window.__copiedText), 'sudo apt install libfuse2')
  assert.match(await page.locator('.dl-copy[data-copy="sudo apt install libfuse2"]').textContent(), /已复制/)

  await page.locator('.dl-tab[data-dl="macos"]').click()
  assert.equal(await activePlatform(page), 'macos')
  assert.equal(await page.evaluate(() => location.hash), '#macos')
  assert.equal(await page.locator('.dl-detect').isHidden(), true)
  await page.reload({ waitUntil: 'networkidle' })
  assert.equal(await activePlatform(page), 'macos', 'hash 应覆盖系统自动识别')

  await page.goto(`${baseURL}/download.html#linux`, { waitUntil: 'networkidle' })
  await page.reload({ waitUntil: 'networkidle' })
  assert.equal(await activePlatform(page), 'linux')
  await assertNoLayoutDefects(page, '1440x900')
  await assertRevealSectionsBecomeVisible(page, 'download.html 1440x900')
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
  await page.screenshot({ path: path.join(outputDir, 'download-linux-1440x900.png'), fullPage: true })

  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload({ waitUntil: 'networkidle' })
  await assertNoLayoutDefects(page, '390x844')
  await assertPageFitsViewport(page, '下载页 390x844')
  await assertRevealSectionsBecomeVisible(page, 'download.html 390x844')
  const tabListBox = await page.locator('.dl-tabs').boundingBox()
  assert.ok(tabListBox && tabListBox.width <= 390, '移动端平台 Tab 不应超出视口')
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
  await page.screenshot({ path: path.join(outputDir, 'download-linux-390x844.png'), fullPage: true })

  for (const pageName of ['index.html', 'changelog.html']) {
    const screenshotName = pageName.replace('.html', '')
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(`${baseURL}/${pageName}`, { waitUntil: 'networkidle' })
    await assertPageFitsViewport(page, `${pageName} 1440x900`)
    await assertRevealSectionsBecomeVisible(page, `${pageName} 1440x900`)
    if (pageName === 'index.html') {
      await screenshotSectionViewport(page, '.ai-wrap', path.join(outputDir, 'index-ai-1440x900.png'))
    }
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
    await page.screenshot({ path: path.join(outputDir, `${screenshotName}-1440x900.png`), fullPage: true })

    await page.setViewportSize({ width: 390, height: 844 })
    await page.reload({ waitUntil: 'networkidle' })
    await assertPageFitsViewport(page, `${pageName} 390x844`)
    await assertRevealSectionsBecomeVisible(page, `${pageName} 390x844`)
    if (pageName === 'index.html') {
      await screenshotSectionViewport(page, '.ai-wrap', path.join(outputDir, 'index-ai-390x844.png'))
    }
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
    await page.screenshot({ path: path.join(outputDir, `${screenshotName}-390x844.png`), fullPage: true })
  }

  console.log(`[PASS] 官网首页、下载页、更新日志页真实浏览器交互与响应式布局通过，截图：${outputDir}`)
} finally {
  if (browser) await browser.close()
  await new Promise(resolve => server.close(resolve))
}
