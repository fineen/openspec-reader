import { randomUUID } from 'node:crypto'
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
  PdfExportResult,
  PdfExportTarget,
  PdfExportTask,
  PromptInput,
  PromptListResult,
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
import { createPromptService, type PromptService } from './services/promptService'
import {
  buildPdfFooterTemplate,
  buildPdfHeaderTemplate,
  createPdfExportService,
  type PdfExportService
} from './services/pdfExportService'
import { createSecretStore, type SafeStorageBackend } from './services/secretStore'
import { assertSpecDirectory, readSpecFile, scanSpecDirectory } from './services/specScanner'
import { createStore, type DataStore } from './services/store'

export interface AppServices {
  store: DataStore
  models: ModelService
  prompts: PromptService
  interpretations: InterpretationService
  pdf: PdfExportService
  dispose(): void
}

function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send(channel, payload)
    }
  }
}

interface ActivePdfJob {
  token: string
  task: PdfExportTask
  window: BrowserWindow
  taskTaken: boolean
  resolveReady: () => void
}

let activePdfJob: ActivePdfJob | null = null

function loadExportRoute(win: BrowserWindow, token: string): Promise<void> {
  const hash = `export?token=${encodeURIComponent(token)}`
  if (process.env.ELECTRON_RENDERER_URL) {
    const base = (process.env.ELECTRON_RENDERER_URL.split('#')[0] ?? '').replace(/\/$/, '')
    return win.loadURL(`${base}#${hash}`)
  }
  return win.loadFile(join(__dirname, '../renderer/index.html'), { hash })
}

async function renderPdfInHiddenWindow(task: PdfExportTask): Promise<Buffer> {
  const token = randomUUID()
  let settled = false
  let resolveReady!: () => void
  let rejectReady!: (error: Error) => void
  const readyPromise = new Promise<void>((resolvePromise, rejectPromise) => {
    resolveReady = resolvePromise
    rejectReady = rejectPromise
  })
  readyPromise.catch(() => undefined)
  const settleResolve = (): void => {
    if (settled) return
    settled = true
    resolveReady()
  }
  const settleReject = (error: Error): void => {
    if (settled) return
    settled = true
    rejectReady(error)
  }

  const win = new BrowserWindow({
    show: false,
    width: 900,
    height: 1200,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false
    }
  })
  activePdfJob = { token, task, window: win, taskTaken: false, resolveReady: settleResolve }
  const timeout = setTimeout(() => {
    if (settled) return
    settleReject(new Error('导出 PDF 渲染超时'))
    if (!win.isDestroyed()) win.destroy()
  }, 15_000)

  try {
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', (event, url) => {
      if (url === win.webContents.getURL()) return
      event.preventDefault()
    })
    win.webContents.on('did-fail-load', (_event, errorCode, errorDescription) => {
      settleReject(new Error(`导出页面加载失败（${errorCode} ${errorDescription}）`))
    })
    win.webContents.on('render-process-gone', () => {
      settleReject(new Error('导出页面渲染进程异常退出'))
    })
    win.on('closed', () => settleReject(new Error('导出窗口已关闭')))

    const loadPromise = Promise.resolve().then(() => loadExportRoute(win, token))
    loadPromise.catch(() => undefined)
    await Promise.race([loadPromise, readyPromise])
    await loadPromise
    await readyPromise
    clearTimeout(timeout)
    return await win.webContents.printToPDF({
      pageSize: 'A4',
      printBackground: true,
      displayHeaderFooter: true,
      margins: { top: 0.75, bottom: 0.7, left: 0.6, right: 0.6 },
      headerTemplate: buildPdfHeaderTemplate(task.headerText),
      footerTemplate: buildPdfFooterTemplate()
    })
  } finally {
    clearTimeout(timeout)
    if (activePdfJob?.token === token) activePdfJob = null
    if (!win.isDestroyed()) win.destroy()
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

  const prompts = createPromptService({ store })

  const interpretations = createInterpretationService({
    store,
    resolveModel: (id) => models.resolve(id),
    resolvePrompt: () => prompts.resolveSelected(),
    streamChat,
    emit: {
      chunk: (event) => broadcast(IPC.evtInterpretationChunk, event),
      done: (event) => broadcast(IPC.evtInterpretationDone, event),
      error: (event) => broadcast(IPC.evtInterpretationError, event)
    }
  })

  const pdf = createPdfExportService({
    store,
    readSpecFile,
    chooseSavePath: async (defaultFileName) => {
      const parent = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
      const options: Electron.SaveDialogOptions = {
        title: '导出 PDF',
        buttonLabel: '导出',
        defaultPath: join(app.getPath('downloads'), defaultFileName),
        filters: [{ name: 'PDF 文档', extensions: ['pdf'] }]
      }
      const result = parent
        ? await dialog.showSaveDialog(parent, options)
        : await dialog.showSaveDialog(options)
      return result.canceled || !result.filePath ? null : result.filePath
    },
    renderPdf: renderPdfInHiddenWindow
  })

  return {
    store,
    models,
    prompts,
    interpretations,
    pdf,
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

  handle(IPC.promptsList, (): PromptListResult => services.prompts.list())

  handle(IPC.promptsSave, (_event, rawInput): PromptListResult => {
    const input = requireObject(rawInput, 'input')
    const payload: PromptInput = {
      title: requireString(input.title, 'title'),
      content: requireString(input.content, 'content')
    }
    if (input.id !== undefined) {
      payload.id = requireString(input.id, 'id')
    }
    return services.prompts.save(payload)
  })

  handle(IPC.promptsRemove, (_event, rawId): PromptListResult => {
    const id = requireString(rawId, 'id')
    return services.prompts.remove(id)
  })

  handle(IPC.promptsSetSelected, (_event, rawId): PromptListResult => {
    const id = requireString(rawId, 'id')
    return services.prompts.setSelected(id)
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

  handle(IPC.pdfExport, async (_event, rawTarget): Promise<PdfExportResult> => {
    const input = requireObject(rawTarget, 'target')
    const kind = requireString(input.kind, 'kind')
    let target: PdfExportTarget
    if (kind === 'specFile') {
      target = {
        kind: 'specFile',
        specId: requireString(input.specId, 'specId'),
        relativePath: requireString(input.relativePath, 'relativePath')
      }
    } else if (kind === 'interpretation') {
      target = {
        kind: 'interpretation',
        interpretationId: requireString(input.interpretationId, 'interpretationId')
      }
    } else {
      throw new AppErrorException('VALIDATION', '不支持的导出类型')
    }
    return services.pdf.exportPdf(target)
  })

  handle(IPC.pdfGetTask, (event, rawToken): PdfExportTask => {
    const token = requireString(rawToken, 'token')
    const job = activePdfJob
    if (
      !job ||
      job.token !== token ||
      job.window.isDestroyed() ||
      event.sender.id !== job.window.webContents.id
    ) {
      throw new AppErrorException('UNAUTHORIZED', '无权访问该导出任务。')
    }
    if (job.taskTaken) {
      throw new AppErrorException('NOT_FOUND', '导出任务已读取。')
    }
    job.taskTaken = true
    return job.task
  })

  handle(IPC.pdfReady, (event, rawToken): boolean => {
    const token = requireString(rawToken, 'token')
    const job = activePdfJob
    if (
      !job ||
      job.token !== token ||
      job.window.isDestroyed() ||
      event.sender.id !== job.window.webContents.id
    ) {
      throw new AppErrorException('UNAUTHORIZED', '无权访问该导出任务。')
    }
    job.resolveReady()
    return true
  })
}

export function resolveUserDataFromEnv(): void {
  const custom = process.env.OPENSPEC_READER_USER_DATA
  if (custom && custom.trim()) {
    app.setPath('userData', resolve(custom.trim()))
  }
}
