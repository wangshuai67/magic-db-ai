import { describe, it, expect } from 'vitest'
import { buildReportExport, generateExportFilename } from '../utils/reportExport'
import type { MigrationAssessmentReport } from '../api/migration'

function baseReport(overrides: Partial<MigrationAssessmentReport> = {}): MigrationAssessmentReport {
  return {
    overallRisk: 'MEDIUM',
    estimatedEffort: '3-5 人日',
    totalObjects: 12,
    typeIssues: [
      {
        sourceType: 'datetime',
        targetType: 'timestamp',
        risk: 'MEDIUM',
        warning: '精度可能丢失',
        affectedCount: 4,
        affectedTableCount: 2,
        affectedColumns: ['orders.created_at', 'users.updated_at'],
        truncated: false
      }
    ],
    objectIssues: [
      {
        objectType: 'PROCEDURE',
        objectName: 'sp_calc_total',
        risk: 'HIGH',
        reason: 'MySQL 存储过程语法差异',
        recommendation: '人工改写',
        category: 'OBJECT'
      }
    ],
    recommendations: [
      {
        priority: 'P0',
        title: '高风险对象改写',
        detail: '1 个对象无法自动迁移',
        relatedItems: ['PROCEDURE: sp_calc_total'],
        targetSection: 'objects'
      }
    ],
    meta: {
      sourceName: '生产库',
      sourceDbType: 'MYSQL',
      sourceDatabase: 'shop',
      sourceVersion: '8.0.32',
      targetDbType: 'DM',
      targetVersion: '8',
      assessedAt: '2026-08-04T10:00:00',
      tableCount: 10,
      columnCount: 85
    },
    partial: false,
    scanWarnings: [],
    ...overrides
  }
}

describe('buildReportExport - JSON', () => {
  it('输出与报告对象等价的可解析 JSON', () => {
    const report = baseReport()
    const out = buildReportExport(report, { format: 'json', filename: 'x.json' })
    expect(JSON.parse(out)).toEqual(report)
  })
})

describe('buildReportExport - Markdown', () => {
  it('包含评估元信息表头', () => {
    const out = buildReportExport(baseReport(), { format: 'markdown', filename: 'x.md' })
    expect(out).toContain('# 生产库 (MYSQL) → DM 迁移评估报告')
    expect(out).toContain('- **源数据库**: 生产库 (MYSQL 8.0.32)')
    expect(out).toContain('- **源库/模式**: shop')
    expect(out).toContain('- **目标数据库**: DM 8')
    expect(out).toContain('- **扫描统计**: 10 张表，85 列')
  })

  it('三个章节都带条目数量，且渲染表格行', () => {
    const out = buildReportExport(baseReport(), { format: 'markdown', filename: 'x.md' })
    expect(out).toContain('## 类型兼容性 (1)')
    expect(out).toContain(
      '| datetime | timestamp | MEDIUM | 精度可能丢失 | 4 | 2 | orders.created_at, users.updated_at |'
    )
    expect(out).toContain('## 对象兼容性 (1)')
    expect(out).toContain('| 库内对象 | PROCEDURE | sp_calc_total | HIGH | MySQL 存储过程语法差异 | 人工改写 |')
    expect(out).toContain('## 建议措施 (1)')
    expect(out).toContain('### 1. [P0] 高风险对象改写')
    expect(out).toContain('**相关项**: PROCEDURE: sp_calc_total')
  })

  it('受影响列被截断时写明总列数，避免把示例当成全部', () => {
    const out = buildReportExport(
      baseReport({
        typeIssues: [
          {
            sourceType: 'enum',
            targetType: 'varchar',
            risk: 'MEDIUM',
            warning: 'ENUM 需转字符串',
            affectedCount: 47,
            affectedTableCount: 12,
            affectedColumns: ['a.x', 'b.y'],
            truncated: true
          }
        ]
      }),
      { format: 'markdown', filename: 'x.md' }
    )
    expect(out).toContain('a.x, b.y … (共 47 列)')
  })

  it('未采集到列名时用占位符而不是空单元格', () => {
    const out = buildReportExport(
      baseReport({
        typeIssues: [
          {
            sourceType: 'json',
            targetType: 'text',
            risk: 'LOW',
            warning: 'JSON 降级为文本',
            affectedCount: 3
          }
        ]
      }),
      { format: 'markdown', filename: 'x.md' }
    )
    expect(out).toContain('| json | text | LOW | JSON 降级为文本 | 3 | — | — |')
  })

  it('版本能力差异在导出里与库内对象分类区分', () => {
    const out = buildReportExport(
      baseReport({
        objectIssues: [
          {
            objectType: 'FEATURE',
            objectName: 'JSON 类型',
            risk: 'HIGH',
            reason: 'DM7 不支持 JSON',
            recommendation: '升级到 DM8',
            category: 'VERSION_FEATURE'
          }
        ]
      }),
      { format: 'markdown', filename: 'x.md' }
    )
    expect(out).toContain('| 版本能力 | FEATURE | JSON 类型 | HIGH | DM7 不支持 JSON | 升级到 DM8 |')
  })

  it('自由文本里的管道符和换行被转义，不会把表格截断', () => {
    const out = buildReportExport(
      baseReport({
        objectIssues: [
          {
            objectType: 'TRIGGER',
            objectName: 'trg_audit',
            risk: 'HIGH',
            reason: '使用了 a | b 语法\n第二行',
            recommendation: '改写',
            category: 'OBJECT'
          }
        ]
      }),
      { format: 'markdown', filename: 'x.md' }
    )
    const row = out.split('\n').find((l) => l.includes('trg_audit'))!
    // 转义后该行仍是 6 列（首尾各一个边界管道 => 7 段）
    expect(row).toContain('a \\| b 语法 第二行')
    expect(row.split(/(?<!\\)\|/).length).toBe(8)
  })

  it('空章节给出明确结论而不是留白', () => {
    const out = buildReportExport(
      baseReport({ typeIssues: [], objectIssues: [], recommendations: [] }),
      { format: 'markdown', filename: 'x.md' }
    )
    expect(out).toContain('## 类型兼容性 (0)')
    expect(out).toContain('未发现类型兼容性问题。')
    expect(out).toContain('未发现对象兼容性问题。')
    expect(out).toContain('暂无建议措施。')
  })

  it('partial 报告输出扫描不完整警告，空列表不等于没问题', () => {
    const out = buildReportExport(
      baseReport({
        typeIssues: [],
        partial: true,
        scanWarnings: ['列类型扫描失败，该部分结果不完整: timeout']
      }),
      { format: 'markdown', filename: 'x.md' }
    )
    expect(out).toContain('> ⚠️ **扫描不完整警告**')
    expect(out).toContain('> - 列类型扫描失败，该部分结果不完整: timeout')
  })

  it('没有 meta 时回退到通用标题且不抛错', () => {
    const out = buildReportExport(baseReport({ meta: undefined }), { format: 'markdown', filename: 'x.md' })
    expect(out).toContain('# 数据库迁移评估报告')
    expect(out).not.toContain('## 评估信息')
  })
})

describe('buildReportExport - HTML', () => {
  it('转义用户数据，防止对象名破坏文档结构', () => {
    const out = buildReportExport(
      baseReport({
        objectIssues: [
          {
            objectType: 'TRIGGER',
            objectName: '<script>alert(1)</script>',
            risk: 'HIGH',
            reason: 'a & b',
            recommendation: '"引号" \'单引号\'',
            category: 'OBJECT'
          }
        ]
      }),
      { format: 'html', filename: 'x.html' }
    )
    expect(out).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(out).not.toContain('<script>alert(1)</script>')
    expect(out).toContain('a &amp; b')
    expect(out).toContain('&quot;引号&quot;')
    expect(out).toContain('&#39;单引号&#39;')
  })

  it('CRITICAL 风险落到 danger 徽标而不是被当成未知值', () => {
    const out = buildReportExport(
      baseReport({
        typeIssues: [
          {
            sourceType: 'json',
            targetType: 'text',
            risk: 'CRITICAL',
            warning: '结构化查询能力丢失',
            affectedCount: 2
          }
        ]
      }),
      { format: 'html', filename: 'x.html' }
    )
    expect(out).toContain('badge-danger">CRITICAL')
  })

  it('P0/P1/P2 使用各自的优先级样式', () => {
    const out = buildReportExport(
      baseReport({
        recommendations: [
          { priority: 'P0', title: 'a', detail: 'd' },
          { priority: 'P1', title: 'b', detail: 'd' },
          { priority: 'P2', title: 'c', detail: 'd' }
        ]
      }),
      { format: 'html', filename: 'x.html' }
    )
    expect(out).toContain('rec-priority-p0')
    expect(out).toContain('rec-priority-p1')
    expect(out).toContain('rec-priority-p2')
  })

  it('HTML 表格带上受影响列与分类，导出件本身可定位问题', () => {
    const out = buildReportExport(baseReport(), { format: 'html', filename: 'x.html' })
    expect(out).toContain('<th>受影响列</th>')
    expect(out).toContain('<th>影响表数</th>')
    expect(out).toContain('orders.created_at, users.updated_at')
    expect(out).toContain('<th>分类</th>')
    expect(out).toContain('<td>库内对象</td>')
  })

  it('是自包含文档，不依赖外部资源', () => {
    const out = buildReportExport(baseReport(), { format: 'html', filename: 'x.html' })
    expect(out.startsWith('<!DOCTYPE html>')).toBe(true)
    expect(out).toContain('<meta charset="UTF-8">')
    expect(out.trimEnd().endsWith('</html>')).toBe(true)
    expect(out).not.toMatch(/<link[^>]+href=/)
    expect(out).not.toMatch(/<script[^>]+src=/)
  })

  it('无论当前选中哪个 tab，三个章节都完整导出', () => {
    const out = buildReportExport(baseReport(), { format: 'html', filename: 'x.html' })
    expect(out).toContain('类型兼容性 (1)')
    expect(out).toContain('对象兼容性 (1)')
    expect(out).toContain('建议措施 (1)')
  })
})

describe('generateExportFilename', () => {
  it('按源库和目标库类型命名，扩展名随格式变化', () => {
    const report = baseReport()
    expect(generateExportFilename(report, 'html')).toBe('生产库_to_DM_迁移评估.html')
    expect(generateExportFilename(report, 'markdown')).toBe('生产库_to_DM_迁移评估.md')
    expect(generateExportFilename(report, 'json')).toBe('生产库_to_DM_迁移评估.json')
  })

  it('清洗文件名中的非法字符，避免保存失败', () => {
    const report = baseReport({
      meta: { ...baseReport().meta!, sourceName: 'prod/db:main*?"<>|' }
    })
    const name = generateExportFilename(report, 'html')
    expect(name).not.toMatch(/[\\/:*?"<>|]/)
    expect(name).toBe('prod_db_main_______to_DM_迁移评估.html')
  })

  it('没有 meta 时回退到通用文件名', () => {
    expect(generateExportFilename(baseReport({ meta: undefined }), 'md' as any)).toBe('迁移评估报告.json')
    expect(generateExportFilename(baseReport({ meta: undefined }), 'html')).toBe('迁移评估报告.html')
  })
})
