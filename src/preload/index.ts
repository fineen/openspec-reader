import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { DesktopApi } from '../shared/api'
import { IPC } from '../shared/ipc'
import type {
  ConnectionTestResult,
  DeleteInterpretationResult,
  DeleteSpecInput,
  DeleteSpecResult,
  InterpretationChunkEvent,
  InterpretationDetail,
  InterpretationDoneEvent,
  InterpretationErrorEvent,
  InterpretationRecord,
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
  SpecUpdateInput,
  StartInterpretationInput,
  StartInterpretationResult
} from '../shared/types'

function invoke<T>(channel: string, ...args: unknown[]): Promise<IpcResult<T>> {
  return ipcRenderer.invoke(channel, ...args) as Promise<IpcResult<T>>
}

function subscribe<T>(channel: string, listener: (payload: T) => void): () => void {
  const wrapped = (_event: IpcRendererEvent, payload: T): void => {
    listener(payload)
  }
  ipcRenderer.on(channel, wrapped)
  return () => {
    ipcRenderer.removeListener(channel, wrapped)
  }
}

const api: DesktopApi = {
  selectDirectory: () => invoke<string | null>(IPC.dialogSelectDirectory),
  specs: {
    list: () => invoke<Spec[]>(IPC.specsList),
    add: (input: SpecInput) => invoke<Spec>(IPC.specsAdd, input),
    update: (input: SpecUpdateInput) => invoke<Spec>(IPC.specsUpdate, input),
    remove: (input: DeleteSpecInput) => invoke<DeleteSpecResult>(IPC.specsRemove, input),
    scanFiles: (specId: string) => invoke<SpecFile[]>(IPC.specsScanFiles, specId),
    readFile: (specId: string, relativePath: string) =>
      invoke<SpecFileContent>(IPC.specsReadFile, specId, relativePath)
  },
  models: {
    list: () => invoke<ModelListResult>(IPC.modelsList),
    save: (input: ModelConfigInput) => invoke<ModelListResult>(IPC.modelsSave, input),
    remove: (id: string) => invoke<ModelListResult>(IPC.modelsRemove, id),
    setSelected: (id: string | null) => invoke<ModelListResult>(IPC.modelsSetSelected, id),
    test: (input: ModelConfigInput) => invoke<ConnectionTestResult>(IPC.modelsTest, input)
  },
  prompts: {
    list: () => invoke<PromptListResult>(IPC.promptsList),
    save: (input: PromptInput) => invoke<PromptListResult>(IPC.promptsSave, input),
    remove: (id: string) => invoke<PromptListResult>(IPC.promptsRemove, id),
    setSelected: (id: string) => invoke<PromptListResult>(IPC.promptsSetSelected, id)
  },
  interpretations: {
    list: (specId: string) => invoke<InterpretationRecord[]>(IPC.interpretationsList, specId),
    get: (id: string) => invoke<InterpretationDetail>(IPC.interpretationsGet, id),
    delete: (id: string) => invoke<DeleteInterpretationResult>(IPC.interpretationsDelete, id),
    start: (input: StartInterpretationInput) =>
      invoke<StartInterpretationResult>(IPC.interpretationsStart, input),
    cancel: (requestId: string) => invoke<boolean>(IPC.interpretationsCancel, requestId)
  },
  pdf: {
    export: (target: PdfExportTarget) => invoke<PdfExportResult>(IPC.pdfExport, target),
    getTask: (token: string) => invoke<PdfExportTask>(IPC.pdfGetTask, token),
    ready: (token: string) => invoke<boolean>(IPC.pdfReady, token)
  },
  events: {
    onChunk: (listener: (event: InterpretationChunkEvent) => void) =>
      subscribe<InterpretationChunkEvent>(IPC.evtInterpretationChunk, listener),
    onDone: (listener: (event: InterpretationDoneEvent) => void) =>
      subscribe<InterpretationDoneEvent>(IPC.evtInterpretationDone, listener),
    onError: (listener: (event: InterpretationErrorEvent) => void) =>
      subscribe<InterpretationErrorEvent>(IPC.evtInterpretationError, listener)
  }
}

contextBridge.exposeInMainWorld('api', api)
