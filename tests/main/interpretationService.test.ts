import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppErrorException } from '@main/services/errors'
import {
  createInterpretationService,
  type InterpretationServiceDeps
} from '@main/services/interpretationService'
import type { StreamChatOptions, StreamChatResult } from '@main/services/llmClient'
import type { ResolvedModel } from '@main/services/modelService'
import { createStore, type DataStore } from '@main/services/store'
import {
  BUILT_IN_PROMPT_ID,
  BUILT_IN_PROMPT_TITLE,
  SYSTEM_PROMPT
} from '@shared/prompt'
import type {
  InterpretationChunkEvent,
  InterpretationDoneEvent,
  InterpretationErrorEvent
} from '@shared/types'

let root: string
let dataDir: string
let specDir: string
let store: DataStore
let chunks: InterpretationChunkEvent[]
let dones: InterpretationDoneEvent[]
let errors: InterpretationErrorEvent[]
let captured: StreamChatOptions[]
let serviceId: number

const model: ResolvedModel = {
  id: 'model-1',
  name: 'DeepSeek 生产',
  provider: 'deepseek',
  baseUrl: 'http://127.0.0.1:9999/v1',
  apiKey: 'sk-test',
  model: 'deepseek-flash'
}

type FakeStream = (options: StreamChatOptions) => Promise<StreamChatResult>

function makeService(
  streamChat: FakeStream,
  overrides: Partial<InterpretationServiceDeps> = {}
): ReturnType<typeof createInterpretationService> {
  serviceId = 0
  return createInterpretationService({
    store,
    resolveModel: async (id) => {
      if (id !== model.id) throw new AppErrorException('NOT_FOUND', '未找到所选的模型配置')
      return model
    },
    streamChat: (options) => {
      captured.push(options)
      return streamChat(options)
    },
    emit: {
      chunk: (event) => chunks.push(event),
      done: (event) => dones.push(event),
      error: (event) => errors.push(event)
    },
    now: () => {
      const base = Date.UTC(2026, 11, 18, 2, 22, 22)
      const step = clockStep++
      return new Date(base + step * 1000)
    },
    generateId: () => `gen-${++serviceId}`,
    resolvePrompt: () => ({
      id: BUILT_IN_PROMPT_ID,
      title: BUILT_IN_PROMPT_TITLE,
      content: SYSTEM_PROMPT
    }),
    ...overrides
  })
}

let clockStep = 0

async function waitFor(check: () => boolean): Promise<void> {
  await vi.waitFor(
    () => {
      if (!check()) throw new Error('condition not met yet')
    },
    { timeout: 1500, interval: 5 }
  )
}

function setupSpec(
  files: Record<string, string> = {
    'proposal.md': '# Proposal 内容',
    'specs/access-control/spec.md': '# 访问控制 内容',
    'notes.txt': 'ignored'
  },
  options: { dir?: string; title?: string } = {}
): string {
  const dir = options.dir ?? specDir
  for (const [relativePath, content] of Object.entries(files)) {
    const full = join(dir, relativePath)
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, content, 'utf8')
  }
  return store.createSpec({ title: options.title ?? '访问控制改造', directory: dir }).id
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'openspec-interp-'))
  dataDir = join(root, 'data')
  specDir = join(root, 'spec')
  mkdirSync(specDir, { recursive: true })
  chunks = []
  dones = []
  errors = []
  captured = []
  clockStep = 0
  let storeId = 0
  store = createStore({
    dataDir,
    now: () => new Date('2026-12-18T01:00:00.000Z'),
    generateId: () => `spec-${++storeId}`
  })
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('智能解读服务', () => {
  it('流式生成成功：推送增量、保存记录并返回元信息', async () => {
    const specId = setupSpec()
    const service = makeService(async (options) => {
      options.onDelta('## 标题\n')
      options.onDelta('正文内容')
      return { content: '## 标题\n正文内容' }
    })

    const started = await service.start({ specId, modelConfigId: 'model-1' })
    expect(started).toMatchObject({
      requestId: 'gen-1',
      specId,
      modelConfigId: 'model-1',
      modelName: 'DeepSeek 生产',
      provider: 'deepseek',
      model: 'deepseek-flash',
      startedAt: '2026-12-18T02:22:22.000Z'
    })

    await waitFor(() => dones.length === 1)
    expect(errors).toEqual([])
    expect(chunks).toEqual([
      { requestId: 'gen-1', specId, delta: '## 标题\n' },
      { requestId: 'gen-1', specId, delta: '正文内容' }
    ])

    expect(captured).toHaveLength(1)
    const options = captured[0]
    expect(options.config).toEqual({
      baseUrl: 'http://127.0.0.1:9999/v1',
      apiKey: 'sk-test',
      model: 'deepseek-flash',
      provider: 'deepseek'
    })
    expect(options.messages[0].role).toBe('system')
    const userPrompt = options.messages[1].content
    expect(userPrompt).toContain('proposal.md')
    expect(userPrompt).toContain('# Proposal 内容')
    expect(userPrompt).toContain('specs/access-control/spec.md')
    expect(userPrompt).toContain('# 访问控制 内容')
    expect(userPrompt).not.toContain('notes.txt')

    const done = dones[0]
    expect(done.requestId).toBe('gen-1')
    expect(done.content).toBe('## 标题\n正文内容')
    expect(done.record).toMatchObject({
      id: 'gen-2',
      specId,
      modelConfigId: 'model-1',
      modelName: 'DeepSeek 生产',
      provider: 'deepseek',
      model: 'deepseek-flash',
      fileCount: 2,
      charCount: '## 标题\n正文内容'.length,
      durationMs: 1000
    })
    expect(Date.parse(done.record.createdAt) - Date.parse(started.startedAt)).toBe(1000)

    const list = store.listInterpretations(specId)
    expect(list).toHaveLength(1)
    expect(store.getInterpretation(done.record.id)?.content).toBe('## 标题\n正文内容')
  })

  it('生成时使用 resolvePrompt 返回的系统提示词', async () => {
    const specId = setupSpec()
    const service = makeService(async () => ({ content: '自定义提示词解读结果' }), {
      resolvePrompt: () => ({
        id: 'custom-1',
        title: '自定义提示词',
        content: '我的系统提示词'
      })
    })

    await service.start({ specId, modelConfigId: 'model-1' })
    await waitFor(() => dones.length === 1)
    expect(captured).toHaveLength(1)
    expect(captured[0].messages[0]).toEqual({ role: 'system', content: '我的系统提示词' })
    expect(captured[0].messages[1].content).toContain('proposal.md')
  })

  it('生成开始后切换提示词不影响已发起请求的快照', async () => {
    const specA = setupSpec()
    const secondDir = join(root, 'spec-2')
    const specB = setupSpec(
      { 'other.md': '# 另一个 Spec 的内容' },
      { dir: secondDir, title: '第二个 Spec' }
    )
    let promptContent = '提示词 A'
    const pending: Array<{
      options: StreamChatOptions
      resolve: (result: StreamChatResult) => void
    }> = []
    const service = makeService(
      (options) =>
        new Promise<StreamChatResult>((resolve) => {
          pending.push({ options, resolve })
        }),
      {
        resolvePrompt: () => ({ id: 'custom-1', title: '自定义', content: promptContent })
      }
    )

    await service.start({ specId: specA, modelConfigId: 'model-1' })
    await waitFor(() => pending.length === 1)
    promptContent = '提示词 B'
    await service.start({ specId: specB, modelConfigId: 'model-1' })
    await waitFor(() => pending.length === 2)

    expect(pending[0].options.messages[0].content).toBe('提示词 A')
    expect(pending[1].options.messages[0].content).toBe('提示词 B')
    pending[0].resolve({ content: 'A 结果' })
    pending[1].resolve({ content: 'B 结果' })
    await waitFor(() => dones.length === 2)
  })

  it('解析提示词失败时 start 拒绝并释放活动状态', async () => {
    const specId = setupSpec()
    let shouldFail = true
    const service = makeService(async () => ({ content: 'ok' }), {
      resolvePrompt: () => {
        if (shouldFail) throw new AppErrorException('STORAGE', '读取提示词失败')
        return { id: BUILT_IN_PROMPT_ID, title: BUILT_IN_PROMPT_TITLE, content: SYSTEM_PROMPT }
      }
    })

    await expect(service.start({ specId, modelConfigId: 'model-1' })).rejects.toMatchObject({
      code: 'STORAGE',
      message: '读取提示词失败'
    })
    shouldFail = false
    await service.start({ specId, modelConfigId: 'model-1' })
    await waitFor(() => dones.length === 1)
    expect(store.listInterpretations(specId)).toHaveLength(1)
  })

  it('再次生成会创建新记录且不覆盖旧记录', async () => {
    const specId = setupSpec()
    let call = 0
    const service = makeService(async (options) => {
      call += 1
      const text = `第${call}份解读`
      options.onDelta(text)
      return { content: text }
    })

    const first = await service.start({ specId, modelConfigId: 'model-1' })
    await waitFor(() => dones.length === 1)
    const second = await service.start({ specId, modelConfigId: 'model-1' })
    await waitFor(() => dones.length === 2)

    expect(second.requestId).not.toBe(first.requestId)
    const records = store.listInterpretations(specId)
    expect(records).toHaveLength(2)
    expect(new Set(records.map((r) => r.id)).size).toBe(2)
    expect(store.getInterpretation(dones[0].record.id)?.content).toBe('第1份解读')
    expect(store.getInterpretation(dones[1].record.id)?.content).toBe('第2份解读')
  })

  it('模型返回空白内容时报 EMPTY_RESPONSE 且不落盘', async () => {
    const specId = setupSpec()
    const service = makeService(async () => ({ content: '  \n\t ' }))

    await service.start({ specId, modelConfigId: 'model-1' })
    await waitFor(() => errors.length === 1)
    expect(errors[0]).toMatchObject({
      requestId: 'gen-1',
      specId,
      code: 'EMPTY_RESPONSE',
      cancelled: false
    })
    expect(store.listInterpretations(specId)).toEqual([])
    expect(existsSync(join(dataDir, 'interpretations', 'files'))).toBe(false)
    expect(dones).toEqual([])
  })

  it('用户停止生成：发出 cancelled 错误事件、不落盘，并可再次生成', async () => {
    const specId = setupSpec()
    let streamStarted = false
    let mode: 'hang' | 'succeed' = 'hang'
    const service = makeService((options) => {
      if (mode === 'succeed') {
        options.onDelta('恢复后的内容')
        return Promise.resolve({ content: '恢复后的内容' })
      }
      return new Promise<StreamChatResult>((_resolve, reject) => {
        streamStarted = true
        if (options.signal?.aborted) {
          reject(new AppErrorException('CANCELLED', '已停止生成'))
          return
        }
        options.signal?.addEventListener(
          'abort',
          () => reject(new AppErrorException('CANCELLED', '已停止生成')),
          { once: true }
        )
      })
    })

    const started = await service.start({ specId, modelConfigId: 'model-1' })
    await waitFor(() => streamStarted)
    expect(service.cancel(started.requestId)).toBe(true)
    await waitFor(() => errors.length === 1)
    expect(errors[0]).toMatchObject({
      requestId: 'gen-1',
      specId,
      code: 'CANCELLED',
      message: '已停止生成',
      cancelled: true
    })
    expect(store.listInterpretations(specId)).toEqual([])
    expect(service.cancel(started.requestId)).toBe(false)

    mode = 'succeed'
    const again = await service.start({ specId, modelConfigId: 'model-1' })
    expect(again.requestId).toBe('gen-2')
    await waitFor(() => dones.length === 1)
    expect(store.listInterpretations(specId)).toHaveLength(1)
  })

  it('在流式任务真正启动前取消，不会调用模型也不产生记录', async () => {
    const specId = setupSpec()
    const queued: Array<() => void> = []
    const streamChat = vi.fn<FakeStream>(async () => ({ content: '不应被调用' }))
    const service = makeService(streamChat, {
      schedule: (task) => {
        queued.push(task)
      }
    })

    const started = await service.start({ specId, modelConfigId: 'model-1' })
    expect(service.cancel(started.requestId)).toBe(true)
    queued.forEach((task) => task())
    await waitFor(() => errors.length === 1)
    expect(errors[0]).toMatchObject({ specId, code: 'CANCELLED', cancelled: true })
    expect(streamChat).not.toHaveBeenCalled()
    expect(store.listInterpretations(specId)).toEqual([])
  })

  it('上游错误原样映射为错误事件且不落盘', async () => {
    const specId = setupSpec()
    const service = makeService(async () => {
      throw new AppErrorException('UNAUTHORIZED', 'API Key 无效或没有访问权限（HTTP 401）')
    })

    await service.start({ specId, modelConfigId: 'model-1' })
    await waitFor(() => errors.length === 1)
    expect(errors[0]).toMatchObject({
      requestId: 'gen-1',
      specId,
      code: 'UNAUTHORIZED',
      message: 'API Key 无效或没有访问权限（HTTP 401）',
      cancelled: false
    })
    expect(store.listInterpretations(specId)).toEqual([])
    expect(dones).toEqual([])
  })

  it('并发调用 start 返回 BUSY，前一个结束后可再次开始', async () => {
    const specId = setupSpec()
    let release: ((value: StreamChatResult) => void) | undefined
    let mode: 'pending' | 'immediate' = 'pending'
    const service = makeService((options) => {
      if (mode === 'immediate') {
        options.onDelta('ok')
        return Promise.resolve({ content: 'ok' })
      }
      return new Promise<StreamChatResult>((resolve) => {
        release = resolve
      })
    })

    await service.start({ specId, modelConfigId: 'model-1' })
    await expect(service.start({ specId, modelConfigId: 'model-1' })).rejects.toMatchObject({
      code: 'BUSY'
    })
    await waitFor(() => release !== undefined)
    release?.({ content: '第一份' })
    await waitFor(() => dones.length === 1)

    mode = 'immediate'
    await service.start({ specId, modelConfigId: 'model-1' })
    await waitFor(() => dones.length === 2)
  })

  it('目录缺少 Markdown 文件时报 NO_FILES 并释放活动状态', async () => {
    const emptyDir = join(root, 'empty-spec')
    mkdirSync(emptyDir)
    writeFileSync(join(emptyDir, 'readme.txt'), 'not markdown')
    const emptySpecId = store.createSpec({ title: '空目录', directory: emptyDir }).id
    const realSpecId = setupSpec()

    const service = makeService(async (options) => {
      options.onDelta('ok')
      return { content: 'ok' }
    })

    await expect(service.start({ specId: emptySpecId, modelConfigId: 'model-1' })).rejects.toMatchObject({
      code: 'NO_FILES'
    })
    expect(errors).toEqual([])

    await service.start({ specId: realSpecId, modelConfigId: 'model-1' })
    await waitFor(() => dones.length === 1)
  })

  it('Spec 目录不存在或 Spec / 模型不存在时给出明确错误', async () => {
    const missingSpecId = store.createSpec({
      title: '已移动的 Spec',
      directory: join(root, 'gone')
    }).id
    const specId = setupSpec()
    const service = makeService(async () => ({ content: 'ok' }))

    await expect(
      service.start({ specId: missingSpecId, modelConfigId: 'model-1' })
    ).rejects.toMatchObject({ code: 'SPEC_DIR_NOT_FOUND' })

    await expect(service.start({ specId: 'ghost', modelConfigId: 'model-1' })).rejects.toMatchObject({
      code: 'NOT_FOUND'
    })

    await expect(service.start({ specId, modelConfigId: 'ghost-model' })).rejects.toMatchObject({
      code: 'NOT_FOUND'
    })

    await service.start({ specId, modelConfigId: 'model-1' })
    await waitFor(() => dones.length === 1)
  })

  it('不同 Spec 可同时生成，事件与落盘互不串扰', async () => {
    const specA = setupSpec()
    const secondDir = join(root, 'spec-2')
    const specB = setupSpec(
      { 'other.md': '# 另一个 Spec 的内容' },
      { dir: secondDir, title: '第二个 Spec' }
    )
    const pending: Array<{
      options: StreamChatOptions
      resolve: (result: StreamChatResult) => void
    }> = []
    const service = makeService(
      (options) =>
        new Promise<StreamChatResult>((resolve) => {
          pending.push({ options, resolve })
        })
    )

    const startedA = await service.start({ specId: specA, modelConfigId: 'model-1' })
    const startedB = await service.start({ specId: specB, modelConfigId: 'model-1' })
    expect(startedA.requestId).not.toBe(startedB.requestId)
    await waitFor(() => pending.length === 2)

    const entryA = pending.find((item) => item.options.messages[1].content.includes('proposal.md'))
    const entryB = pending.find((item) => item.options.messages[1].content.includes('other.md'))
    expect(entryA).toBeDefined()
    expect(entryB).toBeDefined()
    entryB?.options.onDelta('B 的解读')
    entryB?.resolve({ content: 'B 的解读' })
    entryA?.options.onDelta('A 的解读')
    entryA?.resolve({ content: 'A 的解读' })

    await waitFor(() => dones.length === 2)
    expect(errors).toEqual([])
    expect(chunks).toHaveLength(2)
    expect(chunks).toEqual(
      expect.arrayContaining([
        { requestId: startedA.requestId, specId: specA, delta: 'A 的解读' },
        { requestId: startedB.requestId, specId: specB, delta: 'B 的解读' }
      ])
    )
    const recordsA = store.listInterpretations(specA)
    const recordsB = store.listInterpretations(specB)
    expect(recordsA).toHaveLength(1)
    expect(recordsB).toHaveLength(1)
    expect(store.getInterpretation(recordsA[0].id)?.content).toBe('A 的解读')
    expect(store.getInterpretation(recordsB[0].id)?.content).toBe('B 的解读')
  })

  it('同一 Spec 生成中再次 start 返回 BUSY，另一 Spec 仍可开始生成', async () => {
    const specA = setupSpec()
    const secondDir = join(root, 'spec-2')
    const specB = setupSpec(
      { 'other.md': '# 另一个 Spec' },
      { dir: secondDir, title: '第二个 Spec' }
    )
    const releases = new Map<string, (result: StreamChatResult) => void>()
    const service = makeService(
      (options) =>
        new Promise<StreamChatResult>((resolve) => {
          const key = options.messages[1].content.includes('other.md') ? 'B' : 'A'
          releases.set(key, resolve)
        })
    )

    const startedA = await service.start({ specId: specA, modelConfigId: 'model-1' })
    await expect(service.start({ specId: specA, modelConfigId: 'model-1' })).rejects.toMatchObject({
      code: 'BUSY'
    })
    const startedB = await service.start({ specId: specB, modelConfigId: 'model-1' })
    await waitFor(() => releases.size === 2)
    releases.get('A')?.({ content: 'A 结果' })
    releases.get('B')?.({ content: 'B 结果' })
    await waitFor(() => dones.length === 2)
    expect(dones.map((event) => event.requestId).sort()).toEqual(
      [startedA.requestId, startedB.requestId].sort()
    )
    expect(store.listInterpretations(specA)).toHaveLength(1)
    expect(store.listInterpretations(specB)).toHaveLength(1)
  })

  it('cancel 只中止对应 Spec，另一个 Spec 继续完成并落盘', async () => {
    const specA = setupSpec()
    const secondDir = join(root, 'spec-2')
    const specB = setupSpec(
      { 'other.md': '# 另一个 Spec' },
      { dir: secondDir, title: '第二个 Spec' }
    )
    let releaseB: ((result: StreamChatResult) => void) | undefined
    let bAborted = false
    const service = makeService((options) => {
      if (options.messages[1].content.includes('other.md')) {
        if (options.signal?.aborted) bAborted = true
        options.signal?.addEventListener(
          'abort',
          () => {
            bAborted = true
          },
          { once: true }
        )
        return new Promise<StreamChatResult>((resolve) => {
          releaseB = resolve
        })
      }
      return new Promise<StreamChatResult>((_resolve, reject) => {
        if (options.signal?.aborted) {
          reject(new AppErrorException('CANCELLED', '已停止生成'))
          return
        }
        options.signal?.addEventListener(
          'abort',
          () => reject(new AppErrorException('CANCELLED', '已停止生成')),
          { once: true }
        )
      })
    })

    const startedA = await service.start({ specId: specA, modelConfigId: 'model-1' })
    const startedB = await service.start({ specId: specB, modelConfigId: 'model-1' })
    await waitFor(() => releaseB !== undefined && captured.length === 2)
    expect(service.cancel(startedA.requestId)).toBe(true)
    await waitFor(() => errors.length === 1)
    expect(errors[0]).toMatchObject({
      requestId: startedA.requestId,
      specId: specA,
      code: 'CANCELLED',
      cancelled: true
    })
    expect(bAborted).toBe(false)
    expect(service.cancel(startedA.requestId)).toBe(false)
    releaseB?.({ content: 'B 完成' })
    await waitFor(() => dones.length === 1)
    expect(dones[0].requestId).toBe(startedB.requestId)
    expect(dones[0].record.specId).toBe(specB)
    expect(store.listInterpretations(specA)).toEqual([])
    expect(store.listInterpretations(specB)).toHaveLength(1)
  })

  it('dispose 同时中止多个 Spec 的进行中请求且均不落盘', async () => {
    const specA = setupSpec()
    const secondDir = join(root, 'spec-2')
    const specB = setupSpec(
      { 'other.md': '# 另一个 Spec' },
      { dir: secondDir, title: '第二个 Spec' }
    )
    const aborted = new Set<string>()
    const service = makeService(
      (options) =>
        new Promise<StreamChatResult>((_resolve, reject) => {
          const key = options.messages[1].content.includes('other.md') ? 'B' : 'A'
          options.signal?.addEventListener(
            'abort',
            () => {
              aborted.add(key)
              reject(new AppErrorException('CANCELLED', '已停止生成'))
            },
            { once: true }
          )
        })
    )

    await service.start({ specId: specA, modelConfigId: 'model-1' })
    await service.start({ specId: specB, modelConfigId: 'model-1' })
    await waitFor(() => captured.length === 2)
    service.dispose()
    await waitFor(() => aborted.size === 2)
    await waitFor(() => errors.length === 2)
    expect(errors.every((event) => event.code === 'CANCELLED' && event.cancelled)).toBe(true)
    expect(errors.map((event) => event.specId).sort()).toEqual([specA, specB].sort())
    expect(store.listInterpretations()).toEqual([])
    expect(readdirSync(dataDir)).not.toContain('interpretations')
    await expect(service.start({ specId: specA, modelConfigId: 'model-1' })).rejects.toMatchObject({
      code: 'CANCELLED'
    })
  })

  it('dispose 会中止进行中的请求', async () => {
    const specId = setupSpec()
    let abortCalled = false
    const service = makeService(
      (options) =>
        new Promise<StreamChatResult>((_resolve, reject) => {
          options.signal?.addEventListener('abort', () => {
            abortCalled = true
            reject(new AppErrorException('CANCELLED', '已停止生成'))
          })
        })
    )

    await service.start({ specId, modelConfigId: 'model-1' })
    await waitFor(() => captured.length === 1)
    service.dispose()
    await waitFor(() => abortCalled)
    expect(store.listInterpretations(specId)).toEqual([])
    expect(readdirSync(join(dataDir))).not.toContain('interpretations')
  })
})
