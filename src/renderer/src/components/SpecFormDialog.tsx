import { useState, type FormEvent } from 'react'
import type { Spec } from '@shared/types'
import { Modal } from './Modal'
import { AlertCircleIcon, FolderIcon } from './icons'

interface SpecFormDialogProps {
  mode: 'add' | 'edit'
  spec?: Spec
  onClose: () => void
  onSaved: (spec: Spec, mode: 'add' | 'edit') => void
}

export function SpecFormDialog({
  mode,
  spec,
  onClose,
  onSaved
}: SpecFormDialogProps): React.JSX.Element {
  const [title, setTitle] = useState(spec?.title ?? '')
  const [directory, setDirectory] = useState(spec?.directory ?? '')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [picking, setPicking] = useState(false)

  async function handlePickDirectory(): Promise<void> {
    setPicking(true)
    setError(null)
    try {
      const result = await window.api.selectDirectory()
      if (!result.ok) {
        setError(result.error.message)
        return
      }
      if (result.data) setDirectory(result.data)
    } finally {
      setPicking(false)
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (saving) return
    const trimmedTitle = title.trim()
    const trimmedDirectory = directory.trim()
    if (!trimmedTitle) {
      setError('请填写 Spec 标题')
      return
    }
    if (!trimmedDirectory) {
      setError('请选择 Spec 所在目录')
      return
    }
    setSaving(true)
    setError(null)
    const result =
      mode === 'edit' && spec
        ? await window.api.specs.update({
            id: spec.id,
            title: trimmedTitle,
            directory: trimmedDirectory
          })
        : await window.api.specs.add({ title: trimmedTitle, directory: trimmedDirectory })
    setSaving(false)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    onSaved(result.data, mode)
  }

  return (
    <Modal
      title={mode === 'add' ? '添加 Spec' : '编辑 Spec'}
      subtitle="指定一个 OpenSpec 目录（例如某次变更目录），应用会递归读取其中全部 Markdown 文档，只读不写。"
      onClose={onClose}
      dismissable={!saving}
      footer={
        <>
          <button
            type="button"
            className="btn-secondary h-9 px-4 text-[13px]"
            onClick={onClose}
            disabled={saving}
          >
            取消
          </button>
          <button
            type="submit"
            form="spec-form"
            data-testid="spec-save-button"
            className="btn-primary h-9 px-4 text-[13px]"
            disabled={saving || picking}
          >
            {saving ? '保存中…' : mode === 'add' ? '添加' : '保存'}
          </button>
        </>
      }
    >
      <form id="spec-form" className="space-y-4" onSubmit={(event) => void handleSubmit(event)}>
        <div>
          <label className="field-label" htmlFor="spec-title">
            Spec 标题 <span className="text-rose-500">*</span>
          </label>
          <input
            id="spec-title"
            data-testid="spec-title-input"
            className="field-input"
            value={title}
            onChange={(event) => {
              setTitle(event.target.value)
              setError(null)
            }}
            placeholder="例如：访问控制改造"
            maxLength={120}
            autoFocus
            disabled={saving}
          />
        </div>

        <div>
          <label className="field-label" htmlFor="spec-directory">
            Spec 所在目录 <span className="text-rose-500">*</span>
          </label>
          <div className="flex items-center gap-2">
            <input
              id="spec-directory"
              data-testid="spec-directory-input"
              className="field-input min-w-0 flex-1 font-mono text-[12.5px]"
              value={directory}
              onChange={(event) => {
                setDirectory(event.target.value)
                setError(null)
              }}
              placeholder="/Users/you/project/changes/my-change"
              spellCheck={false}
              disabled={saving}
            />
            <button
              type="button"
              data-testid="choose-directory"
              className="btn-secondary h-9 shrink-0 px-3 text-xs"
              onClick={() => void handlePickDirectory()}
              disabled={saving || picking}
            >
              <FolderIcon className="h-4 w-4" />
              {picking ? '选择中…' : '选择目录'}
            </button>
          </div>
          <p className="mt-1.5 text-[11.5px] leading-5 text-slate-400">
            目录需真实存在，通常包含 proposal.md、specs/**/spec.md、design.md、tasks.md 等文档。保存前会校验目录是否可用。
          </p>
        </div>

        {error ? (
          <div
            role="alert"
            data-testid="spec-form-error"
            className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50/80 px-3 py-2.5 text-xs leading-5 text-rose-700"
          >
            <AlertCircleIcon className="mt-0.5 h-4 w-4 shrink-0" />
            <span className="break-words">{error}</span>
          </div>
        ) : null}
      </form>
    </Modal>
  )
}
