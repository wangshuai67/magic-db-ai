/**
 * 内置供应商「获取 API Key」的控制台入口。
 *
 * 与后端 AiProviderCatalog 的预设一一对应；自定义供应商没有已知入口，
 * 返回空串，界面上不展示快捷链接。Ollama 本地部署无需 Key，不提供入口。
 */
const PROVIDER_CONSOLE_URLS: Record<string, string> = {
  deepseek: 'https://platform.deepseek.com/api_keys',
  qwen: 'https://bailian.console.aliyun.com/#/api-key',
  kimi: 'https://platform.moonshot.cn/console/api-keys',
  glm: 'https://open.bigmodel.cn/usercenter/proj-mgmt/apikeys',
  baichuan: 'https://platform.baichuan-ai.com/console/apikey',
  minimax: 'https://platform.minimaxi.com/user-center/basic-information/interface-key',
  spark: 'https://console.xfyun.cn/',
  yi: 'https://platform.lingyiwanwu.com/apikeys',
  openai: 'https://platform.openai.com/api-keys',
  claude: 'https://console.anthropic.com/settings/keys',
  gemini: 'https://aistudio.google.com/apikey',
  azure: 'https://portal.azure.com/'
}

/** 查供应商的 Key 申请页地址；未知供应商 / 无需 Key 的本地部署返回空串。 */
export function providerConsoleUrl(providerKey: string | null | undefined): string {
  if (!providerKey) return ''
  return PROVIDER_CONSOLE_URLS[providerKey.trim().toLowerCase()] ?? ''
}
