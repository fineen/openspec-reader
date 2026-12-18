import { randomUUID } from 'node:crypto'
import type {
  InterpretationChunkEvent,
  InterpretationDoneEvent,
  InterpretationErrorEvent,
  InterpretationRecord,
  StartInterpretationInput,
  StartInterpretationResult
} from '@shared/types'
import {
  buildChatMessages,
  type PromptFile,
  type ResolvedPrompt
} from '@shared/prompt'
import { AppErrorException, toAppError } from './errors'
import type { StreamChatOptions, StreamChatResult } from './llmClient'
import type { ResolvedModel } from './modelService'
import { readSpecFile, scanSpecDirectory } from './specScanner'
import type { DataStore } from './store'

export interface InterpretationEmitter {
  chunk(event: InterpretationChunkEvent): void
  done(event: InterpretationDoneEvent): void
  error(event: InterpretationErrorEvent): void
}

export interface InterpretationServiceDeps {
  store: DataStore
  resolveModel: (id: string) => Promise<ResolvedModel>
  resolvePrompt: () => ResolvedPrompt
  streamChat: (options: StreamChatOptions) => Promise<StreamChatResult>
  emit: InterpretationEmitter
  now?: () => Date
  generateId?: () => string
  schedule?: (task: () => void) => void
  firstTokenTimeoutMs?: number
  idleTimeoutMs?: number
}

export interface InterpretationService {
  start(input: StartInterpretationInput): Promise<StartInterpretationResult>
  cancel(requestId: string): boolean
  dispose(): void
}

interface ActiveRequest {
  requestId: string
  specId: string
  controller: AbortController
}

export function createInterpretationService(
  deps: InterpretationServiceDeps
): InterpretationService {
  const { store, emit } = deps
  const now = deps.now ?? (() => new Date())
  const generateId = deps.generateId ?? (() => randomUUID())
  const schedule =
    deps.schedule ??
    ((task: () => void): void => {
      setTimeout(task, 0)
    })

  const activeBySpec = new Map<string, ActiveRequest>()
  let disposed = false

  function releaseActive(specId: string, requestId: string): void {
    if (activeBySpec.get(specId)?.requestId === requestId) {
      activeBySpec.delete(specId)
    }
  }

  async function start(input: StartInterpretationInput): Promise<StartInterpretationResult> {
    if (disposed) {
      throw new AppErrorException('CANCELLED', '应用正在退出，无法开始生成')
    }

    const spec = store.getSpec(input.specId)
    if (!spec) {
      throw new AppErrorException('NOT_FOUND', '未找到当前选中的 Spec，请重新选择。')
    }
    if (activeBySpec.has(spec.id)) {
      throw new AppErrorException('BUSY', '该 Spec 已有解读正在生成，请先停止或等待完成')
    }

    const requestId = generateId()
    const controller = new AbortController()
    activeBySpec.set(spec.id, { requestId, specId: spec.id, controller })
    const startedAtDate = now()
    const startedMs = startedAtDate.getTime()

    let model: ResolvedModel
    let files: Awaited<ReturnType<typeof scanSpecDirectory>>
    let loadedFiles: PromptFile[]
    let prompt: ResolvedPrompt

    try {
      prompt = deps.resolvePrompt()
      model = await deps.resolveModel(input.modelConfigId)
      if (controller.signal.aborted) {
        throw new AppErrorException('CANCELLED', '已停止生成')
      }
      files = await scanSpecDirectory(spec.directory)
      if (files.length === 0) {
        throw new AppErrorException(
          'NO_FILES',
          `Spec 目录下没有找到任何 Markdown 文件：${spec.directory}`
        )
      }
      loadedFiles = []
      for (const file of files) {
        if (controller.signal.aborted) {
          throw new AppErrorException('CANCELLED', '已停止生成')
        }
        const content = await readSpecFile(spec.directory, file.relativePath)
        loadedFiles.push({ relativePath: content.relativePath, content: content.content })
      }
    } catch (error) {
      releaseActive(spec.id, requestId)
      throw error
    }

    const messages = buildChatMessages(spec.directory, loadedFiles, prompt.content)

    const run = async (): Promise<void> => {
      try {
        if (controller.signal.aborted) {
          throw new AppErrorException('CANCELLED', '已停止生成')
        }

        const result = await deps.streamChat({
          config: {
            baseUrl: model.baseUrl,
            apiKey: model.apiKey,
            model: model.model,
            provider: model.provider
          },
          messages,
          signal: controller.signal,
          onDelta: (delta) => emit.chunk({ requestId, specId: spec.id, delta }),
          firstTokenTimeoutMs: deps.firstTokenTimeoutMs,
          idleTimeoutMs: deps.idleTimeoutMs
        })

        const content = result.content
        if (!content.trim()) {
          throw new AppErrorException(
            'EMPTY_RESPONSE',
            '模型未返回有效内容，请检查模型配置或稍后重试。'
          )
        }

        const finishedAt = now()
        const record: InterpretationRecord = {
          id: generateId(),
          specId: spec.id,
          modelConfigId: model.id,
          modelName: model.name,
          provider: model.provider,
          model: model.model,
          createdAt: finishedAt.toISOString(),
          durationMs: Math.max(0, finishedAt.getTime() - startedMs),
          fileCount: files.length,
          charCount: content.length
        }

        store.saveInterpretation(record, content)
        releaseActive(spec.id, requestId)
        emit.done({ requestId, record, content })
      } catch (error) {
        releaseActive(spec.id, requestId)
        const appError = toAppError(error)
        emit.error({
          requestId,
          specId: spec.id,
          code: appError.code,
          message: appError.message,
          cancelled: appError.code === 'CANCELLED'
        })
      }
    }

    schedule(() => {
      void run()
    })

    return {
      requestId,
      specId: spec.id,
      modelConfigId: model.id,
      modelName: model.name,
      provider: model.provider,
      model: model.model,
      startedAt: startedAtDate.toISOString()
    }
  }

  function cancel(requestId: string): boolean {
    for (const entry of activeBySpec.values()) {
      if (entry.requestId === requestId) {
        entry.controller.abort()
        return true
      }
    }
    return false
  }

  function dispose(): void {
    disposed = true
    for (const entry of activeBySpec.values()) {
      entry.controller.abort()
    }
    activeBySpec.clear()
  }

  return { start, cancel, dispose }
}
