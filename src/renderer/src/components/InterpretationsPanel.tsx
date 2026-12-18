import type { InterpretationRecord, ProviderType } from '@shared/types'
import { formatDateTime } from '../lib/format'
import { ClockIcon, CpuIcon, SparklesIcon, StopIcon, TrashIcon } from './icons'

export interface ActiveGenerationInfo {
  requestId: string | null
  specId: string
  modelName: string
  model: string
  provider: ProviderType
  startedAt: string
  stopping: boolean
  awaitingStart: boolean
}

interface InterpretationsPanelProps {
  hasSpec: boolean
  selectedSpecId: string | null
  records: InterpretationRecord[]
  loading: boolean
  generation: ActiveGenerationInfo | null
  liveSelected: boolean
  selectedRecordId: string | null
  canGenerate: boolean
  generateDisabledReason: string | null
  onGenerate: () => void
  onStop: () => void
  onSelectLive: () => void
  onSelectRecord: (record: InterpretationRecord) => void
  onDeleteRecord: (record: InterpretationRecord) => void
}

export function InterpretationsPanel({
  hasSpec,
  selectedSpecId,
  records,
  loading,
  generation,
  liveSelected,
  selectedRecordId,
  canGenerate,
  generateDisabledReason,
  onGenerate,
  onStop,
  onSelectLive,
  onSelectRecord,
  onDeleteRecord
}: InterpretationsPanelProps): React.JSX.Element {
  const liveVisible = Boolean(generation && generation.specId === selectedSpecId)

  return (
    <section className="flex min-h-0 flex-1 flex-col bg-white" aria-label="智能解读列表">
      <div className="shrink-0 border-b border-slate-100 px-3.5 py-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-[13px] font-semibold text-slate-800">智能解读</h2>
            <p className="mt-0.5 text-[11px] text-slate-400">历史记录 {records.length} 条</p>
          </div>
        </div>
        <div className="mt-2.5 flex items-center gap-2">
          <button
            type="button"
            data-testid="generate-button"
            className="btn-primary h-8 flex-1 px-3 text-[13px]"
            disabled={!canGenerate}
            title={!canGenerate && generateDisabledReason ? generateDisabledReason : undefined}
            onClick={onGenerate}
          >
            <SparklesIcon className="h-4 w-4" />
            {generation ? '智能解读中…' : '智能解读'}
          </button>
          {generation ? (
            <button
              type="button"
              data-testid="stop-button"
              className="btn-stop h-8 shrink-0 px-3 text-[13px]"
              disabled={generation.stopping}
              onClick={onStop}
            >
              <StopIcon className="h-3.5 w-3.5" />
              {generation.stopping ? '停止中…' : '停止生成'}
            </button>
          ) : null}
        </div>
        {!generation && generateDisabledReason ? (
          <p className="mt-1.5 text-[11px] leading-4 text-amber-600">{generateDisabledReason}</p>
        ) : null}
      </div>

      <div className="scroll-area min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {liveVisible && generation ? (
          <button
            type="button"
            data-testid="live-item"
            onClick={onSelectLive}
            className={`mb-1.5 flex w-full items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left transition ${
              liveSelected
                ? 'border-indigo-300 bg-indigo-50 shadow-sm'
                : 'border-indigo-200/80 bg-indigo-50/50 hover:bg-indigo-50'
            }`}
          >
            <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center">
              <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-indigo-200 border-t-indigo-600" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-medium text-indigo-700">
                {generation.stopping ? '正在停止生成…' : '正在生成智能解读…'}
              </span>
              <span className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-indigo-500/80">
                <span className="truncate">{generation.modelName}</span>
                <span>·</span>
                <span className="font-mono">{formatDateTime(generation.startedAt)}</span>
              </span>
            </span>
          </button>
        ) : null}

        {!hasSpec ? (
          <div className="flex h-full flex-col items-center justify-center px-4 py-8 text-center">
            <SparklesIcon className="h-7 w-7 text-slate-300" />
            <p className="mt-2.5 text-xs leading-5 text-slate-400">
              选择左侧的 Spec 后，可在这里生成并查看它的智能解读
            </p>
          </div>
        ) : loading ? (
          <div className="flex flex-col gap-2 px-1.5 pt-1">
            {[0, 1].map((item) => (
              <div key={item} className="animate-pulse space-y-2 rounded-xl border border-slate-100 px-3 py-3">
                <div className="h-3 w-1/2 rounded bg-slate-100" />
                <div className="h-4 w-2/3 rounded bg-slate-50" />
              </div>
            ))}
          </div>
        ) : records.length === 0 && !liveVisible ? (
          <div className="flex h-full flex-col items-center justify-center px-5 py-8 text-center">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-50 text-indigo-500">
              <SparklesIcon className="h-5 w-5" />
            </div>
            <p className="mt-3 text-[13px] font-medium text-slate-600">还没有解读记录</p>
            <p className="mt-1 text-xs leading-5 text-slate-400">
              点击上方「智能解读」，把当前 Spec 下的全部文档整合成一份通俗易懂的中文报告
            </p>
          </div>
        ) : (
          <div data-testid="history-list">
            {records.map((record) => {
              const active = !liveSelected && record.id === selectedRecordId
              return (
                <div
                  key={record.id}
                  role="button"
                  tabIndex={0}
                  data-testid="history-item"
                  data-record-id={record.id}
                  onClick={() => onSelectRecord(record)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      onSelectRecord(record)
                    }
                  }}
                  className={`group relative mb-1.5 flex w-full cursor-pointer items-start gap-2 rounded-xl border px-3 py-2.5 text-left outline-none transition ${
                    active
                      ? 'border-indigo-300 bg-indigo-50 shadow-sm'
                      : 'border-slate-100 bg-white hover:border-slate-200 hover:bg-slate-50 focus-visible:border-slate-300'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-slate-700">
                      <ClockIcon className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                      <span className="font-mono tracking-tight">{formatDateTime(record.createdAt)}</span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-flex max-w-full items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] ${
                          active ? 'bg-indigo-100 text-indigo-700' : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        <CpuIcon className="h-3 w-3 shrink-0" />
                        <span className="truncate">{record.modelName}</span>
                      </span>
                      <span className="truncate text-[11px] text-slate-400">{record.model}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    data-testid="delete-record-button"
                    className="icon-btn icon-btn-danger -mt-0.5 -mr-1 h-6 w-6 shrink-0 opacity-0 transition group-focus-within:opacity-100 group-hover:opacity-100"
                    title="删除该解读记录"
                    aria-label="删除该解读记录"
                    onClick={(event) => {
                      event.stopPropagation()
                      onDeleteRecord(record)
                    }}
                  >
                    <TrashIcon className="h-3.5 w-3.5" />
                  </button>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </section>
  )
}
