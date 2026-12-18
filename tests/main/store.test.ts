import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createStore, type DataStore } from '@main/services/store'
import { AppErrorException } from '@main/services/errors'
import type { InterpretationRecord, ProviderType } from '@shared/types'

let dataDir: string
let outsideDir: string
let tick = 0
let idCounter = 0

function makeStore(): DataStore {
  return createStore({
    dataDir,
    now: () => new Date(Date.UTC(2026, 11, 18, 10, 0, 0) + tick++ * 1000),
    generateId: () => `id-${++idCounter}`
  })
}

function makeRecord(overrides: Partial<InterpretationRecord> = {}): InterpretationRecord {
  return {
    id: `rec-${++idCounter}`,
    specId: 'spec-1',
    modelConfigId: 'model-1',
    modelName: 'DeepSeek 生产',
    provider: 'deepseek' as ProviderType,
    model: 'deepseek-flash',
    createdAt: new Date(Date.UTC(2026, 11, 18, 10, 22, 22)).toISOString(),
    durationMs: 1200,
    fileCount: 2,
    charCount: 100,
    ...overrides
  }
}

function listTmpFiles(dir: string): string[] {
  const result: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) result.push(...listTmpFiles(full))
    else if (entry.name.endsWith('.tmp')) result.push(full)
  }
  return result
}

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'openspec-store-'))
  outsideDir = mkdtempSync(join(tmpdir(), 'openspec-outside-'))
  tick = 0
  idCounter = 0
})

afterEach(() => {
  rmSync(dataDir, { recursive: true, force: true })
  rmSync(outsideDir, { recursive: true, force: true })
})

describe('数据存储', () => {
  it('Spec 支持创建、读取、更新并跨实例持久化', () => {
    const store = makeStore()
    const spec = store.createSpec({ title: '  访问控制改造 ', directory: ' /tmp/spec-a ' })
    expect(spec).toMatchObject({ title: '访问控制改造', directory: '/tmp/spec-a' })
    expect(store.listSpecs()).toHaveLength(1)

    store.updateSpec({ id: spec.id, title: '访问控制改造 v2', directory: '/tmp/spec-b' })

    const reloaded = makeStore()
    expect(reloaded.getSpec(spec.id)).toMatchObject({
      title: '访问控制改造 v2',
      directory: '/tmp/spec-b'
    })
    expect(reloaded.listSpecs()).toHaveLength(1)
  })

  it('Spec 标题或目录为空时拒绝保存', () => {
    const store = makeStore()
    expect(() => store.createSpec({ title: ' ', directory: '/tmp/x' })).toThrowError(
      AppErrorException
    )
    expect(() => store.createSpec({ title: 'x', directory: '' })).toThrowError(AppErrorException)
  })

  it('模型配置与选中项持久化，删除后返回 false', () => {
    const store = makeStore()
    const model = store.createModel({
      name: 'DeepSeek',
      provider: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-flash',
      apiKeyEncrypted: 'plain:abc'
    })
    store.setSelectedModelId(model.id)
    expect(makeStore().getSelectedModelId()).toBe(model.id)

    const updated = store.updateModel(model.id, { name: 'DeepSeek 新版', model: 'deepseek-v4-pro' })
    expect(updated.name).toBe('DeepSeek 新版')
    expect(updated.createdAt).toBe(model.createdAt)
    expect(updated.model).toBe('deepseek-v4-pro')

    expect(store.deleteModel(model.id)).toBe(true)
    expect(store.deleteModel(model.id)).toBe(false)
    expect(makeStore().listModelsRaw()).toHaveLength(0)
  })

  it('保存解读时写入 md 文件与索引，并按生成时间倒序返回', () => {
    const store = makeStore()
    const first = makeRecord({
      id: 'rec-old',
      createdAt: '2026-12-18T01:00:00.000Z',
      specId: 'spec-1'
    })
    const second = makeRecord({
      id: 'rec-new',
      createdAt: '2026-12-18T02:22:22.000Z',
      specId: 'spec-1'
    })
    const otherSpec = makeRecord({
      id: 'rec-other',
      createdAt: '2026-12-18T03:00:00.000Z',
      specId: 'spec-2'
    })
    store.saveInterpretation(first, '# 第一份')
    store.saveInterpretation(second, '# 第二份')
    store.saveInterpretation(otherSpec, '# 其他 Spec')

    const file = join(dataDir, 'interpretations', 'files', 'rec-new.md')
    expect(readFileSync(file, 'utf8')).toBe('# 第二份')
    expect(existsSync(join(dataDir, 'interpretations', 'index.json'))).toBe(true)

    expect(store.listInterpretations('spec-1').map((r) => r.id)).toEqual(['rec-new', 'rec-old'])
    expect(store.listInterpretations().map((r) => r.id)).toEqual([
      'rec-other',
      'rec-new',
      'rec-old'
    ])

    const detail = store.getInterpretation('rec-new')
    expect(detail).toMatchObject({ id: 'rec-new', content: '# 第二份', modelName: 'DeepSeek 生产' })
    expect(store.getInterpretation('missing')).toBeNull()
  })

  it('同一毫秒生成的多条记录按写入顺序倒序', () => {
    const store = makeStore()
    const sameTime = '2026-12-18T02:22:22.000Z'
    store.saveInterpretation(makeRecord({ id: 'rec-1', createdAt: sameTime }), 'a')
    store.saveInterpretation(makeRecord({ id: 'rec-2', createdAt: sameTime }), 'b')
    expect(store.listInterpretations('spec-1').map((r) => r.id)).toEqual(['rec-2', 'rec-1'])
  })

  it('删除解读同步删除 md 文件与索引，非法 ID 不会越权访问文件', () => {
    const store = makeStore()
    const record = makeRecord({ id: 'rec-del' })
    store.saveInterpretation(record, '# 待删除')
    const file = join(dataDir, 'interpretations', 'files', 'rec-del.md')
    expect(existsSync(file)).toBe(true)

    expect(store.deleteInterpretation('rec-del')).toBe(true)
    expect(existsSync(file)).toBe(false)
    expect(store.listInterpretations('spec-1')).toHaveLength(0)
    expect(store.deleteInterpretation('rec-del')).toBe(false)

    const secret = join(outsideDir, 'secret.md')
    writeFileSync(secret, 'do not delete')
    expect(store.deleteInterpretation('../secret')).toBe(false)
    expect(existsSync(secret)).toBe(true)
  })

  it('删除 Spec 时可选择级联删除关联解读或保留', () => {
    const store = makeStore()
    const specA = store.createSpec({ title: 'A', directory: '/tmp/a' })
    const specB = store.createSpec({ title: 'B', directory: '/tmp/b' })
    store.saveInterpretation(makeRecord({ id: 'rec-a1', specId: specA.id }), 'a1')
    store.saveInterpretation(makeRecord({ id: 'rec-a2', specId: specA.id }), 'a2')
    store.saveInterpretation(makeRecord({ id: 'rec-b1', specId: specB.id }), 'b1')

    expect(store.deleteSpec(specA.id, false)).toEqual([])
    expect(store.getSpec(specA.id)).toBeUndefined()
    expect(store.listInterpretations(specA.id)).toHaveLength(2)
    expect(existsSync(join(dataDir, 'interpretations', 'files', 'rec-a1.md'))).toBe(true)

    const removed = store.deleteSpec(specB.id, true)
    expect(removed).toEqual(['rec-b1'])
    expect(store.listInterpretations(specB.id)).toHaveLength(0)
    expect(existsSync(join(dataDir, 'interpretations', 'files', 'rec-b1.md'))).toBe(false)
    expect(existsSync(join(dataDir, 'interpretations', 'files', 'rec-a1.md'))).toBe(true)
  })

  it('数据文件损坏时抛出 STORAGE 错误且不覆盖原文件', () => {
    const store = makeStore()
    const specsFile = join(dataDir, 'specs.json')
    writeFileSync(specsFile, '{ broken json')

    let caught: unknown
    try {
      store.listSpecs()
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(AppErrorException)
    expect((caught as AppErrorException).code).toBe('STORAGE')
    expect(readFileSync(specsFile, 'utf8')).toBe('{ broken json')
  })

  it('写入后不残留临时文件', () => {
    const store = makeStore()
    const spec = store.createSpec({ title: 'A', directory: '/tmp/a' })
    store.saveInterpretation(makeRecord({ specId: spec.id }), 'content')
    expect(listTmpFiles(dataDir)).toEqual([])
  })

  it('自定义提示词支持 CRUD 并跨实例持久化', () => {
    const store = makeStore()
    const prompt = store.createPrompt({ title: '我的提示词', content: '请输出报告' })
    expect(prompt).toMatchObject({ id: 'id-1', title: '我的提示词', content: '请输出报告' })
    expect(store.listPromptsRaw()).toHaveLength(1)
    expect(store.getPromptRaw(prompt.id)?.title).toBe('我的提示词')

    const updated = store.updatePrompt(prompt.id, { title: '新标题', content: '新内容' })
    expect(updated.createdAt).toBe(prompt.createdAt)
    expect(updated.title).toBe('新标题')

    const reloaded = makeStore()
    expect(reloaded.getPromptRaw(prompt.id)?.content).toBe('新内容')
    expect(reloaded.deletePrompt(prompt.id)).toBe(true)
    expect(reloaded.deletePrompt(prompt.id)).toBe(false)
    expect(makeStore().listPromptsRaw()).toEqual([])
  })

  it('模型与提示词的选中项写入 settings.json 时互不覆盖', () => {
    const store = makeStore()
    const model = store.createModel({
      name: 'DeepSeek',
      provider: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-flash',
      apiKeyEncrypted: 'plain:abc'
    })
    const prompt = store.createPrompt({ title: '我的提示词', content: '内容' })
    store.setSelectedModelId(model.id)
    store.setSelectedPromptId(prompt.id)
    expect(makeStore().getSelectedModelId()).toBe(model.id)
    expect(makeStore().getSelectedPromptId()).toBe(prompt.id)

    store.setSelectedPromptId(null)
    expect(makeStore().getSelectedModelId()).toBe(model.id)
    expect(makeStore().getSelectedPromptId()).toBeNull()
    store.setSelectedModelId(null)
    expect(makeStore().getSelectedModelId()).toBeNull()
  })
})
