/**
 * 迁移评估报告导出（utils/reportExport.ts）单元测试。
 *
 * 导出的报告是这个功能唯一会离开产品、被发给 DBA 或写进迁移方案的产物，
 * 所以这里锁的不是"函数被调用过"，而是三件会让接收方做错决定的事：
 *
 * 1. 三个标签页（类型兼容性 / 对象兼容性 / 建议措施）的内容必须真的落到文件里，
 *    页面上看得见、导出后消失，就等于没导出；
 * 2. 「版本能力」不能被写成库内对象 —— 接收方会去库里找一个不存在的对象改代码；
 * 3. 降级扫描（partial + scanWarnings）必须在文件里自证不完整，
 *    否则一份因为权限不足而空的报告会被当成"体检通过"。
 *
 * 另外覆盖 Markdown 管道符转义与文件名非法字符：这两处出错时文件能生成、
 * 但表格会断行或系统直接拒绝写盘，属于静默失败。
 */
import { describe, it, expect } from 'vitest'
import { buildReportExport, generateExportFilename } from '../utils/reportExport'
import type { MigrationAssessmentReport } from '../api/migration'

function fullReport(): MigrationAssessmentReport {
  return {
    overallRisk: 'CRITICAL',
    estimatedEffort: '约 44 人天',
    totalObjects: 435,
    meta: {
      sourceName: '生产 MySQL',
      sourceDbType: 'MYSQL',
      sourceDatabase: 'testdata',
      sourceVersion: '8.0.33',
      targetDbType: 'DM',
      targetVersion: '8.1',
      assessedAt: '2026-08-04 10:30:00',
      tableCount: 414,
      columnCount: 1391
    },
    typeIssues: [
      {
        sourceType: 'varchar(2000)',
        targetType: 'VARCHAR2(2000)',
        risk: 'HIGH',
        warning: 'varchar(2000) 全为中文时需 6000 字节，超过 达梦 VARCHAR2 的 4000 字节上限',
        affectedCount: 513,
        affectedTableCount: 411,
        affectedColumns: ['orders.remark', 'users.address'],
        truncated: true
      },
      {
        sourceType: 'text',
        targetType: 'CLOB',
        risk: 'MEDIUM',
        warning: 'CLOB 不能建普通索引，也不能用于 = / GROUP BY / DISTINCT',
        affectedCount: 2,
        affectedTableCount: 2,
        affectedColumns: ['articles.body', 'logs.payload'],
        truncated: false
      }
    ],
    objectIssues: [
      {
        category: 'OBJECT',
        objectType: 'PROCEDURE',
        objectName: 'sp_settle_daily',
        risk: 'MEDIUM',
        reason: '存储过程语法差异',
        recommendation: '用兼容性改写工具逐个转换后人工复核'
      },
      {
        category: 'VERSION_FEATURE',
        objectType: 'VERSION_FEATURE',
        objectName: '空字符串与 NULL 语义',
        risk: 'HIGH',
        reason: '达梦沿用 Oracle 语义，空串等于 NULL',
        recommendation: '清洗空串数据并改写 col = \'\' 条件'
      }
    ],
    recommendations: [
      {
        priority: 'P0',
        title: '确认目标库版本能力',
        detail: '先与 DBA 核对达梦部署版本，再决定是否需要改造 JSON 列。',
        relatedItems: ['空字符串与 NULL 语义'],
        targetSection: 'objects'
      },
      {
        priority: 'P1',
        title: '核对类型映射',
        detail: '重点核对 VARCHAR 字节语义与 CLOB 索引限制。',
        relatedItems: ['varchar(2000)', 'text'],
        targetSection: 'types'
      }
    ]
  }
}

describe('buildReportExport - Markdown', () => {
  it('三个标签页的内容都要写进文件，页面看得见而导出丢失等于没导出', () => {
    const md = buildReportExport(fullReport(), { format: 'markdown', filename: 'r.md' })

    expect(md).toContain('# 生产 MySQL (MYSQL) → DM 迁移评估报告')
    // 章节标题带计数，接收方不用自己数行
    expect(md).toContain('## 类型兼容性 (2)')
    expect(md).toContain('## 对象兼容性 (2)')
    expect(md).toContain('## 建议措施 (2)')

    // 类型问题：源类型/目标类型/风险/影响面四项缺一不可
    expect(md).toContain('varchar(2000)')
    expect(md).toContain('VARCHAR2(2000)')
    expect(md).toContain('HIGH')
    expect(md).toContain('513')

    // 对象问题与建议措施
    expect(md).toContain('sp_settle_daily')
    expect(md).toContain('[P0] 确认目标库版本能力')
    expect(md).toContain('**相关项**: varchar(2000), text')
  })

  it('评估信息要带上双方版本号，没有版本的迁移评估无法复核', () => {
    const md = buildReportExport(fullReport(), { format: 'markdown', filename: 'r.md' })

    expect(md).toContain('**源数据库**: 生产 MySQL (MYSQL 8.0.33)')
    expect(md).toContain('**目标数据库**: DM 8.1')
    expect(md).toContain('**扫描统计**: 414 张表，1391 列')
  })

  it('版本能力不能写成库内对象，否则接收方会去库里找一个不存在的对象', () => {
    const md = buildReportExport(fullReport(), { format: 'markdown', filename: 'r.md' })

    const versionRow = md.split('\n').find(line => line.includes('空字符串与 NULL 语义') && line.startsWith('|'))
    expect(versionRow, '版本能力差异必须出现在对象兼容性表格里').toBeTruthy()
    expect(versionRow).toContain('| 版本能力 |')

    const objectRow = md.split('\n').find(line => line.includes('sp_settle_daily'))
    expect(objectRow).toContain('| 库内对象 |')
  })

  it('受影响列被截断时要写出总列数，否则示例条数会被当成全部', () => {
    const md = buildReportExport(fullReport(), { format: 'markdown', filename: 'r.md' })

    expect(md).toContain('orders.remark, users.address … (共 513 列)')
    // 未截断的那条不加省略号
    expect(md).toContain('articles.body, logs.payload |')
    expect(md).not.toContain('articles.body, logs.payload … ')
  })

  it('自由文本里的管道符和换行必须转义，否则 Markdown 表格会断列', () => {
    const report = fullReport()
    report.objectIssues = [{
      category: 'OBJECT',
      objectType: 'VIEW',
      objectName: 'v_report',
      risk: 'HIGH',
      // 视图定义里出现 || 拼接（Oracle 家族常见）和多行注释都是真实情况
      reason: "使用了 CONCAT(a, '|', b) 与 IFNULL",
      recommendation: '改为 a || \'|\' || b\n并用 NVL 替换 IFNULL'
    }]

    const md = buildReportExport(report, { format: 'markdown', filename: 'r.md' })
    const row = md.split('\n').find(line => line.includes('v_report'))!

    expect(row, '管道符必须转义，否则后面几列会错位').toContain("CONCAT(a, '\\|', b)")
    expect(row, '换行必须压成空格，否则表格从这里断掉').toContain('并用 NVL 替换 IFNULL')
    // 未转义的 | 才是列分隔符：6 列对应 7 个分隔符。
    // 内容里的 | 全部带反斜杠，所以这个数不受自由文本影响 —— 表格结构完好。
    expect(row.match(/(?<!\\)\|/g)!.length, '列分隔符数量必须与表头一致').toBe(7)
  })

  it('没有任何问题时导出明确的"未发现"，而不是留空表头让人以为漏了内容', () => {
    const md = buildReportExport({
      overallRisk: 'LOW',
      estimatedEffort: '小于 1 人天',
      totalObjects: 12,
      typeIssues: [],
      objectIssues: [],
      recommendations: []
    }, { format: 'markdown', filename: 'r.md' })

    expect(md).toContain('# 数据库迁移评估报告')
    expect(md).toContain('未发现类型兼容性问题。')
    expect(md).toContain('未发现对象兼容性问题。')
    expect(md).toContain('暂无建议措施。')
  })

  it('降级扫描要在文件顶部自证不完整，否则空报告会被当成体检通过', () => {
    const report = fullReport()
    report.partial = true
    report.scanWarnings = ['列扫描失败: 权限不足', '存储过程扫描跳过']

    const md = buildReportExport(report, { format: 'markdown', filename: 'r.md' })

    expect(md).toContain('⚠️ **扫描不完整警告**')
    expect(md).toContain('> - 列扫描失败: 权限不足')
    expect(md).toContain('> - 存储过程扫描跳过')
    // 警告必须在正文之前，读者不该翻到末尾才发现报告不可信
    expect(md.indexOf('扫描不完整警告')).toBeLessThan(md.indexOf('## 类型兼容性'))
  })

  it('partial 为假时不输出警告块，避免每份报告都自带一段可疑提示', () => {
    const report = fullReport()
    report.partial = false
    report.scanWarnings = ['这条不该出现']

    const md = buildReportExport(report, { format: 'markdown', filename: 'r.md' })
    expect(md).not.toContain('扫描不完整警告')
    expect(md).not.toContain('这条不该出现')
  })
})

describe('buildReportExport - HTML', () => {
  it('输出完整可独立打开的 HTML，三个章节与统计卡片齐全', () => {
    const html = buildReportExport(fullReport(), { format: 'html', filename: 'r.html' })

    expect(html.startsWith('<!DOCTYPE html>')).toBe(true)
    expect(html.trimEnd().endsWith('</html>')).toBe(true)
    // 样式内联，落盘后无外部依赖也能看
    expect(html).toContain('<style>')
    expect(html).toContain('<title>生产 MySQL (MYSQL) → DM 迁移评估报告</title>')

    expect(html).toContain('<h2>类型兼容性 (2)</h2>')
    expect(html).toContain('<h2>对象兼容性 (2)</h2>')
    expect(html).toContain('<h2>建议措施 (2)</h2>')
    expect(html).toContain('约 44 人天')
    expect(html).toContain('risk-critical')
    expect(html).toContain('sp_settle_daily')
    expect(html).toContain('确认目标库版本能力')
  })

  it('对象名与说明里的尖括号要转义，否则表格结构被内容破坏', () => {
    const report = fullReport()
    report.objectIssues = [{
      category: 'OBJECT',
      objectType: 'PROCEDURE',
      objectName: 'sp_calc<T>',
      risk: 'HIGH',
      reason: '参数类型为 List<Map> 且含 & 符号',
      recommendation: '改写为 "游标" 形式'
    }]

    const html = buildReportExport(report, { format: 'html', filename: 'r.html' })

    expect(html).toContain('sp_calc&lt;T&gt;')
    expect(html).toContain('List&lt;Map&gt; 且含 &amp; 符号')
    expect(html).toContain('&quot;游标&quot;')
    // 未转义的原文不得出现，否则浏览器会把它当标签解析
    expect(html).not.toContain('sp_calc<T>')
  })

  it('降级扫描在 HTML 里同样有醒目的警告区块', () => {
    const report = fullReport()
    report.partial = true
    report.scanWarnings = ['列扫描失败: 权限不足']

    const html = buildReportExport(report, { format: 'html', filename: 'r.html' })

    expect(html).toContain('class="warning-banner"')
    expect(html).toContain('列扫描失败: 权限不足')
    expect(html.indexOf('warning-banner')).toBeLessThan(html.indexOf('<h2>类型兼容性'))
  })

  it('版本能力在 HTML 表格里同样标为版本能力', () => {
    const html = buildReportExport(fullReport(), { format: 'html', filename: 'r.html' })
    expect(html).toContain('<td>版本能力</td>')
    expect(html).toContain('<td>库内对象</td>')
  })
})

describe('buildReportExport - JSON', () => {
  it('JSON 是原始报告的无损副本，便于二次加工', () => {
    const report = fullReport()
    const json = buildReportExport(report, { format: 'json', filename: 'r.json' })

    // 解析回来必须与入参完全一致：JSON 分支不应做任何裁剪或改写
    expect(JSON.parse(json)).toEqual(report)
    // 缩进 2 空格，人也要能直接读
    expect(json).toContain('\n  "overallRisk": "CRITICAL"')
  })
})

describe('generateExportFilename', () => {
  it('文件名带上源库与目标类型，多份报告不会互相覆盖', () => {
    const report = fullReport()

    expect(generateExportFilename(report, 'html')).toBe('生产 MySQL_to_DM_迁移评估.html')
    expect(generateExportFilename(report, 'markdown')).toBe('生产 MySQL_to_DM_迁移评估.md')
    expect(generateExportFilename(report, 'json')).toBe('生产 MySQL_to_DM_迁移评估.json')
  })

  it('连接名里的路径分隔符等非法字符要替换掉，否则系统直接拒绝写盘', () => {
    const report = fullReport()
    report.meta!.sourceName = 'prod/mysql:3306*<主>'

    // / : * < > 共 5 个非法字符逐一替换为下划线，中文与已有下划线保持原样
    expect(generateExportFilename(report, 'markdown'))
      .toBe('prod_mysql_3306__主__to_DM_迁移评估.md')
  })

  it('连接名缺失时退回库名，仍能区分不同来源', () => {
    const report = fullReport()
    report.meta!.sourceName = ''

    expect(generateExportFilename(report, 'json')).toBe('testdata_to_DM_迁移评估.json')
  })

  it('没有 meta 的旧报告用通用名兜底，而不是产出 undefined 文件名', () => {
    const report = fullReport()
    delete report.meta

    expect(generateExportFilename(report, 'html')).toBe('迁移评估报告.html')
  })
})
