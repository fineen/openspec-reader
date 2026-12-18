import { useEffect, useState } from 'react'
import { AlertCircleIcon } from './icons'

type MermaidApi = (typeof import('mermaid'))['default']

let mermaidPromise: Promise<MermaidApi> | null = null
let sequence = 0
let renderQueue: Promise<unknown> = Promise.resolve()
const svgCache = new Map<string, string>()
const MAX_CACHE_ENTRIES = 40

async function getMermaid(): Promise<MermaidApi> {
  if (!mermaidPromise) {
    mermaidPromise = import('mermaid')
      .then((mod) => {
        const mermaid = mod.default
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          theme: 'default',
          fontFamily:
            '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
          flowchart: { useMaxWidth: true, curve: 'basis' },
          sequence: { useMaxWidth: true },
          themeVariables: {
            primaryColor: '#eef2ff',
            primaryBorderColor: '#818cf8',
            primaryTextColor: '#1e1b4b',
            lineColor: '#6366f1',
            secondaryColor: '#ecfeff',
            tertiaryColor: '#f8fafc',
            fontSize: '14px'
          }
        })
        return mermaid
      })
      .catch((error: unknown) => {
        mermaidPromise = null
        throw error
      })
  }
  return mermaidPromise
}

function enqueueRender<T>(task: () => Promise<T>): Promise<T> {
  const result = renderQueue.then(task, task)
  renderQueue = result.then(
    () => undefined,
    () => undefined
  )
  return result
}

function cacheSvg(code: string, svg: string): void {
  if (svgCache.size >= MAX_CACHE_ENTRIES) {
    const firstKey = svgCache.keys().next().value
    if (firstKey !== undefined) svgCache.delete(firstKey)
  }
  svgCache.set(code, svg)
}

function cleanupMermaidNodes(id: string): void {
  for (const child of Array.from(document.body.children)) {
    if (child.id === id || child.id === `d${id}`) {
      child.remove()
    }
  }
}

interface MermaidDiagramProps {
  code: string
  streaming?: boolean
}

export function MermaidDiagram({
  code,
  streaming = false
}: MermaidDiagramProps): React.JSX.Element {
  const [svg, setSvg] = useState<string>(() => svgCache.get(code) ?? '')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const cached = svgCache.get(code)
    if (cached) {
      setSvg(cached)
      setError(null)
      return
    }

    let cancelled = false
    setSvg('')
    setError(null)

    const timer = window.setTimeout(() => {
      const run = async (): Promise<void> => {
        const id = `mermaid-${Date.now()}-${++sequence}`
        try {
          const result = await enqueueRender(async () => {
            const mermaid = await getMermaid()
            return mermaid.render(id, code)
          })
          if (cancelled) {
            cleanupMermaidNodes(id)
            return
          }
          cacheSvg(code, result.svg)
          setSvg(result.svg)
          setError(null)
        } catch (err) {
          cleanupMermaidNodes(id)
          if (cancelled) return
          setSvg('')
          setError(err instanceof Error ? err.message : String(err))
        }
      }
      void run()
    }, 180)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [code])

  if (svg) {
    return (
      <div
        className="mermaid-block"
        data-testid="mermaid-diagram"
        data-mermaid-state="ready"
        dangerouslySetInnerHTML={{ __html: svg }}
      />
    )
  }

  if (error) {
    if (streaming) {
      return (
        <div className="mermaid-placeholder" data-mermaid-state="pending">
          Mermaid 图表生成中，内容完整后自动渲染…
        </div>
      )
    }
    const firstLine = (error.split('\n')[0] ?? '').slice(0, 160)
    return (
      <div
        className="my-4 rounded-xl border border-amber-200 bg-amber-50/70 p-3.5"
        data-testid="mermaid-error"
        data-mermaid-state="error"
      >
        <p className="mb-2 flex items-start gap-1.5 text-xs leading-5 font-medium text-amber-800">
          <AlertCircleIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <span>Mermaid 图表渲染失败，已回退显示源码。{firstLine}</span>
        </p>
        <pre className="overflow-x-auto rounded-lg bg-white/80 p-3 font-mono text-xs leading-5 text-slate-700">
          <code>{code}</code>
        </pre>
      </div>
    )
  }

  return (
    <div className="mermaid-placeholder" data-mermaid-state="pending">
      正在渲染 Mermaid 图表…
    </div>
  )
}
