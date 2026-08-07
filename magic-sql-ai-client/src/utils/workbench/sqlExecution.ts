/**
 * SQL 执行标识与取消编排。
 *
 * 从 WorkbenchView 里抽出来的原因有两个：
 * 1. 取消一次执行不再只是 abort 一个 HTTP 请求 —— 必须先让服务端对 JDBC
 *    Statement 发 cancel，否则数据库那边会继续把查询跑完；
 * 2. 每次执行有了服务端回显的 executionId 之后，迟到的响应可以被丢弃，
 *    不会再覆盖当前 Tab 里更新的结果。
 *
 * 这两件事都跟视图无关，放在这里可以直接单测。
 */
import type { SqlCancelResult, SqlResult } from '../../api/sql'

/** 一次 SQL 执行的运行时句柄。executionId 同时发给服务端并被回显。 */
export interface SqlRunToken {
  /** 本次执行的唯一标识，服务端用它定位 Statement，前端用它识别过期响应 */
  executionId: string
  /** 用户主动取消（或客户端超时）后置为 true，用于跳过结果渲染 */
  cancelled: boolean
  /** 客户端超时兜底触发 */
  timedOut?: boolean
  /** 取消请求正在发送中，用于禁用「停止」按钮避免重复点击 */
  cancelling?: boolean
  abortController: AbortController
}

let seq = 0

/** 生成一个本次会话内唯一的执行标识。带前缀便于在服务端日志里区分来源。 */
export function newExecutionId(prefix = 'ui'): string {
  seq += 1
  const rand = Math.random().toString(36).slice(2, 10)
  return `${prefix}-${Date.now().toString(36)}-${seq.toString(36)}-${rand}`
}

/** 新建一个运行句柄。 */
export function createRunToken(prefix = 'ui'): SqlRunToken {
  return {
    executionId: newExecutionId(prefix),
    cancelled: false,
    abortController: new AbortController()
  }
}

/**
 * 响应是否属于一次已被取代的执行。
 *
 * 只有服务端回显了 executionId 且和当前句柄不一致才算过期；老服务端不回显时
 * 返回 false，保持向后兼容（此时仍由 token.cancelled 兜底）。
 */
export function isStaleResult(token: SqlRunToken | null, result: Pick<SqlResult, 'executionId'> | null | undefined): boolean {
  if (!token || !result) return false
  const id = result.executionId
  if (!id) return false
  return id !== token.executionId
}

/** 当前句柄是否已经不是活跃的那一个（Tab 又发起了新执行）。 */
export function isSupersededToken(token: SqlRunToken | null, current: SqlRunToken | null): boolean {
  return !!token && current !== token
}

export interface CancelRunOutcome {
  /** 服务端返回的取消状态；请求本身失败时为 'failed' */
  status: string
  /** 是否真的向数据库发出了取消（或已登记待取消） */
  cancelRequested: boolean
  /** 服务端说这次执行已经跑完了 —— 结果是可信的，不该按「已中断」展示 */
  alreadyFinished: boolean
  /** 是否 abort 了 HTTP 请求 */
  aborted: boolean
  /** 重复点击「停止」，本次调用没做任何事 */
  duplicate: boolean
  message?: string
}

/**
 * 取消一次执行：先请求服务端 cancel，再 abort HTTP。
 *
 * 顺序不能反。abort 在前的话 axios 会立刻结束请求，而数据库里的语句还在跑，
 * 连接被归还到池里之后就再也没人能取消它了。
 *
 * 服务端返回 already_finished 时不 abort，让原来的响应正常落地 —— 那份结果
 * 是完整的，把它丢掉反而是在骗用户。
 */
export async function cancelRunToken(
  token: SqlRunToken,
  cancelFn: (executionId: string) => Promise<SqlCancelResult | null | undefined>
): Promise<CancelRunOutcome> {
  if (token.cancelling || token.cancelled) {
    return { status: 'duplicate', cancelRequested: false, alreadyFinished: false, aborted: false, duplicate: true }
  }
  token.cancelling = true

  let status = 'failed'
  let cancelRequested = false
  let message: string | undefined
  try {
    const res = await cancelFn(token.executionId)
    if (res) {
      status = String(res.status || 'failed')
      cancelRequested = !!res.cancelRequested
      message = res.message
    }
  } catch (e: any) {
    // 取消请求本身失败（网络断了、服务端重启）也要继续 abort，
    // 否则 UI 会一直停在「执行中」。
    status = 'failed'
    message = e?.message
  }

  if (status === 'already_finished') {
    token.cancelling = false
    return { status, cancelRequested, alreadyFinished: true, aborted: false, duplicate: false, message }
  }

  token.cancelled = true
  token.abortController.abort()
  token.cancelling = false
  return { status, cancelRequested, alreadyFinished: false, aborted: true, duplicate: false, message }
}

/** HTTP 请求被 abort（用户取消 / 客户端超时兜底），不是 SQL 执行错误。 */
export function isAbortError(err: unknown): boolean {
  const e = err as any
  if (!e) return false
  return e.name === 'AbortError' || e.name === 'CanceledError' || e.code === 'ERR_CANCELED'
}

/** 服务端终态：这次执行是被取消的吗？ */
export function isCancelledResult(result: Pick<SqlResult, 'status'> | null | undefined): boolean {
  return String(result?.status || '') === 'cancelled'
}

/** 服务端终态：这次执行是超时被中止的吗？ */
export function isTimedOutResult(result: Pick<SqlResult, 'status'> | null | undefined): boolean {
  return String(result?.status || '') === 'timed_out'
}
