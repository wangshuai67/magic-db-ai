/**
 * 迁移评估报告导出的完整用户旅程（hermetic）。
 *
 * 43 号用例证明的是"评估结果能显示在页面上"，本用例证明的是另一件事：
 * 页面上看到的三块内容（类型兼容性 / 对象兼容性 / 建议措施）真的能落进文件、
 * 交给 DBA 或写进迁移方案。这两者会分开失败 —— 导出按钮存在、点了不报错、
 * 文件却缺列名或把版本能力写成库内对象，用户拿到报告才发现。
 *
 * 三种格式各断一次落盘内容，而不是只断"触发了 download 事件"：
 * - Markdown：交付方案正文，表格结构与受影响列清单必须完整；
 * - HTML：独立可打开，样式内联、特殊字符转义；
 * - JSON：原始数据无损，供二次加工。
 *
 * 所有 /api 都在单一路由里显式响应，测试不触碰真实后端与真实数据库。
 */
import fs from 'node:fs/promises'
import {
  test,
  expect,
  type Download,
  type Locator,
  type Page,
} from '../fixtures/authenticated.fixture'
import { fulfill, openToolCard, openToolsPage } from '../helpers/tools-helpers'

const SOURCE = {
  id: 4401,
  name: 'E2E-4401-MySQL',
  dbType: 'MySQL',
  databaseName: 'legacy_billing',
}

/** 导出文件名由 meta.sourceName + meta.targetDbType 拼出，见 utils/reportExport.ts */
const EXPECTED_BASENAME = `${SOURCE.name}_to_DM_迁移评估`

function visibleToolHost(page: Page, title: string) {
  return page.locator('.tool-host-dialog:visible').filter({ hasText: title }).last()
}

async function chooseFormOption(
  page: Page,
  host: Locator,
  formLabel: string,
  selectIndex: number,
  optionText: string,
) {
  const formItem = host.locator('.el-form-item').filter({ hasText: formLabel }).first()
  const select = formItem.locator('.el-select').nth(selectIndex)
  await expect(select, `${formLabel} 第 ${selectIndex + 1} 个选择器必须可用`).toBeVisible()
  await expect(select).not.toHaveClass(/is-disabled/)
  await select.click()

  const option = page
    .locator('.el-select-dropdown__item:visible')
    .filter({ hasText: optionText })
    .last()
  await expect(option, `${formLabel} 必须提供选项 ${optionText}`).toBeVisible()
  await option.click()
  await expect(select).toContainText(optionText)
}

async function readDownload(download: Download) {
  const filePath = await download.path()
  expect(filePath, '下载必须真正落盘，否则导出只是个不报错的空动作').toBeTruthy()
  return fs.readFile(filePath!, 'utf8')
}

/** 从「导出报告」下拉里选一种格式，并把落盘文件读回来 */
async function exportAs(page: Page, host: Locator, itemText: string) {
  await host.locator('.report-actions .el-dropdown button').click()
  const item = page
    .locator('.el-dropdown-menu__item:visible')
    .filter({ hasText: itemText })
    .last()
  await expect(item, `导出下拉必须提供「${itemText}」`).toBeVisible()

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    item.click(),
  ])
  return { download, content: await readDownload(download) }
}

test('评估结果的三块内容都能按 HTML / Markdown / JSON 导出并落盘', async ({ page }) => {
  // 只拦本旅程用到的三个端点，其余（本地账号 bootstrap、解锁、主题等）照常走真实后端。
  //
  // 两个坑都踩过，写在这里免得后人重来：
  // 1. 不能用 '**/api/**' —— 它会把 Vite 的源码模块 /src/api/*.ts 一起拦下，
  //    浏览器拿到 application/json 后拒绝执行模块，页面白屏；
  // 2. 也不能给未匹配的 /api/* 兜底返回空数组 —— /api/users/bootstrap 被兜成 []
  //    时应用判定"账号未初始化"，停在首次使用向导，永远进不到插件市场。

  // 通知中心启动时会去外网取 release.json 检查新版本。测试环境访问不通，
  // 请求以 ERR_ABORTED 结束并被全局错误门禁记为"未认领的浏览器错误"，
  // 让本用例在与其它用例连跑时随机变红。盖上"刚检查过"的时间戳从源头免掉这次外网请求，
  // 比把这个错误加进白名单干净（同 45-network-proxy 用例的做法）。
  await page.addInitScript(() => {
    localStorage.setItem('magicdb.release.lastCheckAt', String(Date.now()))
  })

  await page.route(/\/api\/datasource\/list(?:\?|$)/, route => fulfill(route, [SOURCE]))
  await page.route(/\/api\/metadata\/databases(?:\?|$)/, route => fulfill(route, [SOURCE.databaseName]))
  await page.route(/\/api\/migration\/assess(?:\?|$)/, async route => {
    expect(route.request().method(), '评估必须走 POST').toBe('POST')
    await fulfill(route, {
      overallRisk: 'CRITICAL',
      estimatedEffort: '约 44 人天',
      totalObjects: 435,
      // 降级扫描必须一路传到文件里：一份因权限不足而残缺的报告
      // 不能在导出后看起来像"体检通过"
      partial: true,
      scanWarnings: ['E2E-4401-WARN：存储过程正文仅完成静态扫描'],
      meta: {
        sourceName: SOURCE.name,
        sourceDbType: 'MYSQL',
        sourceDatabase: SOURCE.databaseName,
        sourceVersion: '8.0.33',
        targetDbType: 'DM',
        targetVersion: '8.1',
        assessedAt: '2026-08-04 11:30:00',
        tableCount: 414,
        columnCount: 1391,
      },
      typeIssues: [
        {
          sourceType: 'varchar(2000)',
          targetType: 'VARCHAR2(2000)',
          risk: 'HIGH',
          warning: 'E2E-4401-TYPE：全中文时需 6000 字节，超过达梦 VARCHAR2 的 4000 字节上限',
          affectedCount: 513,
          affectedTableCount: 411,
          affectedColumns: ['orders_4401.remark', 'users_4401.address'],
          truncated: true,
        },
        {
          sourceType: 'text',
          targetType: 'CLOB',
          risk: 'MEDIUM',
          warning: 'E2E-4401-CLOB：CLOB 不能建普通索引，也不能用于 = / GROUP BY',
          affectedCount: 2,
          affectedTableCount: 2,
          affectedColumns: ['articles_4401.body'],
          truncated: false,
        },
      ],
      objectIssues: [
        {
          category: 'OBJECT',
          objectType: 'PROCEDURE',
          objectName: 'sp_settle_4401',
          risk: 'MEDIUM',
          reason: 'E2E-4401-OBJECT：存储过程语法差异',
          recommendation: '用兼容性改写工具转换后人工复核',
        },
        {
          category: 'VERSION_FEATURE',
          objectType: 'VERSION_FEATURE',
          objectName: '空字符串与 NULL 语义',
          risk: 'HIGH',
          reason: 'E2E-4401-VERSION：达梦沿用 Oracle 语义，空串等于 NULL',
          recommendation: '清洗空串数据并改写等值条件',
        },
      ],
      recommendations: [
        {
          priority: 'P0',
          title: 'E2E-4401-REC-P0：确认目标库版本能力',
          detail: '先与 DBA 核对达梦部署版本，再决定改造范围。',
          relatedItems: ['空字符串与 NULL 语义'],
          targetSection: 'objects',
        },
        {
          priority: 'P1',
          title: 'E2E-4401-REC-P1：核对类型映射',
          detail: '重点核对 VARCHAR 字节语义与 CLOB 索引限制。',
          relatedItems: ['varchar(2000)', 'text'],
          targetSection: 'types',
        },
      ],
    })
  })

  await openToolsPage(page)
  await openToolCard(page, '迁移兼容性评估')
  const host = visibleToolHost(page, '迁移兼容性评估')
  await expect(host, '迁移兼容性评估必须从真实插件市场打开').toBeVisible()

  await chooseFormOption(page, host, '源数据库', 0, SOURCE.name)
  await chooseFormOption(page, host, '源数据库', 1, SOURCE.databaseName)
  await chooseFormOption(page, host, '目标数据库', 0, '达梦 (DM)')
  await chooseFormOption(page, host, '目标数据库', 1, 'DM8 (兼容 Oracle 12c+)')
  await host.getByRole('button', { name: '开始评估', exact: true }).click()

  // 先确认页面上确实有内容，否则"导出成功"只是导出了一份空报告
  const report = host.locator('.assessment-report')
  await expect(report).toContainText('CRITICAL')
  await expect(report).toContainText('约 44 人天')
  await expect(report).toContainText('E2E-4401-WARN：存储过程正文仅完成静态扫描')
  await expect(report).toContainText('E2E-4401-TYPE')

  // ── Markdown：交付方案正文 ────────────────────────────────────────
  const md = await exportAs(page, host, '导出 Markdown')
  expect(md.download.suggestedFilename()).toBe(`${EXPECTED_BASENAME}.md`)

  expect(md.content).toContain(`# ${SOURCE.name} (MYSQL) → DM 迁移评估报告`)
  expect(md.content).toContain('**目标数据库**: DM 8.1')
  expect(md.content).toContain('**扫描统计**: 414 张表，1391 列')
  // 降级警告必须在正文之前，读者不该翻到末尾才发现报告不可信
  expect(md.content).toContain('⚠️ **扫描不完整警告**')
  expect(md.content).toContain('> - E2E-4401-WARN：存储过程正文仅完成静态扫描')
  expect(md.content.indexOf('扫描不完整警告'))
    .toBeLessThan(md.content.indexOf('## 类型兼容性'))

  // 三块内容各带计数，接收方不用自己数
  expect(md.content).toContain('## 类型兼容性 (2)')
  expect(md.content).toContain('## 对象兼容性 (2)')
  expect(md.content).toContain('## 建议措施 (2)')

  // 类型问题要下钻到 表.列；被截断时写明总列数，避免示例条数被当成全部
  expect(md.content).toContain('orders_4401.remark, users_4401.address … (共 513 列)')
  expect(md.content).toContain('E2E-4401-CLOB')
  // 对象与版本能力分开标注：接收方不会去库里找一个不存在的对象
  const mdVersionRow = md.content
    .split('\n')
    .find(line => line.startsWith('|') && line.includes('空字符串与 NULL 语义'))
  expect(mdVersionRow, '版本能力必须出现在对象兼容性表格里').toBeTruthy()
  expect(mdVersionRow).toContain('| 版本能力 |')
  const mdObjectRow = md.content.split('\n').find(line => line.includes('sp_settle_4401'))
  expect(mdObjectRow).toContain('| 库内对象 |')
  // 建议措施带优先级与相关项，才能直接排期
  expect(md.content).toContain('[P0] E2E-4401-REC-P0：确认目标库版本能力')
  expect(md.content).toContain('**相关项**: varchar(2000), text')

  // ── HTML：独立可打开的报告 ───────────────────────────────────────
  const html = await exportAs(page, host, '导出 HTML')
  expect(html.download.suggestedFilename()).toBe(`${EXPECTED_BASENAME}.html`)

  expect(html.content.startsWith('<!DOCTYPE html>')).toBe(true)
  expect(html.content.trimEnd().endsWith('</html>')).toBe(true)
  // 样式内联，落盘后脱离应用也能正常查看
  expect(html.content).toContain('<style>')
  expect(html.content).toContain(`<title>${SOURCE.name} (MYSQL) → DM 迁移评估报告</title>`)
  expect(html.content).toContain('class="warning-banner"')
  expect(html.content).toContain('<h2>类型兼容性 (2)</h2>')
  expect(html.content).toContain('<h2>对象兼容性 (2)</h2>')
  expect(html.content).toContain('<h2>建议措施 (2)</h2>')
  expect(html.content).toContain('orders_4401.remark, users_4401.address … (共 513 列)')
  expect(html.content).toContain('<td>版本能力</td>')
  expect(html.content).toContain('<td>库内对象</td>')
  expect(html.content).toContain('E2E-4401-REC-P1：核对类型映射')

  // ── JSON：原始数据无损 ──────────────────────────────────────────
  const json = await exportAs(page, host, '导出 JSON')
  expect(json.download.suggestedFilename()).toBe(`${EXPECTED_BASENAME}.json`)

  const parsed = JSON.parse(json.content)
  expect(parsed.overallRisk).toBe('CRITICAL')
  expect(parsed.partial).toBe(true)
  expect(parsed.meta.targetVersion).toBe('8.1')
  expect(parsed.typeIssues).toHaveLength(2)
  // 列级明细在 JSON 里必须逐个可读，否则二次加工拿不到下钻数据
  expect(parsed.typeIssues[0].affectedColumns)
    .toEqual(['orders_4401.remark', 'users_4401.address'])
  expect(parsed.typeIssues[0].truncated).toBe(true)
  expect(parsed.objectIssues.map((o: { category: string }) => o.category))
    .toEqual(['OBJECT', 'VERSION_FEATURE'])
  expect(parsed.recommendations.map((r: { priority: string }) => r.priority))
    .toEqual(['P0', 'P1'])
})
