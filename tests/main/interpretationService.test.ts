import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppErrorException } from '@main/services/errors'
import {
  createInterpretationService,
  type InterpretationServiceDeps
} from '@main/services/interpretationService'
import type { StreamChatOptions, StreamChatResult } from '@main/services/llmClient'
import type { ResolvedModel } from '@main/services/modelService'
import { createStore, type DataStore } from '@main/services/store'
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

function setupSpec(files: Record<string, string> = {
  'proposal.md': '# Proposal 内容',
  'specs/access-control/spec.md': '# 访问控制 内容',
  'notes.txt': 'ignored'
}): string {
  for (const [relativePath, content] of Object.entries(files)) {
    const full = join(specDir, relativePath)
    mkdirSync(join(full, '..'), { recursive: true })
    writeFileSync(full, content, 'utf8')
  }
  return store.createSpec({ title: '访问控制改造', directory: specDir }).id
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
      { requestId: 'gen-1', delta: '## 标题\n' },
      { requestId: 'gen-1', delta: '正文内容' }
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
    expect(errors[0]).toMatchObject({ code: 'CANCELLED', cancelled: true })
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
