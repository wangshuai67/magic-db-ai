export type ToolCategoryKey = 'data' | 'structure' | 'ops' | 'aibi' | 'xinchuang'

export type ToolStatus = 'live' | 'dev'

export type ToolLaunchType = 'page' | 'dialog' | 'embedded' | 'external' | 'ai'

export type ToolSurface = 'launcher' | 'page'

export type WorkbenchToolScope =
  | 'connection'
  | 'database'
  | 'schema'
  | 'table'
  | 'view'
  | 'function'
  | 'procedure'
  | 'trigger'
  | 'query'
  | 'redis-database'
  | 'redis-key'
  | 'kafka-cluster'
  | 'kafka-topic'
  | 'kafka-consumer-group'

export type ToolAiAction = 'syncStrategy' | 'compareDiff' | 'generatorRules'

export interface ToolCategory {
  key: ToolCategoryKey
  /** 兜底中文标签；i18n 缺 key 或未装 i18n 时直接用它。 */
  label: string
  /** i18n key，渲染时优先取；缺失则回落到 `label`。 */
  labelKey?: string
}

export interface ToolItem {
  id: string
  /**
   * 兜底中文名。注意：`e2e/tests/05-tool-visual-audit.spec.ts` 直接拿这个字段
   * 与界面渲染结果做比对，所以它必须与 zh-CN 词条逐字一致，改名要两边一起改。
   */
  name: string
  description: string
  /** i18n key，渲染时优先取；缺失则回落到 `name` / `description`。 */
  nameKey?: string
  descKey?: string
  iconName: string
  category: ToolCategoryKey
  status: ToolStatus
  launchType: ToolLaunchType
  surfaces?: readonly ToolSurface[]
  /** Object-tree scopes where this tool can be launched with the selected node as context. */
  contextScopes?: readonly WorkbenchToolScope[]
  route?: string
  dialogKey?: string
  embeddedKey?: string
  aiAction?: ToolAiAction
  pluginKey?: string
  remoteUrl?: string
}

export interface PluginToolLike {
  id: string
  name: string
  description?: string
  iconName?: string
  category?: string
  status?: string
  launchType?: string
  route?: string
  dialogKey?: string
  embeddedKey?: string
  pluginKey?: string
  remoteUrl?: string
  contextScopes?: readonly WorkbenchToolScope[]
}
