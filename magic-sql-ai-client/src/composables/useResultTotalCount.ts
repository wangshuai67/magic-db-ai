/**
 * 结果集总数后台统计。
 *
 * 第一页不再等 COUNT 跑完（大表上 COUNT(*) 常比取第一页慢一到两个数量级），总数改成
 * 一次独立的 `/sql/count` 请求。它有自己的 executionId，所以：
 * - 可以单独取消，不影响已经拿到的那一页数据；
 * - 失败最多让总数回到"未知"，绝不清空结果集或把成功的执行标成失败；
 * - 迟到的响应能靠 executionId 识别并丢弃，不会把上一条 SQL 的总数写到当前结果上。
 *
 * 工作台和表数据 Tab 两处都要这套编排，抽成 composable 而不是各写一份，避免两边
 * 的过期判断逐渐走偏。
 */
import { countSqlRows, countResultRows, type ResultQueryParams, type SqlCountResult, type TotalState } from '../api/sql'
import { cancelSqlExecution } from '../api/sql'
import { createRunToken, isAbortError, type SqlRunToken } from '../utils/workbench/sqlExecution'
import { isStaleCount, resolveCountResult, shouldRequestCount } from '../utils/workbench/resultTotal'

/** 一次统计请求需要的连接上下文。返回 null 表示当前结果不具备统计条件。 */
export interface CountRequestContext {
  dataSourceId: number
  databaseName?: string
  schemaName?: string
  /** 用于统计的原始 SQL（不带分页包装）；数据库筛选模式下改用 resultQuery，sql 可缺省 */
  sql?: string
  /** 数据库筛选模式的结构化统计请求（带筛选/排序条件），提供时优先于 sql */
  resultQuery?: Omit<ResultQueryParams, 'executionId' | 'offset' | 'limit'>
  timeoutSecs?: number
}

/** 统计过程中要写回结果状态的补丁。 */
export interface TotalPatch {
  totalRows?: number
  totalState: TotalState
  countFailed: boolean
  countExecutionId?: string
}

export interface UseResultTotalCountOptions {
  /** 取当前结果的统计上下文；返回 null 时不发请求 */
  buildRequest: () => CountRequestContext | null
  /** 当前总数状态，决定是否还需要统计 */
  currentTotalState: () => TotalState
  /** 把总数状态写回结果 */
  applyTotal: (patch: TotalPatch) => void
  /** 响应回来时这次统计是否还属于当前上下文（Tab 没切、没关、SQL 没换） */
  isStillCurrent: () => boolean
  /** 用户是否开启了自动统计 */
  autoEnabled: () => boolean
  /** 可注入，便于单测 */
  deps?: {
    countRows?: typeof countSqlRows
    countResultQuery?: typeof countResultRows
    cancelExecution?: typeof cancelSqlExecution
    newToken?: (prefix?: string) => SqlRunToken
  }
}

export interface ResultTotalCount {
  /** 发起统计。`manual` 为 true 时忽略自动统计开关 */
  start: (opts?: { manual?: boolean }) => Promise<void>
  /** 取消统计：先让服务端掐 Statement，再断 HTTP */
  cancel: () => Promise<void>
  /** 丢弃当前飞行中的统计，只断开响应处理，不改结果状态 */
  discard: () => void
  /** 当前是否有统计在飞 */
  isRunning: () => boolean
}

export function useResultTotalCount(opts: UseResultTotalCountOptions): ResultTotalCount {
  const countRows = opts.deps?.countRows ?? countSqlRows
  const cancelExecution = opts.deps?.cancelExecution ?? cancelSqlExecution
  const newToken = opts.deps?.newToken ?? createRunToken

  /** 当前飞行中的统计。换 SQL / 换页 / 关 Tab 都会把它置空，迟到响应据此丢弃。 */
  let token: SqlRunToken | null = null

  function discard() {
    token = null
  }

  async function start(startOpts: { manual?: boolean } = {}) {
    if (!shouldRequestCount(
      { totalState: opts.currentTotalState() },
      { auto: opts.autoEnabled(), manual: startOpts.manual }
    )) return

    const req = opts.buildRequest()
    if (!req || !req.dataSourceId || (!req.sql && !req.resultQuery)) return

    const current = newToken('count')
    token = current
    opts.applyTotal({
      totalState: 'calculating',
      countFailed: false,
      countExecutionId: current.executionId
    })

    let res: SqlCountResult | null = null
    try {
      if (req.resultQuery) {
        // 延迟解析：只有数据库筛选模式才访问 countResultRows，全量 mock api/sql 的
        // 旧用例（工作台侧从不走这个分支）不会因缺这个导出而在 setup 期炸掉。
        const countResultQuery = opts.deps?.countResultQuery ?? countResultRows
        const response = await countResultQuery(
          { ...req.resultQuery, executionId: current.executionId },
          current.abortController.signal
        )
        res = response.supported && response.result
          ? response.result
          : { success: false, status: 'error', message: response.reason || '数据库筛选统计失败' }
      } else {
        res = await countRows({
          dataSourceId: req.dataSourceId,
          databaseName: req.databaseName,
          schemaName: req.schemaName,
          sql: req.sql || '',
          executionId: current.executionId,
          timeoutSecs: req.timeoutSecs
        }, current.abortController.signal)
      }
    } catch (e) {
      if (token !== current || !opts.isStillCurrent()) return
      token = null
      // 统计失败只影响总数：结果集、成功状态一概不动，也不弹错误打断用户。
      // abort 是用户自己取消的，不算失败，不该显示"统计失败，点击重试"。
      opts.applyTotal({
        totalRows: undefined,
        totalState: 'unknown',
        countFailed: !isAbortError(e),
        countExecutionId: undefined
      })
      return
    }

    // 换 SQL / 换页 / 关 Tab 之后旧统计的迟到响应必须丢掉。
    if (token !== current || !opts.isStillCurrent()) return
    if (isStaleCount(current.executionId, res)) return
    token = null
    const resolved = resolveCountResult(res)
    opts.applyTotal({
      totalRows: resolved.totalRows,
      totalState: resolved.totalState,
      countFailed: resolved.failed,
      countExecutionId: undefined
    })
  }

  async function cancel() {
    const current = token
    if (!current) return
    token = null
    try {
      await cancelExecution(current.executionId)
    } catch {
      // 服务端可能已经跑完并注销了，取消失败不影响下面断开请求。
    }
    current.abortController.abort()
    if (opts.isStillCurrent() && opts.currentTotalState() === 'calculating') {
      opts.applyTotal({
        totalRows: undefined,
        totalState: 'unknown',
        countFailed: false,
        countExecutionId: undefined
      })
    }
  }

  return { start, cancel, discard, isRunning: () => token !== null }
}
