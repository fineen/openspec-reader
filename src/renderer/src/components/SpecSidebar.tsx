import type { Spec } from '@shared/types'
import { FolderIcon, PencilIcon, PlusIcon, TrashIcon } from './icons'

interface SpecSidebarProps {
  specs: Spec[]
  selectedSpecId: string | null
  unreadSpecIds: ReadonlySet<string>
  width: number
  onSelect: (spec: Spec) => void
  onAdd: () => void
  onEdit: (spec: Spec) => void
  onDelete: (spec: Spec) => void
}

export function SpecSidebar({
  specs,
  selectedSpecId,
  unreadSpecIds,
  width,
  onSelect,
  onAdd,
  onEdit,
  onDelete
}: SpecSidebarProps): React.JSX.Element {
  return (
    <aside
      style={{ width }}
      className="flex h-full min-h-0 shrink-0 flex-col border-r border-slate-200 bg-white"
      aria-label="Spec 列表"
    >
      <div className="flex shrink-0 items-center justify-between gap-2 px-3.5 pt-4 pb-3">
        <div className="min-w-0">
          <h2 className="text-[13px] font-semibold text-slate-800">Spec 列表</h2>
          <p className="mt-0.5 text-[11px] text-slate-400">共 {specs.length} 个目录</p>
        </div>
        <button
          type="button"
          data-testid="add-spec"
          className="btn-primary h-[30px] shrink-0 px-2.5 text-xs"
          onClick={onAdd}
        >
          <PlusIcon className="h-3.5 w-3.5" />
          添加 Spec
        </button>
      </div>

      <div className="scroll-area min-h-0 flex-1 overflow-y-auto px-2 pt-1 pb-3">
        {specs.length === 0 ? (
          <div className="mx-1 mt-4 rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-6 text-center">
            <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-50 text-indigo-500">
              <FolderIcon className="h-5 w-5" />
            </div>
            <p className="mt-3 text-[13px] font-medium text-slate-600">还没有 Spec</p>
            <p className="mt-1 text-xs leading-5 text-slate-400">
              添加一个包含 proposal.md、specs/、design.md 等文档的 OpenSpec 目录
            </p>
            <button
              type="button"
              className="btn-primary mt-3 h-8 px-3 text-xs"
              onClick={onAdd}
            >
              <PlusIcon className="h-3.5 w-3.5" />
              添加第一个 Spec
            </button>
          </div>
        ) : (
          <ul className="space-y-1">
            {specs.map((spec) => {
              const active = spec.id === selectedSpecId
              return (
                <li key={spec.id}>
                  <div
                    role="button"
                    tabIndex={0}
                    data-testid="spec-item"
                    data-spec-id={spec.id}
                    aria-current={active ? 'true' : undefined}
                    onClick={() => onSelect(spec)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault()
                        onSelect(spec)
                      }
                    }}
                    className={`group relative flex cursor-pointer items-start gap-2 rounded-xl border px-2.5 py-2.5 outline-none transition ${
                      active
                        ? 'border-indigo-200 bg-indigo-50/80 shadow-sm'
                        : 'border-transparent hover:bg-slate-50 focus-visible:border-slate-200'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <div
                          className={`min-w-0 truncate text-[13px] font-medium ${
                            active ? 'text-indigo-700' : 'text-slate-700'
                          }`}
                        >
                          {spec.title}
                        </div>
                        {unreadSpecIds.has(spec.id) ? (
                          <span
                            data-testid="spec-unread-dot"
                            className="h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-500"
                            title="有新的智能解读"
                            aria-label="有新的智能解读"
                          />
                        ) : null}
                      </div>
                      <div
                        className="mt-1 truncate font-mono text-[10.5px] text-slate-400"
                        title={spec.directory}
                      >
                        {spec.directory}
                      </div>
                    </div>
                    <div className="pointer-events-none flex shrink-0 items-center gap-0.5 opacity-0 transition group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100">
                      <button
                        type="button"
                        className="icon-btn h-6 w-6"
                        title="编辑 Spec"
                        aria-label={`编辑 ${spec.title}`}
                        data-testid="edit-spec"
                        onClick={(event) => {
                          event.stopPropagation()
                          onEdit(spec)
                        }}
                      >
                        <PencilIcon className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        className="icon-btn icon-btn-danger h-6 w-6"
                        title="删除 Spec"
                        aria-label={`删除 ${spec.title}`}
                        data-testid="delete-spec"
                        onClick={(event) => {
                          event.stopPropagation()
                          onDelete(spec)
                        }}
                      >
                        <TrashIcon className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </aside>
  )
}
