import { test, expect, type Locator, type Page } from '../fixtures/authenticated.fixture'

const TEXT = {
  toolCenter: '\u5de5\u5177\u4e2d\u5fc3',
  schemaCompare: '\u7ed3\u6784\u5bf9\u6bd4',
  emptyTitle: '\u9009\u62e9\u6e90\u548c\u76ee\u6807\u6570\u636e\u5e93',
  emptyHint: '\u5b8c\u6210\u914d\u7f6e\u540e\uff0c\u70b9\u51fb\u4e2d\u95f4\u7684\u5bf9\u6bd4\u6309\u94ae\u67e5\u770b\u7ed3\u6784\u5dee\u5f02',
}

const localSession = {
  user: {
    id: 1,
    tenantId: 1,
    username: 'admin',
    displayName: '\u672c\u5730\u7ba1\u7406\u5458',
    email: 'local@magicdb',
    role: 'owner',
    hasPassword: false,
  },
  workspace: {
    id: 1,
    name: '\u672c\u5730\u5de5\u4f5c\u533a',
    type: 'local',
    memberCount: 1,
  },
}

async function mockLocalWorkspace(page: Page, theme: 'dark' | 'light') {
  await page.emulateMedia({ colorScheme: theme })
  await page.addInitScript((themeMode) => {
    localStorage.setItem('ui.themeMode', themeMode)
    sessionStorage.setItem('session.localUnlocked', '1')
  }, theme)

  await page.route('https://magic-db-official-site.pages.dev/release.json**', route => route.fulfill({
    status: 200,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify({
      version: '0.0.0',
      versionLabel: '0.0.0',
      publishedAt: '2020-01-01T00:00:00.000Z',
      downloadUrl: 'https://example.invalid/magicdb.exe',
    }),
  }))

  await page.route('**/api/users/bootstrap', route => route.fulfill({
    status: 200,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify({
      code: 200,
      message: 'ok',
      data: {
        initialized: true,
        hasPassword: false,
        username: localSession.user.username,
        displayName: localSession.user.displayName,
        workspace: localSession.workspace,
      },
    }),
  }))

  await page.route('**/api/users/me', route => route.fulfill({
    status: 200,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify({ code: 200, message: 'ok', data: localSession }),
  }))

  await page.route('**/api/datasource/list', route => route.fulfill({
    status: 200,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify({ code: 200, message: 'ok', data: [] }),
  }))
}

function observePageErrors(page: Page) {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text())
  })
  return errors
}

async function waitForStableLayout(page: Page, surface: Locator) {
  await page.evaluate(async () => { await document.fonts.ready })
  await expect(page.locator('.el-loading-mask:visible')).toHaveCount(0)
  await expect.poll(async () => {
    const sample = async () => surface.evaluate(root => {
      const rect = root.getBoundingClientRect()
      return JSON.stringify({
        width: Math.round(rect.width * 10) / 10,
        height: Math.round(rect.height * 10) / 10,
        scrollWidth: root.scrollWidth,
        scrollHeight: root.scrollHeight,
        text: (root.textContent || '').replace(/\s+/g, ' ').trim(),
      })
    })
    const first = await sample()
    await page.waitForTimeout(120)
    return first === await sample()
  }, { message: 'schema compare layout should settle before measuring or capturing' }).toBe(true)
}

async function openSchemaCompare(page: Page) {
  await page.goto('/tools')
  await expect(page.getByRole('heading', { name: TEXT.toolCenter })).toBeVisible()
  await page.locator('.tools-page .tool-card').filter({ hasText: TEXT.schemaCompare }).first().click()

  const host = page.locator('.tool-host-dialog').filter({ hasText: TEXT.schemaCompare }).last()
  await expect(host).toBeVisible()
  await expect(host).toContainText(TEXT.emptyTitle)
  await expect(host).toContainText(TEXT.emptyHint)
  await expect(host.locator('.db-picker')).toHaveCount(2)
  await expect(host.locator('.db-picker .el-select__wrapper')).toHaveCount(4)
  await expect(host).not.toContainText('\ufffd')
  await waitForStableLayout(page, host)
  return host
}

async function measureSchemaCompare(host: Locator) {
  return host.evaluate(dialog => {
    const body = dialog.querySelector<HTMLElement>('.tool-host-dialog__body')
    const content = dialog.querySelector<HTMLElement>('.schema-compare-page')
    const header = dialog.querySelector<HTMLElement>('.compare-header')
    const empty = dialog.querySelector<HTMLElement>('.compare-empty')
    const compareButton = dialog.querySelector<HTMLElement>('.compare-arrow .el-button')
    const pickers = [...dialog.querySelectorAll<HTMLElement>('.db-picker')]
    const controls = [...dialog.querySelectorAll<HTMLElement>('.db-picker .el-select__wrapper')]

    if (!body || !content || !header || !empty || !compareButton || pickers.length !== 2 || controls.length !== 4) {
      throw new Error('Schema compare layout elements are incomplete')
    }

    const hostRect = dialog.getBoundingClientRect()
    const bodyRect = body.getBoundingClientRect()
    const contentRect = content.getBoundingClientRect()
    const headerRect = header.getBoundingClientRect()
    const emptyRect = empty.getBoundingClientRect()
    const compareButtonRect = compareButton.getBoundingClientRect()
    const pickerWidths = pickers.map(picker => picker.getBoundingClientRect().width)
    const outside = (outer: DOMRect, inner: DOMRect) => Math.max(
      0,
      outer.left - inner.left,
      inner.right - outer.right,
      outer.top - inner.top,
      inner.bottom - outer.bottom,
    )

    return {
      hostWidth: hostRect.width,
      hostHeight: hostRect.height,
      bodyWidth: bodyRect.width,
      bodyHeight: bodyRect.height,
      contentWidth: contentRect.width,
      contentHeight: contentRect.height,
      widthRatio: contentRect.width / bodyRect.width,
      headerWidthRatio: headerRect.width / contentRect.width,
      emptyWidthRatio: emptyRect.width / contentRect.width,
      pickerWidths,
      pickerWidthDelta: Math.abs(pickerWidths[0] - pickerWidths[1]),
      controlHeights: controls.map(control => control.getBoundingClientRect().height),
      compareButtonSize: {
        width: compareButtonRect.width,
        height: compareButtonRect.height,
      },
      headerDirection: getComputedStyle(header).flexDirection,
      contentOutsideBody: Math.max(
        0,
        bodyRect.left - contentRect.left,
        contentRect.right - bodyRect.right,
      ),
      headerOutsideContent: outside(contentRect, headerRect),
      emptyOutsideContent: outside(contentRect, emptyRect),
      compareButtonOutsideHeader: outside(headerRect, compareButtonRect),
      hostOutsideViewport: Math.max(0, -hostRect.left, hostRect.right - innerWidth, -hostRect.top, hostRect.bottom - innerHeight),
      pageHorizontalOverflow: Math.max(0, document.documentElement.scrollWidth - innerWidth),
      horizontalOverflow: Math.max(0, body.scrollWidth - body.clientWidth),
    }
  })
}

function expectCommonLayoutContract(layout: Awaited<ReturnType<typeof measureSchemaCompare>>) {
  expect(layout.hostHeight).toBeGreaterThanOrEqual(400)
  expect(layout.bodyHeight).toBeGreaterThanOrEqual(300)
  expect(layout.contentHeight).toBeGreaterThanOrEqual(280)
  expect(layout.widthRatio).toBeGreaterThanOrEqual(0.98)
  expect(layout.headerWidthRatio).toBeGreaterThanOrEqual(0.94)
  expect(layout.emptyWidthRatio).toBeGreaterThanOrEqual(0.94)
  expect(layout.pickerWidthDelta).toBeLessThanOrEqual(2)
  expect(layout.contentOutsideBody).toBeLessThanOrEqual(1)
  expect(layout.headerOutsideContent).toBeLessThanOrEqual(1)
  expect(layout.emptyOutsideContent).toBeLessThanOrEqual(1)
  expect(layout.compareButtonOutsideHeader).toBeLessThanOrEqual(1)
  expect(layout.hostOutsideViewport).toBeLessThanOrEqual(1)
  expect(layout.pageHorizontalOverflow).toBeLessThanOrEqual(1)
  expect(layout.horizontalOverflow).toBeLessThanOrEqual(1)
  for (const controlHeight of layout.controlHeights) {
    expect(controlHeight).toBeGreaterThanOrEqual(30)
  }
  expect(layout.compareButtonSize.width).toBeGreaterThanOrEqual(30)
  expect(layout.compareButtonSize.height).toBeGreaterThanOrEqual(30)
}

test.describe('Tool center visual layout contracts', () => {
  test.use({ storageState: { cookies: [], origins: [] } })

  test('schema compare fills the desktop tool host', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Pixel baselines are maintained for Chromium only')

    const pageErrors = observePageErrors(page)
    await page.setViewportSize({ width: 1387, height: 671 })
    await mockLocalWorkspace(page, 'dark')
    const host = await openSchemaCompare(page)
    const layout = await measureSchemaCompare(host)
    console.info('[visual-contract][desktop]', JSON.stringify(layout))

    expect(layout.hostWidth).toBeGreaterThanOrEqual(1200)
    expect(layout.bodyWidth).toBeGreaterThan(1100)
    expect(layout.headerDirection).toBe('row')
    for (const pickerWidth of layout.pickerWidths) {
      expect(pickerWidth).toBeGreaterThanOrEqual(500)
    }
    expectCommonLayoutContract(layout)

    await expect(host).toHaveScreenshot('schema-compare-host-dark.png', {
      animations: 'disabled',
      caret: 'hide',
      threshold: 0.2,
      maxDiffPixelRatio: 0.005,
    })
    expect(pageErrors, 'desktop schema compare browser errors').toEqual([])
  })

  test('schema compare stacks cleanly at the compact breakpoint', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Pixel baselines are maintained for Chromium only')

    const pageErrors = observePageErrors(page)
    await page.setViewportSize({ width: 720, height: 900 })
    await mockLocalWorkspace(page, 'light')
    const host = await openSchemaCompare(page)
    const layout = await measureSchemaCompare(host)
    console.info('[visual-contract][compact]', JSON.stringify(layout))

    expect(layout.hostWidth).toBeGreaterThanOrEqual(690)
    expect(layout.bodyWidth).toBeGreaterThanOrEqual(660)
    expect(layout.headerDirection).toBe('column')
    for (const pickerWidth of layout.pickerWidths) {
      expect(pickerWidth).toBeGreaterThanOrEqual(580)
    }
    expectCommonLayoutContract(layout)

    await expect(host).toHaveScreenshot('schema-compare-host-light-compact.png', {
      animations: 'disabled',
      caret: 'hide',
      threshold: 0.2,
      maxDiffPixelRatio: 0.005,
    })
    expect(pageErrors, 'compact schema compare browser errors').toEqual([])
  })
})
