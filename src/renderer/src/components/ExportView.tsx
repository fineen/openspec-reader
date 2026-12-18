import { useEffect, useState } from 'react'
import type { PdfExportTask } from '@shared/types'
import { MarkdownView } from './MarkdownView'

export function ExportView({ token }: { token: string }): React.JSX.Element {
  const [task, setTask] = useState<PdfExportTask | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const result = await window.api.pdf.getTask(token)
      if (cancelled) return
      if (!result.ok) {
        setError(result.error.message)
        return
      }
      setTask(result.data)
    })()
    return () => {
      cancelled = true
    }
  }, [token])

  useEffect(() => {
    if (!task) return
    let cancelled = false
    const waitForReady = async (): Promise<void> => {
      await document.fonts.ready
      await new Promise<void>((resolveFrame) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolveFrame()))
      )
      const deadline = Date.now() + 12_000
      while (document.querySelector('[data-mermaid-state="pending"]')) {
        if (Date.now() > deadline) throw new Error('等待 Mermaid 图表渲染超时')
        await new Promise((resolveDelay) => setTimeout(resolveDelay, 100))
      }
      await new Promise<void>((resolveFrame) => requestAnimationFrame(() => resolveFrame()))
    }
    void (async () => {
      try {
        await waitForReady()
        if (cancelled) return
        await window.api.pdf.ready(token)
      } catch {
        // 超时由主进程统一返回 EXPORT_FAILED
      }
    })()
    return () => {
      cancelled = true
    }
  }, [task, token])

  if (error) {
    return (
      <div className="export-page p-6 text-sm text-red-600" data-testid="export-error">
        {error}
      </div>
    )
  }

  if (!task) {
    return <div className="export-page p-6 text-sm text-slate-500">正在准备导出内容…</div>
  }

  return (
    <div className="export-page" data-testid="export-document">
      <div className="export-document">
        <MarkdownView content={task.content} />
      </div>
    </div>
  )
}
