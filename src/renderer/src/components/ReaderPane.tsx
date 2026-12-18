import { useEffect, useRef } from 'react'
import type { PaneId, ReaderView } from '../lib/readerPanes'
import logoUrl from '../assets/logo.svg'
import { formatDateTime, formatDuration } from '../lib/format'
import { MarkdownView } from './MarkdownView'
import {
  ClockIcon,
  ColumnsIcon,
  CpuIcon,
  DownloadIcon,
  FileTextIcon,
  SparklesIcon,
  XIcon
} from './icons'

export interface LiveMeta {
  modelName: string
  startedAt: string
  stopping: boolean
}

interface ReaderPaneProps {
  pane: PaneId
  view: ReaderView
  liveContent: string
  liveMeta: LiveMeta | null
  exporting: boolean
  canSplit: boolean
  canClose: boolean
  selected: boolean
  onSelect: () => void
  onSplit: () => void
  onClose: () => void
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

function ExportPdfButton({
  exporting,
  onExportPdf
}: {
  exporting: boolean
  onExportPdf: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      data-testid="export-pdf-button"
      disabled={exporting}
      onClick={onExportPdf}
      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[12px] font-medium text-slate-600 transition enabled:hover:border-indigo-200 enabled:hover:bg-indigo-50 enabled:hover:text-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
    >
      {exporting ? (
        <span className="h-3 w-3 animate-spin rounded-full border-2 border-indigo-200 border-t-indigo-600" />
      ) : (
        <DownloadIcon className="h-3.5 w-3.5" />
      )}
      {exporting ? '正在导出…' : '导出 PDF'}
    </button>
  )
}

function viewKeyOf(view: ReaderView): string {
  if (view.kind === 'file') return `file:${view.specId}:${view.relativePath}`
  if (view.kind === 'interpretation') return `interpretation:${view.record.id}`
  if (view.kind === 'live') return `live:${view.specId}`
  return 'empty'
}

function SplitButton({ onSplit }: { onSplit: () => void }): React.JSX.Element {
  return (
    <button
      type="button"
      data-testid="reader-split-button"
      title="左右拆分对比"
      onClick={onSplit}
      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[12px] font-medium text-slate-600 transition hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700"
    >
      <ColumnsIcon className="h-3.5 w-3.5" />
      拆分
    </button>
  )
}

function ClosePaneButton({
  pane,
  onClose
}: {
  pane: PaneId
  onClose: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      data-testid={`reader-close-${pane}`}
      title="关闭此阅读区"
      onClick={onClose}
      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[12px] font-medium text-slate-600 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
    >
      <XIcon className="h-3.5 w-3.5" />
      关闭
    </button>
  )
}

function PaneEmptyPlaceholder({
  pane,
  selected
}: {
  pane: PaneId
  selected: boolean
}): React.JSX.Element {
  return (
    <div
      data-testid={pane === 'right' ? 'reader-right-empty' : 'reader-left-empty'}
      className="flex h-full min-h-[240px] flex-col items-center justify-center px-6 text-center"
    >
      <ColumnsIcon className="h-7 w-7 text-slate-300" />
      <p className="mt-3 text-[13px] font-medium text-slate-600">
        {selected ? '当前已选中此栏' : pane === 'right' ? '点击此栏后打开文档' : '此栏暂无文档'}
      </p>
      <p className="mt-1 max-w-[260px] text-xs leading-5 text-slate-400">
        {selected
          ? '点击文件、历史解读、实时条目或「智能解读」将在此栏打开。'
          : '点击此栏选中后，新打开的内容会显示在这里。'}
      </p>
    </div>
  )
}

function MetaBar({
  pane,
  view,
  liveMeta,
  exporting,
  canSplit,
  canClose,
  onSplit,
  onClose,
  onExportPdf
}: {
  pane: PaneId
  view: ReaderView
  liveMeta: LiveMeta | null
  exporting: boolean
  canSplit: boolean
  canClose: boolean
  onSplit: () => void
  onClose: () => void
  onExportPdf: () => void
}): React.JSX.Element | null {
  if (view.kind === 'empty' && !canClose) return null

  const showExport = (view.kind === 'file' || view.kind === 'interpretation') && !view.loading

  return (
    <div className="flex h-11 shrink-0 items-center gap-2 border-b border-slate-200 bg-white px-4">
      <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
        {view.kind === 'empty' ? (
          <>
            <ColumnsIcon className="h-4 w-4 shrink-0 text-indigo-500" />
            <span className="truncate text-[13px] font-semibold text-slate-800">对比阅读</span>
          </>
        ) : null}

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
            {!canClose ? (
              <span className="shrink-0 rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-500">
                只读原文
              </span>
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
              className={`shrink-0 items-center gap-1 font-mono text-[12.5px] text-slate-600 ${
                canClose ? 'hidden xl:inline-flex' : 'inline-flex'
              }`}
              data-testid="reader-created-at"
            >
              <ClockIcon className="h-3.5 w-3.5 text-slate-400" />
              {formatDateTime(view.record.createdAt)}
            </span>
            {!canClose ? (
              <span
                className="hidden shrink-0 items-center gap-1 text-[11px] text-slate-400 lg:inline-flex"
                title="使用的模型与生成耗时"
              >
                <CpuIcon className="h-3.5 w-3.5" />
                {view.record.model} · {formatDuration(view.record.durationMs)} ·{' '}
                {view.record.fileCount} 个文件
              </span>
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
                <span className="min-w-0 truncate text-[12.5px] text-slate-600">
                  {liveMeta.modelName}
                </span>
              </>
            ) : null}
          </>
        ) : null}
      </div>

      <div className="flex shrink-0 items-center gap-2">
        {view.kind === 'live' && liveMeta ? (
          <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[12px] text-slate-400">
            <ClockIcon className="h-3.5 w-3.5" />
            {formatDateTime(liveMeta.startedAt)}
          </span>
        ) : null}
        {showExport ? <ExportPdfButton exporting={exporting} onExportPdf={onExportPdf} /> : null}
        {canSplit ? <SplitButton onSplit={onSplit} /> : null}
        {canClose ? <ClosePaneButton pane={pane} onClose={onClose} /> : null}
      </div>
    </div>
  )
}

export function ReaderPane({
  pane,
  view,
  liveContent,
  liveMeta,
  exporting,
  canSplit,
  canClose,
  selected,
  onSelect,
  onSplit,
  onClose,
  onExportPdf
}: ReaderPaneProps): React.JSX.Element {
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const viewKey = viewKeyOf(view)

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0
  }, [viewKey])

  return (
    <section
      data-testid={`reader-pane-${pane}`}
      data-selected={selected ? 'true' : 'false'}
      aria-label={
        pane === 'left' && !canClose
          ? '阅读区'
          : pane === 'left'
            ? '左侧阅读区'
            : '右侧阅读区'
      }
      onPointerDown={(event) => {
        if (event.button === 0) onSelect()
      }}
      className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-[#f8fafc]"
    >
      {selected ? (
        <div
          aria-hidden="true"
          data-testid={`reader-pane-${pane}-selection-ring`}
          className="pointer-events-none absolute inset-0 z-20 shadow-[inset_0_0_0_2px_var(--color-indigo-500)]"
        />
      ) : null}
      <MetaBar
        pane={pane}
        view={view}
        liveMeta={liveMeta}
        exporting={exporting}
        canSplit={canSplit}
        canClose={canClose}
        onSplit={onSplit}
        onClose={onClose}
        onExportPdf={onExportPdf}
      />
      <div
        ref={scrollRef}
        className="scroll-area min-h-0 flex-1 overflow-y-auto"
        data-testid="reader-scroll"
      >
        {view.kind === 'empty' ? (
          canClose ? (
            <PaneEmptyPlaceholder pane={pane} selected={selected} />
          ) : (
            <EmptyReader />
          )
        ) : null}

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
    </section>
  )
}
