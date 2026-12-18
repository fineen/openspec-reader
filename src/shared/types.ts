export type ProviderType = 'deepseek' | 'zhipu' | 'opencode-go' | 'custom'

export interface Spec {
  id: string
  title: string
  directory: string
  createdAt: string
  updatedAt: string
}

export interface SpecInput {
  title: string
  directory: string
}

export interface SpecUpdateInput extends SpecInput {
  id: string
}

export interface DeleteSpecInput {
  id: string
  deleteInterpretations: boolean
}

export interface DeleteSpecResult {
  removedInterpretationIds: string[]
}

export interface ModelConfig {
  id: string
  name: string
  provider: ProviderType
  baseUrl: string
  model: string
  apiKeyEncrypted?: string
  createdAt: string
  updatedAt: string
}

export interface PublicModelConfig {
  id: string
  name: string
  provider: ProviderType
  baseUrl: string
  model: string
  hasApiKey: boolean
  createdAt: string
  updatedAt: string
}

export interface ModelConfigInput {
  id?: string
  name: string
  provider: ProviderType
  baseUrl: string
  model: string
  apiKey?: string
}

export interface ModelListResult {
  models: PublicModelConfig[]
  selectedModelId: string | null
}

export interface ConnectionTestResult {
  latencyMs: number
  reply: string
}

export interface PromptItem {
  id: string
  title: string
  content: string
  builtIn: boolean
  createdAt?: string
  updatedAt?: string
}

export interface PromptListResult {
  prompts: PromptItem[]
  selectedPromptId: string
}

export interface PromptInput {
  id?: string
  title: string
  content: string
}

export interface SpecFile {
  relativePath: string
  name: string
  size: number
  modifiedAt: string
}

export interface SpecFileContent {
  relativePath: string
  content: string
  size: number
  modifiedAt: string
}

export interface InterpretationRecord {
  id: string
  specId: string
  modelConfigId: string
  modelName: string
  provider: ProviderType
  model: string
  createdAt: string
  durationMs: number
  fileCount: number
  charCount: number
}

export interface InterpretationDetail extends InterpretationRecord {
  content: string
}

export interface StartInterpretationInput {
  specId: string
  modelConfigId: string
}

export interface StartInterpretationResult {
  requestId: string
  specId: string
  modelConfigId: string
  modelName: string
  provider: ProviderType
  model: string
  startedAt: string
}

export type PdfExportTarget =
  | { kind: 'specFile'; specId: string; relativePath: string }
  | { kind: 'interpretation'; interpretationId: string }

export type PdfExportResult =
  | { canceled: true }
  | { canceled: false; filePath: string; fileName: string }

export interface PdfExportTask {
  kind: 'specFile' | 'interpretation'
  content: string
  specTitle: string
  headerText: string
  title: string
}

export interface InterpretationChunkEvent {
  requestId: string
  specId: string
  delta: string
}

export interface InterpretationDoneEvent {
  requestId: string
  record: InterpretationRecord
  content: string
}

export interface InterpretationErrorEvent {
  requestId: string
  specId: string
  code: ErrorCode
  message: string
  cancelled: boolean
}

export interface DeleteInterpretationResult {
  id: string
}

export type ErrorCode =
  | 'VALIDATION'
  | 'NOT_FOUND'
  | 'STORAGE'
  | 'SPEC_DIR_NOT_FOUND'
  | 'SPEC_DIR_NOT_DIRECTORY'
  | 'PATH_OUTSIDE_SPEC'
  | 'FILE_NOT_FOUND'
  | 'FILE_NOT_ALLOWED'
  | 'NO_FILES'
  | 'NO_MODEL'
  | 'MISSING_API_KEY'
  | 'CONFIG'
  | 'BUSY'
  | 'UNAUTHORIZED'
  | 'HTTP_NOT_FOUND'
  | 'RATE_LIMITED'
  | 'HTTP_ERROR'
  | 'NETWORK'
  | 'TIMEOUT'
  | 'EMPTY_RESPONSE'
  | 'CANCELLED'
  | 'UNKNOWN'
  | 'EXPORT_BUSY'
  | 'EXPORT_PATH_FORBIDDEN'
  | 'EXPORT_FAILED'

export interface AppError {
  code: ErrorCode
  message: string
}

export type IpcResult<T> = { ok: true; data: T } | { ok: false; error: AppError }
