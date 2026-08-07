import { executeSelect, executeSql, type SqlExecuteParams, type SqlResult } from '../../api/sql'

/**
 * 只读分页接口 `/sql/execute/select` 会先用正则判定 sqlType，不是 QUERY 就直接抛
 * `只允许执行查询语句`——**在碰数据库之前**。这个判定用的是与方言无关的正则，所以
 * 各方言里合法的查询会被误判，例如：
 *
 *   - Oracle  `WITH ... SELECT` 前带 hint、`SELECT ... FROM dual` 前有多层注释
 *   - T-SQL   `;WITH cte AS (...) SELECT`、`SET NOCOUNT ON; SELECT ...`
 *   - PG      `TABLE t`、`VALUES (1)`、`SHOW ALL`
 *
 * 用户的 SQL 本身没问题，只是我们挑错了接口。既然这个拒绝发生在执行之前，
 * 重试通用接口不会有"执行两次"的风险，代价只是这一条失去服务端分页。
 *
 * 反过来说，**只有**这一种拒绝可以回退：
 *   - Safety Guard 的拒绝是用户自己开的开关，回退等于绕过它，绝对不能重试；
 *   - 真实的 SQL 错误（语法错、表不存在）必须原样抛给用户，重试只会把一个清楚的
 *     数据库报错换成第二个同样的报错，还多跑一次；
 *   - 用户取消（AbortError）不重试。
 */
const READ_ONLY_REJECTION = /只允许执行查询语句|only\s+(select|query)\s+statements?\s+(are\s+)?allowed/i

/** Safety Guard 的拒绝带这个前缀，见后端 `"[Safety Guard] " + reason`。 */
const SAFETY_GUARD = /\[Safety Guard\]/i

function messageOf(err: unknown): string {
  if (!err) return ''
  if (typeof err === 'string') return err
  const e = err as { message?: unknown, response?: { data?: { message?: unknown } } }
  return String(e.message ?? e.response?.data?.message ?? '')
}

function isAbort(err: unknown): boolean {
  const e = err as { name?: string, code?: string } | null
  if (e?.name === 'AbortError' || e?.code === 'ERR_CANCELED') return true
  return /^(canceled|cancelled)$/i.test(messageOf(err).trim())
}

/**
 * 判断这个错误是不是"只读接口在执行前把合法查询判错了"。
 * 只有它返回 true 时回退才是安全的。
 */
export function isReadOnlyMisjudgement(err: unknown): boolean {
  if (isAbort(err)) return false
  const msg = messageOf(err)
  if (!msg) return false
  if (SAFETY_GUARD.test(msg)) return false
  return READ_ONLY_REJECTION.test(msg)
}

export interface ReadOnlyFallbackOutcome {
  result: SqlResult
  /** true 表示只读接口误判后改走了通用接口，调用方可据此知道这次没有服务端分页。 */
  fellBack: boolean
}

/**
 * 先走只读分页接口；仅在被上面那条"执行前误判"拒绝时，改走通用接口重试一次。
 * `genericParams` 让调用方补上通用接口才有的参数（stopOnError / transactional）。
 */
export async function executeSelectWithFallback(
  params: SqlExecuteParams,
  signal?: AbortSignal,
  genericParams?: Partial<SqlExecuteParams>,
): Promise<ReadOnlyFallbackOutcome> {
  try {
    return { result: await executeSelect(params, signal), fellBack: false }
  } catch (err) {
    if (!isReadOnlyMisjudgement(err)) throw err
    // 分页参数对通用接口没有意义（它不做服务端分页），但保留 limit 作为行数上限。
    const { offset: _offset, ...rest } = params
    const result = await executeSql({ ...rest, ...genericParams }, signal)
    return { result, fellBack: true }
  }
}
