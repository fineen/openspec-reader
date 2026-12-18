import { randomUUID } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { dirname, join } from 'node:path'
import type {
  InterpretationDetail,
  InterpretationRecord,
  ModelConfig,
  Spec
} from '@shared/types'
import { AppErrorException } from './errors'

interface SettingsData {
  selectedModelId: string | null
  selectedPromptId: string | null
}

export interface StoreOptions {
  dataDir: string
  now?: () => Date
  generateId?: () => string
}

export interface CreateSpecInput {
  title: string
  directory: string
}

export interface UpdateSpecInput {
  id: string
  title: string
  directory: string
}

export type CreateModelInput = Omit<ModelConfig, 'id' | 'createdAt' | 'updatedAt'>

export type ModelPatch = Partial<
  Pick<ModelConfig, 'name' | 'provider' | 'baseUrl' | 'model' | 'apiKeyEncrypted'>
>

export interface DataStore {
  readonly dataDir: string
  listSpecs(): Spec[]
  getSpec(id: string): Spec | undefined
  createSpec(input: CreateSpecInput): Spec
  updateSpec(input: UpdateSpecInput): Spec
  deleteSpec(id: string, deleteInterpretations: boolean): string[]
  listModelsRaw(): ModelConfig[]
  getModelRaw(id: string): ModelConfig | undefined
  createModel(input: CreateModelInput): ModelConfig
  updateModel(id: string, patch: ModelPatch): ModelConfig
  deleteModel(id: string): boolean
  getSelectedModelId(): string | null
  setSelectedModelId(id: string | null): void
  listPromptsRaw(): StoredPrompt[]
  getPromptRaw(id: string): StoredPrompt | undefined
  createPrompt(input: CreatePromptInput): StoredPrompt
  updatePrompt(id: string, patch: PromptPatch): StoredPrompt
  deletePrompt(id: string): boolean
  getSelectedPromptId(): string | null
  setSelectedPromptId(id: string | null): void
  listInterpretations(specId?: string): InterpretationRecord[]
  getInterpretation(id: string): InterpretationDetail | null
  saveInterpretation(record: InterpretationRecord, content: string): void
  deleteInterpretation(id: string): boolean
}

export interface StoredPrompt {
  id: string
  title: string
  content: string
  createdAt: string
  updatedAt: string
}

export type CreatePromptInput = Pick<StoredPrompt, 'title' | 'content'>

export type PromptPatch = Partial<Pick<StoredPrompt, 'title' | 'content'>>

const SAFE_ID_RE = /^[A-Za-z0-9_-]+$/

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function writeTextAtomic(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`
  try {
    writeFileSync(tmp, text, 'utf8')
    renameSync(tmp, file)
  } catch (error) {
    try {
      if (existsSync(tmp)) unlinkSync(tmp)
    } catch {
      // ignore cleanup failure
    }
    throw new AppErrorException('STORAGE', `写入本地数据失败：${errorMessage(error)}`)
  }
}

function writeJsonAtomic(file: string, value: unknown): void {
  writeTextAtomic(file, JSON.stringify(value, null, 2))
}

function readJson<T>(file: string, fallback: T): T {
  if (!existsSync(file)) return fallback
  let raw: string
  try {
    raw = readFileSync(file, 'utf8')
  } catch (error) {
    throw new AppErrorException('STORAGE', `读取本地数据失败：${errorMessage(error)}`)
  }
  if (raw.trim() === '') return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    throw new AppErrorException(
      'STORAGE',
      `本地数据文件已损坏：${file}。请备份后手动修复或删除该文件。`
    )
  }
}

function unlinkIfExists(file: string): void {
  try {
    unlinkSync(file)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code !== 'ENOENT') {
      throw new AppErrorException('STORAGE', `删除本地解读文件失败：${errorMessage(error)}`)
    }
  }
}

function compareInterpretationsDesc(a: InterpretationRecord, b: InterpretationRecord): number {
  const timeA = Date.parse(a.createdAt)
  const timeB = Date.parse(b.createdAt)
  const safeA = Number.isNaN(timeA) ? 0 : timeA
  const safeB = Number.isNaN(timeB) ? 0 : timeB
  return safeB - safeA
}

export function createStore(options: StoreOptions): DataStore {
  const dataDir = options.dataDir
  const now = options.now ?? (() => new Date())
  const generateId = options.generateId ?? (() => randomUUID())

  const specsFile = join(dataDir, 'specs.json')
  const modelsFile = join(dataDir, 'models.json')
  const promptsFile = join(dataDir, 'prompts.json')
  const settingsFile = join(dataDir, 'settings.json')
  const indexFile = join(dataDir, 'interpretations', 'index.json')
  const filesDir = join(dataDir, 'interpretations', 'files')

  function interpretationPath(id: string): string {
    if (!SAFE_ID_RE.test(id)) {
      throw new AppErrorException('VALIDATION', '非法的解读记录 ID')
    }
    return join(filesDir, `${id}.md`)
  }

  function readSpecs(): Spec[] {
    return readJson<Spec[]>(specsFile, [])
  }

  function readModels(): ModelConfig[] {
    return readJson<ModelConfig[]>(modelsFile, [])
  }

  function readPrompts(): StoredPrompt[] {
    return readJson<StoredPrompt[]>(promptsFile, [])
  }

  function readSettings(): SettingsData {
    const value = readJson<Partial<SettingsData>>(settingsFile, {})
    return {
      selectedModelId: value.selectedModelId ?? null,
      selectedPromptId: value.selectedPromptId ?? null
    }
  }

  function updateSettings(patch: Partial<SettingsData>): void {
    writeJsonAtomic(settingsFile, { ...readSettings(), ...patch } satisfies SettingsData)
  }

  function readIndex(): InterpretationRecord[] {
    return readJson<InterpretationRecord[]>(indexFile, [])
  }

  return {
    dataDir,

    listSpecs(): Spec[] {
      return readSpecs()
    },

    getSpec(id: string): Spec | undefined {
      return readSpecs().find((spec) => spec.id === id)
    },

    createSpec(input: CreateSpecInput): Spec {
      const title = input.title.trim()
      const directory = input.directory.trim()
      if (!title) throw new AppErrorException('VALIDATION', '请填写 Spec 标题')
      if (!directory) throw new AppErrorException('VALIDATION', '请选择 Spec 所在目录')
      const timestamp = now().toISOString()
      const spec: Spec = {
        id: generateId(),
        title,
        directory,
        createdAt: timestamp,
        updatedAt: timestamp
      }
      const specs = readSpecs()
      specs.push(spec)
      writeJsonAtomic(specsFile, specs)
      return spec
    },

    updateSpec(input: UpdateSpecInput): Spec {
      const title = input.title.trim()
      const directory = input.directory.trim()
      if (!title) throw new AppErrorException('VALIDATION', '请填写 Spec 标题')
      if (!directory) throw new AppErrorException('VALIDATION', '请选择 Spec 所在目录')
      const specs = readSpecs()
      const index = specs.findIndex((spec) => spec.id === input.id)
      if (index < 0) throw new AppErrorException('NOT_FOUND', '未找到要编辑的 Spec')
      const updated: Spec = {
        ...specs[index],
        title,
        directory,
        updatedAt: now().toISOString()
      }
      specs[index] = updated
      writeJsonAtomic(specsFile, specs)
      return updated
    },

    deleteSpec(id: string, deleteInterpretations: boolean): string[] {
      const specs = readSpecs()
      const index = specs.findIndex((spec) => spec.id === id)
      if (index < 0) throw new AppErrorException('NOT_FOUND', '未找到要删除的 Spec')
      specs.splice(index, 1)
      writeJsonAtomic(specsFile, specs)

      if (!deleteInterpretations) return []

      const records = readIndex()
      const removed = records.filter((record) => record.specId === id)
      if (removed.length === 0) return []
      const remaining = records.filter((record) => record.specId !== id)
      writeJsonAtomic(indexFile, remaining)
      for (const record of removed) {
        unlinkIfExists(interpretationPath(record.id))
      }
      return removed.map((record) => record.id)
    },

    listModelsRaw(): ModelConfig[] {
      return readModels()
    },

    getModelRaw(id: string): ModelConfig | undefined {
      return readModels().find((model) => model.id === id)
    },

    createModel(input: CreateModelInput): ModelConfig {
      const timestamp = now().toISOString()
      const model: ModelConfig = {
        ...input,
        id: generateId(),
        createdAt: timestamp,
        updatedAt: timestamp
      }
      const models = readModels()
      models.push(model)
      writeJsonAtomic(modelsFile, models)
      return model
    },

    updateModel(id: string, patch: ModelPatch): ModelConfig {
      const models = readModels()
      const index = models.findIndex((model) => model.id === id)
      if (index < 0) throw new AppErrorException('NOT_FOUND', '未找到要编辑的模型配置')
      const updated: ModelConfig = {
        ...models[index],
        ...patch,
        updatedAt: now().toISOString()
      }
      models[index] = updated
      writeJsonAtomic(modelsFile, models)
      return updated
    },

    deleteModel(id: string): boolean {
      const models = readModels()
      const remaining = models.filter((model) => model.id !== id)
      if (remaining.length === models.length) return false
      writeJsonAtomic(modelsFile, remaining)
      return true
    },

    getSelectedModelId(): string | null {
      return readSettings().selectedModelId
    },

    setSelectedModelId(id: string | null): void {
      updateSettings({ selectedModelId: id })
    },

    listPromptsRaw(): StoredPrompt[] {
      return readPrompts()
    },

    getPromptRaw(id: string): StoredPrompt | undefined {
      return readPrompts().find((prompt) => prompt.id === id)
    },

    createPrompt(input: CreatePromptInput): StoredPrompt {
      const timestamp = now().toISOString()
      const prompt: StoredPrompt = {
        id: generateId(),
        title: input.title,
        content: input.content,
        createdAt: timestamp,
        updatedAt: timestamp
      }
      const prompts = readPrompts()
      prompts.push(prompt)
      writeJsonAtomic(promptsFile, prompts)
      return prompt
    },

    updatePrompt(id: string, patch: PromptPatch): StoredPrompt {
      const prompts = readPrompts()
      const index = prompts.findIndex((prompt) => prompt.id === id)
      if (index < 0) throw new AppErrorException('NOT_FOUND', '未找到要编辑的提示词')
      const updated: StoredPrompt = {
        ...prompts[index],
        ...patch,
        updatedAt: now().toISOString()
      }
      prompts[index] = updated
      writeJsonAtomic(promptsFile, prompts)
      return updated
    },

    deletePrompt(id: string): boolean {
      const prompts = readPrompts()
      const remaining = prompts.filter((prompt) => prompt.id !== id)
      if (remaining.length === prompts.length) return false
      writeJsonAtomic(promptsFile, remaining)
      return true
    },

    getSelectedPromptId(): string | null {
      return readSettings().selectedPromptId
    },

    setSelectedPromptId(id: string | null): void {
      updateSettings({ selectedPromptId: id })
    },

    listInterpretations(specId?: string): InterpretationRecord[] {
      const records = readIndex()
      const filtered = specId ? records.filter((record) => record.specId === specId) : records
      return filtered
        .map((record, index) => ({ record, index }))
        .sort((a, b) => compareInterpretationsDesc(a.record, b.record) || b.index - a.index)
        .map((item) => item.record)
    },

    getInterpretation(id: string): InterpretationDetail | null {
      if (!SAFE_ID_RE.test(id)) return null
      const record = readIndex().find((item) => item.id === id)
      if (!record) return null
      const file = interpretationPath(record.id)
      if (!existsSync(file)) return null
      let content: string
      try {
        content = readFileSync(file, 'utf8')
      } catch (error) {
        throw new AppErrorException('STORAGE', `读取解读文件失败：${errorMessage(error)}`)
      }
      return { ...record, content }
    },

    saveInterpretation(record: InterpretationRecord, content: string): void {
      const file = interpretationPath(record.id)
      writeTextAtomic(file, content)
      try {
        const records = readIndex().filter((item) => item.id !== record.id)
        records.push(record)
        writeJsonAtomic(indexFile, records)
      } catch (error) {
        try {
          unlinkIfExists(file)
        } catch {
          // ignore rollback failure, keep original error
        }
        throw error
      }
    },

    deleteInterpretation(id: string): boolean {
      if (!SAFE_ID_RE.test(id)) return false
      const records = readIndex()
      const target = records.find((item) => item.id === id)
      if (!target) return false
      writeJsonAtomic(
        indexFile,
        records.filter((item) => item.id !== id)
      )
      unlinkIfExists(interpretationPath(target.id))
      return true
    }
  }
}
