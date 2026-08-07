/**
 * Workbench SQL 执行超时桥接
 *
 * 真正的执行 / 取消 / stale response 处理继续由 utils/workbench/sqlExecution.ts 与
 * WorkbenchView.runSql 负责。这里只原样提取设置项解析和客户端兜底超时，避免重新设计执行流。
 */
import type { SqlRunToken } from '../utils/workbench/sqlExecution'
import { resolveQueryTimeoutSecs as parseQueryTimeoutSecs } from '../utils/workbenchHelpers'

const CLIENT_TIMEOUT_GRACE_MS = 5000

export function useWorkbenchExecution(getQueryTimeoutSec: () => number | string | undefined) {
  /**
   * 设置页配的查询超时（秒）；0 或非法值表示不限制。
   * 解析规则只有 workbenchHelpers 一份实现，这里只负责把响应式读取包进来。
   */
  function resolveQueryTimeoutSecs(): number | undefined {
    return parseQueryTimeoutSecs(getQueryTimeoutSec())
  }

  /**
   * 客户端超时兜底。
   *
   * 超时的第一责任人是服务端的 setQueryTimeout —— 它能真正中止数据库里的语句，
   * 而 abort HTTP 只是让前端不再等。所以这里多等 5 秒：正常情况下服务端会先返回
   * status=timed_out；只有服务端连响应都没回才 abort。
   */
  function createSqlRunTimeout(token: SqlRunToken): number | undefined {
    const timeoutSec = resolveQueryTimeoutSecs()
    if (timeoutSec == null) return undefined
    return window.setTimeout(() => {
      token.timedOut = true
      token.abortController.abort()
    }, timeoutSec * 1000 + CLIENT_TIMEOUT_GRACE_MS)
  }

  function clearSqlRunTimeout(timer: number | undefined) {
    if (timer != null) window.clearTimeout(timer)
  }

  return {
    resolveQueryTimeoutSecs,
    createSqlRunTimeout,
    clearSqlRunTimeout
  }
}
