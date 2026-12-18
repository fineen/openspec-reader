import { useEffect, useState, type KeyboardEvent } from 'react'
import { BUILT_IN_PROMPT_ID } from '@shared/prompt'
import type { PromptInput, PromptItem, PromptListResult } from '@shared/types'
import { ConfirmDialog } from './ConfirmDialog'
import { Modal } from './Modal'
import type { ToastKind } from './Toast'
import {
  AlertCircleIcon,
  CheckCircleIcon,
  PencilIcon,
  PlusIcon,
  TrashIcon
} from './icons'

type ViewMode =
  | { kind: 'builtin' }
  | { kind: 'custom'; id: string }
  | { kind: 'new' }

interface FormState {
  title: string
  content: string
}

type PendingDiscard =
  | { kind: 'close' }
  | { kind: 'new' }
  | { kind: 'switch'; view: ViewMode }

interface PromptConfigDialogProps {
  onClose: () => void
  onNotify: (kind: ToastKind, message: string) => void
}

function emptyForm(): FormState {
  return { title: '', content: '' }
}

function formFromItem(item: PromptItem): FormState {
  return { title: item.title, content: item.content }
}

function sameView(a: ViewMode, b: ViewMode): boolean {
  if (a.kind !== b.kind) return false
  if (a.kind === 'custom' && b.kind === 'custom') return a.id === b.id
  return true
}

export function PromptConfigDialog({
  onClose,
  onNotify
}: PromptConfigDialogProps): React.JSX.Element {
  const [listResult, setListResult] = useState<PromptListResult | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [view, setView] = useState<ViewMode>({ kind: 'builtin' })
  const [form, setForm] = useState<FormState>(() => emptyForm())
  const [formError, setFormError] = useState<string | null>(null)
  const [savedTip, setSavedTip] = useState(false)
  const [busy, setBusy] = useState(false)
  const [pendingDiscard, setPendingDiscard] = useState<PendingDiscard | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<PromptItem | null>(null)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const result = await window.api.prompts.list()
      if (cancelled) return
      setLoading(false)
      if (!result.ok) {
        setLoadError(result.error.message)
        return
      }
      setListResult(result.data)
      const initial =
        result.data.prompts.find((item) => item.id === result.data.selectedPromptId) ??
        result.data.prompts[0]
      if (initial && !initial.builtIn) {
        setView({ kind: 'custom', id: initial.id })
        setForm(formFromItem(initial))
      } else {
        setView({ kind: 'builtin' })
        setForm(emptyForm())
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const builtInItem = listResult?.prompts.find((item) => item.builtIn) ?? null
  const editingItem =
    view.kind === 'custom' && listResult
      ? (listResult.prompts.find((item) => item.id === view.id && !item.builtIn) ?? null)
      : null
  const showBuiltIn = view.kind === 'builtin' || (view.kind === 'custom' && editingItem === null)
  const showForm = view.kind === 'new' || (view.kind === 'custom' && editingItem !== null)

  function isDirty(): boolean {
    if (!listResult || showBuiltIn) return false
    if (view.kind === 'new') {
      return form.title.trim() !== '' || form.content.trim() !== ''
    }
    if (view.kind === 'custom' && editingItem) {
      return (
        form.title.trim() !== editingItem.title || form.content.trim() !== editingItem.content
      )
    }
    return false
  }

  const formDirty = isDirty()
  const currentSelectedId = listResult?.selectedPromptId ?? BUILT_IN_PROMPT_ID
  const currentViewId = showBuiltIn
    ? BUILT_IN_PROMPT_ID
    : view.kind === 'custom'
      ? view.id
      : null
  const isCurrentClean =
    currentViewId !== null && currentSelectedId === currentViewId && !formDirty
  const useDisabled = busy || isCurrentClean

  function applyView(nextView: ViewMode, source: PromptListResult | null = listResult): void {
    setFormError(null)
    setSavedTip(false)
    if (!source || nextView.kind === 'builtin' || nextView.kind === 'new') {
      if (nextView.kind === 'new') {
        setView({ kind: 'new' })
      } else {
        setView({ kind: 'builtin' })
      }
      setForm(emptyForm())
      return
    }
    const item = source.prompts.find((entry) => entry.id === nextView.id && !entry.builtIn)
    if (!item) {
      setView({ kind: 'builtin' })
      setForm(emptyForm())
      return
    }
    setView({ kind: 'custom', id: item.id })
    setForm(formFromItem(item))
  }

  function executePending(action: PendingDiscard): void {
    if (action.kind === 'close') {
      onClose()
    } else if (action.kind === 'new') {
      applyView({ kind: 'new' })
    } else {
      applyView(action.view)
    }
  }

  function requestClose(): void {
    if (busy) return
    if (formDirty) {
      setPendingDiscard({ kind: 'close' })
      return
    }
    onClose()
  }

  function beginNew(): void {
    if (busy) return
    if (formDirty) {
      setPendingDiscard({ kind: 'new' })
      return
    }
    applyView({ kind: 'new' })
  }

  function handleSelectItem(item: PromptItem): void {
    if (busy) return
    const target: ViewMode = item.builtIn ? { kind: 'builtin' } : { kind: 'custom', id: item.id }
    if (
      sameView(target, view) ||
      (item.builtIn && showBuiltIn) ||
      (item.id === editingItem?.id && !showBuiltIn)
    ) {
      return
    }
    if (formDirty) {
      setPendingDiscard({ kind: 'switch', view: target })
      return
    }
    applyView(target)
  }

  function handleListItemKeyDown(
    event: KeyboardEvent<HTMLDivElement>,
    item: PromptItem
  ): void {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      handleSelectItem(item)
    }
  }

  function updateForm(patch: Partial<FormState>): void {
    setForm((prev) => ({ ...prev, ...patch }))
    setFormError(null)
    setSavedTip(false)
  }

  function validateForm(): string | null {
    const title = form.title.trim()
    const content = form.content.trim()
    if (!title) return '请填写提示词标题'
    if (title.length > 60) return '提示词标题不能超过 60 个字符'
    if (!content) return '请填写提示词内容'
    if (content.length > 20000) return '提示词内容不能超过 20000 个字符'
    return null
  }

  async function selectPrompt(id: string): Promise<void> {
    setBusy(true)
    const result = await window.api.prompts.setSelected(id)
    setBusy(false)
    if (!result.ok) {
      onNotify('error', result.error.message)
      return
    }
    setListResult(result.data)
    setSavedTip(false)
    onNotify('success', '已设为当前提示词')
  }

  async function saveCurrent(andSelect: boolean): Promise<void> {
    if (busy || !listResult) return
    const validation = validateForm()
    if (validation) {
      setFormError(validation)
      return
    }
    const currentView = view
    const previousIds = new Set(listResult.prompts.map((item) => item.id))
    const payload: PromptInput = {
      title: form.title.trim(),
      content: form.content.trim()
    }
    if (currentView.kind === 'custom') payload.id = currentView.id

    setBusy(true)
    setFormError(null)
    const saveResult = await window.api.prompts.save(payload)
    if (!saveResult.ok) {
      setBusy(false)
      setFormError(saveResult.error.message)
      return
    }
    const nextResult = saveResult.data
    const savedItem =
      currentView.kind === 'custom'
        ? nextResult.prompts.find((item) => item.id === currentView.id)
        : nextResult.prompts.find((item) => !item.builtIn && !previousIds.has(item.id))
    if (!savedItem) {
      setBusy(false)
      setListResult(nextResult)
      setFormError('保存提示词后未能定位到对应记录，请重新打开提示词配置')
      return
    }
    setListResult(nextResult)
    setView({ kind: 'custom', id: savedItem.id })
    setForm(formFromItem(savedItem))
    setSavedTip(!andSelect)

    if (!andSelect) {
      setBusy(false)
      onNotify('success', currentView.kind === 'new' ? '已添加提示词' : '已保存提示词')
      return
    }

    const selectResult = await window.api.prompts.setSelected(savedItem.id)
    setBusy(false)
    if (!selectResult.ok) {
      onNotify('error', selectResult.error.message)
      return
    }
    setListResult(selectResult.data)
    onNotify('success', '已设为当前提示词')
  }

  async function handleUseCurrent(): Promise<void> {
    if (busy || !listResult) return
    if (showBuiltIn) {
      await selectPrompt(BUILT_IN_PROMPT_ID)
      return
    }
    if (view.kind === 'custom' && !formDirty) {
      await selectPrompt(view.id)
      return
    }
    await saveCurrent(true)
  }

  async function handleConfirmDelete(): Promise<void> {
    const target = deleteTarget
    if (!target) return
    setBusy(true)
    const result = await window.api.prompts.remove(target.id)
    setBusy(false)
    setDeleteTarget(null)
    if (!result.ok) {
      onNotify('error', result.error.message)
      return
    }
    setListResult(result.data)
    if (view.kind === 'custom' && view.id === target.id) {
      applyView({ kind: 'builtin' }, result.data)
    }
    onNotify('success', `已删除提示词「${target.title}」`)
  }

  function renderListItem(item: PromptItem): React.JSX.Element {
    const isCurrent = item.id === listResult?.selectedPromptId
    const active =
      (item.builtIn && showBuiltIn) ||
      (!item.builtIn && view.kind === 'custom' && view.id === item.id)
    return (
      <div
        key={item.id}
        role="button"
        tabIndex={0}
        data-testid="prompt-item"
        data-prompt-id={item.id}
        aria-current={active ? 'true' : undefined}
        onClick={() => handleSelectItem(item)}
        onKeyDown={(event) => handleListItemKeyDown(event, item)}
        className={`group flex cursor-pointer items-start gap-1 rounded-lg border px-2.5 py-2 outline-none transition ${
          active
            ? 'border-indigo-200 bg-white shadow-sm'
            : 'border-transparent hover:bg-white/80 focus-visible:border-slate-200'
        }`}
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span
              className={`truncate text-[12.5px] font-medium ${
                active ? 'text-indigo-700' : 'text-slate-700'
              }`}
            >
              {item.title}
            </span>
            {item.builtIn ? (
              <span className="shrink-0 rounded bg-slate-100 px-1 py-px text-[10px] font-medium text-slate-500">
                应用内置
              </span>
            ) : null}
            {isCurrent ? (
              <span className="shrink-0 rounded bg-emerald-50 px-1 py-px text-[10px] font-medium text-emerald-600">
                当前
              </span>
            ) : null}
          </div>
          {!item.builtIn ? (
            <p className="mt-0.5 truncate text-[11px] text-slate-400">
              {item.content.split('\n')[0]?.slice(0, 24) || '空内容'}
            </p>
          ) : (
            <p className="mt-0.5 truncate text-[11px] text-slate-400">只读 · 应用提供</p>
          )}
        </div>
        {!item.builtIn ? (
          <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition group-focus-within:opacity-100 group-hover:opacity-100">
            <button
              type="button"
              data-testid="edit-prompt"
              className="icon-btn h-6 w-6"
              title="编辑提示词"
              aria-label={`编辑 ${item.title}`}
              onClick={(event) => {
                event.stopPropagation()
                handleSelectItem(item)
              }}
            >
              <PencilIcon className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              data-testid="delete-prompt"
              className="icon-btn icon-btn-danger h-6 w-6"
              title="删除提示词"
              aria-label={`删除 ${item.title}`}
              onClick={(event) => {
                event.stopPropagation()
                if (!busy) setDeleteTarget(item)
              }}
            >
              <TrashIcon className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : null}
      </div>
    )
  }

  const deletingCurrent = deleteTarget !== null && deleteTarget.id === listResult?.selectedPromptId

  return (
    <>
      <Modal
        title="提示词配置"
        subtitle="查看应用提供的系统提示词，或维护自己的系统提示词并选择当前使用项。自定义提示词仅保存在本机，不会写入 Spec 目录。"
        widthClass="max-w-4xl"
        onClose={requestClose}
        dismissable={!busy && pendingDiscard === null && deleteTarget === null}
        footer={
          <>
            <button
              type="button"
              className="btn-secondary h-9 px-4 text-[13px]"
              onClick={requestClose}
              disabled={busy}
            >
              关闭
            </button>
            {showForm ? (
              <button
                type="button"
                data-testid="save-prompt"
                className="btn-primary h-9 px-4 text-[13px]"
                onClick={() => void saveCurrent(false)}
                disabled={busy}
              >
                {busy ? '处理中…' : '保存'}
              </button>
            ) : null}
          </>
        }
      >
        {loading ? (
          <div className="flex items-center justify-center gap-3 py-24 text-[13px] text-slate-500">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-200 border-t-indigo-500" />
            正在加载提示词配置…
          </div>
        ) : loadError ? (
          <div
            role="alert"
            data-testid="prompt-load-error"
            className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50/80 px-3 py-2.5 text-xs leading-5 text-rose-700"
          >
            <AlertCircleIcon className="mt-0.5 h-4 w-4 shrink-0" />
            <span className="break-words">{loadError}</span>
          </div>
        ) : listResult ? (
          <div className="flex min-h-[420px] gap-4">
            <div className="flex w-[236px] shrink-0 flex-col rounded-xl border border-slate-200 bg-slate-50/70 p-2">
              <button
                type="button"
                data-testid="new-prompt"
                className="btn-secondary h-8 w-full text-xs"
                onClick={beginNew}
                disabled={busy}
              >
                <PlusIcon className="h-3.5 w-3.5" />
                新增提示词
              </button>
              <div className="scroll-area mt-2 min-h-0 flex-1 space-y-1 overflow-y-auto">
                {listResult.prompts.map(renderListItem)}
              </div>
            </div>

            <div className="min-w-0 flex-1">
              {showBuiltIn ? (
                <>
                  <div className="mb-3 flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h4 className="truncate text-[13.5px] font-semibold text-slate-800">
                        {builtInItem?.title ?? '内置默认提示词'}
                      </h4>
                      <p className="mt-1 text-[11px] leading-4 text-slate-400">
                        应用提供，只读，不可编辑或删除
                      </p>
                    </div>
                    <button
                      type="button"
                      data-testid="prompt-use-current"
                      className="btn-primary h-8 shrink-0 px-3 text-xs"
                      onClick={() => void handleUseCurrent()}
                      disabled={useDisabled}
                    >
                      {isCurrentClean ? '当前使用中' : '设为当前使用'}
                    </button>
                  </div>
                  <pre
                    data-testid="prompt-builtin-content"
                    className="scroll-area h-[360px] overflow-y-auto rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 font-sans text-[13px] leading-6 whitespace-pre-wrap break-words text-slate-600"
                  >
                    {builtInItem?.content ?? ''}
                  </pre>
                </>
              ) : (
                <>
                  <div className="mb-3 flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h4 className="truncate text-[13.5px] font-semibold text-slate-800">
                        {view.kind === 'new'
                          ? '新增提示词'
                          : `编辑：${editingItem?.title ?? ''}`}
                      </h4>
                      <p className="mt-1 text-[11px] leading-4 text-slate-400">
                        「保存」不改变当前选中；设为当前使用后，新生成的解读会立即使用这份提示词。
                      </p>
                    </div>
                    <button
                      type="button"
                      data-testid="prompt-use-current"
                      className="btn-primary h-8 shrink-0 px-3 text-xs"
                      onClick={() => void handleUseCurrent()}
                      disabled={useDisabled}
                    >
                      {isCurrentClean ? '当前使用中' : '设为当前使用'}
                    </button>
                  </div>

                  <label className="field-label" htmlFor="prompt-title-input">
                    提示词标题 <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="prompt-title-input"
                    data-testid="prompt-title-input"
                    className="field-input"
                    value={form.title}
                    onChange={(event) => updateForm({ title: event.target.value })}
                    placeholder="例如：精简解读风格"
                    maxLength={60}
                    disabled={busy}
                  />
                  <p className="mt-1 text-right text-[11px] text-slate-400">
                    {form.title.trim().length}/60
                  </p>

                  <label className="field-label mt-1" htmlFor="prompt-content-input">
                    系统提示词内容 <span className="text-rose-500">*</span>
                  </label>
                  <textarea
                    id="prompt-content-input"
                    data-testid="prompt-content-input"
                    className="field-input h-[260px] resize-none overflow-y-auto py-2 text-[13px] leading-6"
                    value={form.content}
                    onChange={(event) => updateForm({ content: event.target.value })}
                    placeholder="输入发送给模型的 system 提示词内容…"
                    maxLength={20000}
                    disabled={busy}
                  />
                  <p className="mt-1 text-right text-[11px] text-slate-400">
                    {form.content.trim().length}/20000
                  </p>

                  {formError ? (
                    <div
                      role="alert"
                      data-testid="prompt-form-error"
                      className="mt-2 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50/80 px-3 py-2.5 text-xs leading-5 text-rose-700"
                    >
                      <AlertCircleIcon className="mt-0.5 h-4 w-4 shrink-0" />
                      <span className="break-words">{formError}</span>
                    </div>
                  ) : null}

                  {savedTip && !formError ? (
                    <div
                      role="status"
                      data-testid="prompt-saved-tip"
                      className="mt-2 flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50/80 px-3 py-2.5 text-xs leading-5 text-emerald-700"
                    >
                      <CheckCircleIcon className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>已保存，未改变当前选中；需要启用请点击「设为当前使用」。</span>
                    </div>
                  ) : null}
                </>
              )}
            </div>
          </div>
        ) : null}
      </Modal>

      {pendingDiscard ? (
        <ConfirmDialog
          title="放弃未保存的修改"
          description="当前提示词有未保存的修改，确定要放弃吗？"
          confirmLabel="放弃修改"
          cancelLabel="继续编辑"
          onCancel={() => setPendingDiscard(null)}
          onConfirm={() => {
            const action = pendingDiscard
            setPendingDiscard(null)
            executePending(action)
          }}
        />
      ) : null}

      {deleteTarget ? (
        <ConfirmDialog
          title="删除提示词"
          description={
            deletingCurrent ? (
              <>
                确定要删除当前使用的提示词「
                <span className="font-medium text-slate-800">{deleteTarget.title}</span>
                」吗？删除后将自动回退到应用提供的内置默认提示词。
              </>
            ) : (
              <>
                确定要删除提示词「
                <span className="font-medium text-slate-800">{deleteTarget.title}</span>
                」吗？删除后无法恢复。
              </>
            )
          }
          confirmLabel="删除"
          busy={busy}
          onCancel={() => {
            if (!busy) setDeleteTarget(null)
          }}
          onConfirm={() => void handleConfirmDelete()}
        />
      ) : null}
    </>
  )
}
