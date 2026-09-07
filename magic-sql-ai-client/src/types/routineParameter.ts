/**
 * 过程 / 函数参数元数据契约（与后端 RoutineParameterVO 一一对应）。
 *
 * 「诚实降级」原则：数据库无法提供的信息一律为 null / UNKNOWN，
 * 不用 boolean 把「不知道」压成 false。
 */

/** 参数方向。TABLE 是 PostgreSQL RETURNS TABLE 输出列；UNKNOWN 按可输入处理但需提示用户复核 */
export type RoutineParameterMode = 'IN' | 'OUT' | 'INOUT' | 'TABLE' | 'RETURN' | 'UNKNOWN'

/** 默认值已知程度。UNKNOWN = 数据库无法确认，不得当作「有默认值」自动省略 */
export type RoutineDefaultKnowledge = 'YES' | 'NO' | 'UNKNOWN'

/** 后端返回的单个参数元数据 */
export interface RoutineParameter {
  name: string
  dataType?: string | null
  mode?: RoutineParameterMode | null
  ordinal?: number | null
  defaultKnowledge?: RoutineDefaultKnowledge | null
  defaultValue?: string | null
  packageName?: string | null
  overload?: string | null
  subprogramId?: number | null
  maxLength?: number | null
  precision?: number | null
  scale?: number | null
}

/** 表单里的参数：元数据 + 用户输入 */
export interface RoutineParameterValue extends RoutineParameter {
  /** 用户输入的字面量文本 */
  value: string
  /** 显式传 NULL */
  useNull?: boolean
  /** 省略该参数，交给数据库用默认值（仅 defaultKnowledge === 'YES' 时可用） */
  useDefault?: boolean
}

/** 参数方向归一化：不可识别时返回 UNKNOWN，不猜 IN */
export function normalizeRoutineMode(raw: unknown): RoutineParameterMode {
  const mode = String(raw ?? '').toUpperCase().replace(/\s+/g, '')
  if (mode === 'IN') return 'IN'
  if (mode === 'OUT') return 'OUT'
  if (mode === 'INOUT' || mode === 'IN/OUT') return 'INOUT'
  if (mode === 'TABLE') return 'TABLE'
  if (mode === 'RETURN') return 'RETURN'
  return 'UNKNOWN'
}

/** 该参数是否接受输入值：IN / INOUT / UNKNOWN 都需要用户填值 */
export function acceptsRoutineInput(mode?: RoutineParameterMode | null): boolean {
  const m = normalizeRoutineMode(mode)
  return m === 'IN' || m === 'INOUT' || m === 'UNKNOWN'
}

/** 是否可勾选「使用默认值」：只有确知有默认值才允许省略，UNKNOWN 不允许 */
export function canOmitByDefault(parameter: Pick<RoutineParameter, 'defaultKnowledge'>): boolean {
  return parameter.defaultKnowledge === 'YES'
}

/** 是否存在无法自动回收的输出参数（OUT / INOUT / TABLE）；函数 RETURN 值由 SELECT 结果正常返回 */
export function hasUnsupportedOutput(parameters: RoutineParameter[]): boolean {
  return parameters.some(p => {
    const m = normalizeRoutineMode(p.mode)
    return m === 'OUT' || m === 'INOUT' || m === 'TABLE'
  })
}

/** 是否是 P0 未自动处理的复杂类型（REF CURSOR / 对象类型 / 集合类型） */
export function isComplexRoutineType(dataType?: string | null): boolean {
  if (!dataType) return false
  const t = dataType.toUpperCase()
  return t.includes('REF CURSOR') || t.includes('CURSOR') || t.includes('.')
      || t.includes('TABLE') || t.includes('RECORD') || t.includes('XML') || t.includes('CLOB')
      || t.includes('BLOB') || t.includes('ARRAY')
}
