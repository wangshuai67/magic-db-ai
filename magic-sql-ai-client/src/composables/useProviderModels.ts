import { ref, computed } from 'vue'
import {
  fetchProviderModels,
  getProviderPresets,
  type AiProviderPreset,
  type ProviderModelsQuery,
  type ProviderModelsResult
} from '@/api/ai'

/** 后端返回可能被 Result<T> 包一层，也可能已被拦截器解包 */
function unwrap<T>(res: any, fallback: T): T {
  return (res?.data ?? res ?? fallback) as T
}

/**
 * 供应商模型候选：以供应商实时 /models 接口为准，拿不到时退回后端内置目录。
 *
 * 之前前端写死了一份跨供应商的模型清单，编辑 DeepSeek 也能选出 gpt-4o，
 * 保存后调用直接被供应商拒绝。这里改成按 providerKey 取候选。
 */
export function useProviderModels() {
  const presets = ref<AiProviderPreset[]>([])
  const presetsLoaded = ref(false)

  const modelOptions = ref<string[]>([])
  const modelsLoading = ref(false)
  /** remote = 供应商实时返回；fallback = 内置候选；'' = 还没查过 */
  const modelsSource = ref<'' | 'remote' | 'fallback'>('')
  const modelsMessage = ref('')

  const isFallback = computed(() => modelsSource.value === 'fallback')

  async function loadPresets(force = false) {
    if (presetsLoaded.value && !force) return presets.value
    try {
      const res = await getProviderPresets()
      presets.value = unwrap<AiProviderPreset[]>(res, [])
      presetsLoaded.value = true
    } catch {
      presets.value = []
    }
    return presets.value
  }

  function presetOf(providerKey?: string): AiProviderPreset | undefined {
    if (!providerKey) return undefined
    const key = providerKey.trim().toLowerCase()
    return presets.value.find(p => p.providerKey.toLowerCase() === key)
  }

  /**
   * 拉取候选模型。keepCurrent 传入表单里已选的模型，保证它始终在候选里，
   * 否则 el-select 会显示成空白，看起来像"模型被清掉了"。
   */
  async function loadModels(query: ProviderModelsQuery, keepCurrent?: string): Promise<string[]> {
    if (!query.providerKey && !query.id) {
      modelOptions.value = mergeCurrent([], keepCurrent)
      modelsSource.value = ''
      modelsMessage.value = ''
      return modelOptions.value
    }

    modelsLoading.value = true
    try {
      const res = await fetchProviderModels(query)
      const result = unwrap<ProviderModelsResult | null>(res, null)
      const models = Array.isArray(result?.models) ? result!.models : []
      modelOptions.value = mergeCurrent(models, keepCurrent)
      modelsSource.value = result?.source === 'remote' ? 'remote' : 'fallback'
      modelsMessage.value = result?.message || ''
    } catch (e: any) {
      // 拉取失败不该挡住编辑：退回预设里的兜底清单
      const preset = presetOf(query.providerKey)
      modelOptions.value = mergeCurrent(preset?.fallbackModels ?? [], keepCurrent)
      modelsSource.value = 'fallback'
      modelsMessage.value = e?.message || '获取模型列表失败，以下为内置候选'
    }
    modelsLoading.value = false
    return modelOptions.value
  }

  function mergeCurrent(models: string[], current?: string): string[] {
    const list = models.filter(m => !!m)
    if (current && !list.includes(current)) {
      return [current, ...list]
    }
    return list
  }

  function reset(keepCurrent?: string) {
    modelOptions.value = keepCurrent ? [keepCurrent] : []
    modelsSource.value = ''
    modelsMessage.value = ''
    modelsLoading.value = false
  }

  return {
    presets,
    modelOptions,
    modelsLoading,
    modelsSource,
    modelsMessage,
    isFallback,
    loadPresets,
    presetOf,
    loadModels,
    reset
  }
}
