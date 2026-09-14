import { defineStore } from 'pinia'
import { ref, computed, watch } from 'vue'
import { getSettings, updateSettings } from '../api/settings'

export interface KeyBinding {
  ctrlKey?: boolean
  shiftKey?: boolean
  altKey?: boolean
  key: string
}

export interface ShortcutDefinition {
  id: string
  group: string
  label: string
  defaultBinding: KeyBinding
  scope: 'monaco' | 'global' | 'component'
}

const STORAGE_KEY = 'shortcuts.overrides'

export const definitions: ShortcutDefinition[] = [
  { id: 'sql.runCurrent', group: 'SQL 编辑器', label: '运行当前语句', defaultBinding: { ctrlKey: true, key: 'Enter' }, scope: 'monaco' },
  { id: 'sql.runAll', group: 'SQL 编辑器', label: '运行全部', defaultBinding: { ctrlKey: true, shiftKey: true, key: 'Enter' }, scope: 'monaco' },
  { id: 'sql.runAllF5', group: 'SQL 编辑器', label: '运行全部 (F5)', defaultBinding: { key: 'F5' }, scope: 'monaco' },
  { id: 'sql.runInNewResultTab', group: 'SQL 编辑器', label: '在新结果标签执行', defaultBinding: { ctrlKey: true, altKey: true, key: 'Enter' }, scope: 'monaco' },
  { id: 'sql.save', group: 'SQL 编辑器', label: '保存', defaultBinding: { ctrlKey: true, key: 'S' }, scope: 'monaco' },
  { id: 'sql.format', group: 'SQL 编辑器', label: '格式化', defaultBinding: { ctrlKey: true, shiftKey: true, key: 'F' }, scope: 'monaco' },
  { id: 'sql.duplicateLine', group: 'SQL 编辑器', label: '复制当前行', defaultBinding: { ctrlKey: true, key: 'D' }, scope: 'monaco' },
  { id: 'ai.inlineGenerate', group: 'AI 助手', label: 'AI 生成 SQL', defaultBinding: { ctrlKey: true, key: 'K' }, scope: 'monaco' },
  { id: 'workbench.switchRecentTab', group: '工作台', label: '切换最近标签', defaultBinding: { ctrlKey: true, key: 'Tab' }, scope: 'global' },
  // 注意：这里曾有 { id: 'global.commandPalette', defaultBinding: Ctrl+K }。命令面板
  // 从未实现（MainLayout.vue 里的注册仍是注释），却和 'ai.inlineGenerate' 抢同一个键：
  // 设置页把 Ctrl+K 标成「命令面板」（与编辑器里的实际行为矛盾），
  // 且 findCollisions 会判定冲突，导致用户无法把 Ctrl+K 显式绑给 AI 生成 SQL。
  // 若将来真做命令面板，用 Ctrl+Shift+P，不要再占 Ctrl+K。
  { id: 'workbench.refreshTree', group: '工作台', label: '刷新对象树', defaultBinding: { altKey: true, key: 'F5' }, scope: 'component' },
  // Component-scoped: handled by the owning component
  { id: 'ai.send', group: 'AI 助手', label: '发送消息', defaultBinding: { key: 'Enter' }, scope: 'component' },
  { id: 'ai.newline', group: 'AI 助手', label: '换行', defaultBinding: { shiftKey: true, key: 'Enter' }, scope: 'component' },
]

// Debounce helper for backend save
function debounce<T extends (...args: any[]) => void>(fn: T, ms: number) {
  let timer: ReturnType<typeof setTimeout> | null = null
  return (...args: Parameters<T>) => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => fn(...args), ms)
  }
}

export const useShortcutStore = defineStore('shortcuts', () => {
  const overrides = ref<Record<string, KeyBinding>>({})

  const effectiveBindings = computed(() => {
    const map: Record<string, KeyBinding> = {}
    for (const d of definitions) {
      map[d.id] = overrides.value[d.id] ?? d.defaultBinding
    }
    return map
  })

  function getBinding(id: string): KeyBinding {
    const definition = definitions.find(d => d.id === id)
    return overrides.value[id] ?? definition?.defaultBinding ?? { key: '' }
  }

  function setBinding(id: string, binding: KeyBinding) {
    overrides.value = { ...overrides.value, [id]: binding }
  }

  function resetBinding(id: string) {
    const next = { ...overrides.value }
    delete next[id]
    overrides.value = next
  }

  function resetAll() {
    overrides.value = {}
  }

  function bindingLabel(b: KeyBinding): string {
    const parts: string[] = []
    if (b.ctrlKey) parts.push('Ctrl')
    if (b.shiftKey) parts.push('Shift')
    if (b.altKey) parts.push('Alt')
    parts.push(b.key.length === 1 ? b.key.toUpperCase() : b.key)
    return parts.join('+')
  }

  function bindingParts(b: KeyBinding): string[] {
    const parts: string[] = []
    if (b.ctrlKey) parts.push('Ctrl')
    if (b.shiftKey) parts.push('Shift')
    if (b.altKey) parts.push('Alt')
    parts.push(b.key.length === 1 ? b.key.toUpperCase() : b.key)
    return parts
  }

  function eventToBinding(e: KeyboardEvent): KeyBinding {
    return {
      ctrlKey: e.ctrlKey || e.metaKey,
      shiftKey: e.shiftKey,
      altKey: e.altKey,
      // 单字符统一大写存储：KeyboardEvent.key 在没按 Shift 时给的是 'k'，
      // 而 bindingLabel 显示成 'K'、Monaco 键位表也按 'K' 查，
      // 直接存字面量会让改键后的绑定查不到 KeyCode（只剩修饰键）。
      key: e.key.length === 1 ? e.key.toUpperCase() : e.key
    }
  }

  function hasCollision(a: KeyBinding, b: KeyBinding): boolean {
    return (a.ctrlKey === b.ctrlKey)
      && (a.shiftKey === b.shiftKey)
      && (a.altKey === b.altKey)
      && a.key.toLowerCase() === b.key.toLowerCase()
  }

  function findCollisions(id: string, binding: KeyBinding): ShortcutDefinition[] {
    return definitions.filter(d => d.id !== id && hasCollision(binding, getBinding(d.id)))
  }

  async function init() {
    // Try load from backend first
    let loadedFromBackend = false
    try {
      const res = await getSettings('shortcuts')
      // request 拦截器已解包为 res.data（裸 JSON 字符串）；兼容旧 mock 的 { data } 形状
      const jsonStr = typeof res === 'string' ? res : ((res as any)?.data ?? '{}')
      const json = JSON.parse(jsonStr)
      if (Object.keys(json).length > 0) {
        overrides.value = json
        loadedFromBackend = true
      }
    } catch {
      // Backend unavailable, fallback to localStorage
    }

    if (!loadedFromBackend) {
      const raw = localStorage.getItem(STORAGE_KEY)
      if (raw) {
        try { overrides.value = JSON.parse(raw) } catch { /* ignore */ }
      }
    }
  }

  // Backend save (debounced 500ms)
  const saveToBackend = debounce(async (v: Record<string, KeyBinding>) => {
    try {
      await updateSettings(JSON.stringify(v), 'shortcuts')
    } catch {
      // Silently ignore backend save errors
    }
  }, 500)

  watch(overrides, v => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(v))
    saveToBackend(v)
  }, { deep: true })

  return {
    definitions,
    overrides,
    effectiveBindings,
    getBinding,
    setBinding,
    resetBinding,
    resetAll,
    bindingLabel,
    bindingParts,
    eventToBinding,
    hasCollision,
    findCollisions,
    init
  }
})
