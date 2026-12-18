import type {
  ConnectionTestResult,
  DeleteInterpretationResult,
  DeleteSpecInput,
  DeleteSpecResult,
  IpcResult,
  InterpretationChunkEvent,
  InterpretationDetail,
  InterpretationDoneEvent,
  InterpretationErrorEvent,
  InterpretationRecord,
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
} from './types'

export interface DesktopApi {
  selectDirectory(): Promise<IpcResult<string | null>>
  specs: {
    list(): Promise<IpcResult<Spec[]>>
    add(input: SpecInput): Promise<IpcResult<Spec>>
    update(input: SpecUpdateInput): Promise<IpcResult<Spec>>
    remove(input: DeleteSpecInput): Promise<IpcResult<DeleteSpecResult>>
    scanFiles(specId: string): Promise<IpcResult<SpecFile[]>>
    readFile(specId: string, relativePath: string): Promise<IpcResult<SpecFileContent>>
  }
  models: {
    list(): Promise<IpcResult<ModelListResult>>
    save(input: ModelConfigInput): Promise<IpcResult<ModelListResult>>
    remove(id: string): Promise<IpcResult<ModelListResult>>
    setSelected(id: string | null): Promise<IpcResult<ModelListResult>>
    test(input: ModelConfigInput): Promise<IpcResult<ConnectionTestResult>>
  }
  prompts: {
    list(): Promise<IpcResult<PromptListResult>>
    save(input: PromptInput): Promise<IpcResult<PromptListResult>>
    remove(id: string): Promise<IpcResult<PromptListResult>>
    setSelected(id: string): Promise<IpcResult<PromptListResult>>
  }
  interpretations: {
    list(specId: string): Promise<IpcResult<InterpretationRecord[]>>
    get(id: string): Promise<IpcResult<InterpretationDetail>>
    delete(id: string): Promise<IpcResult<DeleteInterpretationResult>>
    start(input: StartInterpretationInput): Promise<IpcResult<StartInterpretationResult>>
    cancel(requestId: string): Promise<IpcResult<boolean>>
  }
  pdf: {
    export(target: PdfExportTarget): Promise<IpcResult<PdfExportResult>>
    getTask(token: string): Promise<IpcResult<PdfExportTask>>
    ready(token: string): Promise<IpcResult<boolean>>
  }
  events: {
    onChunk(listener: (event: InterpretationChunkEvent) => void): () => void
    onDone(listener: (event: InterpretationDoneEvent) => void): () => void
    onError(listener: (event: InterpretationErrorEvent) => void): () => void
  }
}
