import type { ReactNode } from 'react'
import { Modal } from './Modal'

interface ConfirmDialogProps {
  title: string
  description: ReactNode
  confirmLabel?: string
  cancelLabel?: string
  danger?: boolean
  busy?: boolean
  children?: ReactNode
  onCancel: () => void
  onConfirm: () => void
}

export function ConfirmDialog({
  title,
  description,
  confirmLabel = '确认',
  cancelLabel = '取消',
  danger = true,
  busy = false,
  children,
  onCancel,
  onConfirm
}: ConfirmDialogProps): React.JSX.Element {
  return (
    <Modal
      title={title}
      onClose={onCancel}
      dismissable={!busy}
      widthClass="max-w-md"
      footer={
        <>
          <button
            type="button"
            className="btn-secondary h-9 px-4 text-[13px]"
            onClick={onCancel}
            disabled={busy}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`${danger ? 'btn-danger-solid' : 'btn-primary'} h-9 px-4 text-[13px]`}
            onClick={onConfirm}
            disabled={busy}
          >
            {busy ? '处理中…' : confirmLabel}
          </button>
        </>
      }
    >
      <div className="text-[13.5px] leading-6 text-slate-600">{description}</div>
      {children ? <div className="mt-4">{children}</div> : null}
    </Modal>
  )
}
