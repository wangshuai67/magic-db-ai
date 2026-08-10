import { describe, it, expect, vi, beforeEach } from 'vitest'

const fetchProviderModels = vi.fn()
const getProviderPresets = vi.fn()

vi.mock('@/api/ai', () => ({
  fetchProviderModels: (...args: any[]) => fetchProviderModels(...args),
  getProviderPresets: (...args: any[]) => getProviderPresets(...args)
}))

import { useProviderModels } from '@/composables/useProviderModels'

const PRESETS = [
  {
    providerKey: 'deepseek',
    providerName: 'DeepSeek',
    providerType: 'openai_compatible',
    baseUrl: 'https://api.deepseek.com',
    completionsPath: '/v1/chat/completions',
    defaultModel: 'deepseek-chat',
    fallbackModels: ['deepseek-chat', 'deepseek-reasoner'],
    supportsModelListing: true,
    apiKeyRequired: true,
    region: 'domestic'
  },
  {
    providerKey: 'gemini',
    providerName: 'Google Gemini',
    providerType: 'openai_compatible',
    baseUrl: 'https://generativelanguage.googleapis.com',
    completionsPath: '/v1beta/openai/chat/completions',
    defaultModel: 'gemini-2.5-flash',
    fallbackModels: ['gemini-2.5-flash', 'gemini-2.5-pro'],
    supportsModelListing: true,
    apiKeyRequired: true,
    region: 'global'
  }
]

describe('useProviderModels', () => {
  beforeEach(() => {
    fetchProviderModels.mockReset()
    getProviderPresets.mockReset()
    getProviderPresets.mockResolvedValue({ data: PRESETS })
  })

  it('模型候选按 providerKey 取，不再是跨供应商的写死清单', async () => {
    fetchProviderModels.mockResolvedValue({
      data: { providerKey: 'deepseek', models: ['deepseek-chat', 'deepseek-reasoner'], source: 'remote', message: '已从供应商获取 2 个模型' }
    })

    const m = useProviderModels()
    await m.loadModels({ providerKey: 'deepseek', apiKey: 'sk-x' })

    expect(fetchProviderModels).toHaveBeenCalledWith({ providerKey: 'deepseek', apiKey: 'sk-x' })
    expect(m.modelOptions.value).toEqual(['deepseek-chat', 'deepseek-reasoner'])
    // 关键回归：DeepSeek 的候选里不能出现 OpenAI 的模型
    expect(m.modelOptions.value.some(x => x.startsWith('gpt-'))).toBe(false)
    expect(m.modelsSource.value).toBe('remote')
    expect(m.isFallback.value).toBe(false)
  })

  it('标记 fallback 来源并带上后端给的原因', async () => {
    fetchProviderModels.mockResolvedValue({
      data: { providerKey: 'openai', models: ['gpt-4.1', 'gpt-4o-mini'], source: 'fallback', message: '未配置 API Key，无法在线获取模型列表' }
    })

    const m = useProviderModels()
    await m.loadModels({ providerKey: 'openai' })

    expect(m.isFallback.value).toBe(true)
    expect(m.modelsMessage.value).toContain('未配置 API Key')
    expect(m.modelOptions.value).toEqual(['gpt-4.1', 'gpt-4o-mini'])
  })

  it('请求失败时退回预设兜底清单，不清空下拉', async () => {
    fetchProviderModels.mockRejectedValue(new Error('network down'))

    const m = useProviderModels()
    await m.loadPresets()
    await m.loadModels({ providerKey: 'gemini' })

    expect(m.isFallback.value).toBe(true)
    expect(m.modelOptions.value).toEqual(['gemini-2.5-flash', 'gemini-2.5-pro'])
    expect(m.modelsMessage.value).toBe('network down')
  })

  it('保留当前已选模型，避免拉取后下拉显示空白', async () => {
    fetchProviderModels.mockResolvedValue({
      data: { providerKey: 'deepseek', models: ['deepseek-chat'], source: 'remote' }
    })

    const m = useProviderModels()
    await m.loadModels({ providerKey: 'deepseek', apiKey: 'sk-x' }, 'my-private-model')

    expect(m.modelOptions.value).toEqual(['my-private-model', 'deepseek-chat'])
  })

  it('已选模型已在远端清单里则不重复插入', async () => {
    fetchProviderModels.mockResolvedValue({
      data: { providerKey: 'deepseek', models: ['deepseek-chat', 'deepseek-reasoner'], source: 'remote' }
    })

    const m = useProviderModels()
    await m.loadModels({ providerKey: 'deepseek', apiKey: 'sk-x' }, 'deepseek-chat')

    expect(m.modelOptions.value).toEqual(['deepseek-chat', 'deepseek-reasoner'])
  })

  it('没有 providerKey 也没有 id 时不发请求', async () => {
    const m = useProviderModels()
    await m.loadModels({})

    expect(fetchProviderModels).not.toHaveBeenCalled()
    expect(m.modelsSource.value).toBe('')
  })

  it('presetOf 大小写和空格不敏感，未命中返回 undefined', async () => {
    const m = useProviderModels()
    await m.loadPresets()

    expect(m.presetOf(' DeepSeek ')?.defaultModel).toBe('deepseek-chat')
    expect(m.presetOf('gemini')?.completionsPath).toBe('/v1beta/openai/chat/completions')
    expect(m.presetOf('unknown-vendor')).toBeUndefined()
    expect(m.presetOf(undefined)).toBeUndefined()
  })

  it('presets 只拉一次，除非强制刷新', async () => {
    const m = useProviderModels()
    await m.loadPresets()
    await m.loadPresets()
    expect(getProviderPresets).toHaveBeenCalledTimes(1)

    await m.loadPresets(true)
    expect(getProviderPresets).toHaveBeenCalledTimes(2)
  })

  it('presets 接口失败时不抛出，降级为空目录', async () => {
    getProviderPresets.mockRejectedValue(new Error('500'))

    const m = useProviderModels()
    await expect(m.loadPresets()).resolves.toEqual([])
    expect(m.presets.value).toEqual([])
  })

  it('reset 保留传入的当前模型，清掉来源标记', async () => {
    fetchProviderModels.mockResolvedValue({
      data: { providerKey: 'deepseek', models: ['deepseek-chat'], source: 'remote' }
    })

    const m = useProviderModels()
    await m.loadModels({ providerKey: 'deepseek', apiKey: 'sk-x' })
    m.reset('deepseek-chat')

    expect(m.modelOptions.value).toEqual(['deepseek-chat'])
    expect(m.modelsSource.value).toBe('')
    expect(m.modelsMessage.value).toBe('')
  })

  it('兼容拦截器已解包的响应形态', async () => {
    fetchProviderModels.mockResolvedValue({
      providerKey: 'deepseek', models: ['deepseek-chat'], source: 'remote'
    })

    const m = useProviderModels()
    await m.loadModels({ providerKey: 'deepseek', apiKey: 'sk-x' })

    expect(m.modelOptions.value).toEqual(['deepseek-chat'])
    expect(m.modelsSource.value).toBe('remote')
  })

  it('models 字段缺失或非数组时按 fallback 处理', async () => {
    fetchProviderModels.mockResolvedValue({ data: { providerKey: 'x', models: null, source: 'remote' } })

    const m = useProviderModels()
    await m.loadModels({ providerKey: 'x' })

    expect(m.modelOptions.value).toEqual([])
    expect(m.modelsLoading.value).toBe(false)
  })

  // ===== 手工输入模型名 =====
  // el-select 带 allow-create，用户可以敲供应商刚上线、后端目录还没收录的模型。
  // 这类模型不在远端返回里，必须靠 keepCurrent 保住，否则拉取一次就被清成空白。

  it('手输的模型不在远端清单里时仍保留在候选首位', async () => {
    fetchProviderModels.mockResolvedValue({
      data: { providerKey: 'deepseek', models: ['deepseek-chat', 'deepseek-reasoner'], source: 'remote' }
    })

    const m = useProviderModels()
    await m.loadModels({ providerKey: 'deepseek', apiKey: 'sk-x' }, 'deepseek-v9-preview')

    expect(m.modelOptions.value[0]).toBe('deepseek-v9-preview')
    expect(m.modelOptions.value).toContain('deepseek-chat')
  })

  it('供应商没有模型接口且兜底清单为空时，手输模型是唯一候选', async () => {
    // Azure 走 deployment name，后端 fallbackModels 故意留空
    fetchProviderModels.mockResolvedValue({
      data: { providerKey: 'azure', models: [], source: 'fallback', message: '该供应商没有公开的模型列表接口' }
    })

    const m = useProviderModels()
    await m.loadModels({ providerKey: 'azure', apiKey: 'sk-x' }, 'my-gpt4o-deployment')

    expect(m.modelOptions.value).toEqual(['my-gpt4o-deployment'])
    expect(m.isFallback.value).toBe(true)
  })

  it('手输模型在拉取失败后也不丢', async () => {
    getProviderPresets.mockResolvedValue({ data: PRESETS })
    fetchProviderModels.mockRejectedValue(new Error('网络错误'))

    const m = useProviderModels()
    await m.loadPresets()
    await m.loadModels({ providerKey: 'deepseek', apiKey: 'sk-x' }, 'deepseek-v9-preview')

    expect(m.modelOptions.value[0]).toBe('deepseek-v9-preview')
    expect(m.modelOptions.value).toContain('deepseek-chat')
  })
})
