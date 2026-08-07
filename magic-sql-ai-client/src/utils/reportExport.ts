import type { MigrationAssessmentReport } from '../api/migration'

interface ExportOptions {
  format: 'html' | 'markdown' | 'json'
  filename: string
}

function escapeHtml(text: string): string {
  const map: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }
  return text.replace(/[&<>"']/g, (m) => map[m])
}

function sanitizeFilename(name: string): string {
  return name.replace(/[\\/:*?"<>|]/g, '_')
}

/**
 * Markdown 表格单元格里的 `|` 会提前结束当前列，换行会直接断表。
 * 对象原因/建议这类自由文本来自数据库注释和 DDL，含管道符不罕见，必须转义。
 */
function escapeCell(text: string | undefined | null): string {
  if (text === undefined || text === null) return ''
  return String(text).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')
}

/** 版本能力差异不是库里的对象，导出报告里也要能区分，否则接收方会当成要改的代码 */
function categoryLabel(category?: string): string {
  return category === 'VERSION_FEATURE' ? '版本能力' : '库内对象'
}

/** 受影响列清单：截断时明确写出总数，避免读者把示例条数当成全部 */
function affectedColumnsText(issue: {
  affectedColumns?: string[]
  affectedCount: number
  truncated?: boolean
}): string {
  if (!issue.affectedColumns || issue.affectedColumns.length === 0) return '—';
  const joined = issue.affectedColumns.join(', ')
  return issue.truncated ? `${joined} … (共 ${issue.affectedCount} 列)` : joined
}

export function buildReportExport(report: MigrationAssessmentReport, options: ExportOptions): string {
  if (options.format === 'json') {
    return JSON.stringify(report, null, 2)
  }

  if (options.format === 'html') {
    return buildHtmlReport(report)
  }

  return buildMarkdownReport(report)
}

function buildHtmlReport(report: MigrationAssessmentReport): string {
  const meta = report.meta
  const title = meta
    ? `${meta.sourceName} (${meta.sourceDbType}) → ${meta.targetDbType} 迁移评估报告`
    : '数据库迁移评估报告'

  let html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(title)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; margin: 40px; line-height: 1.6; color: #333; }
    h1 { border-bottom: 3px solid #409EFF; padding-bottom: 10px; }
    h2 { margin-top: 32px; border-bottom: 2px solid #ddd; padding-bottom: 8px; }
    .meta { background: #f5f7fa; padding: 16px; border-radius: 4px; margin-bottom: 24px; }
    .meta-row { display: flex; margin-bottom: 8px; }
    .meta-label { font-weight: 600; width: 120px; color: #606266; }
    .meta-value { color: #303133; }
    .warning-banner { background: #fef0f0; border-left: 4px solid #f56c6c; padding: 12px 16px; margin-bottom: 20px; border-radius: 4px; }
    .warning-title { font-weight: 600; color: #f56c6c; margin-bottom: 8px; }
    .warning-item { margin-left: 16px; color: #606266; }
    .summary { display: flex; gap: 20px; margin-bottom: 24px; }
    .summary-card { flex: 1; background: #f5f7fa; padding: 16px; border-radius: 4px; text-align: center; }
    .summary-label { font-size: 14px; color: #909399; margin-bottom: 8px; }
    .summary-value { font-size: 24px; font-weight: 600; color: #303133; }
    .risk-low { color: #67c23a; }
    .risk-medium { color: #e6a23c; }
    .risk-high { color: #f56c6c; }
    .risk-critical { color: #f56c6c; font-weight: 700; }
    table { width: 100%; border-collapse: collapse; margin-top: 16px; }
    th { background: #f5f7fa; padding: 12px; text-align: left; font-weight: 600; border: 1px solid #ebeef5; }
    td { padding: 12px; border: 1px solid #ebeef5; }
    tr:hover { background: #fafafa; }
    .badge { display: inline-block; padding: 2px 8px; border-radius: 4px; font-size: 12px; }
    .badge-success { background: #f0f9ff; color: #67c23a; border: 1px solid #c6e2ff; }
    .badge-warning { background: #fdf6ec; color: #e6a23c; border: 1px solid #f5dab1; }
    .badge-danger { background: #fef0f0; color: #f56c6c; border: 1px solid #fbc4c4; }
    .rec-item { margin-bottom: 16px; padding: 16px; border: 1px solid #ebeef5; border-radius: 4px; }
    .rec-header { display: flex; align-items: center; margin-bottom: 8px; }
    .rec-priority { padding: 4px 12px; border-radius: 4px; font-size: 14px; font-weight: 600; margin-right: 12px; }
    .rec-priority-p0 { background: #fef0f0; color: #f56c6c; }
    .rec-priority-p1 { background: #fdf6ec; color: #e6a23c; }
    .rec-priority-p2 { background: #f0f9ff; color: #409eff; }
    .rec-title { font-weight: 600; font-size: 16px; }
    .rec-detail { color: #606266; margin-top: 8px; }
    .rec-related { margin-top: 8px; font-size: 14px; color: #909399; }
    .empty-section { text-align: center; padding: 40px; color: #909399; }
    .affected-columns { font-family: Consolas, Monaco, monospace; font-size: 13px; color: #606266; }
  </style>
</head>
<body>
  <h1>${escapeHtml(title)}</h1>
`

  if (meta) {
    html += `  <div class="meta">
    <div class="meta-row"><span class="meta-label">源数据库：</span><span class="meta-value">${escapeHtml(meta.sourceName)} (${escapeHtml(meta.sourceDbType)}${meta.sourceVersion ? ' ' + escapeHtml(meta.sourceVersion) : ''})</span></div>
    <div class="meta-row"><span class="meta-label">源库/模式：</span><span class="meta-value">${escapeHtml(meta.sourceDatabase)}</span></div>
    <div class="meta-row"><span class="meta-label">目标数据库：</span><span class="meta-value">${escapeHtml(meta.targetDbType)}${meta.targetVersion ? ' ' + escapeHtml(meta.targetVersion) : ''}</span></div>
    <div class="meta-row"><span class="meta-label">评估时间：</span><span class="meta-value">${escapeHtml(meta.assessedAt)}</span></div>
    <div class="meta-row"><span class="meta-label">扫描统计：</span><span class="meta-value">${meta.tableCount} 张表，${meta.columnCount} 列</span></div>
  </div>
`
  }

  if (report.partial && report.scanWarnings && report.scanWarnings.length > 0) {
    html += `  <div class="warning-banner">
    <div class="warning-title">⚠️ 扫描不完整警告</div>
`
    report.scanWarnings.forEach((w) => {
      html += `    <div class="warning-item">• ${escapeHtml(w)}</div>\n`
    })
    html += `  </div>
`
  }

  html += `  <div class="summary">
    <div class="summary-card">
      <div class="summary-label">综合风险</div>
      <div class="summary-value risk-${report.overallRisk.toLowerCase()}">${escapeHtml(report.overallRisk)}</div>
    </div>
    <div class="summary-card">
      <div class="summary-label">预估工作量</div>
      <div class="summary-value">${escapeHtml(report.estimatedEffort)}</div>
    </div>
    <div class="summary-card">
      <div class="summary-label">扫描对象</div>
      <div class="summary-value">${report.totalObjects}</div>
    </div>
  </div>

  <h2>类型兼容性 (${report.typeIssues.length})</h2>
`

  if (report.typeIssues.length === 0) {
    html += `  <div class="empty-section">未发现类型兼容性问题</div>\n`
  } else {
    html += `  <table>
    <thead>
      <tr>
        <th>源类型</th>
        <th>目标类型</th>
        <th>风险</th>
        <th>说明</th>
        <th>影响列数</th>
        <th>影响表数</th>
        <th>受影响列</th>
      </tr>
    </thead>
    <tbody>
`
    report.typeIssues.forEach((issue) => {
      const badgeClass =
        issue.risk === 'LOW' ? 'badge-success' : issue.risk === 'MEDIUM' ? 'badge-warning' : 'badge-danger'
      html += `      <tr>
        <td>${escapeHtml(issue.sourceType)}</td>
        <td>${escapeHtml(issue.targetType)}</td>
        <td><span class="badge ${badgeClass}">${escapeHtml(issue.risk)}</span></td>
        <td>${escapeHtml(issue.warning)}</td>
        <td>${issue.affectedCount}</td>
        <td>${issue.affectedTableCount ?? '—'}</td>
        <td class="affected-columns">${escapeHtml(affectedColumnsText(issue))}</td>
      </tr>
`
    })
    html += `    </tbody>
  </table>
`
  }

  html += `
  <h2>对象兼容性 (${report.objectIssues.length})</h2>
`

  if (report.objectIssues.length === 0) {
    html += `  <div class="empty-section">未发现对象兼容性问题</div>\n`
  } else {
    html += `  <table>
    <thead>
      <tr>
        <th>分类</th>
        <th>对象类型</th>
        <th>对象名称</th>
        <th>风险</th>
        <th>原因</th>
        <th>建议</th>
      </tr>
    </thead>
    <tbody>
`
    report.objectIssues.forEach((issue) => {
      const badgeClass =
        issue.risk === 'LOW' ? 'badge-success' : issue.risk === 'MEDIUM' ? 'badge-warning' : 'badge-danger'
      html += `      <tr>
        <td>${escapeHtml(categoryLabel(issue.category))}</td>
        <td>${escapeHtml(issue.objectType)}</td>
        <td>${escapeHtml(issue.objectName)}</td>
        <td><span class="badge ${badgeClass}">${escapeHtml(issue.risk)}</span></td>
        <td>${escapeHtml(issue.reason)}</td>
        <td>${escapeHtml(issue.recommendation)}</td>
      </tr>
`
    })
    html += `    </tbody>
  </table>
`
  }

  html += `
  <h2>建议措施 (${report.recommendations.length})</h2>
`

  if (report.recommendations.length === 0) {
    html += `  <div class="empty-section">暂无建议措施</div>\n`
  } else {
    report.recommendations.forEach((rec) => {
      const priorityClass =
        rec.priority === 'P0' ? 'rec-priority-p0' : rec.priority === 'P1' ? 'rec-priority-p1' : 'rec-priority-p2'
      html += `  <div class="rec-item">
    <div class="rec-header">
      <span class="rec-priority ${priorityClass}">${escapeHtml(rec.priority)}</span>
      <span class="rec-title">${escapeHtml(rec.title)}</span>
    </div>
    <div class="rec-detail">${escapeHtml(rec.detail)}</div>
`
      if (rec.relatedItems && rec.relatedItems.length > 0) {
        html += `    <div class="rec-related">相关项: ${rec.relatedItems.map(escapeHtml).join(', ')}</div>\n`
      }
      html += `  </div>
`
    })
  }

  html += `</body>
</html>`

  return html
}

function buildMarkdownReport(report: MigrationAssessmentReport): string {
  const meta = report.meta
  const title = meta
    ? `${meta.sourceName} (${meta.sourceDbType}) → ${meta.targetDbType} 迁移评估报告`
    : '数据库迁移评估报告'

  let md = `# ${title}\n\n`

  if (meta) {
    md += `## 评估信息\n\n`
    md += `- **源数据库**: ${meta.sourceName} (${meta.sourceDbType}${meta.sourceVersion ? ' ' + meta.sourceVersion : ''})\n`
    md += `- **源库/模式**: ${meta.sourceDatabase}\n`
    md += `- **目标数据库**: ${meta.targetDbType}${meta.targetVersion ? ' ' + meta.targetVersion : ''}\n`
    md += `- **评估时间**: ${meta.assessedAt}\n`
    md += `- **扫描统计**: ${meta.tableCount} 张表，${meta.columnCount} 列\n\n`
  }

  if (report.partial && report.scanWarnings && report.scanWarnings.length > 0) {
    md += `> ⚠️ **扫描不完整警告**\n>\n`
    report.scanWarnings.forEach((w) => {
      md += `> - ${w}\n`
    })
    md += `\n`
  }

  md += `## 综合评估\n\n`
  md += `- **综合风险**: ${report.overallRisk}\n`
  md += `- **预估工作量**: ${report.estimatedEffort}\n`
  md += `- **扫描对象**: ${report.totalObjects}\n\n`

  md += `## 类型兼容性 (${report.typeIssues.length})\n\n`

  if (report.typeIssues.length === 0) {
    md += `未发现类型兼容性问题。\n\n`
  } else {
    md += `| 源类型 | 目标类型 | 风险 | 说明 | 影响列数 | 影响表数 | 受影响列 |\n`
    md += `|--------|----------|------|------|----------|----------|----------|\n`
    report.typeIssues.forEach((issue) => {
      md += `| ${escapeCell(issue.sourceType)} | ${escapeCell(issue.targetType)} | ${issue.risk}`
        + ` | ${escapeCell(issue.warning)} | ${issue.affectedCount}`
        + ` | ${issue.affectedTableCount ?? '—'} | ${escapeCell(affectedColumnsText(issue))} |\n`
    })
    md += `\n`
  }

  md += `## 对象兼容性 (${report.objectIssues.length})\n\n`

  if (report.objectIssues.length === 0) {
    md += `未发现对象兼容性问题。\n\n`
  } else {
    md += `| 分类 | 对象类型 | 对象名称 | 风险 | 原因 | 建议 |\n`
    md += `|------|----------|----------|------|------|------|\n`
    report.objectIssues.forEach((issue) => {
      md += `| ${categoryLabel(issue.category)} | ${escapeCell(issue.objectType)}`
        + ` | ${escapeCell(issue.objectName)} | ${issue.risk}`
        + ` | ${escapeCell(issue.reason)} | ${escapeCell(issue.recommendation)} |\n`
    })
    md += `\n`
  }

  md += `## 建议措施 (${report.recommendations.length})\n\n`

  if (report.recommendations.length === 0) {
    md += `暂无建议措施。\n`
  } else {
    report.recommendations.forEach((rec, idx) => {
      md += `### ${idx + 1}. [${rec.priority}] ${rec.title}\n\n`
      md += `${rec.detail}\n\n`
      if (rec.relatedItems && rec.relatedItems.length > 0) {
        md += `**相关项**: ${rec.relatedItems.join(', ')}\n\n`
      }
    })
  }

  return md
}

export function generateExportFilename(report: MigrationAssessmentReport, format: 'html' | 'markdown' | 'json'): string {
  const meta = report.meta
  let base = '迁移评估报告'

  if (meta) {
    const source = sanitizeFilename(meta.sourceName || meta.sourceDatabase)
    const target = sanitizeFilename(meta.targetDbType)
    base = `${source}_to_${target}_迁移评估`
  }

  const ext = format === 'html' ? 'html' : format === 'markdown' ? 'md' : 'json'
  return `${base}.${ext}`
}
