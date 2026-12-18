import type { PublicModelConfig } from '@shared/types'
import logoUrl from '../assets/logo.svg'
import { ChevronDownIcon, FileTextIcon, SlidersIcon } from './icons'

interface TopBarProps {
  models: PublicModelConfig[]
  selectedModelId: string | null
  modelSwitching: boolean
  onSelectModel: (id: string) => void
  onOpenModelConfig: () => void
  onOpenPromptConfig: () => void
}

export function TopBar({
  models,
  selectedModelId,
  modelSwitching,
  onSelectModel,
  onOpenModelConfig,
  onOpenPromptConfig
}: TopBarProps): React.JSX.Element {
  return (
    <header className="titlebar flex h-[52px] shrink-0 items-center gap-3 border-b border-slate-200 bg-white pr-4 pl-[86px]">
      <div className="flex min-w-0 items-center gap-2.5">
        <img
          src={logoUrl}
          alt="OpenSpec智能解读"
          className="h-7 w-7 shrink-0 rounded-[7px] shadow-sm"
          draggable={false}
        />
        <div className="flex min-w-0 items-baseline gap-2">
          <span className="truncate text-[14px] font-semibold tracking-tight text-slate-800">
            OpenSpec智能解读
          </span>
        </div>
      </div>

      <div className="ml-auto flex shrink-0 items-center gap-2.5">
        {models.length > 0 ? (
          <>
            <span className="text-xs text-slate-500">当前模型</span>
            <div className="relative">
              <select
                aria-label="选择模型配置"
                data-testid="model-select"
                value={selectedModelId ?? ''}
                disabled={modelSwitching}
                onChange={(event) => onSelectModel(event.target.value)}
                className="h-8 w-[220px] cursor-pointer appearance-none truncate rounded-lg border border-slate-200 bg-slate-50 pr-8 pl-3 text-[13px] text-slate-700 outline-none transition hover:border-slate-300 focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 disabled:opacity-60"
              >
                {models.map((model) => (
                  <option key={model.id} value={model.id}>
                    {model.name} · {model.model}
                  </option>
                ))}
              </select>
              <ChevronDownIcon className="pointer-events-none absolute top-1/2 right-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            </div>
          </>
        ) : (
          <span className="rounded-lg bg-amber-50 px-2.5 py-1 text-xs text-amber-700">
            尚未配置模型
          </span>
        )}
        <button
          type="button"
          data-testid="open-model-config"
          className="btn-secondary h-8 gap-1.5 px-3 text-[13px]"
          onClick={onOpenModelConfig}
        >
          <SlidersIcon className="h-3.5 w-3.5" />
          模型配置
        </button>
        <button
          type="button"
          data-testid="open-prompt-config"
          className="btn-secondary h-8 gap-1.5 px-3 text-[13px]"
          onClick={onOpenPromptConfig}
        >
          <FileTextIcon className="h-3.5 w-3.5" />
          提示词配置
        </button>
      </div>
    </header>
  )
}
