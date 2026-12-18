import {
  BUILT_IN_PROMPT_ID,
  BUILT_IN_PROMPT_TITLE,
  SYSTEM_PROMPT,
  type ResolvedPrompt
} from '@shared/prompt'
import type { PromptInput, PromptItem, PromptListResult } from '@shared/types'
import { AppErrorException } from './errors'
import type { DataStore, StoredPrompt } from './store'

export interface PromptServiceDeps {
  store: DataStore
}

export interface PromptService {
  list(): PromptListResult
  save(input: PromptInput): PromptListResult
  remove(id: string): PromptListResult
  setSelected(id: string): PromptListResult
  resolveSelected(): ResolvedPrompt
}

const TITLE_MAX_LENGTH = 60
const CONTENT_MAX_LENGTH = 20000

function builtInPrompt(): PromptItem {
  return {
    id: BUILT_IN_PROMPT_ID,
    title: BUILT_IN_PROMPT_TITLE,
    content: SYSTEM_PROMPT,
    builtIn: true
  }
}

function builtInResolved(): ResolvedPrompt {
  return {
    id: BUILT_IN_PROMPT_ID,
    title: BUILT_IN_PROMPT_TITLE,
    content: SYSTEM_PROMPT
  }
}

function toPromptItem(prompt: StoredPrompt): PromptItem {
  return {
    id: prompt.id,
    title: prompt.title,
    content: prompt.content,
    builtIn: false,
    createdAt: prompt.createdAt,
    updatedAt: prompt.updatedAt
  }
}

function normalizeInput(input: PromptInput): { id: string; title: string; content: string } {
  const rawTitle = typeof input?.title === 'string' ? input.title : ''
  const rawContent = typeof input?.content === 'string' ? input.content : ''
  const title = rawTitle.trim()
  const content = rawContent.trim()
  if (!title) throw new AppErrorException('VALIDATION', '请填写提示词标题')
  if (title.length > TITLE_MAX_LENGTH) {
    throw new AppErrorException('VALIDATION', `提示词标题不能超过 ${TITLE_MAX_LENGTH} 个字符`)
  }
  if (!content) throw new AppErrorException('VALIDATION', '请填写提示词内容')
  if (content.length > CONTENT_MAX_LENGTH) {
    throw new AppErrorException('VALIDATION', `提示词内容不能超过 ${CONTENT_MAX_LENGTH} 个字符`)
  }
  const id = typeof input?.id === 'string' ? input.id.trim() : ''
  return { id, title, content }
}

export function createPromptService(deps: PromptServiceDeps): PromptService {
  const { store } = deps

  function computeSelection(
    raw: StoredPrompt[],
    stored: string | null
  ): { selectedId: string; selectedRaw: StoredPrompt | undefined } {
    if (stored && stored !== BUILT_IN_PROMPT_ID) {
      const found = raw.find((prompt) => prompt.id === stored)
      if (found) return { selectedId: found.id, selectedRaw: found }
    }
    if (stored !== null) {
      store.setSelectedPromptId(null)
    }
    return { selectedId: BUILT_IN_PROMPT_ID, selectedRaw: undefined }
  }

  function list(): PromptListResult {
    const raw = store.listPromptsRaw()
    const { selectedId } = computeSelection(raw, store.getSelectedPromptId())
    return {
      prompts: [builtInPrompt(), ...raw.map(toPromptItem)],
      selectedPromptId: selectedId
    }
  }

  function save(input: PromptInput): PromptListResult {
    const { id, title, content } = normalizeInput(input)
    if (id === BUILT_IN_PROMPT_ID) {
      throw new AppErrorException('VALIDATION', '内置提示词不可编辑')
    }
    if (id) {
      const existing = store.getPromptRaw(id)
      if (!existing) {
        throw new AppErrorException('NOT_FOUND', '未找到要编辑的提示词')
      }
      store.updatePrompt(id, { title, content })
    } else {
      store.createPrompt({ title, content })
    }
    return list()
  }

  function remove(id: string): PromptListResult {
    if (id === BUILT_IN_PROMPT_ID) {
      throw new AppErrorException('VALIDATION', '内置提示词不可删除')
    }
    const removed = store.deletePrompt(id)
    if (!removed) {
      throw new AppErrorException('NOT_FOUND', '未找到要删除的提示词')
    }
    if (store.getSelectedPromptId() === id) {
      store.setSelectedPromptId(null)
    }
    return list()
  }

  function setSelected(id: string): PromptListResult {
    if (id === BUILT_IN_PROMPT_ID) {
      store.setSelectedPromptId(null)
      return list()
    }
    const target = store.getPromptRaw(id)
    if (!target) {
      throw new AppErrorException('NOT_FOUND', '所选提示词不存在，请重新选择')
    }
    store.setSelectedPromptId(id)
    return list()
  }

  function resolveSelected(): ResolvedPrompt {
    const raw = store.listPromptsRaw()
    const { selectedRaw } = computeSelection(raw, store.getSelectedPromptId())
    if (selectedRaw) {
      return {
        id: selectedRaw.id,
        title: selectedRaw.title,
        content: selectedRaw.content
      }
    }
    return builtInResolved()
  }

  return { list, save, remove, setSelected, resolveSelected }
}
