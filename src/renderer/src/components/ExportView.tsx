import { useEffect, useState } from 'react'
import type { PdfExportTask } from '@shared/types'
import { MarkdownView } from './MarkdownView'

// 需小于主进程隐藏窗口渲染的 15 秒超时，确保超时由主进程统一返回 EXPORT_FAILED
const MERMAID_WAIT_TIMEOUT_MS = 12_000
const MERMAID_WAIT_POLL_INTERVAL_MS = 100

export function ExportView({ token }: { token: string }): React.JSX.Element {
  const [task, setTask] = useState<PdfExportTask | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const result = await window.api.pdf.getTask(token)
        if (cancelled) return
        if (!result.ok) {
          setError(result.error.message)
          return
        }
        setTask(result.data)
      } catch (err) {
        if (cancelled) return
        setError(err instanceof Error ? err.message : '获取导出任务失败')
      }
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
      if (cancelled) return
      await new Promise<void>((resolveFrame) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolveFrame()))
      )
      if (cancelled) return
      const deadline = Date.now() + MERMAID_WAIT_TIMEOUT_MS
      while (
        !cancelled &&
        document.querySelector('.export-document [data-mermaid-state="pending"]')
      ) {
        if (Date.now() > deadline) throw new Error('等待 Mermaid 图表渲染超时')
        await new Promise((resolveDelay) => setTimeout(resolveDelay, MERMAID_WAIT_POLL_INTERVAL_MS))
      }
      if (cancelled) return
      await new Promise<void>((resolveFrame) => requestAnimationFrame(() => resolveFrame()))
    }
    void (async () => {
      try {
        await waitForReady()
      } catch {
        // 超时由主进程统一返回 EXPORT_FAILED
        return
      }
      if (cancelled) return
      try {
        const result = await window.api.pdf.ready(token)
        if (cancelled) return
        if (!result.ok) {
          setError(result.error.message)
        }
      } catch (err) {
        if (cancelled) return
        setError(err instanceof Error ? err.message : '通知导出就绪失败')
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
    return (
      <div className="export-page p-6 text-sm text-slate-500" data-testid="export-preparing">
        正在准备导出内容…
      </div>
    )
  }

  return (
    <div className="export-page">
      <div className="export-document" data-testid="export-document">
        <MarkdownView content={task.content} />
      </div>
    </div>
  )
}
