import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppErrorException } from '@main/services/errors'
import {
  createModelService,
  type ConnectionTester,
  type ModelService
} from '@main/services/modelService'
import { createSecretStore, type SafeStorageBackend } from '@main/services/secretStore'
import { createStore, type DataStore } from '@main/services/store'
import type { ModelConfigInput } from '@shared/types'

let dataDir: string
let store: DataStore
let tester: ReturnType<typeof vi.fn<ConnectionTester>>
let service: ModelService

const fakeBackend: SafeStorageBackend = {
  isEncryptionAvailable: async () => true,
  encryptString: async (plain: string) => Buffer.from(`enc:${plain}`, 'utf8'),
  decryptString: async (encrypted: Buffer) => {
    const text = encrypted.toString('utf8')
    if (!text.startsWith('enc:')) throw new Error('bad cipher')
    return text.slice(4)
  }
}

let idCounter = 0

function baseInput(overrides: Partial<ModelConfigInput> = {}): ModelConfigInput {
  return {
    name: 'DeepSeek 主力',
    provider: 'deepseek',
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-flash',
    apiKey: 'sk-deepseek-001',
    ...overrides
  }
}

async function expectError(
  fn: () => unknown | Promise<unknown>,
  code: string
): Promise<AppErrorException> {
  let caught: unknown
  try {
    await fn()
  } catch (error) {
    caught = error
  }
  expect(caught).toBeInstanceOf(AppErrorException)
  expect((caught as AppErrorException).code).toBe(code)
  return caught as AppErrorException
}

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'openspec-models-'))
  idCounter = 0
  store = createStore({
    dataDir,
    now: () => new Date('2026-12-18T02:00:00.000Z'),
    generateId: () => `model-${++idCounter}`
  })
  tester = vi.fn<ConnectionTester>(async () => ({ latencyMs: 123, reply: 'OK' }))
  service = createModelService({
    store,
    secrets: createSecretStore(fakeBackend),
    testConnection: tester
  })
})

afterEach(() => {
  rmSync(dataDir, { recursive: true, force: true })
})

describe('模型服务', () => {
  it('空列表时选中项为 null', () => {
    expect(service.list()).toEqual({ models: [], selectedModelId: null })
  })

  it('校验必填字段、URL 与 Provider 类型', async () => {
    await expectError(() => service.save(baseInput({ name: '  ' })), 'VALIDATION')
    await expectError(() => service.save(baseInput({ baseUrl: '' })), 'VALIDATION')
    await expectError(() => service.save(baseInput({ baseUrl: 'not a url' })), 'VALIDATION')
    await expectError(() => service.save(baseInput({ baseUrl: 'ftp://example.com' })), 'VALIDATION')
    await expectError(() => service.save(baseInput({ model: '' })), 'VALIDATION')
    await expectError(() => service.save(baseInput({ apiKey: '  ' })), 'VALIDATION')
    await expectError(
      () => service.save(baseInput({ provider: 'unknown' as ModelConfigInput['provider'] })),
      'VALIDATION'
    )
  })

  it('新建配置后默认选中第一个并持久化，公开数据不含密文', async () => {
    const result = await service.save(baseInput())
    expect(result.models).toHaveLength(1)
    expect(result.selectedModelId).toBe('model-1')
    expect(store.getSelectedModelId()).toBe('model-1')
    const publicModel = result.models[0]
    expect(publicModel).toMatchObject({
      id: 'model-1',
      name: 'DeepSeek 主力',
      provider: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-flash',
      hasApiKey: true
    })
    expect('apiKeyEncrypted' in publicModel).toBe(false)
    expect(JSON.stringify(result)).not.toContain('sk-deepseek-001')
    expect(store.getModelRaw('model-1')?.apiKeyEncrypted?.startsWith('enc:')).toBe(true)

    const second = await service.save(
      baseInput({
        name: '智谱备用',
        provider: 'zhipu',
        baseUrl: 'https://open.bigmodel.cn/api/paas/v4/',
        model: 'glm-5.4'
      })
    )
    expect(second.models).toHaveLength(2)
    expect(second.selectedModelId).toBe('model-1')
  })

  it('切换选择会持久化，删除选中配置后回退到第一个可用配置', async () => {
    await service.save(baseInput())
    await service.save(baseInput({ name: '第二个' }))

    expect(service.setSelected('model-2').selectedModelId).toBe('model-2')
    expect(store.getSelectedModelId()).toBe('model-2')
    expect(service.list().selectedModelId).toBe('model-2')

    const afterRemoveSecond = service.remove('model-2')
    expect(afterRemoveSecond.models.map((m) => m.id)).toEqual(['model-1'])
    expect(afterRemoveSecond.selectedModelId).toBe('model-1')
    expect(store.getSelectedModelId()).toBe('model-1')

    const afterRemoveFirst = service.remove('model-1')
    expect(afterRemoveFirst).toEqual({ models: [], selectedModelId: null })
    expect(store.getSelectedModelId()).toBeNull()
  })

  it('删除不存在的配置、选择不存在的配置均报 NOT_FOUND', async () => {
    await expectError(() => service.remove('missing'), 'NOT_FOUND')
    await expectError(() => service.setSelected('missing'), 'NOT_FOUND')
  })

  it('上次选中的配置已失效时回退到第一个', async () => {
    await service.save(baseInput())
    await service.save(baseInput({ name: '第二个' }))
    store.setSelectedModelId('ghost-model')
    const result = service.list()
    expect(result.selectedModelId).toBe('model-1')
    expect(store.getSelectedModelId()).toBe('model-1')
  })

  it('setSelected(null) 回退到第一个配置', async () => {
    await service.save(baseInput())
    await service.save(baseInput({ name: '第二个' }))
    service.setSelected('model-2')
    expect(service.setSelected(null).selectedModelId).toBe('model-1')
  })

  it('编辑时 API Key 留空沿用旧密文，填写新值则替换', async () => {
    await service.save(baseInput())
    const oldCipher = store.getModelRaw('model-1')?.apiKeyEncrypted

    await service.save(baseInput({ id: 'model-1', name: '改名', apiKey: '' }))
    expect(store.getModelRaw('model-1')).toMatchObject({ name: '改名', apiKeyEncrypted: oldCipher })
    expect((await service.resolve('model-1')).apiKey).toBe('sk-deepseek-001')

    await service.save(baseInput({ id: 'model-1', apiKey: 'sk-new-002' }))
    expect(store.getModelRaw('model-1')?.apiKeyEncrypted).not.toBe(oldCipher)
    expect((await service.resolve('model-1')).apiKey).toBe('sk-new-002')
    await expectError(() => service.save(baseInput({ id: 'missing' })), 'NOT_FOUND')
  })

  it('resolve 返回明文密钥并校验错误', async () => {
    await service.save(baseInput())
    expect(await service.resolve('model-1')).toEqual({
      id: 'model-1',
      name: 'DeepSeek 主力',
      provider: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-flash',
      apiKey: 'sk-deepseek-001'
    })
    await expectError(() => service.resolve('missing'), 'NOT_FOUND')

    const noSecret = createModelService({
      store,
      secrets: createSecretStore(null),
      testConnection: tester
    })
    await expectError(() => noSecret.resolve('model-1'), 'CONFIG')
  })

  it('测试连接：新配置可使用表单中的密钥，编辑时未填密钥则用已存密钥', async () => {
    await expectError(() => service.test(baseInput({ apiKey: '' })), 'VALIDATION')

    const result = await service.test(baseInput({ apiKey: 'sk-form-key' }))
    expect(result).toEqual({ latencyMs: 123, reply: 'OK' })
    expect(tester).toHaveBeenLastCalledWith({
      baseUrl: 'https://api.deepseek.com',
      apiKey: 'sk-form-key',
      model: 'deepseek-flash',
      provider: 'deepseek'
    })

    await service.save(baseInput({ apiKey: 'sk-stored-key' }))
    await service.test(baseInput({ id: 'model-1', apiKey: '' }))
    expect(tester).toHaveBeenLastCalledWith(
      expect.objectContaining({ apiKey: 'sk-stored-key', model: 'deepseek-flash' })
    )

    await service.test(baseInput({ id: 'model-1', apiKey: 'sk-override' }))
    expect(tester).toHaveBeenLastCalledWith(expect.objectContaining({ apiKey: 'sk-override' }))

    await expectError(() => service.test(baseInput({ id: 'missing', apiKey: '' })), 'NOT_FOUND')
  })
})
