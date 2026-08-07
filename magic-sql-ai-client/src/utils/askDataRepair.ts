import type { AiQueryExecutionError, AiQueryExecutionErrorKind } from '../composables/useAiQueryPipeline'

/**
 * SQL 执行失败后的自动修复判定。
 *
 * 只有"SQL 本身写错"类错误才值得调 fixSql 重跑一次；超时/权限/连接问题
 * 改 SQL 解决不了，取消更不该触发任何额外请求。
 */
const AUTO_FIXABLE_KINDS: ReadonlySet<AiQueryExecutionErrorKind> = new Set([
  'syntax',
  'object-not-found'
])

export function shouldAutoFix(classification: Pick<AiQueryExecutionError, 'kind'>): boolean {
  return AUTO_FIXABLE_KINDS.has(classification.kind)
}
