import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import AiContextPanel from '../components/workbench/AiContextPanel.vue'

const SFC_SOURCE = readFileSync(
  resolve(__dirname, '../components/workbench/AiContextPanel.vue'),
  'utf-8'
)

/**
 * 从 SFC 源码里取出某个选择器的规则体。
 * 用于断言 scoped <style> 中的数值——JSDOM 不会计算这些样式。
 * 精确匹配选择器：`.context-sql` 不会误命中 `.context-sql.expanded`。
 */
function extractRule(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`(^|[,}])\\s*${escaped}\\s*(,[^{]*)?\\{([^}]*)\\}`, 'm')
  const match = SFC_SOURCE.match(re)
  if (!match) {
    throw new Error(`CSS rule for "${selector}" not found in AiContextPanel.vue`)
  }
  return match[3]
}

describe('AiContextPanel - Truncation Fix Verification', () => {
  const mockConnection = {
    id: 1,
    name: 'MySQL-Production-Master-Region-East-Backup-Instance-001',
    dbType: 'MySQL'
  }

  const mockDatabase = 'production_database_v2_analytics_2026_quarter_1'

  const shortSql = 'SELECT * FROM users WHERE id = 1'

  const mediumSql = `SELECT
  u.id, u.name, u.email, u.created_at,
  o.order_id, o.total_amount, o.order_date
FROM users u
LEFT JOIN orders o ON u.id = o.user_id
WHERE u.status = 'active'
  AND o.order_date >= '2026-01-01'
ORDER BY o.order_date DESC`

  const longSql = `SELECT
  u.id, u.name, u.email, u.phone, u.address, u.city, u.country, u.postal_code, u.created_at, u.updated_at,
  o.order_id, o.total_amount, o.tax_amount, o.shipping_amount, o.discount_amount, o.order_date, o.status, o.payment_status,
  oi.item_id, oi.product_name, oi.quantity, oi.unit_price, oi.subtotal,
  p.payment_id, p.payment_method, p.payment_date, p.payment_status, p.transaction_id
FROM users u
LEFT JOIN orders o ON u.id = o.user_id
LEFT JOIN order_items oi ON o.order_id = oi.order_id
LEFT JOIN payments p ON o.order_id = p.order_id
WHERE u.status = 'active'
  AND u.created_at >= DATE_SUB(NOW(), INTERVAL 90 DAY)
  AND o.order_date >= '2026-01-01'
  AND o.status IN ('pending', 'processing', 'completed')
  AND p.payment_status = 'success'
GROUP BY u.id, o.order_id, oi.item_id, p.payment_id
HAVING SUM(o.total_amount) > 1000
ORDER BY o.order_date DESC, u.created_at DESC
LIMIT 100 OFFSET 0`

  const mockResultSummary = {
    rows: 1234,
    cols: 15,
    columns: []
  }

  describe('C-1: Connection Info No Truncation', () => {
    it('should display full long connection name with wrapping', () => {
      const wrapper = mount(AiContextPanel, {
        props: {
          collapsed: false,
          connection: mockConnection,
          database: mockDatabase
        }
      })

      const compactItem = wrapper.find('.context-item.context-compact')
      expect(compactItem.exists()).toBe(true)

      const text = compactItem.text()
      expect(text).toContain('MySQL-Production-Master-Region-East-Backup-Instance-001')
      expect(text).toContain('MySQL')
      expect(text).toContain('production_database_v2_analytics_2026_quarter_1')

      // 不应该有省略号
      expect(text).not.toContain('...')
    })
  })

  describe('C-2: SQL 500 Character Threshold', () => {
    it('should display short SQL completely', () => {
      const wrapper = mount(AiContextPanel, {
        props: {
          collapsed: false,
          connection: mockConnection,
          currentSql: shortSql
        }
      })

      const sqlPre = wrapper.find('.context-sql')
      expect(sqlPre.text()).toBe(shortSql)
      expect(sqlPre.text()).not.toContain('...')
    })

    it('should display medium SQL (< 500 chars) completely', () => {
      const wrapper = mount(AiContextPanel, {
        props: {
          collapsed: false,
          connection: mockConnection,
          currentSql: mediumSql
        }
      })

      const sqlPre = wrapper.find('.context-sql')
      expect(sqlPre.text()).toBe(mediumSql)
      expect(sqlPre.text()).not.toContain('...')
    })

    it('should truncate long SQL (> 500 chars) at 500 chars or 5 lines', () => {
      const wrapper = mount(AiContextPanel, {
        props: {
          collapsed: false,
          connection: mockConnection,
          currentSql: longSql
        }
      })

      const sqlPre = wrapper.find('.context-sql')
      const displayedText = sqlPre.text()

      // 应该被截断
      expect(displayedText).toContain('...')
      expect(displayedText.length).toBeLessThan(longSql.length)

      // 验证阈值提升：原来 150 字符截断，现在按 500 字符 / 前 5 行截断。
      // 本用例走「前 5 行」分支（5 行前缀 395 字符 + '\n...' = 398），
      // 远超旧的 150 字符上限即证明阈值已提升。
      expect(displayedText.length).toBeGreaterThan(300)
      expect(displayedText.length).toBeLessThanOrEqual(550)

      // 截断点必须落在第 5 行之后：第 6 行的 FROM users u 不应出现
      expect(displayedText.split('\n').filter((l) => l !== '...')).toHaveLength(5)
    })

    it('should expand to show full long SQL when expanded', async () => {
      const wrapper = mount(AiContextPanel, {
        props: {
          collapsed: false,
          connection: mockConnection,
          currentSql: longSql
        }
      })

      const expandBtn = wrapper.find('.sql-expand-btn')
      expect(expandBtn.exists()).toBe(true)

      await expandBtn.trigger('click')

      const sqlPre = wrapper.find('.context-sql')
      expect(sqlPre.text()).toBe(longSql)
      expect(sqlPre.classes()).toContain('expanded')
    })
  })

  // JSDOM 不解析 Vue scoped SFC 的 <style>，getComputedStyle() 对这些属性一律返回 ''。
  // 因此 C-3 / C-4 的样式修复改为「DOM 结构 + 源码 CSS 声明」双重断言：
  // 结构断言保证类名真的渲染到了元素上，源码断言保证该类名下的数值已被修复。
  // 真实渲染高度（120px/400px 是否生效、2 行是否真的显示 2 行）需在 Playwright E2E 中验证。
  describe('C-3: SQL Height Increase', () => {
    it('should render .context-sql without expanded class by default', () => {
      const wrapper = mount(AiContextPanel, {
        props: {
          collapsed: false,
          connection: mockConnection,
          currentSql: longSql
        }
      })

      const sqlPre = wrapper.find('.context-sql')
      expect(sqlPre.exists()).toBe(true)
      expect(sqlPre.classes()).not.toContain('expanded')
    })

    it('should add expanded class after clicking expand button', async () => {
      const wrapper = mount(AiContextPanel, {
        props: {
          collapsed: false,
          connection: mockConnection,
          currentSql: longSql
        }
      })

      await wrapper.find('.sql-expand-btn').trigger('click')
      expect(wrapper.find('.context-sql').classes()).toContain('expanded')
    })

    it('should declare 120px / 400px max-height in component source (not 58px / 160px)', () => {
      const collapsedRule = extractRule('.context-sql')
      expect(collapsedRule).toMatch(/max-height:\s*120px/)
      expect(collapsedRule).not.toMatch(/max-height:\s*58px/)

      const expandedRule = extractRule('.context-sql.expanded')
      expect(expandedRule).toMatch(/max-height:\s*400px/)
      expect(expandedRule).not.toMatch(/max-height:\s*160px/)
    })
  })

  describe('C-4: Collapsed Summary 2-Line Display', () => {
    it('should render summary element when collapsed', () => {
      const wrapper = mount(AiContextPanel, {
        props: {
          collapsed: true,
          connection: mockConnection,
          database: mockDatabase,
          currentSql: mediumSql,
          resultSummary: mockResultSummary
        }
      })

      const summary = wrapper.find('.context-panel-summary')
      expect(summary.exists()).toBe(true)
      expect(summary.text().length).toBeGreaterThan(0)
    })

    it('should declare 2-line clamp in component source (not single-line ellipsis)', () => {
      const rule = extractRule('.context-panel-summary')

      expect(rule).toMatch(/-webkit-line-clamp:\s*2/)
      expect(rule).toMatch(/-webkit-box-orient:\s*vertical/)
      expect(rule).toMatch(/display:\s*-webkit-box/)
      // 旧实现的单行截断三件套必须已被移除
      expect(rule).not.toMatch(/white-space:\s*nowrap/)
      expect(rule).not.toMatch(/text-overflow:\s*ellipsis/)
    })
  })

  describe('C-1 source: connection line must not clip', () => {
    it('should declare wrapping instead of nowrap ellipsis', () => {
      const rule = extractRule('.context-item.context-compact')

      expect(rule).toMatch(/white-space:\s*normal/)
      expect(rule).toMatch(/word-break:\s*break-word/)
      expect(rule).not.toMatch(/white-space:\s*nowrap/)
      expect(rule).not.toMatch(/text-overflow:\s*ellipsis/)
    })
  })

  describe('Result Summary Display', () => {
    it('should display result summary with row and col count', () => {
      const wrapper = mount(AiContextPanel, {
        props: {
          collapsed: false,
          connection: mockConnection,
          resultSummary: mockResultSummary
        }
      })

      const text = wrapper.text()
      expect(text).toContain('结果摘要')
      expect(text).toContain('1234 行')
      expect(text).toContain('15 列')
    })
  })

  describe('Toggle Collapse/Expand', () => {
    it('should toggle on header click', async () => {
      const wrapper = mount(AiContextPanel, {
        props: {
          collapsed: false,
          connection: mockConnection,
          currentSql: mediumSql
        }
      })

      const toggleBtn = wrapper.find('.context-toggle')
      await toggleBtn.trigger('click')

      expect(wrapper.emitted('update:collapsed')).toBeTruthy()
    })
  })

  describe('Edge Cases', () => {
    it('should handle absent context gracefully', () => {
      // 这些 prop 都是可选的（`?`），未提供时为 undefined —— 传 null 不符合声明类型
      const wrapper = mount(AiContextPanel, {
        props: {
          collapsed: false,
          connection: undefined,
          database: undefined,
          currentSql: undefined,
          resultSummary: undefined
        }
      })

      expect(wrapper.text()).toContain('未连接')
    })

    it('should handle SQL with special characters', () => {
      const specialSql = `SELECT * FROM users WHERE name = 'O''Reilly' AND email LIKE '%@example.com'`

      const wrapper = mount(AiContextPanel, {
        props: {
          collapsed: false,
          connection: mockConnection,
          currentSql: specialSql
        }
      })

      const sqlPre = wrapper.find('.context-sql')
      expect(sqlPre.text()).toContain("O''Reilly")
      expect(sqlPre.text()).toContain('%@example.com')
    })
  })

  // C-5：父容器裁剪。C-3 放宽了 .context-sql 的 max-height，但父容器 .context-panel-body
  // 当时仍是 116px < 120px，先一步把内容裁掉，所以 C-3 的修复在真实渲染里基本无效。
  describe('C-5: parent container must not clip the SQL block', () => {
    function pxOf(rule: string, prop = 'max-height'): number {
      const m = rule.match(new RegExp(`${prop}:\\s*(\\d+)px`))
      if (!m) throw new Error(`"${prop}" not found in rule: ${rule}`)
      return Number(m[1])
    }

    it('collapsed body max-height must be >= .context-sql max-height', () => {
      const bodyPx = pxOf(extractRule('.context-panel-body'))
      const sqlPx = pxOf(extractRule('.context-sql'))

      expect(bodyPx).toBeGreaterThanOrEqual(sqlPx)
      // 回归哨兵：旧值组合 116 < 120 必须再也出现不了
      expect(bodyPx).toBeGreaterThan(116)
    })

    it('expanded body max-height must be >= .context-sql.expanded max-height', () => {
      const bodyPx = pxOf(extractRule('.context-panel-body.sql-expanded'))
      const sqlPx = pxOf(extractRule('.context-sql.expanded'))

      expect(bodyPx).toBeGreaterThanOrEqual(sqlPx)
    })

    it('should toggle sql-expanded on the body when 展开 is clicked', async () => {
      const longSql = Array.from({ length: 30 }, (_, i) => `SELECT col${i} FROM t${i}`).join('\n')

      const wrapper = mount(AiContextPanel, {
        props: { collapsed: false, connection: mockConnection, currentSql: longSql }
      })

      expect(wrapper.find('.context-panel-body').classes()).not.toContain('sql-expanded')

      await wrapper.find('.sql-expand-btn').trigger('click')

      // 父子必须同步展开，否则父容器仍按 200px 裁剪
      expect(wrapper.find('.context-panel-body').classes()).toContain('sql-expanded')
      expect(wrapper.find('.context-sql').classes()).toContain('expanded')
    })
  })
})
