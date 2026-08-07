/**
 * 结果运行（result run）的纯函数工具。
 *
 * 这里只做「算」，不碰 store、不碰 Vue 响应式：store 负责把算出来的结果写回 tab。
 * 拆出来的目的是让淘汰策略和相邻选择这类容易写错的逻辑能被单测直接盯住。
 */

import type { QueryResultRun, SqlRunStatus, WorkbenchBrowserResult } from '../../types/workbench'

/** 结果运行数量上限的可填区间。上限只是挡住误输入的天文数字，真正的约束是内存。 */
export const MAX_RESULT_RUNS_MIN = 1
export const MAX_RESULT_RUNS_MAX = 50

/**
 * 默认保留 5 个结果运行。
 *
 * 再多的收益递减（很少有人回头翻第 6 次执行），而每个运行都攥着一整页结果集，
 * 大表下单个运行就是几十 MB —— 上限就是拿内存换「回头看一眼」的能力。
 */
export const DEFAULT_MAX_RESULT_RUNS = 5

/** SQL 摘要长度：够看出这是哪条语句，又不至于把 tooltip 撑成一屏。 */
const SQL_PREVIEW_MAX = 120

/** 把 SQL 压成单行摘要，用于结果标签的 tooltip。 */
export function buildSqlPreview(sql: string, max = SQL_PREVIEW_MAX): string {
  const flat = String(sql ?? '').replace(/\s+/g, ' ').trim()
  if (flat.length <= max) return flat
  return `${flat.slice(0, max - 1)}…`
}

/** 下一个序号 = 现有最大序号 + 1。关闭中间的结果不会让序号回退。 */
export function nextResultRunSequence(runs: readonly QueryResultRun[]): number {
  let max = 0
  for (const run of runs) {
    if (run.sequence > max) max = run.sequence
  }
  return max + 1
}

export interface CreateResultRunOpts {
  id: string
  sequence: number
  sql: string
  database?: string
  executionId?: string
  startedAt?: number
  status?: SqlRunStatus
  titlePrefix?: string
}

export function createResultRun(opts: CreateResultRunOpts): QueryResultRun {
  const prefix = opts.titlePrefix ?? '结果'
  return {
    id: opts.id,
    sequence: opts.sequence,
    title: `${prefix} ${opts.sequence}`,
    executionId: opts.executionId,
    sql: opts.sql,
    sqlPreview: buildSqlPreview(opts.sql),
    database: opts.database,
    startedAt: opts.startedAt ?? Date.now(),
    status: opts.status ?? 'running',
    resultSets: [],
    activeResultSetIndex: 0,
    executionMessages: []
  }
}

/** 运行是否已经拿到可展示的数据（用来判断「空运行」，比如刚开始执行还没回来）。 */
export function resultRunHasPayload(run: QueryResultRun | null | undefined): boolean {
  if (!run) return false
  return !!run.result || run.resultSets.length > 0
}

/**
 * 这个运行能不能被淘汰。
 *
 * 活动中、运行中、固定的、正在导出/编辑的都不能动 —— 淘汰这些会让用户正在看的
 * 或正在改的数据凭空消失，比多占一点内存严重得多。
 */
export function isResultRunEvictable(
  run: QueryResultRun,
  ctx: { activeRunId?: string | null }
): boolean {
  if (run.id === ctx.activeRunId) return false
  if (run.status === 'running') return false
  if (run.pinned) return false
  if (run.busy) return false
  return true
}

/**
 * 按 LRU 挑出需要淘汰的运行 id。
 *
 * 「最近使用」这里用 `startedAt` 排序：结果运行是一次性归档，不像缓存那样反复读写，
 * 谁先执行谁先出局就是用户预期的顺序。受保护的运行不计入淘汰名单，但仍占用配额 ——
 * 否则固定 5 个结果之后就永远淘汰不动，反而会把新结果挤掉。
 */
export function selectEvictableResultRunIds(
  runs: readonly QueryResultRun[],
  maxRuns: number,
  ctx: { activeRunId?: string | null }
): string[] {
  const limit = Math.max(MAX_RESULT_RUNS_MIN, Math.floor(maxRuns) || MAX_RESULT_RUNS_MIN)
  if (runs.length <= limit) return []

  const evictable = runs
    .filter(run => isResultRunEvictable(run, ctx))
    .sort((a, b) => a.startedAt - b.startedAt || a.sequence - b.sequence)

  const overflow = runs.length - limit
  return evictable.slice(0, Math.min(overflow, evictable.length)).map(run => run.id)
}

/**
 * 关掉某个运行之后该选谁。
 *
 * 优先选原位置上的那个（也就是右邻居），没有右邻居就退到左邻居 —— 和关闭编辑器
 * 标签页的手感一致。全都没了返回 null，由调用方清空投影。
 */
export function pickAdjacentResultRunId(
  runs: readonly QueryResultRun[],
  removedIndex: number
): string | null {
  if (runs.length === 0) return null
  const idx = Math.min(Math.max(removedIndex, 0), runs.length - 1)
  return runs[idx]?.id ?? null
}

export interface ResultRunProjection {
  resultState: WorkbenchBrowserResult
  resultSets: WorkbenchBrowserResult[]
  activeResultSetIndex: number
  executionMessages: QueryResultRun['executionMessages']
}

/**
 * 把一个运行的数据投影回 tab 的扁平结果字段。
 *
 * 扁平字段仍然是唯一渲染源，结果运行只是归档层 —— 这样结果栏、数据网格、导出、
 * 编辑这些既有逻辑一行都不用改，就能支持多结果标签。
 */
export function projectResultRun(
  run: QueryResultRun | null | undefined,
  fallback: () => WorkbenchBrowserResult
): ResultRunProjection {
  if (!run) {
    return { resultState: fallback(), resultSets: [], activeResultSetIndex: 0, executionMessages: [] }
  }
  const sets = run.resultSets
  const idx = sets.length > 0 ? Math.min(Math.max(run.activeResultSetIndex, 0), sets.length - 1) : 0
  return {
    resultState: sets[idx] ?? run.result ?? fallback(),
    resultSets: sets,
    activeResultSetIndex: idx,
    executionMessages: run.executionMessages
  }
}
