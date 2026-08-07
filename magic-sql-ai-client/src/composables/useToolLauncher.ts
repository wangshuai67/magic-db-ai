import { computed, type Ref } from 'vue'
import { TOOL_CATALOG } from '../tool-center/catalog'
import { inferredWorkbenchToolScopes } from '../tool-center/workbench-context'
import { translateOr } from '../utils/i18nText'
import type {
  PluginToolLike,
  ToolCategory,
  ToolCategoryKey,
  ToolItem,
  ToolLaunchType,
  ToolStatus,
  ToolSurface,
} from '../tool-center/types'

const TOOL_CATEGORIES = new Set<ToolCategoryKey>(['data', 'structure', 'ops', 'aibi', 'xinchuang'])
const PLUGIN_LAUNCH_TYPES = new Set<ToolLaunchType>(['page', 'dialog', 'embedded', 'external'])

export function isToolVisibleOnSurface(tool: ToolItem, surface: ToolSurface) {
  return !tool.surfaces?.length || tool.surfaces.includes(surface)
}

export function normalizePluginTool(tool: PluginToolLike): ToolItem {
  const category = TOOL_CATEGORIES.has(tool.category as ToolCategoryKey)
    ? tool.category as ToolCategoryKey
    : 'aibi'
  const launchType = PLUGIN_LAUNCH_TYPES.has(tool.launchType as ToolLaunchType)
    ? tool.launchType as ToolLaunchType
    : 'external'

  const normalized: ToolItem = {
    id: tool.id,
    name: tool.name,
    description: tool.description || '',
    iconName: tool.iconName || 'tools',
    category,
    status: tool.status === 'dev' ? 'dev' : 'live',
    launchType,
    surfaces: ['launcher'],
    route: tool.route,
    dialogKey: tool.dialogKey,
    embeddedKey: tool.embeddedKey,
    pluginKey: tool.pluginKey,
    remoteUrl: tool.remoteUrl,
    contextScopes: tool.contextScopes,
  }
  if (!normalized.contextScopes?.length) {
    normalized.contextScopes = inferredWorkbenchToolScopes(normalized)
  }
  return normalized
}

export function getToolStatusLabel(status: ToolStatus) {
  return status === 'live'
    ? translateOr('tools.statusLive', '已上线')
    : translateOr('tools.statusDev', '未发布')
}

/**
 * 取工具展示名。内置工具走 `nameKey`，插件工具没有 key（名字来自服务端，不该翻译），
 * 直接回落到 `name`。
 */
export function getToolName(tool: ToolItem) {
  return translateOr(tool.nameKey || '', tool.name)
}

export function getToolDescription(tool: ToolItem) {
  return translateOr(tool.descKey || '', tool.description)
}

export function getToolCategoryLabel(category: ToolCategory) {
  return translateOr(category.labelKey || '', category.label)
}

export function useToolLauncher(
  surface: ToolSurface,
  searchText: Ref<string>,
  extraTools?: Ref<readonly ToolItem[]>,
) {
  const surfaceTools = computed(() => TOOL_CATALOG.filter(tool => isToolVisibleOnSurface(tool, surface)))

  const allTools = computed(() => {
    const builtInIds = new Set(TOOL_CATALOG.map(tool => tool.id))
    const extras = (extraTools?.value || []).filter(tool => (
      isToolVisibleOnSurface(tool, surface) && !builtInIds.has(tool.id)
    ))
    return [...surfaceTools.value, ...extras]
  })

  function filteredTools(category: ToolCategoryKey) {
    const query = searchText.value.trim().toLowerCase()
    return allTools.value.filter(tool => {
      if (tool.category !== category) return false
      if (!query) return true
      // 同时匹配当前语言的译文和中文兜底，切到英文后中文关键字依然搜得到。
      const haystack = [
        getToolName(tool),
        getToolDescription(tool),
        tool.name,
        tool.description,
      ].join(' ').toLowerCase()
      return haystack.includes(query)
    })
  }

  return {
    surfaceTools,
    allTools,
    filteredTools,
  }
}
