/**
 * 过程 / 函数调用 SQL 生成（纯函数，无 Vue 依赖，可独立单测）。
 *
 * P0-C 支持边界（超出边界一律显式提示，不生成"看起来能跑"的 SQL）：
 * - 覆盖：独立过程；IN 参数；Oracle 默认参数省略；schema 限定调用；NULL；数字 / 字符串 / Boolean-bit。
 * - 不覆盖：Oracle OUT/INOUT 回收；Oracle REF CURSOR；SQL Server OUTPUT 变量回收；
 *   Package 内重载过程；函数返回值复杂类型。
 */
import { isOracleFamily, q } from './ddlGenerator'
import {
  acceptsRoutineInput,
  canOmitByDefault,
  isComplexRoutineType,
  normalizeRoutineMode,
} from '../types/routineParameter'
import type { RoutineParameterMode, RoutineParameterValue } from '../types/routineParameter'

export interface BuildRoutineExecutionSqlOptions {
  dbType: string
  schemaName?: string
  routineName: string
  packageName?: string
  parameters: RoutineParameterValue[]
  /** 对象类型：函数走 SELECT / 赋值形态，过程走 CALL / EXEC / PL/SQL Block */
  objectKind?: 'procedure' | 'function'
}

/**
 * 归一化方言标识：后端返回 `oceanbase_oracle`，部分历史配置写成 `SQL Server` / `sql-server`，
 * 统一去掉分隔符后再比较，避免同一数据库落到不同分支。
 */
function normalizeDbType(dbType?: string): string {
  return (dbType ?? '').toUpperCase().replace(/[\s_-]/g, '')
}

export function isOracleDialect(dbType?: string): boolean {
  if (!dbType) return false
  // 复用 ddlGenerator 的方言口径（ORACLE / OCEANBASE_ORACLE / DM），仅补齐分隔符差异
  return isOracleFamily(dbType) || ['ORACLE', 'OCEANBASEORACLE', 'DM'].includes(normalizeDbType(dbType))
}

export function isSqlServerDialect(dbType?: string): boolean {
  if (!dbType) return false
  return normalizeDbType(dbType) === 'SQLSERVER'
}

/** schema.package.routine 分段引用；缺失段自动跳过 */
export function qualifiedRoutineName(options: Pick<BuildRoutineExecutionSqlOptions,
  'dbType' | 'schemaName' | 'routineName' | 'packageName'>): string {
  const parts: string[] = []
  if (options.schemaName) parts.push(q(options.schemaName, options.dbType))
  if (options.packageName) parts.push(q(options.packageName, options.dbType))
  parts.push(q(options.routineName, options.dbType))
  return parts.join('.')
}

/** 该参数最终是否出现在调用实参里 */
export function shouldIncludeParameter(parameter: RoutineParameterValue): boolean {
  if (normalizeRoutineMode(parameter.mode) === 'RETURN') return false
  // 只有确知有默认值（YES）才允许省略；UNKNOWN 一律照常传，避免生成语义不同的调用
  if (parameter.useDefault && canOmitByDefault(parameter)) return false
  return acceptsRoutineInput(parameter.mode)
}

/** 单个实参的 SQL 字面量 */
export function routineParameterSqlValue(dbType: string, parameter: RoutineParameterValue): string {
  if (parameter.useNull) return 'NULL'
  const raw = parameter.value ?? ''
  if (raw.trim() === '') return 'NULL'
  if (looksLikeNumericType(parameter.dataType)) return raw.trim()
  if (looksLikeBooleanType(parameter.dataType)) return normalizeBooleanLiteral(raw, dbType)
  return quoteSqlString(raw)
}

/**
 * 省略了中间默认参数后，后续实参必须用命名参数，否则会按位置错位绑定。
 * 仅 Oracle 系支持 `=>` 命名实参；且所有参数都必须有名字才能切换。
 */
export function shouldUseNamedArguments(dbType: string, sorted: RoutineParameterValue[]): boolean {
  if (!isOracleDialect(dbType)) return false
  let omitted = false
  for (const parameter of sorted) {
    if (parameter.useDefault && canOmitByDefault(parameter) && acceptsRoutineInput(parameter.mode)) {
      omitted = true
      continue
    }
    if (omitted && shouldIncludeParameter(parameter)) {
      return sorted.every(p => !!p.name)
    }
  }
  return false
}

/** 生成调用 SQL；不支持的方言返回可编辑的手工模板注释 */
export function buildRoutineExecutionSql(options: BuildRoutineExecutionSqlOptions): string {
  const routine = qualifiedRoutineName(options)
  const sorted = [...(options.parameters ?? [])].sort((a, b) => (a.ordinal ?? 0) - (b.ordinal ?? 0))
  const included = sorted.filter(shouldIncludeParameter)
  const named = shouldUseNamedArguments(options.dbType, sorted)
  const warnings = routineExecutionWarnings(sorted, options.dbType)
  const prefix = warnings.length ? warnings.map(w => `-- ${w}`).join('\n') + '\n' : ''

  // 函数走 SELECT 形态：Oracle 系必须带 FROM DUAL，否则语法错
  if (options.objectKind === 'function') {
    const args = included
      .map(p => (named ? oracleArgumentSql(options.dbType, p, true) : routineParameterSqlValue(options.dbType, p)))
      .join(', ')
    const call = `SELECT ${routine}(${args}) AS result`
    return prefix + (isOracleDialect(options.dbType) ? `${call} FROM DUAL;` : `${call};`)
  }

  if (isSqlServerDialect(options.dbType)) {
    const args = included
      .map(p => `${sqlServerParameterName(p.name)} = ${routineParameterSqlValue(options.dbType, p)}`)
      .join(', ')
    return prefix + (args ? `EXEC ${routine} ${args};` : `EXEC ${routine};`)
  }

  if (isOracleDialect(options.dbType)) {
    const args = included.map(p => oracleArgumentSql(options.dbType, p, named))
    if (args.length === 0) {
      return prefix + `BEGIN\n  ${routine}();\nEND;`
    }
    return prefix + `BEGIN\n  ${routine}(\n    ${args.join(',\n    ')}\n  );\nEND;`
  }

  const args = included.map(p => routineParameterSqlValue(options.dbType, p)).join(', ')
  return prefix + `CALL ${routine}(${args});`
}

/**
 * 生成 SQL 前置提示：P0 未自动处理的能力全部显式说明，
 * 避免用户以为 OUT / REF CURSOR 已经被回收。
 */
export function routineExecutionWarnings(parameters: RoutineParameterValue[], dbType: string): string[] {
  const warnings: string[] = []
  const modes = new Set<RoutineParameterMode>(parameters.map(p => normalizeRoutineMode(p.mode)))
  const outputNames = parameters
    .filter(p => {
      const m = normalizeRoutineMode(p.mode)
      return m === 'OUT' || m === 'INOUT' || m === 'TABLE'
    })
    .map(p => p.name)
  if (outputNames.length) {
    warnings.push(isSqlServerDialect(dbType)
      ? `以下 OUTPUT 参数当前不自动回收，请手工补 OUTPUT 变量：${outputNames.join('、')}`
      : `以下 OUT / IN OUT / TABLE 参数当前不自动回收，请手工补声明与输出：${outputNames.join('、')}`)
  }
  if (modes.has('UNKNOWN')) {
    warnings.push('存在方向未知的参数，已按输入参数处理，执行前请检查生成 SQL')
  }
  const complex = parameters.filter(p => isComplexRoutineType(p.dataType)).map(p => p.name)
  if (complex.length) {
    warnings.push(`以下参数为复杂类型，未自动生成字面量，请手工编辑：${complex.join('、')}`)
  }
  return warnings
}

/**
 * 参数元数据取不到时的手工 SQL 降级模板。
 * 留 `<param1>` 占位而不是空括号，提示用户"这里需要补实参"。
 */
export function buildManualRoutineTemplate(options: Pick<BuildRoutineExecutionSqlOptions,
  'dbType' | 'schemaName' | 'routineName' | 'packageName' | 'objectKind'>): string {
  const routine = qualifiedRoutineName(options)
  const hint = '-- 参数元数据不可用，已降级为手工模板，请自行补全实参'
  const placeholder = '<param1>'
  if (options.objectKind === 'function') {
    const call = `SELECT ${routine}(${placeholder}) AS result`
    return `${hint}\n${isOracleDialect(options.dbType) ? `${call} FROM DUAL;` : `${call};`}`
  }
  if (isSqlServerDialect(options.dbType)) {
    return `${hint}\nEXEC ${routine} ${placeholder};`
  }
  if (isOracleDialect(options.dbType)) {
    return `${hint}\nBEGIN\n  ${routine}(${placeholder});\nEND;`
  }
  return `${hint}\nCALL ${routine}(${placeholder});`
}

function sqlServerParameterName(name: string): string {
  return name.startsWith('@') ? name : `@${name}`
}

function oracleArgumentSql(dbType: string, parameter: RoutineParameterValue, named: boolean): string {
  const value = routineParameterSqlValue(dbType, parameter)
  if (!named) return value
  return `${q(parameter.name, dbType)} => ${value}`
}

function quoteSqlString(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}

function looksLikeNumericType(dataType?: string | null): boolean {
  if (!dataType) return false
  return /\b(bigint|int|integer|smallint|tinyint|serial|number|numeric|decimal|dec|float|double|real|money)\b/i.test(dataType)
}

function looksLikeBooleanType(dataType?: string | null): boolean {
  if (!dataType) return false
  return /\b(bool|boolean|bit)\b/i.test(dataType)
}

function normalizeBooleanLiteral(value: string, dbType: string): string {
  const normalized = value.trim().toLowerCase()
  const truthy = ['true', 't', 'yes', 'y', '1'].includes(normalized)
  const falsy = ['false', 'f', 'no', 'n', '0'].includes(normalized)
  if (!truthy && !falsy) return quoteSqlString(value)
  if (isSqlServerDialect(dbType)) return truthy ? '1' : '0'
  return truthy ? 'TRUE' : 'FALSE'
}
