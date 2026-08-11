/**
 * 连接中心 —— 操作列布局 & 批量工具条可见性回归
 *
 * 这个 spec 补的是纯功能点击测试抓不到的一类缺陷：**按钮被裁剪**。
 *
 * 背景（2026-08-04 实测缺陷）：
 *   操作列 5 个按钮用了 `.compact-icon-btn`（28×28），外层 `.op-actions` 只设了
 *   `gap: 6px`，但没有清零 Element Plus 自带的 `.el-button + .el-button
 *   { margin-left: 12px }`，4 个间隙因此各多吃 12px、共多占 48px。
 *   `.el-table .cell` 是 `padding: 0 12px` + `overflow: hidden` 的裁剪容器，
 *   末尾的「删除」按钮右边缘越界后被直接切掉。
 *
 *   实测溢出量 10px（本机 1280 视口，删除按钮右边缘 1172.0 vs 单元格右边缘
 *   1162.0）。具体数值随视口宽度和列的弹性伸缩而变，所以断言写成「右边缘不得
 *   越过单元格右边缘」而不是硬编码某个像素值。
 *
 * 为什么普通点击测试测不出来：
 *   Playwright 的 `.click()` 会先 scrollIntoViewIfNeeded，把被裁剪的元素滚进
 *   视口后再点，所以断言「点了有反应」在裁剪存在时依然可能通过。
 *   要锁住这个缺陷，必须直接比对 boundingBox 与祖先裁剪区的几何关系。
 *
 * 两条测试的分工（已实测确认，不要合并）：
 *   - 「完整落在裁剪区内」= 几何断言，靠比对边缘抓**裁剪**。撤掉 CSS 修复后
 *     它会失败并报出「删除 按钮右边缘 1172.0 超出单元格右边缘 1162.0」。
 *   - 「中心点命中自身」= 命中测试，抓**遮挡**。注意它对上述裁剪并不敏感：
 *     删除按钮只被切掉右半边、中心点仍在裁剪区内，所以撤掉修复后这条依然通过。
 *     指望单靠命中测试守住裁剪回归是不成立的。
 */
import { test, expect, type Page, type Locator, type APIRequestContext } from '../fixtures/authenticated.fixture'
import { getDatabaseByType, getActiveDatabases } from '../config/databases'
import { apiCreateDataSource, apiDeleteDataSource } from '../helpers/api-helpers'
import { openConnectionCenter, findConnectionRow } from '../helpers/ui-helpers'

const TEST_TAG = `[E2E-ROWOPS-${Date.now()}]`

/** 操作列 5 个按钮的 testid，顺序与模板一致 */
const OP_BUTTONS = [
  { testid: 'row-open-workbench', label: '打开工作台' },
  { testid: 'row-test', label: '测试连接' },
  { testid: 'row-edit', label: '编辑' },
  { testid: 'row-duplicate', label: '复制连接' },
  { testid: 'row-delete', label: '删除' },
] as const

async function createTestConnection(request: APIRequestContext, suffix: string) {
  const db = getDatabaseByType('MySQL') || getActiveDatabases()[0]
  if (!db) throw new Error('没有可用的测试数据库配置')
  const name = `${TEST_TAG}-${suffix}`
  const dsId = await apiCreateDataSource(request, {
    name,
    dbType: db.dbType,
    host: db.host,
    port: db.port,
    databaseName: db.databaseName,
    username: db.username,
    password: db.password,
  })
  return { dsId, name }
}

/** 取元素的可见矩形；不可见时返回 null */
async function boxOf(locator: Locator) {
  return await locator.boundingBox()
}

type Rect = { top: number; height: number; center: number; left: number; width: number }

/**
 * 在**单次** evaluate 里原子采集多个元素的矩形。
 *
 * 为什么不能用逐个 `locator.boundingBox()` 比较垂直对齐：每次 boundingBox 都是一次
 * 独立的跨进程测量，弹窗 zoom/fade 过渡尚未完全稳定时，先后两次测量拿到的是两个
 * 不同时刻的布局，会凭空产生 1~3px 的中心差（实测同一组元素在三次运行里分别报出
 * 2.45px / 1.03px / 0px）。同一帧内用 getBoundingClientRect 一次取完即可消除该时序
 * 漂移——实测五个控件中心完全相等（102.856）。
 */
async function rectsOf(page: Page, selectors: string[]): Promise<Record<string, Rect | null>> {
  return await page.evaluate((sels: string[]) => {
    const out: Record<string, Rect | null> = {}
    for (const sel of sels) {
      const el = document.querySelector(sel)
      if (!el) {
        out[sel] = null
        continue
      }
      const r = el.getBoundingClientRect()
      out[sel] = { top: r.top, height: r.height, center: r.top + r.height / 2, left: r.left, width: r.width }
    }
    return out
  }, selectors)
}

test.describe('连接中心 - 筛选区与弹窗布局', () => {
  test('标题、筛选和全部操作合并为约 44px 的单层顶栏', async ({ page }) => {
    await openConnectionCenter(page)

    const toolbar = page.locator('[data-testid="connection-toolbar"]')
    const innerTitle = toolbar.locator('.card-title')
    const dialogTitle = page.locator('.connections-dialog > .el-dialog__header .el-dialog__title')
    const searchInput = toolbar.locator('.filters .el-input').first()
    await expect(toolbar).toBeVisible({ timeout: 10000 })
    await expect(dialogTitle).toHaveText('连接中心')
    // 弹窗已有标题时隐藏内部重复标题，避免连续出现两次“连接中心”。
    await expect(innerTitle).toBeHidden()
    await expect(page.locator('.card-header')).toHaveCount(0)

    const TOOLBAR = '.connection-toolbar'
    const SEARCH = '.connection-toolbar .filters .el-input'
    const DIALOG_HEADER = '.connections-dialog > .el-dialog__header'
    const controls: Array<{ label: string; sel: string }> = [
      { label: '搜索框', sel: SEARCH },
      { label: '环境筛选', sel: '.connection-toolbar [data-testid="env-filter"]' },
      { label: '状态筛选', sel: '.connection-toolbar [data-testid="status-filter"]' },
      { label: '批量测试', sel: '.connection-toolbar [data-testid="batch-test"]' },
      { label: '移动分组', sel: '.connection-toolbar [data-testid="batch-move"]' },
      { label: '批量删除', sel: '.connection-toolbar [data-testid="batch-delete"]' },
      { label: '刷新', sel: '.connection-toolbar [data-testid="refresh-connections"]' },
      { label: '导入连接', sel: '.connection-toolbar .import-btn' },
      { label: '新建连接', sel: '.connection-toolbar .new-btn' },
    ]
    for (const { label, sel } of controls) {
      await expect(page.locator(sel), `${label} 应显示在单层顶栏内`).toBeVisible()
    }

    const rects = await rectsOf(page, [TOOLBAR, SEARCH, DIALOG_HEADER, ...controls.map(c => c.sel)])
    const toolbarRect = rects[TOOLBAR]
    const searchRect = rects[SEARCH]
    const headerRect = rects[DIALOG_HEADER]
    expect(toolbarRect, '连接中心顶栏应有可见矩形').not.toBeNull()
    expect(searchRect, '连接搜索框应有可见矩形').not.toBeNull()
    expect(headerRect, '弹窗标题栏应有可见矩形').not.toBeNull()
    if (!toolbarRect || !searchRect || !headerRect) return

    expect(toolbarRect.height, `顶栏高度 ${toolbarRect.height.toFixed(1)}px 不符合 44px 规格`).toBeGreaterThanOrEqual(43.5)
    expect(toolbarRect.height, `顶栏高度 ${toolbarRect.height.toFixed(1)}px 过高`).toBeLessThanOrEqual(45)
    expect(searchRect.width, `搜索框宽度 ${searchRect.width.toFixed(1)}px 超过 360px 上限`).toBeLessThanOrEqual(360.5)
    expect(searchRect.width, `搜索框宽度 ${searchRect.width.toFixed(1)}px 小于 200px 下限`).toBeGreaterThanOrEqual(199.5)
    expect(headerRect.height, `弹窗标题栏高度 ${headerRect.height.toFixed(1)}px 过高`).toBeLessThanOrEqual(45)

    // 单层栏的核心契约：所有控件共用同一条中线。同帧测量下容差取 0.5px 即可。
    for (const { label, sel } of controls) {
      const rect = rects[sel]
      expect(rect, `${label} 应有可见矩形`).not.toBeNull()
      if (!rect) continue
      const offset = rect.center - toolbarRect.center
      expect(
        Math.abs(offset),
        `${label} 未垂直居中：中心偏移顶栏中线 ${offset.toFixed(2)}px（高 ${rect.height.toFixed(1)}px）`
      ).toBeLessThanOrEqual(0.5)
    }
  })

  test('外层卡片不产生水平滚动，宽表格仍可独立横向滚动', async ({ page }) => {
    await page.goto('/')
    const connectionCenterButton = page.locator('.menu-btn').filter({ hasText: /连接中心|Connections/ }).first()
    await expect(connectionCenterButton).toBeVisible({ timeout: 10000 })
    await connectionCenterButton.click()

    const dialog = page.locator('.connections-dialog')
    const workspace = dialog.locator('.workspace-grid')
    const listCard = dialog.locator('.list-card')
    const tableScrollWrap = dialog.locator('.el-table__body-wrapper .el-scrollbar__wrap').first()
    await expect(listCard).toBeVisible({ timeout: 10000 })
    await expect(tableScrollWrap).toBeVisible({ timeout: 10000 })

    const listMetrics = await listCard.evaluate((element) => {
      const node = element as HTMLElement
      return {
        clientWidth: node.clientWidth,
        scrollWidth: node.scrollWidth,
        overflowX: getComputedStyle(node).overflowX,
      }
    })
    expect(listMetrics.overflowX, '连接中心外层卡片必须隐藏自身水平滚动条').toBe('hidden')
    expect(
      listMetrics.scrollWidth,
      `外层卡片仍被内容撑宽：scrollWidth=${listMetrics.scrollWidth}, clientWidth=${listMetrics.clientWidth}`
    ).toBeLessThanOrEqual(listMetrics.clientWidth + 1)

    const workspaceMetrics = await workspace.evaluate((element) => {
      const node = element as HTMLElement
      return { clientWidth: node.clientWidth, scrollWidth: node.scrollWidth }
    })
    expect(
      workspaceMetrics.scrollWidth,
      `工作区不应接管水平滚动：scrollWidth=${workspaceMetrics.scrollWidth}, clientWidth=${workspaceMetrics.clientWidth}`
    ).toBeLessThanOrEqual(workspaceMetrics.clientWidth + 1)

    const tableMetrics = await tableScrollWrap.evaluate((element) => {
      const node = element as HTMLElement
      const maxScrollLeft = node.scrollWidth - node.clientWidth
      node.scrollLeft = Math.min(120, maxScrollLeft)
      return {
        clientWidth: node.clientWidth,
        scrollWidth: node.scrollWidth,
        maxScrollLeft,
        scrollLeft: node.scrollLeft,
      }
    })
    expect(
      tableMetrics.maxScrollLeft,
      `表格列宽应超过视口：scrollWidth=${tableMetrics.scrollWidth}, clientWidth=${tableMetrics.clientWidth}`
    ).toBeGreaterThan(0)
    expect(tableMetrics.scrollLeft, '表格内部横向滚动应可用').toBeGreaterThan(0)
  })

  test('新建连接弹窗标题紧贴内容，顶部与底部不留大段空白', async ({ page }) => {
    await openConnectionCenter(page)
    // 页面侧栏也有同名圆形按钮，用连接中心单层顶栏消除 strict-mode 歧义。
    await page.locator('[data-testid="connection-toolbar"] .new-btn').click()

    const dialog = page.locator('.el-dialog.conn-dialog').first()
    const header = dialog.locator('.el-dialog__header').first()
    const title = header.locator('.dlg-hd-title').first()
    const body = dialog.locator('.el-dialog__body').first()
    await expect(dialog).toBeVisible({ timeout: 10000 })
    await expect(title).toHaveText('新建连接')

    const rects = await rectsOf(page, [
      '.el-dialog.conn-dialog .el-dialog__header',
      '.el-dialog.conn-dialog .dlg-hd-title',
      '.el-dialog.conn-dialog .el-dialog__body',
    ])
    const headerBox = rects['.el-dialog.conn-dialog .el-dialog__header']
    const titleBox = rects['.el-dialog.conn-dialog .dlg-hd-title']
    const bodyBox = rects['.el-dialog.conn-dialog .el-dialog__body']
    expect(headerBox, '弹窗 header 应有可见矩形').not.toBeNull()
    expect(titleBox, '弹窗标题应有可见矩形').not.toBeNull()
    expect(bodyBox, '弹窗 body 应有可见矩形').not.toBeNull()
    if (!headerBox || !titleBox || !bodyBox) return

    const topWhitespace = titleBox.top - headerBox.top
    const headerToBodyGap = bodyBox.top - (headerBox.top + headerBox.height)

    // header CSS 为 12px 16px；允许 1px 亚像素/边框误差。旧版出现“大段空白”时
    // 顶部距离或整个 header 高度会直接越过这里的上限。
    expect(topWhitespace, `标题上方空白 ${topWhitespace.toFixed(1)}px 过大`).toBeLessThanOrEqual(13.5)
    expect(headerBox.height, `标题区域高度 ${headerBox.height.toFixed(1)}px 过大`).toBeLessThanOrEqual(64)
    expect(headerToBodyGap, `标题与正文之间仍有 ${headerToBodyGap.toFixed(1)}px 额外空白`).toBeLessThanOrEqual(1.5)
    expect(headerToBodyGap, '正文不应覆盖标题区域').toBeGreaterThanOrEqual(-1.5)
  })
})

test.describe('连接中心 - 操作列布局', () => {
  test('5 个操作按钮都完整落在单元格裁剪区内（防 icon 被裁一半）', async ({ page, request }) => {
    const { dsId, name } = await createTestConnection(request, 'Clip')
    try {
      await openConnectionCenter(page)
      const row = findConnectionRow(page, name)
      await expect(row).toBeVisible({ timeout: 10000 })

      // 操作列所在的 .cell 就是裁剪容器（overflow: hidden）
      const opCell = row.locator('td:has([data-testid="row-delete"]) .cell').first()
      await expect(opCell).toBeVisible({ timeout: 10000 })
      const cellBox = await boxOf(opCell)
      expect(cellBox, '操作列单元格应可见').not.toBeNull()

      for (const btn of OP_BUTTONS) {
        const el = row.locator(`[data-testid="${btn.testid}"]`).first()
        await expect(el, `${btn.label} 按钮应存在`).toBeVisible({ timeout: 5000 })

        const box = await boxOf(el)
        expect(box, `${btn.label} 按钮应有可见矩形`).not.toBeNull()
        if (!box || !cellBox) continue

        // 关键断言：按钮右边缘不得超出单元格右边缘，否则会被 overflow:hidden 裁掉。
        // 留 0.5px 容差吸收亚像素误差。
        expect(
          box.x + box.width,
          `${btn.label} 按钮右边缘 ${(box.x + box.width).toFixed(1)} 超出了单元格右边缘 ` +
            `${(cellBox.x + cellBox.width).toFixed(1)}，会被 .cell 的 overflow:hidden 裁剪`
        ).toBeLessThanOrEqual(cellBox.x + cellBox.width + 0.5)

        expect(
          box.x,
          `${btn.label} 按钮左边缘不应超出单元格左边缘`
        ).toBeGreaterThanOrEqual(cellBox.x - 0.5)

        // 按钮本身不能被压扁：.compact-icon-btn 规定 28×28
        expect(box.width, `${btn.label} 按钮宽度应接近 28px`).toBeGreaterThanOrEqual(20)
        expect(box.height, `${btn.label} 按钮高度应接近 28px`).toBeGreaterThanOrEqual(20)
      }
    } finally {
      try { await apiDeleteDataSource(request, dsId) } catch { /* ignore */ }
    }
  })

  test('每个操作按钮的中心点都能命中自身（防被遮挡/裁剪导致点不到）', async ({ page, request }) => {
    const { dsId, name } = await createTestConnection(request, 'HitTest')
    try {
      await openConnectionCenter(page)
      const row = findConnectionRow(page, name)
      await expect(row).toBeVisible({ timeout: 10000 })

      for (const btn of OP_BUTTONS) {
        const el = row.locator(`[data-testid="${btn.testid}"]`).first()
        await expect(el, `${btn.label} 应可见`).toBeVisible({ timeout: 5000 })
        // 必须先滚进视口：elementFromPoint 用的是视口坐标系，
        // 元素在首屏之下时坐标会落到视口外，命中测试拿不到任何元素。
        await el.scrollIntoViewIfNeeded()

        // 命中测试整体放进浏览器里做，用 getBoundingClientRect（视口坐标），
        // 不要用 Playwright 的 boundingBox（页面坐标，含滚动偏移）——两者混用会算错点位。
        const hit = await el.evaluate((node, testid) => {
          const rect = node.getBoundingClientRect()
          const x = rect.left + rect.width / 2
          const y = rect.top + rect.height / 2
          const inViewport =
            y >= 0 && y <= window.innerHeight && x >= 0 && x <= window.innerWidth
          if (!inViewport) {
            return { ok: false, tag: 'n/a', cls: '', x, y, reason: '滚动后中心点仍在视口外' }
          }
          const target = document.elementFromPoint(x, y)
          if (!target) {
            return { ok: false, tag: 'null', cls: '', x, y, reason: 'elementFromPoint 返回 null' }
          }
          const owner = target.closest(`[data-testid="${testid}"]`)
          return {
            ok: !!owner,
            tag: target.tagName.toLowerCase(),
            cls: target.className?.toString?.().slice(0, 80) ?? '',
            x,
            y,
            reason: owner ? 'ok' : '中心点命中了其它元素（被遮挡或被裁剪）',
          }
        }, btn.testid)

        expect(
          hit.ok,
          `${btn.label} 按钮中心点 (${hit.x.toFixed(0)}, ${hit.y.toFixed(0)}) 命中的是 ` +
            `<${hit.tag} class="${hit.cls}">，${hit.reason}`
        ).toBe(true)
      }
    } finally {
      try { await apiDeleteDataSource(request, dsId) } catch { /* ignore */ }
    }
  })
})

test.describe('连接中心 - 批量操作按钮', () => {
  test('三个批量按钮与刷新按钮在主工具栏同一行，且不再显示取消选择', async ({ page, request }) => {
    const { dsId, name } = await createTestConnection(request, 'BatchIdle')
    try {
      await openConnectionCenter(page)
      await expect(findConnectionRow(page, name)).toBeVisible({ timeout: 10000 })

      const toolbar = page.locator('.toolbar-right').first()
      const actions = toolbar.locator('[data-testid="connection-batch-actions"]')
      const refresh = toolbar.locator('[data-testid="refresh-connections"]')
      await expect(actions).toBeVisible({ timeout: 10000 })
      await expect(refresh).toBeVisible()
      await expect(page.locator('[data-testid="batch-clear"]')).toHaveCount(0)
      await expect(page.locator('[data-testid="connection-batch-toolbar"]')).toHaveCount(0)

      const batchIds = ['batch-test', 'batch-move', 'batch-delete']
      for (const id of batchIds) {
        const btn = toolbar.locator(`[data-testid="${id}"]`)
        await expect(btn, `${id} 应显示在主工具栏`).toBeVisible()
        await expect(btn, `${id} 在未勾选时应禁用`).toBeDisabled()
      }

      const REFRESH = '.toolbar-right [data-testid="refresh-connections"]'
      const rects = await rectsOf(page, [REFRESH, ...batchIds.map(id => `.toolbar-right [data-testid="${id}"]`)])
      const refreshRect = rects[REFRESH]
      expect(refreshRect, '刷新按钮应有可见矩形').not.toBeNull()
      if (!refreshRect) return
      for (const id of batchIds) {
        const rect = rects[`.toolbar-right [data-testid="${id}"]`]
        expect(rect, `${id} 应有可见矩形`).not.toBeNull()
        if (!rect) continue
        expect(
          Math.abs(rect.center - refreshRect.center),
          `${id} 与刷新按钮不在同一行：中心差 ${(rect.center - refreshRect.center).toFixed(2)}px` +
            `（${id} 高 ${rect.height.toFixed(1)}px，刷新高 ${refreshRect.height.toFixed(1)}px）`
        ).toBeLessThanOrEqual(0.5)
      }
    } finally {
      try { await apiDeleteDataSource(request, dsId) } catch { /* ignore */ }
    }
  })

  test('按钮采用统一轻量层级，勾选行后批量操作自动启用', async ({ page, request }) => {
    const { dsId, name } = await createTestConnection(request, 'BatchActive')
    try {
      await openConnectionCenter(page)
      const row = findConnectionRow(page, name)
      await expect(row).toBeVisible({ timeout: 10000 })

      await row.locator('.el-checkbox').first().click()

      const toolbar = page.locator('[data-testid="connection-toolbar"]')
      for (const id of ['batch-test', 'batch-move', 'batch-delete']) {
        const button = toolbar.locator(`[data-testid="${id}"]`)
        await expect(button, `${id} 勾选后应启用`).toBeEnabled()
        await expect(button).toHaveCSS('height', '30px')
        await expect(button).toHaveCSS('border-radius', '8px')
      }

      const deleteButton = toolbar.locator('[data-testid="batch-delete"]')
      const newButton = toolbar.locator('.new-btn')
      const deleteBackground = await deleteButton.evaluate(node => getComputedStyle(node).backgroundImage)
      const newBackground = await newButton.evaluate(node => getComputedStyle(node).backgroundImage)
      expect(deleteBackground, '批量删除不应使用高饱和渐变色块').toBe('none')
      expect(newBackground, '新建连接主按钮应使用纯色而非廉价渐变').toBe('none')
      await expect(newButton).toHaveCSS('height', '30px')
    } finally {
      try { await apiDeleteDataSource(request, dsId) } catch { /* ignore */ }
    }
  })
})
