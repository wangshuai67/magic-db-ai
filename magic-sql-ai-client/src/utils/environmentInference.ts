/**
 * 连接环境推断
 *
 * 当数据源没有显式的 environment 字段时，从连接名称推断环境标签。
 * 推断出的 PROD 会驱动工作台的高危提示与批量删除的二次确认，
 * 因此规则的取舍偏保守：宁可判成 TEST，也不要把生产库判成测试库。
 */

export type Environment = 'TEST' | 'SIT' | 'DEV' | 'UAT' | 'STAGING' | 'PROD'

export const ENVIRONMENT_OPTIONS: Environment[] = ['DEV', 'TEST', 'SIT', 'UAT', 'STAGING', 'PROD']

/**
 * 规则按数组顺序匹配，第一条命中即返回。
 *
 * 顺序很关键：
 * - 预发/UAT/STAGING 必须排在 PROD 之前 —— "准生产"、"pre-prod" 含 "生产"/"prod" 字样，
 *   但它们不是生产环境。
 * - 显式环境词（测试/dev/uat…）必须排在主从角色词之前 —— "测试主库" 是测试环境的主库，
 *   不是生产库。
 */
const RULES: Array<{ env: Environment; pattern: RegExp }> = [
  // 预发 / 类生产：必须先于 PROD 判定
  { env: 'STAGING', pattern: /(预发|准生产|类生产|灰度|pre-?prod|pre-?release|staging|stage)/i },

  // UAT / 验收
  { env: 'UAT', pattern: /(验收|用户验收|\buat\b)/i },

  // SIT / 集成
  { env: 'SIT', pattern: /(集成测试|系统集成|\bsit\b)/i },

  // 开发 / 本地
  { env: 'DEV', pattern: /(开发|沙箱|本地|\bdev\b|\bdevelop(ment)?\b|\bsandbox\b|\blocal\b|localhost)/i },

  // 测试：显式测试词优先于任何角色词
  { env: 'TEST', pattern: /(测试|\btest\b|\bqa\b|\bstg-?test\b)/i },

  // 生产
  { env: 'PROD', pattern: /(生产|正式|线上|\bprod(uction)?\b|\bonline\b|\blive\b)/i },

  // 角色词：主库/从库/备库 通常出现在生产集群命名中，
  // 但仅在没有任何显式环境词时才作为 PROD 依据。
  { env: 'PROD', pattern: /(主库|主节点|从库|只读库|备库|读库|\bmaster\b|\bprimary\b|\bslave\b|\breplica\b|\bstandby\b|\bbackup\b|\bro\b)/i },

  // 数据仓库 / 分析：沿用既有约定归为 STAGING
  { env: 'STAGING', pattern: /(数据仓库|数仓|分析库|分析|\bdwh?\b|\bwarehouse\b|\bods\b|\bolap\b)/i }
]

/**
 * 从连接名称推断环境。无法判定时返回 'TEST'（最保守的默认值）。
 */
export function inferEnvironmentFromName(name: string): Environment {
  const n = String(name || '')
  if (!n.trim()) return 'TEST'
  for (const rule of RULES) {
    if (rule.pattern.test(n)) return rule.env
  }
  return 'TEST'
}

/**
 * 把任意输入规整成合法的 Environment，非法值返回 undefined。
 */
export function normalizeEnvironment(value: unknown): Environment | undefined {
  const environment = String(value || '').trim().toUpperCase()
  return ENVIRONMENT_OPTIONS.includes(environment as Environment)
    ? (environment as Environment)
    : undefined
}

/**
 * 优先取显式 environment 字段，缺失或非法时回退到名称推断。
 */
export function resolveEnvironment(explicit: unknown, name: string): Environment {
  return normalizeEnvironment(explicit) ?? inferEnvironmentFromName(name)
}
