/**
 * 结果集总数状态。
 *
 * 第一页不再等 COUNT 跑完，所以"总数"从一个数字变成了「数字 + 可信度」。这个模块把
 * 相关判断集中成纯函数，方便单测覆盖 —— WorkbenchView 那边挂在 9000 行 SFC 里，
 * 靠 mount 测这些分支不现实。
 */

import type { SqlCountResult, SqlResult, TotalState } from '../../api/sql'

/** 总数已知且精确，可以直接当行数用。 */
export function isTotalKnown(state: TotalState | undefined): boolean {
  return state === 'exact' || state === 'estimated'
}

/**
 * 从一页数据推导精确总数。
 *
 * 这一页没装满就说明后面没有更多行了，总数 = 偏移量 + 本页行数，不需要任何额外查询。
 * 大部分日常查询（结果本来就几十几百行）都会命中这条，COUNT 请求根本发不出去。
 *
 * @returns 能推导时返回精确总数，装满一页（无法判断）时返回 undefined
 */
export function exactTotalFromPage(
  rowCount: number,
  limit: number | undefined,
  offset: number | undefined
): number | undefined {
  if (typeof limit !== 'number' || limit <= 0) return undefined
  if (rowCount >= limit) return undefined
  return (offset ?? 0) + rowCount
}

export interface ResolvedTotal {
  totalRows?: number
  totalState: TotalState
}

/**
 * 归一化后端分页响应里的总数信息。
 *
 * 后端可能压根没返回 totalState（旧版本或非分页路径），这里兜底推导，保证前端拿到的
 * 状态永远是四个合法值之一。
 */
export function resolvePageTotal(
  res: Pick<SqlResult, 'totalRows' | 'totalState' | 'offset' | 'limit'>,
  rowCount: number
): ResolvedTotal {
  if (res.totalState && res.totalRows != null) {
    return { totalRows: Number(res.totalRows), totalState: res.totalState }
  }
  if (res.totalState === 'unknown') {
    // 后端明确说未知：不要在这里自己填数字；页脚未知时只给「统计总数」按钮，
    // 不拿已加载行数冒充总数。
    return { totalRows: undefined, totalState: 'unknown' }
  }
  if (res.totalRows != null) {
    return { totalRows: Number(res.totalRows), totalState: 'exact' }
  }
  const derived = exactTotalFromPage(rowCount, res.limit ?? undefined, res.offset ?? undefined)
  if (derived != null) {
    return { totalRows: derived, totalState: 'exact' }
  }
  return { totalRows: undefined, totalState: 'unknown' }
}

/** 把统计响应转成总数状态。失败/取消都不带数字，调用方据此只更新总数、不动结果集。 */
export function resolveCountResult(res: SqlCountResult): ResolvedTotal & { failed: boolean } {
  if (res.success && res.totalRows != null) {
    return {
      totalRows: Number(res.totalRows),
      totalState: res.totalState ?? 'exact',
      failed: false
    }
  }
  // 取消不是失败：用户自己掐掉的统计不该显示"统计失败，点击重试"。
  const cancelled = res.status === 'cancelled'
  return { totalRows: undefined, totalState: 'unknown', failed: !cancelled }
}

export interface TotalLabelState {
  totalRows?: number
  totalState: TotalState
  /** 已经加载到前端的行数，总数未知时用它兜底显示 */
  loadedRows: number
  /** 统计失败（区别于用户主动取消） */
  countFailed?: boolean
}

/** 结果栏总数文案。总数未知时如实说未知，不拿已加载行数冒充总数。 */
export function formatTotalLabel(state: TotalLabelState, unit = '行'): string {
  const loaded = state.loadedRows.toLocaleString('zh-CN')
  if (state.countFailed) {
    return `已加载 ${loaded} ${unit}，统计失败`
  }
  switch (state.totalState) {
    case 'calculating':
      return `已加载 ${loaded} ${unit}，正在统计总数…`
    case 'exact':
      return state.totalRows != null
        ? `共 ${state.totalRows.toLocaleString('zh-CN')} ${unit}`
        : `已加载 ${loaded} ${unit}`
    case 'estimated':
      return state.totalRows != null
        ? `共 ${state.totalRows.toLocaleString('zh-CN')}+ ${unit}`
        : `已加载 ${loaded} ${unit}`
    default:
      return `已加载 ${loaded} ${unit}，总数未知`
  }
}

/**
 * 分页组件的 total。
 *
 * 总数未知时不能填已加载行数 —— 那会让分页器算出"只有一页"，把下一页按钮禁掉，
 * 用户就再也翻不下去了。这里多报一行，保证"下一页"可点。
 */
export function paginationTotal(state: TotalLabelState): number {
  if (isTotalKnown(state.totalState) && state.totalRows != null) {
    return state.totalRows
  }
  return state.loadedRows + 1
}

/**
 * 是否需要发统计请求。
 *
 * 总数已经精确（含从不完整页推导出来的）就不必再统计；只有确实未知、且用户开了自动统计
 * 或手动点了统计时才发。
 */
export function shouldRequestCount(
  state: Pick<TotalLabelState, 'totalState'>,
  opts: { auto: boolean; manual?: boolean }
): boolean {
  if (state.totalState !== 'unknown') return false
  return opts.manual === true || opts.auto
}

/**
 * 统计响应是否已经过期。
 *
 * 切 SQL、切连接、切库或重新执行都会换一个 executionId，旧统计的迟到响应必须丢掉，
 * 否则会把上一条 SQL 的总数写到当前结果上。
 */
export function isStaleCount(
  expectedExecutionId: string | null | undefined,
  res: Pick<SqlCountResult, 'executionId'>
): boolean {
  if (!expectedExecutionId) return true
  if (!res.executionId) return false
  return res.executionId !== expectedExecutionId
}
