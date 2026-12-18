import type {
  ConnectionTestResult,
  ModelConfig,
  ModelConfigInput,
  ModelListResult,
  ProviderType,
  PublicModelConfig
} from '@shared/types'
import { PROVIDER_PRESETS } from '@shared/providers'
import { AppErrorException } from './errors'
import type { LlmConfig } from './llmClient'
import type { SecretStore } from './secretStore'
import type { DataStore } from './store'

const PROVIDER_TYPES = new Set<string>(PROVIDER_PRESETS.map((preset) => preset.type))

export interface ResolvedModel {
  id: string
  name: string
  provider: ProviderType
  baseUrl: string
  model: string
  apiKey: string
}

export type ConnectionTester = (config: LlmConfig) => Promise<ConnectionTestResult>

export interface ModelServiceDeps {
  store: DataStore
  secrets: SecretStore
  testConnection: ConnectionTester
}

export interface ModelService {
  list(): ModelListResult
  save(input: ModelConfigInput): Promise<ModelListResult>
  remove(id: string): ModelListResult
  setSelected(id: string | null): ModelListResult
  test(input: ModelConfigInput): Promise<ConnectionTestResult>
  resolve(id: string): Promise<ResolvedModel>
}

interface NormalizedModelFields {
  name: string
  provider: ProviderType
  baseUrl: string
  model: string
}

function toPublic(model: ModelConfig): PublicModelConfig {
  return {
    id: model.id,
    name: model.name,
    provider: model.provider,
    baseUrl: model.baseUrl,
    model: model.model,
    hasApiKey: Boolean(model.apiKeyEncrypted),
    createdAt: model.createdAt,
    updatedAt: model.updatedAt
  }
}

function normalizeFields(input: ModelConfigInput): NormalizedModelFields {
  const name = (input?.name ?? '').trim()
  if (!name) throw new AppErrorException('VALIDATION', '请填写配置名称')

  const provider = input.provider
  if (!provider || !PROVIDER_TYPES.has(provider)) {
    throw new AppErrorException('VALIDATION', '请选择有效的 Provider 类型')
  }

  const baseUrl = (input.baseUrl ?? '').trim()
  if (!baseUrl) throw new AppErrorException('VALIDATION', '请填写接口地址（Base URL）')
  let parsed: URL
  try {
    parsed = new URL(baseUrl)
  } catch {
    throw new AppErrorException('VALIDATION', '接口地址格式不正确，请输入完整的 http(s) 地址')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new AppErrorException('VALIDATION', '接口地址需以 http:// 或 https:// 开头')
  }

  const model = (input.model ?? '').trim()
  if (!model) throw new AppErrorException('VALIDATION', '请填写模型名称')

  return { name, provider, baseUrl, model }
}

export function createModelService(deps: ModelServiceDeps): ModelService {
  const { store, secrets } = deps

  function computeSelection(models: ModelConfig[], stored: string | null): string | null {
    if (stored && models.some((model) => model.id === stored)) return stored
    return models.length > 0 ? models[0].id : null
  }

  function list(): ModelListResult {
    const raw = store.listModelsRaw()
    const stored = store.getSelectedModelId()
    const selectedModelId = computeSelection(raw, stored)
    if (selectedModelId !== stored) {
      store.setSelectedModelId(selectedModelId)
    }
    return { models: raw.map(toPublic), selectedModelId }
  }

  async function save(input: ModelConfigInput): Promise<ModelListResult> {
    const fields = normalizeFields(input)
    const apiKey = (input.apiKey ?? '').trim()

    if (input.id) {
      const existing = store.getModelRaw(input.id)
      if (!existing) {
        throw new AppErrorException('NOT_FOUND', '未找到要编辑的模型配置')
      }
      const patch: {
        name: string
        provider: ProviderType
        baseUrl: string
        model: string
        apiKeyEncrypted?: string
      } = { ...fields }
      if (apiKey) {
        patch.apiKeyEncrypted = await secrets.encrypt(apiKey)
      }
      store.updateModel(input.id, patch)
    } else {
      if (!apiKey) throw new AppErrorException('VALIDATION', '请填写 API Key')
      store.createModel({
        ...fields,
        apiKeyEncrypted: await secrets.encrypt(apiKey)
      })
    }
    return list()
  }

  function remove(id: string): ModelListResult {
    const removed = store.deleteModel(id)
    if (!removed) {
      throw new AppErrorException('NOT_FOUND', '未找到要删除的模型配置')
    }
    return list()
  }

  function setSelected(id: string | null): ModelListResult {
    if (id !== null) {
      const target = store.getModelRaw(id)
      if (!target) {
        throw new AppErrorException('NOT_FOUND', '所选模型配置不存在，请重新选择')
      }
      store.setSelectedModelId(id)
    } else {
      store.setSelectedModelId(null)
    }
    return list()
  }

  async function resolve(id: string): Promise<ResolvedModel> {
    const raw = store.getModelRaw(id)
    if (!raw) {
      throw new AppErrorException('NOT_FOUND', '未找到所选的模型配置，请重新选择或添加模型配置。')
    }
    const apiKey = await secrets.decrypt(raw.apiKeyEncrypted)
    return {
      id: raw.id,
      name: raw.name,
      provider: raw.provider,
      baseUrl: raw.baseUrl,
      model: raw.model,
      apiKey
    }
  }

  async function test(input: ModelConfigInput): Promise<ConnectionTestResult> {
    const fields = normalizeFields(input)
    let apiKey = (input.apiKey ?? '').trim()
    if (!apiKey) {
      if (input.id) {
        const existing = store.getModelRaw(input.id)
        if (!existing) {
          throw new AppErrorException('NOT_FOUND', '未找到要测试的模型配置，请先保存配置或重新填写 API Key')
        }
        apiKey = await secrets.decrypt(existing.apiKeyEncrypted)
      } else {
        throw new AppErrorException('VALIDATION', '请填写 API Key 后再测试连接')
      }
    }
    return deps.testConnection({
      baseUrl: fields.baseUrl,
      apiKey,
      model: fields.model,
      provider: fields.provider
    })
  }

  return { list, save, remove, setSelected, test, resolve }
}
