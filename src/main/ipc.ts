import { join, resolve } from 'node:path'
import {
  BrowserWindow,
  app,
  dialog,
  ipcMain,
  safeStorage,
  type IpcMainInvokeEvent
} from 'electron'
import type {
  DeleteInterpretationResult,
  DeleteSpecResult,
  IpcResult,
  ModelConfigInput,
  ModelListResult,
  Spec,
  SpecFile,
  SpecFileContent,
  SpecInput,
  StartInterpretationInput,
  StartInterpretationResult
} from '@shared/types'
import { IPC } from '@shared/ipc'
import { AppErrorException, toAppError } from './services/errors'
import { createInterpretationService, type InterpretationService } from './services/interpretationService'
import { streamChat, testConnection } from './services/llmClient'
import { createModelService, type ModelService } from './services/modelService'
import { createSecretStore, type SafeStorageBackend } from './services/secretStore'
import { assertSpecDirectory, readSpecFile, scanSpecDirectory } from './services/specScanner'
import { createStore, type DataStore } from './services/store'

export interface AppServices {
  store: DataStore
  models: ModelService
  interpretations: InterpretationService
  dispose(): void
}

function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send(channel, payload)
    }
  }
}

export function createServices(): AppServices {
  const dataDir = join(app.getPath('userData'), 'data')
  const store = createStore({ dataDir })

  const backend: SafeStorageBackend = {
    isEncryptionAvailable: () => safeStorage.isAsyncEncryptionAvailable(),
    encryptString: (plain) => safeStorage.encryptStringAsync(plain),
    decryptString: async (encrypted) => (await safeStorage.decryptStringAsync(encrypted)).result
  }
  const secrets = createSecretStore(backend)

  const models = createModelService({
    store,
    secrets,
    testConnection: (config) => testConnection(config)
  })

  const interpretations = createInterpretationService({
    store,
    resolveModel: (id) => models.resolve(id),
    streamChat,
    emit: {
      chunk: (event) => broadcast(IPC.evtInterpretationChunk, event),
      done: (event) => broadcast(IPC.evtInterpretationDone, event),
      error: (event) => broadcast(IPC.evtInterpretationError, event)
    }
  })

  return {
    store,
    models,
    interpretations,
    dispose: () => interpretations.dispose()
  }
}

function handle(
  channel: string,
  handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown | Promise<unknown>
): void {
  ipcMain.handle(channel, async (event, ...args: unknown[]): Promise<IpcResult<unknown>> => {
    try {
      const data = await handler(event, ...args)
      return { ok: true, data }
    } catch (error) {
      return { ok: false, error: toAppError(error) }
    }
  })
}

function requireObject(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object') {
    throw new AppErrorException('VALIDATION', `参数 ${label} 格式不正确`)
  }
  return value as Record<string, unknown>
}

function requireString(value: unknown, label: string): string {
  if (typeof value !== 'string') {
    throw new AppErrorException('VALIDATION', `参数 ${label} 格式不正确`)
  }
  return value
}

function validateSpecFields(input: Record<string, unknown>): SpecInput {
  const title = requireString(input.title, 'title').trim()
  const directory = requireString(input.directory, 'directory').trim()
  if (!title) throw new AppErrorException('VALIDATION', '请填写 Spec 标题')
  if (!directory) throw new AppErrorException('VALIDATION', '请选择 Spec 所在目录')
  return { title, directory }
}

export function registerIpcHandlers(services: AppServices): void {
  const { store, models, interpretations } = services

  handle(IPC.dialogSelectDirectory, async (event): Promise<string | null> => {
    const parent = BrowserWindow.fromWebContents(event.sender)
    const options: Electron.OpenDialogOptions = {
      title: '选择 Spec 所在目录',
      buttonLabel: '选择此目录',
      properties: ['openDirectory', 'createDirectory']
    }
    const result = parent
      ? await dialog.showOpenDialog(parent, options)
      : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
  })

  handle(IPC.specsList, (): Spec[] => store.listSpecs())

  handle(IPC.specsAdd, async (_event, rawInput): Promise<Spec> => {
    const input = validateSpecFields(requireObject(rawInput, 'input'))
    await assertSpecDirectory(input.directory)
    return store.createSpec(input)
  })

  handle(IPC.specsUpdate, async (_event, rawInput): Promise<Spec> => {
    const input = requireObject(rawInput, 'input')
    const id = requireString(input.id, 'id')
    const fields = validateSpecFields(input)
    await assertSpecDirectory(fields.directory)
    return store.updateSpec({ id, ...fields })
  })

  handle(IPC.specsRemove, (_event, rawInput): DeleteSpecResult => {
    const input = requireObject(rawInput, 'input')
    const id = requireString(input.id, 'id')
    const deleteInterpretations = input.deleteInterpretations === true
    const removedInterpretationIds = store.deleteSpec(id, deleteInterpretations)
    return { removedInterpretationIds }
  })

  handle(IPC.specsScanFiles, async (_event, rawSpecId): Promise<SpecFile[]> => {
    const specId = requireString(rawSpecId, 'specId')
    const spec = store.getSpec(specId)
    if (!spec) throw new AppErrorException('NOT_FOUND', '未找到当前选中的 Spec，请重新选择。')
    return scanSpecDirectory(spec.directory)
  })

  handle(
    IPC.specsReadFile,
    async (_event, rawSpecId, rawRelativePath): Promise<SpecFileContent> => {
      const specId = requireString(rawSpecId, 'specId')
      const relativePath = requireString(rawRelativePath, 'relativePath')
      const spec = store.getSpec(specId)
      if (!spec) throw new AppErrorException('NOT_FOUND', '未找到当前选中的 Spec，请重新选择。')
      return readSpecFile(spec.directory, relativePath)
    }
  )

  handle(IPC.modelsList, (): ModelListResult => models.list())

  handle(IPC.modelsSave, async (_event, rawInput): Promise<ModelListResult> => {
    const input = requireObject(rawInput, 'input') as unknown as ModelConfigInput
    return models.save(input)
  })

  handle(IPC.modelsRemove, (_event, rawId): ModelListResult => {
    const id = requireString(rawId, 'id')
    return models.remove(id)
  })

  handle(IPC.modelsSetSelected, (_event, rawId): ModelListResult => {
    if (rawId !== null && typeof rawId !== 'string') {
      throw new AppErrorException('VALIDATION', '参数 id 格式不正确')
    }
    return models.setSelected(rawId)
  })

  handle(IPC.modelsTest, async (_event, rawInput) => {
    const input = requireObject(rawInput, 'input') as unknown as ModelConfigInput
    return models.test(input)
  })

  handle(IPC.interpretationsList, (_event, rawSpecId) => {
    const specId = requireString(rawSpecId, 'specId')
    return store.listInterpretations(specId)
  })

  handle(IPC.interpretationsGet, (_event, rawId) => {
    const id = requireString(rawId, 'id')
    const detail = store.getInterpretation(id)
    if (!detail) {
      throw new AppErrorException('NOT_FOUND', '该解读记录不存在或本地解读文件已被删除。')
    }
    return detail
  })

  handle(IPC.interpretationsDelete, (_event, rawId): DeleteInterpretationResult => {
    const id = requireString(rawId, 'id')
    const removed = store.deleteInterpretation(id)
    if (!removed) {
      throw new AppErrorException('NOT_FOUND', '该解读记录不存在或已被删除。')
    }
    return { id }
  })

  handle(
    IPC.interpretationsStart,
    async (_event, rawInput): Promise<StartInterpretationResult> => {
      const input = requireObject(rawInput, 'input')
      const startInput: StartInterpretationInput = {
        specId: requireString(input.specId, 'specId'),
        modelConfigId: requireString(input.modelConfigId, 'modelConfigId')
      }
      return interpretations.start(startInput)
    }
  )

  handle(IPC.interpretationsCancel, (_event, rawRequestId): boolean => {
    const requestId = requireString(rawRequestId, 'requestId')
    return interpretations.cancel(requestId)
  })
}

export function resolveUserDataFromEnv(): void {
  const custom = process.env.OPENSPEC_READER_USER_DATA
  if (custom && custom.trim()) {
    app.setPath('userData', resolve(custom.trim()))
  }
}
