import { ElMessageBox } from 'element-plus'

export interface SqlRisk {
  level: 'none' | 'medium' | 'high'
  reason?: string
  keyword?: string
}

export interface BatchRisk {
  highest: 'none' | 'medium' | 'high'
  items: { sql: string; risk: SqlRisk }[]
}

const DELIMITER_DIRECTIVE = /^\s*DELIMITER\s+(\S+)\s*$/i
const HAS_DELIMITER_DIRECTIVE = /^\s*DELIMITER\s+\S+\s*$/im

export function splitStatements(sql: string): string[] {
  if (HAS_DELIMITER_DIRECTIVE.test(sql)) {
    return splitByCustomDelimiter(sql)
  }
  return splitBySemicolon(sql)
}

function endsWithDelimiter(text: string, delimiter: string): boolean {
  if (!delimiter) return false
  return text.replace(/\s+$/, '').endsWith(delimiter)
}

function stripTrailingDelimiter(text: string, delimiter: string): string {
  const trimmed = text.replace(/\s+$/, '')
  if (!endsWithDelimiter(trimmed, delimiter)) return text
  return trimmed.slice(0, trimmed.length - delimiter.length)
}

// MySQL 客户端 DELIMITER 指令：按行扫描，遇到 DELIMITER 指令切换当前分隔符，
// 存储过程/函数/触发器体内的 `;` 不再被当作语句分隔符，避免被拆散成无效碎片。
function splitByCustomDelimiter(sql: string): string[] {
  const parts: string[] = []
  let delimiter = ';'
  let buf = ''
  const lines = sql.replace(/\r\n/g, '\n').split('\n')
  for (const line of lines) {
    const m = DELIMITER_DIRECTIVE.exec(line)
    if (m) {
      delimiter = m[1]
      continue
    }
    buf += line + '\n'
    if (endsWithDelimiter(buf, delimiter)) {
      const stmt = stripTrailingDelimiter(buf, delimiter).trim()
      if (stmt) parts.push(stmt)
      buf = ''
    }
  }
  const tail = buf.trim()
  if (tail) parts.push(tail)
  return parts
}

function splitBySemicolon(sql: string): string[] {
  const parts: string[] = []
  let buf = ''
  let i = 0
  const len = sql.length

  while (i < len) {
    const ch = sql[i]
    const next = i + 1 < len ? sql[i + 1] : ''

    if (ch === '-' && next === '-') {
      while (i < len && sql[i] !== '\n') i++
      continue
    }
    if (ch === '/' && next === '*') {
      i += 2
      while (i < len - 1 && !(sql[i] === '*' && sql[i + 1] === '/')) i++
      i += 2
      continue
    }
    if (ch === "'") {
      buf += ch; i++
      while (i < len) {
        if (sql[i] === "'" && i + 1 < len && sql[i + 1] === "'") { buf += "''"; i += 2 }
        else if (sql[i] === "'") { buf += "'"; i++; break }
        else { buf += sql[i]; i++ }
      }
      continue
    }
    if (ch === '"') {
      buf += ch; i++
      while (i < len) {
        if (sql[i] === '"' && i + 1 < len && sql[i + 1] === '"') { buf += '""'; i += 2 }
        else if (sql[i] === '"') { buf += '"'; i++; break }
        else { buf += sql[i]; i++ }
      }
      continue
    }
    if (ch === '`') {
      buf += ch; i++
      while (i < len && sql[i] !== '`') { buf += sql[i]; i++ }
      if (i < len) { buf += '`'; i++ }
      continue
    }
    if (ch === ';') {
      if (buf.trim()) parts.push(buf.trim())
      buf = ''; i++
      continue
    }
    buf += ch; i++
  }
  if (buf.trim()) parts.push(buf.trim())
  return parts
}

export function analyzeRisk(sql: string): SqlRisk {
  let clean = sql.replace(/\s+/g, ' ').trim()
  const explainAnalyze = clean.match(/^EXPLAIN\s+ANALYZE(?:\s+VERBOSE)?\s+(.+)$/i)
  const explainOptions = clean.match(/^EXPLAIN\s*\(([^)]*)\)\s+(.+)$/i)
  if (explainAnalyze) clean = explainAnalyze[1]
  else if (explainOptions && /\bANALYZE\b/i.test(explainOptions[1])) clean = explainOptions[2]
  if (/^(DROP|TRUNCATE|RENAME)\s+/i.test(clean)) {
    const kw = clean.split(/\s+/)[0].toUpperCase()
    return { level: 'high', keyword: kw, reason: `${kw} 操作将移除对象/数据且无法通过回滚恢复` }
  }
  if (/^DELETE\s+FROM/i.test(clean) && !/\bWHERE\b/i.test(clean))
    return { level: 'high', keyword: 'DELETE', reason: '无 WHERE 条件的 DELETE 将清空整张表' }
  if (/^UPDATE\s+/i.test(clean) && !/\bWHERE\b/i.test(clean))
    return { level: 'high', keyword: 'UPDATE', reason: '无 WHERE 条件的 UPDATE 将修改整张表' }
  if (/^(ALTER|GRANT|REVOKE|CREATE\s+USER|DROP\s+USER)\s+/i.test(clean)) {
    const kw = clean.split(/\s+/)[0].toUpperCase()
    return { level: 'medium', keyword: kw, reason: '结构 / 权限变更，需要审慎确认' }
  }
  return { level: 'none' }
}

export function analyzeBatch(sql: string): BatchRisk {
  const stmts = splitStatements(sql)
  let highest: BatchRisk['highest'] = 'none'
  const items: BatchRisk['items'] = []
  for (const s of stmts) {
    const r = analyzeRisk(s)
    items.push({ sql: s, risk: r })
    if (r.level === 'high' || (r.level === 'medium' && highest !== 'high')) highest = r.level
  }
  return { highest, items }
}

export interface AiRiskExplanation {
  riskLevel: 'HIGH' | 'MEDIUM' | 'LOW'
  reasons: string[]
  recommendations: string[]
}

/**
 * @param requireExecuteTyping 是否要求手打 `EXECUTE` 才能确认（PROD 连接 + 生产环境保护开启）。
 *   调用方负责把「环境是 PROD」和「用户开了生产环境保护」两个条件与起来，
 *   这里只负责按结果选确认形态。
 */
export async function confirmDangerousSql(
  batch: BatchRisk,
  requireExecuteTyping: boolean,
  aiExplanation?: AiRiskExplanation | null
): Promise<boolean> {
  const riskyItems = batch.items.filter(i => i.risk.level !== 'none')
  const headline = batch.highest === 'high' ? '检测到高风险 SQL' : '检测到需确认的 SQL'
  const lines = riskyItems
    .map(i => `[${i.risk.level === 'high' ? '高危' : '警告'}] ${i.risk.reason}\n${i.sql.length > 120 ? i.sql.slice(0, 120) + '…' : i.sql}`)
    .join('\n\n')

  // 构建 AI 风险解释内容（如果有）
  let aiSection = ''
  if (aiExplanation) {
    const aiLevelText = aiExplanation.riskLevel === 'HIGH' ? '高风险' : aiExplanation.riskLevel === 'MEDIUM' ? '中风险' : '低风险'
    const aiLevelColor = aiExplanation.riskLevel === 'HIGH' ? '🔴' : aiExplanation.riskLevel === 'MEDIUM' ? '🟡' : '🟢'
    aiSection = `\n\n【AI 风险分析】${aiLevelColor} ${aiLevelText}\n`
    if (aiExplanation.reasons.length) {
      aiSection += aiExplanation.reasons.map(r => `• ${r}`).join('\n') + '\n'
    }
    if (aiExplanation.recommendations.length) {
      aiSection += '\n建议：\n' + aiExplanation.recommendations.map(r => `• ${r}`).join('\n') + '\n'
    }
    aiSection += '\n⚠️ AI 建议仅供参考，执行决策由您决定。'
  }

  try {
    if (requireExecuteTyping) {
      await ElMessageBox.prompt(
        `当前连接为 PROD 生产环境，请输入「EXECUTE」以确认执行：\n\n${lines}${aiSection}`,
        headline,
        { confirmButtonText: '执行', cancelButtonText: '取消', confirmButtonClass: 'el-button--danger',
          inputPlaceholder: '输入 EXECUTE', inputValidator: (v: string) => v === 'EXECUTE' || '输入不匹配',
          type: 'error', customClass: 'danger-confirm-box', dangerouslyUseHTMLString: false }
      )
    } else {
      await ElMessageBox.confirm(lines + aiSection || '检测到风险语句', headline, {
        confirmButtonText: '确认执行', cancelButtonText: '取消',
        confirmButtonClass: batch.highest === 'high' ? 'el-button--danger' : 'el-button--warning',
        type: batch.highest === 'high' ? 'error' : 'warning',
        customClass: batch.highest === 'high' ? 'danger-confirm-box' : ''
      })
    }
    return true
  } catch { return false }
}
