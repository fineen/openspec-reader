import type { SpecFile } from '@shared/types'
import { AlertCircleIcon, FileTextIcon, FolderIcon, RefreshIcon } from './icons'

interface FilesPanelProps {
  hasSpec: boolean
  specTitle: string | null
  files: SpecFile[]
  loading: boolean
  error: string | null
  selectedPath: string | null
  heightPercent: number
  onSelectFile: (file: SpecFile) => void
  onRefresh: () => void
}

export function FilesPanel({
  hasSpec,
  specTitle,
  files,
  loading,
  error,
  selectedPath,
  heightPercent,
  onSelectFile,
  onRefresh
}: FilesPanelProps): React.JSX.Element {
  return (
    <section
      style={{ height: `${heightPercent}%` }}
      className="flex min-h-0 shrink-0 flex-col overflow-hidden bg-white"
      aria-label="Spec 文件列表"
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-100 px-3.5 py-3">
        <div className="min-w-0">
          <h2 className="text-[13px] font-semibold text-slate-800">Spec 文件</h2>
          <p className="mt-0.5 truncate text-[11px] text-slate-400">
            {hasSpec
              ? loading
                ? '正在扫描 Markdown 文档…'
                : error
                  ? '目录读取失败'
                  : `共 ${files.length} 个 Markdown 文件`
              : 'Markdown 文档'}
          </p>
        </div>
        <button
          type="button"
          className="icon-btn shrink-0"
          title="重新扫描目录"
          aria-label="重新扫描目录"
          data-testid="refresh-files"
          onClick={onRefresh}
          disabled={!hasSpec || loading}
        >
          <RefreshIcon className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      <div className="scroll-area min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {!hasSpec ? (
          <div className="flex h-full flex-col items-center justify-center px-4 py-6 text-center">
            <FolderIcon className="h-7 w-7 text-slate-300" />
            <p className="mt-2.5 text-xs leading-5 text-slate-400">
              在左侧选择或添加一个 Spec 后，
              <br />
              这里会列出其中的全部 Markdown 文档
            </p>
          </div>
        ) : loading ? (
          <div className="flex flex-col gap-2 px-1.5 pt-1">
            {[0, 1, 2].map((item) => (
              <div key={item} className="animate-pulse space-y-1.5 rounded-lg px-2 py-1.5">
                <div className="h-3 w-3/4 rounded bg-slate-100" />
                <div className="h-2.5 w-1/2 rounded bg-slate-50" />
              </div>
            ))}
          </div>
        ) : error ? (
          <div
            className="mx-1 rounded-xl border border-rose-200 bg-rose-50/80 p-3"
            data-testid="files-error"
            role="alert"
          >
            <div className="flex items-start gap-2 text-rose-700">
              <AlertCircleIcon className="mt-0.5 h-4 w-4 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium">无法读取该 Spec 目录</p>
                <p className="mt-1 text-xs leading-5 break-words text-rose-600">{error}</p>
              </div>
            </div>
            <button
              type="button"
              className="btn-secondary mt-2.5 h-7 px-2.5 text-xs"
              onClick={onRefresh}
            >
              重试
            </button>
          </div>
        ) : files.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center px-4 py-6 text-center">
            <FileTextIcon className="h-7 w-7 text-slate-300" />
            <p className="mt-2.5 text-xs font-medium text-slate-500">没有找到 Markdown 文件</p>
            <p className="mt-1 text-xs leading-5 text-slate-400">
              「{specTitle ?? '当前 Spec'}」目录下没有 .md / .markdown 文件
            </p>
          </div>
        ) : (
          <ul className="space-y-0.5" data-testid="file-list">
            {files.map((file) => {
              const active = file.relativePath === selectedPath
              return (
                <li key={file.relativePath}>
                  <button
                    type="button"
                    data-testid="file-item"
                    data-relative-path={file.relativePath}
                    title={file.relativePath}
                    onClick={() => onSelectFile(file)}
                    className={`flex w-full items-start gap-2 rounded-lg px-2.5 py-2 text-left transition ${
                      active
                        ? 'bg-indigo-50 text-indigo-700'
                        : 'text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <FileTextIcon
                      className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                        active ? 'text-indigo-500' : 'text-slate-400'
                      }`}
                    />
                    <span
                      className={`font-mono text-[12px] leading-5 break-all ${
                        active ? 'font-medium' : ''
                      }`}
                    >
                      {file.relativePath}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </section>
  )
}
