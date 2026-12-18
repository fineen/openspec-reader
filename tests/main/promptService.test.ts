import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AppErrorException } from '@main/services/errors'
import {
  createPromptService,
  type PromptService
} from '@main/services/promptService'
import { createStore, type DataStore } from '@main/services/store'
import {
  BUILT_IN_PROMPT_ID,
  BUILT_IN_PROMPT_TITLE,
  SYSTEM_PROMPT
} from '@shared/prompt'

let dataDir: string
let store: DataStore
let service: PromptService
let idCounter = 0
let clockStep = 0

function makeStore(): DataStore {
  return createStore({
    dataDir,
    now: () => new Date(Date.UTC(2026, 11, 18, 3, 0, 0) + clockStep++ * 1000),
    generateId: () => `prompt-${++idCounter}`
  })
}

function makeService(nextStore: DataStore): PromptService {
  return createPromptService({ store: nextStore })
}

function expectError(fn: () => unknown, code: string): AppErrorException {
  let caught: unknown
  try {
    fn()
  } catch (error) {
    caught = error
  }
  expect(caught).toBeInstanceOf(AppErrorException)
  expect((caught as AppErrorException).code).toBe(code)
  return caught as AppErrorException
}

function settings(): Record<string, unknown> {
  return JSON.parse(readFileSync(join(dataDir, 'settings.json'), 'utf8')) as Record<
    string,
    unknown
  >
}

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'openspec-prompts-'))
  idCounter = 0
  clockStep = 0
  store = makeStore()
  service = makeService(store)
})

afterEach(() => {
  rmSync(dataDir, { recursive: true, force: true })
})

describe('提示词服务', () => {
  it('初始列表仅包含内置提示词且默认选中内置', () => {
    const result = service.list()
    expect(result).toEqual({
      prompts: [
        {
          id: BUILT_IN_PROMPT_ID,
          title: BUILT_IN_PROMPT_TITLE,
          content: SYSTEM_PROMPT,
          builtIn: true
        }
      ],
      selectedPromptId: BUILT_IN_PROMPT_ID
    })
    expect(service.resolveSelected()).toEqual({
      id: BUILT_IN_PROMPT_ID,
      title: BUILT_IN_PROMPT_TITLE,
      content: SYSTEM_PROMPT
    })
  })

  it('新增自定义提示词时去除首尾空白且不改变当前选中', () => {
    const result = service.save({
      title: '  我的提示词  ',
      content: '  请输出报告  '
    })
    expect(result.selectedPromptId).toBe(BUILT_IN_PROMPT_ID)
    expect(result.prompts).toHaveLength(2)
    expect(result.prompts[0]).toMatchObject({ id: BUILT_IN_PROMPT_ID, builtIn: true })
    const custom = result.prompts[1]
    expect(custom).toMatchObject({
      id: 'prompt-1',
      title: '我的提示词',
      content: '请输出报告',
      builtIn: false
    })
    expect(custom.createdAt).toBeTypeOf('string')
    expect(custom.updatedAt).toBeTypeOf('string')
    expect(result.prompts[0].createdAt).toBeUndefined()
  })

  it('校验标题与内容的必填和长度限制', () => {
    expectError(() => service.save({ title: '   ', content: '内容' }), 'VALIDATION')
    expectError(() => service.save({ title: '标题', content: '   ' }), 'VALIDATION')
    expectError(() => service.save({ title: 'a'.repeat(61), content: '内容' }), 'VALIDATION')
    expectError(() => service.save({ title: '标题', content: 'b'.repeat(20001) }), 'VALIDATION')

    const ok = service.save({ title: 'a'.repeat(60), content: 'b'.repeat(20000) })
    expect(ok.prompts).toHaveLength(2)
    expect(ok.prompts[1].title.length).toBe(60)
    expect(ok.prompts[1].content.length).toBe(20000)
  })

  it('编辑自定义提示词保留创建时间，目标不存在时报 NOT_FOUND', () => {
    const created = service.save({ title: '原标题', content: '原内容' }).prompts[1]
    const edited = service.save({ id: created.id, title: ' 新标题 ', content: ' 新内容 ' })
    const item = edited.prompts.find((prompt) => prompt.id === created.id)
    expect(item).toMatchObject({ title: '新标题', content: '新内容' })
    expect(item?.createdAt).toBe(created.createdAt)
    expect(Date.parse(item?.updatedAt ?? '')).toBeGreaterThan(Date.parse(created.createdAt ?? ''))
    expect(edited.prompts).toHaveLength(2)

    expectError(
      () => service.save({ id: 'missing-prompt', title: '标题', content: '内容' }),
      'NOT_FOUND'
    )
  })

  it('内置提示词不可编辑、不可删除', () => {
    const editError = expectError(
      () => service.save({ id: BUILT_IN_PROMPT_ID, title: '改', content: '改' }),
      'VALIDATION'
    )
    expect(editError.message).toContain('内置提示词')
    const removeError = expectError(() => service.remove(BUILT_IN_PROMPT_ID), 'VALIDATION')
    expect(removeError.message).toContain('内置提示词')
  })

  it('选择自定义提示词后持久化，并可解析出对应内容', () => {
    const custom = service.save({ title: '自定义', content: '自定义系统提示词' }).prompts[1]
    const selected = service.setSelected(custom.id)
    expect(selected.selectedPromptId).toBe(custom.id)
    expect(settings().selectedPromptId).toBe(custom.id)

    const reloaded = makeStore()
    const reloadedService = makeService(reloaded)
    expect(reloadedService.list().selectedPromptId).toBe(custom.id)
    expect(reloadedService.resolveSelected()).toEqual({
      id: custom.id,
      title: '自定义',
      content: '自定义系统提示词'
    })

    const fallback = service.setSelected(BUILT_IN_PROMPT_ID)
    expect(fallback.selectedPromptId).toBe(BUILT_IN_PROMPT_ID)
    expect(settings().selectedPromptId).toBeNull()
    expect(service.resolveSelected().content).toBe(SYSTEM_PROMPT)
  })

  it('选择不存在的提示词报 NOT_FOUND', () => {
    expectError(() => service.setSelected('ghost'), 'NOT_FOUND')
  })

  it('删除当前自定义提示词自动回退内置，删除非当前项保持选中', () => {
    const first = service.save({ title: '第一', content: '一' }).prompts[1]
    const second = service.save({ title: '第二', content: '二' }).prompts[2]
    service.setSelected(first.id)

    const unchanged = service.remove(second.id)
    expect(unchanged.selectedPromptId).toBe(first.id)
    expect(unchanged.prompts.map((prompt) => prompt.id)).toEqual([BUILT_IN_PROMPT_ID, first.id])

    const fallback = service.remove(first.id)
    expect(fallback.selectedPromptId).toBe(BUILT_IN_PROMPT_ID)
    expect(fallback.prompts).toHaveLength(1)
    expect(settings().selectedPromptId).toBeNull()
    expect(service.resolveSelected().id).toBe(BUILT_IN_PROMPT_ID)

    expectError(() => service.remove('missing'), 'NOT_FOUND')
  })

  it('失效的选中项在 list 与 resolveSelected 时自愈回退内置', () => {
    service.save({ title: '自定义', content: '内容' })
    writeFileSync(
      join(dataDir, 'settings.json'),
      JSON.stringify({ selectedModelId: null, selectedPromptId: 'ghost' })
    )
    const listed = service.list()
    expect(listed.selectedPromptId).toBe(BUILT_IN_PROMPT_ID)
    expect(settings().selectedPromptId).toBeNull()

    writeFileSync(
      join(dataDir, 'settings.json'),
      JSON.stringify({ selectedModelId: null, selectedPromptId: 'ghost' })
    )
    expect(service.resolveSelected().id).toBe(BUILT_IN_PROMPT_ID)
    expect(settings().selectedPromptId).toBeNull()
  })

  it('写入提示词选择不会覆盖已选模型，反之亦然', () => {
    const model = store.createModel({
      name: 'DeepSeek',
      provider: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-flash',
      apiKeyEncrypted: 'plain:abc'
    })
    store.setSelectedModelId(model.id)
    const custom = service.save({ title: '自定义', content: '内容' }).prompts[1]
    service.setSelected(custom.id)

    expect(store.getSelectedModelId()).toBe(model.id)
    expect(store.getSelectedPromptId()).toBe(custom.id)
    expect(settings()).toMatchObject({
      selectedModelId: model.id,
      selectedPromptId: custom.id
    })

    store.setSelectedModelId(null)
    expect(store.getSelectedPromptId()).toBe(custom.id)
  })

  it('提示词文件损坏时抛出 STORAGE 错误', () => {
    writeFileSync(join(dataDir, 'prompts.json'), '{ broken json')
    expectError(() => service.list(), 'STORAGE')
  })
})
