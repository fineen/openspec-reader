import { describe, expect, it } from 'vitest'
import { getProviderPreset, PROVIDER_PRESETS } from '@shared/providers'

describe('Provider 预设', () => {
  it('包含 DeepSeek、智谱 GLM、OpenCode Go 与自定义四种类型', () => {
    expect(PROVIDER_PRESETS.map((p) => p.type)).toEqual([
      'deepseek',
      'zhipu',
      'opencode-go',
      'custom'
    ])
  })

  it('预设的 Base URL 与默认模型符合厂商当前接入信息', () => {
    expect(getProviderPreset('deepseek')).toMatchObject({
      baseUrl: 'https://api.deepseek.com',
      defaultModel: 'deepseek-flash'
    })
    expect(getProviderPreset('zhipu')).toMatchObject({
      baseUrl: 'https://open.bigmodel.cn/api/paas/v4/',
      defaultModel: 'glm-5.4'
    })
    expect(getProviderPreset('opencode-go')).toMatchObject({
      baseUrl: 'https://opencode.ai/inference/go/openai/v1',
      defaultModel: 'kimi-k2.6'
    })
    expect(getProviderPreset('custom')).toMatchObject({
      baseUrl: '',
      defaultModel: ''
    })
  })

  it('每个预设都有非空中文说明', () => {
    for (const preset of PROVIDER_PRESETS) {
      expect(preset.label.length).toBeGreaterThan(0)
      expect(preset.hint.length).toBeGreaterThan(0)
    }
  })
})
