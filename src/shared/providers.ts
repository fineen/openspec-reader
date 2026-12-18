import type { ProviderType } from './types'

export interface ProviderPreset {
  type: ProviderType
  label: string
  baseUrl: string
  defaultModel: string
  hint: string
}

export const PROVIDER_PRESETS: readonly ProviderPreset[] = [
  {
    type: 'deepseek',
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com',
    defaultModel: 'deepseek-flash',
    hint: 'DeepSeek 开放平台，OpenAI 兼容接口'
  },
  {
    type: 'zhipu',
    label: '智谱 GLM',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4/',
    defaultModel: 'glm-5.4',
    hint: '智谱开放平台，OpenAI 兼容接口'
  },
  {
    type: 'opencode-go',
    label: 'OpenCode Go',
    baseUrl: 'https://opencode.ai/inference/go/openai/v1',
    defaultModel: 'kimi-k2.6',
    hint: 'OpenCode Go 订阅，OpenAI Chat Completions 兼容接口'
  },
  {
    type: 'custom',
    label: '自定义 OpenAI Compatible',
    baseUrl: '',
    defaultModel: '',
    hint: '任意兼容 /chat/completions 的服务，如 Ollama、vLLM、One API 等'
  }
] as const

export function getProviderPreset(type: ProviderType): ProviderPreset {
  const preset = PROVIDER_PRESETS.find((item) => item.type === type)
  if (!preset) {
    throw new Error(`未知的 Provider 类型：${String(type)}`)
  }
  return preset
}
