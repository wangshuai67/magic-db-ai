import { describe, expect, it } from 'vitest'
import { buildDashboardHtmlReport } from '../utils/biDashboardExport'

describe('BI dashboard HTML report', () => {
  it('exports dashboard metadata, chart points, and failures as escaped self-contained HTML', () => {
    const html = buildDashboardHtmlReport(
      { name: 'Sales <Q3>', description: 'A & B' },
      [
        {
          widget: { i: 'w1', x: 0, y: 0, w: 6, h: 4, title: 'Region', sql: 'SELECT', dataSourceId: 1, databaseName: 'db', dbType: 'PostgreSQL', chartMode: 'bar' },
          data: { categoryLabel: 'region', metricLabel: 'amount', points: [{ label: '<East>', value: 1234, displayValue: '1,234', percent: 100 }] },
        },
        {
          widget: { i: 'w2', x: 0, y: 4, w: 6, h: 4, title: 'Broken', sql: 'SELECT', dataSourceId: 1, databaseName: 'db', chartMode: 'table' },
          error: 'permission <denied>',
        },
      ],
      '2026-09-10T12:00:00Z',
    )

    expect(html).toContain('<!doctype html>')
    expect(html).toContain('Sales &lt;Q3&gt;')
    expect(html).toContain('A &amp; B')
    expect(html).toContain('&lt;East&gt;')
    expect(html).toContain('1,234')
    expect(html).toContain('permission &lt;denied&gt;')
    expect(html).not.toContain('<East>')
  })
})
