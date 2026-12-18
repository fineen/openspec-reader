import type { InterpretationRecord } from '@shared/types'
import logoUrl from '../assets/logo.svg'
import { formatDateTime, formatDuration } from '../lib/format'
import { MarkdownView } from './MarkdownView'
import { ClockIcon, CpuIcon, DownloadIcon, FileTextIcon, SparklesIcon } from './icons'

export type ReaderView =
  | { kind: 'empty' }
  | { kind: 'file'; relativePath: string; content: string; loading: boolean }
  | { kind: 'interpretation'; record: InterpretationRecord; content: string; loading: boolean }
  | { kind: 'live' }

export interface LiveMeta {
  modelName: string
  startedAt: string
  stopping: boolean
}

interface ReaderPaneProps {
  view: ReaderView
  liveContent: string
  liveMeta: LiveMeta | null
  exporting: boolean
  onExportPdf: () => void
}

const GUIDE_STEPS = [
  '在左侧添加包含 proposal.md、specs/**/spec.md 等文档的 Spec 目录',
  '点击中栏文件即可预览 Markdown 原文',
  '配置大模型后点击「智能解读」，实时查看含表格与 Mermaid 图的中文报告'
]

function EmptyReader(): React.JSX.Element {
  return (
    <div className="flex h-full min-h-[420px] flex-col items-center justify-center px-8 text-center">
      <img src={logoUrl} alt="" className="h-16 w-16 rounded-2xl shadow-md" draggable={false} />
      <h2 className="mt-5 text-[17px] font-semibold text-slate-800">欢迎使用 OpenSpec智能解读</h2>
      <p className="mt-2 max-w-[440px] text-[13px] leading-6 text-slate-500">
        把晦涩的 OpenSpec 契约文档，变成人类一眼能看懂的整合解读报告。
      </p>
      <div className="mt-6 grid w-full max-w-[480px] gap-2 text-left">
        {GUIDE_STEPS.map((text, index) => (
          <div
            key={text}
            className="flex items-start gap-2.5 rounded-xl border border-slate-200/80 bg-white px-3.5 py-2.5 text-[12.5px] leading-5 text-slate-600 shadow-sm"
          >
            <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-indigo-50 text-[11px] font-semibold text-indigo-600">
              {index + 1}
            </span>
            <span>{text}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

function LoadingBlock({ text }: { text: string }): React.JSX.Element {
  return (
    <div className="flex items-center justify-center gap-3 px-8 py-24 text-[13px] text-slate-500">
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-200 border-t-indigo-500" />
      {text}
    </div>
  )
}

function MetaBar({
  view,
  liveMeta,
  exporting,
  onExportPdf
}: {
  view: ReaderView
  liveMeta: LiveMeta | null
  exporting: boolean
  onExportPdf: () => void
}): React.JSX.Element | null {
  if (view.kind === 'empty') return null

  return (
    <div className="flex h-11 shrink-0 items-center gap-2 border-b border-slate-200 bg-white px-4">
      {view.kind === 'file' ? (
        <>
          <FileTextIcon className="h-4 w-4 shrink-0 text-indigo-500" />
          <span
            className="min-w-0 truncate font-mono text-[12.5px] text-slate-700"
            title={view.relativePath}
            data-testid="reader-file-path"
          >
            {view.relativePath}
          </span>
          <span className="ml-auto shrink-0 rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-500">
            只读原文
          </span>
          {!view.loading ? (
            <button
              type="button"
              data-testid="export-pdf-button"
              disabled={exporting}
              onClick={onExportPdf}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[12px] font-medium text-slate-600 transition hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700 disabled:cursor-not-allowed disabled:opacity-55"
            >
              {exporting ? (
                <span className="h-3 w-3 animate-spin rounded-full border-2 border-indigo-200 border-t-indigo-600" />
              ) : (
                <DownloadIcon className="h-3.5 w-3.5" />
              )}
              {exporting ? '正在导出…' : '导出 PDF'}
            </button>
          ) : null}
        </>
      ) : null}

      {view.kind === 'interpretation' ? (
        <>
          <SparklesIcon className="h-4 w-4 shrink-0 text-indigo-500" />
          <span
            className="min-w-0 truncate text-[13px] font-semibold text-slate-800"
            data-testid="reader-model-name"
            title={view.record.modelName}
          >
            {view.record.modelName}
          </span>
          <span className="shrink-0 text-slate-300">·</span>
          <span
            className="inline-flex shrink-0 items-center gap-1 font-mono text-[12.5px] text-slate-600"
            data-testid="reader-created-at"
          >
            <ClockIcon className="h-3.5 w-3.5 text-slate-400" />
            {formatDateTime(view.record.createdAt)}
          </span>
          <span
            className="ml-auto hidden shrink-0 items-center gap-1 text-[11px] text-slate-400 lg:inline-flex"
            title="使用的模型与生成耗时"
          >
            <CpuIcon className="h-3.5 w-3.5" />
            {view.record.model} · {formatDuration(view.record.durationMs)} · {view.record.fileCount}{' '}
            个文件
          </span>
          {!view.loading ? (
            <button
              type="button"
              data-testid="export-pdf-button"
              disabled={exporting}
              onClick={onExportPdf}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[12px] font-medium text-slate-600 transition hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700 disabled:cursor-not-allowed disabled:opacity-55"
            >
              {exporting ? (
                <span className="h-3 w-3 animate-spin rounded-full border-2 border-indigo-200 border-t-indigo-600" />
              ) : (
                <DownloadIcon className="h-3.5 w-3.5" />
              )}
              {exporting ? '正在导出…' : '导出 PDF'}
            </button>
          ) : null}
        </>
      ) : null}

      {view.kind === 'live' ? (
        <>
          <span className="h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-indigo-200 border-t-indigo-600" />
          <span className="shrink-0 text-[13px] font-semibold text-indigo-700">
            {liveMeta?.stopping ? '正在停止生成…' : '正在生成智能解读…'}
          </span>
          {liveMeta ? (
            <>
              <span className="shrink-0 text-slate-300">·</span>
              <span className="min-w-0 truncate text-[12.5px] text-slate-600">{liveMeta.modelName}</span>
              <span className="ml-auto inline-flex shrink-0 items-center gap-1 font-mono text-[12px] text-slate-400">
                <ClockIcon className="h-3.5 w-3.5" />
                {formatDateTime(liveMeta.startedAt)}
              </span>
            </>
          ) : null}
        </>
      ) : null}
    </div>
  )
}

export function ReaderPane({
  view,
  liveContent,
  liveMeta,
  exporting,
  onExportPdf
}: ReaderPaneProps): React.JSX.Element {
  return (
    <main className="flex min-w-0 flex-1 flex-col bg-[#f8fafc]" aria-label="阅读区">
      <MetaBar
        view={view}
        liveMeta={liveMeta}
        exporting={exporting}
        onExportPdf={onExportPdf}
      />
      <div className="scroll-area min-h-0 flex-1 overflow-y-auto" data-testid="reader-scroll">
        {view.kind === 'empty' ? <EmptyReader /> : null}

        {view.kind === 'file' || view.kind === 'interpretation' ? (
          view.loading ? (
            <LoadingBlock text={view.kind === 'file' ? '正在读取文件…' : '正在加载解读记录…'} />
          ) : (
            <div className="mx-auto w-full max-w-[900px] px-8 py-7" data-testid="reader-content">
              <MarkdownView content={view.content} />
            </div>
          )
        ) : null}

        {view.kind === 'live' ? (
          <div className="mx-auto w-full max-w-[900px] px-8 py-7" data-testid="live-content">
            {liveContent ? (
              <MarkdownView content={liveContent} streaming />
            ) : (
              <div className="flex items-center gap-3 rounded-2xl border border-indigo-100 bg-indigo-50/60 px-5 py-5 text-[13px] text-indigo-700">
                <span className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-indigo-200 border-t-indigo-600" />
                {liveMeta?.stopping
                  ? '正在停止生成…'
                  : '模型正在阅读全部文档并组织解读，请稍候…'}
              </div>
            )}
          </div>
        ) : null}
      </div>
    </main>
  )
}
