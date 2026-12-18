import { AlertCircleIcon, CheckCircleIcon, InfoIcon, XIcon } from './icons'

export type ToastKind = 'success' | 'error' | 'info'

export interface ToastItem {
  id: number
  kind: ToastKind
  message: string
}

interface ToastStackProps {
  toasts: ToastItem[]
  onDismiss: (id: number) => void
}

const KIND_STYLES: Record<ToastKind, string> = {
  success: 'border-emerald-200 bg-emerald-50/95 text-emerald-800',
  error: 'border-rose-200 bg-rose-50/95 text-rose-800',
  info: 'border-slate-200 bg-white/95 text-slate-700'
}

const KIND_ICON_STYLES: Record<ToastKind, string> = {
  success: 'text-emerald-600',
  error: 'text-rose-600',
  info: 'text-indigo-500'
}

export function ToastStack({ toasts, onDismiss }: ToastStackProps): React.JSX.Element {
  return (
    <div className="pointer-events-none fixed right-5 bottom-5 z-[70] flex w-[380px] max-w-[calc(100vw-40px)] flex-col gap-2">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role="status"
          className={`animate-toast pointer-events-auto flex items-start gap-2.5 rounded-xl border px-3.5 py-3 shadow-lg backdrop-blur ${KIND_STYLES[toast.kind]}`}
        >
          <span className={`mt-0.5 shrink-0 ${KIND_ICON_STYLES[toast.kind]}`}>
            {toast.kind === 'success' ? (
              <CheckCircleIcon className="h-4.5 w-4.5" />
            ) : toast.kind === 'error' ? (
              <AlertCircleIcon className="h-4.5 w-4.5" />
            ) : (
              <InfoIcon className="h-4.5 w-4.5" />
            )}
          </span>
          <p className="flex-1 text-[13px] leading-5 break-words">{toast.message}</p>
          <button
            type="button"
            className="mt-0.5 shrink-0 rounded-md p-1 opacity-60 transition hover:bg-black/5 hover:opacity-100"
            aria-label="关闭提示"
            onClick={() => onDismiss(toast.id)}
          >
            <XIcon className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  )
}
