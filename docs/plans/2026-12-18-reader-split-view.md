# 阅读区左右拆分对比 实施计划

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 阅读区支持左右两栏对比查看 Spec 原文、智能解读与实时生成；拆分后当前文档保留在左栏，所有新打开动作只更新右栏，两栏独立滚动、可分别关闭并回到单栏。

**Architecture:** 抽取 `src/renderer/src/lib/readerPanes.ts` 纯函数状态模型（`ReaderState { split, left, right }`、`ReaderView`、目标栏位、拆分/关闭、按记录/Spec/实时清理）；`ReaderPane` 改为受控单栏组件，`App.tsx` 用视图对象引用与 `findViewPane` / `replaceViewEverywhere` 丢弃过期异步结果并编排左右栏路由；不新增 IPC、不改主进程与存储。

**Tech Stack:** TypeScript 7、Electron 45、React 19、Vitest、Playwright Electron E2E。

**设计文档:** `docs/plans/2026-12-18-reader-split-view-design.md`

---

## Task 1: 阅读区拆分状态纯函数模型

**Files:**
- Create: `src/renderer/src/lib/readerPanes.ts`
- Test: `tests/renderer/readerPanes.test.ts`

**Step 1: 先写失败的单元测试**

创建 `tests/renderer/readerPanes.test.ts`：

```ts
import { describe, expect, it } from 'vitest'
import type { InterpretationRecord } from '@shared/types'
import {
  canSplitReader,
  clearLiveViewsForSpec,
  clearPaneViewsForRecord,
  clearPaneViewsForSpec,
  closePane,
  createReaderState,
  emptyView,
  findViewPane,
  getPaneView,
  replaceLiveViewsWithRecord,
  replaceViewEverywhere,
  setPaneView,
  splitReader,
  targetPane,
  type ReaderState,
  type ReaderView
} from '@renderer/lib/readerPanes'

const record: InterpretationRecord = {
  id: 'r1',
  specId: 's1',
  modelConfigId: 'm1',
  modelName: 'Mock',
  provider: 'custom',
  model: 'mock-model',
  createdAt: '2026-12-18T00:00:00.000Z',
  durationMs: 1000,
  fileCount: 1,
  charCount: 10
}

function fileView(specId = 's1', relativePath = 'design.md'): ReaderView {
  return { kind: 'file', specId, relativePath, content: '# Design', loading: false }
}

function recordView(id = 'r1', specId = 's1'): ReaderView {
  return {
    kind: 'interpretation',
    record: { ...record, id, specId },
    content: '# Report',
    loading: false
  }
}

function liveView(specId = 's1'): ReaderView {
  return { kind: 'live', specId }
}

function singleWith(view: ReaderView): ReaderState {
  return { split: false, left: view, right: emptyView() }
}

function splitWith(left: ReaderView, right: ReaderView): ReaderState {
  return { split: true, left, right }
}

describe('readerPanes 状态模型', () => {
  it('仅单栏且视图非空时允许拆分', () => {
    expect(canSplitReader(createReaderState())).toBe(false)
    expect(canSplitReader(singleWith(fileView()))).toBe(true)
    expect(canSplitReader(singleWith(recordView()))).toBe(true)
    expect(canSplitReader(singleWith(liveView()))).toBe(true)
    expect(canSplitReader(splitWith(fileView(), emptyView()))).toBe(false)
  })

  it('拆分保留左栏并清空右栏', () => {
    const state = singleWith(fileView())
    const next = splitReader(state)
    expect(next.split).toBe(true)
    expect(next.left).toBe(state.left)
    expect(next.right).toEqual({ kind: 'empty' })
    expect(splitReader(next)).toBe(next)
    const emptyState = createReaderState()
    expect(splitReader(emptyState)).toBe(emptyState)
  })

  it('单栏写入左栏，拆分写入右栏', () => {
    const single = singleWith(fileView())
    expect(targetPane(single)).toBe('left')
    const opened = setPaneView(single, 'left', recordView())
    expect(getPaneView(opened, 'left').kind).toBe('interpretation')
    expect(setPaneView(single, 'right', recordView())).toBe(single)

    const split = splitReader(single)
    expect(targetPane(split)).toBe('right')
    const updated = setPaneView(split, 'right', recordView())
    expect(getPaneView(updated, 'left')).toBe(split.left)
    expect(getPaneView(updated, 'right').kind).toBe('interpretation')
    const leftUpdated = setPaneView(updated, 'left', liveView())
    expect(getPaneView(leftUpdated, 'left').kind).toBe('live')
    expect(getPaneView(leftUpdated, 'right').kind).toBe('interpretation')
  })

  it('关闭右栏或左栏后剩余视图占满并回到单栏', () => {
    const viewA = fileView('s1', 'a.md')
    const viewB = recordView('r1', 's2')
    const state = splitWith(viewA, viewB)

    const closedRight = closePane(state, 'right')
    expect(closedRight).toEqual({ split: false, left: viewA, right: { kind: 'empty' } })

    const closedLeft = closePane(state, 'left')
    expect(closedLeft.split).toBe(false)
    expect(closedLeft.left).toBe(viewB)
    expect(closedLeft.right).toEqual({ kind: 'empty' })

    const single = singleWith(viewA)
    expect(closePane(single, 'left')).toBe(single)
    expect(closePane(single, 'right')).toBe(single)
  })

  it('按视图引用定位与替换，支持关闭左栏后的视图迁移', () => {
    const pending = fileView('s1', 'loading.md')
    const opened = setPaneView(singleWith(fileView()), 'left', pending)
    const split = splitReader(opened)
    expect(findViewPane(split, pending)).toBe('left')
    const moved = closePane(split, 'left')
    expect(findViewPane(moved, pending)).toBe('left')
    const replacement = recordView()
    const replaced = replaceViewEverywhere(moved, pending, replacement)
    expect(replaced.left).toBe(replacement)
    expect(replaceViewEverywhere(moved, fileView('s9'), replacement)).toBe(moved)
  })

  it('删除记录、删除 Spec 只清理匹配的栏位并保留拆分结构', () => {
    const left = recordView('r1', 's1')
    const right = fileView('s1', 'design.md')
    const state = splitWith(left, right)

    const afterRecord = clearPaneViewsForRecord(state, 'r1')
    expect(afterRecord.split).toBe(true)
    expect(afterRecord.left).toEqual({ kind: 'empty' })
    expect(afterRecord.right).toBe(right)
    expect(clearPaneViewsForRecord(state, 'missing')).toBe(state)

    const afterSpec = clearPaneViewsForSpec(state, 's1')
    expect(afterSpec.split).toBe(true)
    expect(afterSpec.left).toEqual({ kind: 'empty' })
    expect(afterSpec.right).toEqual({ kind: 'empty' })
    expect(clearPaneViewsForSpec(state, 's2')).toBe(state)
  })

  it('实时失败/完成只命中对应 Spec 的 live 栏位', () => {
    const liveA = liveView('s1')
    const liveB = liveView('s2')
    const state = splitWith(liveA, liveB)

    const cleared = clearLiveViewsForSpec(state, 's1')
    expect(cleared.left).toEqual({ kind: 'empty' })
    expect(cleared.right).toBe(liveB)
    expect(clearLiveViewsForSpec(state, 's3')).toBe(state)

    const replaced = replaceLiveViewsWithRecord(state, 's2', record, 'report content')
    expect(replaced.left).toBe(liveA)
    expect(replaced.right.kind).toBe('interpretation')
    if (replaced.right.kind === 'interpretation') {
      expect(replaced.right.record).toBe(record)
      expect(replaced.right.content).toBe('report content')
      expect(replaced.right.loading).toBe(false)
    }
  })
})
```

**Step 2: 运行测试确认失败**

Run: `npx vitest run tests/renderer/readerPanes.test.ts`
Expected: FAIL，报错无法解析 `@renderer/lib/readerPanes`。

**Step 3: 实现纯函数状态模型**

创建 `src/renderer/src/lib/readerPanes.ts`：

```ts
import type { InterpretationRecord } from '@shared/types'

export type PaneId = 'left' | 'right'

export type ReaderView =
  | { kind: 'empty' }
  | { kind: 'file'; specId: string; relativePath: string; content: string; loading: boolean }
  | { kind: 'interpretation'; record: InterpretationRecord; content: string; loading: boolean }
  | { kind: 'live'; specId: string }

export interface ReaderState {
  split: boolean
  left: ReaderView
  right: ReaderView
}

export function emptyView(): ReaderView {
  return { kind: 'empty' }
}

export function createReaderState(): ReaderState {
  return { split: false, left: emptyView(), right: emptyView() }
}

export function canSplitReader(state: ReaderState): boolean {
  return !state.split && state.left.kind !== 'empty'
}

export function splitReader(state: ReaderState): ReaderState {
  if (!canSplitReader(state)) return state
  return { split: true, left: state.left, right: emptyView() }
}

export function targetPane(state: ReaderState): PaneId {
  return state.split ? 'right' : 'left'
}

export function getPaneView(state: ReaderState, pane: PaneId): ReaderView {
  return pane === 'left' ? state.left : state.right
}

export function setPaneView(state: ReaderState, pane: PaneId, view: ReaderView): ReaderState {
  if (!state.split && pane === 'right') return state
  return pane === 'left' ? { ...state, left: view } : { ...state, right: view }
}

export function closePane(state: ReaderState, pane: PaneId): ReaderState {
  if (!state.split) return state
  if (pane === 'right') {
    return { split: false, left: state.left, right: emptyView() }
  }
  return { split: false, left: state.right, right: emptyView() }
}

export function findViewPane(state: ReaderState, view: ReaderView): PaneId | null {
  if (state.left === view) return 'left'
  if (state.split && state.right === view) return 'right'
  return null
}

export function replaceViewEverywhere(
  state: ReaderState,
  target: ReaderView,
  replacement: ReaderView
): ReaderState {
  let changed = false
  let left = state.left
  let right = state.right
  if (left === target) {
    left = replacement
    changed = true
  }
  if (state.split && right === target) {
    right = replacement
    changed = true
  }
  return changed ? { ...state, left, right } : state
}

function replaceMatchingView(
  state: ReaderState,
  predicate: (view: ReaderView) => boolean,
  replacement: () => ReaderView
): ReaderState {
  const nextLeft = predicate(state.left) ? replacement() : state.left
  const nextRight = state.split && predicate(state.right) ? replacement() : state.right
  if (nextLeft === state.left && nextRight === state.right) return state
  return { ...state, left: nextLeft, right: nextRight }
}

export function clearPaneViewsForRecord(state: ReaderState, recordId: string): ReaderState {
  return replaceMatchingView(
    state,
    (view) => view.kind === 'interpretation' && view.record.id === recordId,
    emptyView
  )
}

export function clearPaneViewsForSpec(state: ReaderState, specId: string): ReaderState {
  return replaceMatchingView(
    state,
    (view) =>
      (view.kind === 'file' && view.specId === specId) ||
      (view.kind === 'interpretation' && view.record.specId === specId) ||
      (view.kind === 'live' && view.specId === specId),
    emptyView
  )
}

export function clearLiveViewsForSpec(state: ReaderState, specId: string): ReaderState {
  return replaceMatchingView(
    state,
    (view) => view.kind === 'live' && view.specId === specId,
    emptyView
  )
}

export function replaceLiveViewsWithRecord(
  state: ReaderState,
  specId: string,
  record: InterpretationRecord,
  content: string
): ReaderState {
  return replaceMatchingView(
    state,
    (view) => view.kind === 'live' && view.specId === specId,
    () => ({ kind: 'interpretation', record, content, loading: false })
  )
}
```

**Step 4: 运行测试确认通过**

Run: `npx vitest run tests/renderer/readerPanes.test.ts`
Expected: PASS，全部用例通过。

**Step 5: 提交**

```bash
git add src/renderer/src/lib/readerPanes.ts tests/renderer/readerPanes.test.ts
git commit -m "feat: 增加阅读区拆分状态纯函数模型"
```

---

## Task 2: 阅读区视图模型迁移与 ReaderPane 受控单栏化

**Files:**
- Modify: `src/renderer/src/components/icons.tsx`
- Modify: `src/renderer/src/components/ReaderPane.tsx`
- Modify: `src/renderer/src/App.tsx`

**Step 1: 在 icons.tsx 中新增拆分图标**

在 `src/renderer/src/components/icons.tsx` 末尾追加：

```tsx
export function ColumnsIcon(props: IconProps): React.JSX.Element {
  return (
    <Svg {...props}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M12 4v16" />
    </Svg>
  )
}
```

**Step 2: 改造 ReaderPane 为受控单栏组件**

修改 `src/renderer/src/components/ReaderPane.tsx`：

1. 顶部改为只从 `readerPanes` 引入类型，不再在本文件定义 `ReaderView`：

```tsx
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
  onSplit: () => void
  onClose: () => void
  onExportPdf: () => void
}
```

2. 保留 `GUIDE_STEPS`、`EmptyReader`、`LoadingBlock` 不变。

3. 将 `ExportPdfButton` 的 `ml-auto` 去掉（改由工具条右侧操作组控制），class 改为：

```tsx
className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[12px] font-medium text-slate-600 transition enabled:hover:border-indigo-200 enabled:hover:bg-indigo-50 enabled:hover:text-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
```

4. 新增辅助组件与 `viewKeyOf`，完整替换原 `MetaBar` 为以下代码：

```tsx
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

function PaneEmptyPlaceholder({ pane }: { pane: PaneId }): React.JSX.Element {
  return (
    <div
      data-testid={pane === 'right' ? 'reader-right-empty' : 'reader-left-empty'}
      className="flex h-full min-h-[240px] flex-col items-center justify-center px-6 text-center"
    >
      <ColumnsIcon className="h-7 w-7 text-slate-300" />
      <p className="mt-3 text-[13px] font-medium text-slate-600">
        {pane === 'right' ? '从左侧选择文件或解读记录' : '此栏暂无文档'}
      </p>
      <p className="mt-1 max-w-[260px] text-xs leading-5 text-slate-400">
        {pane === 'right'
          ? '点击中栏文件、历史解读或「智能解读」，即可在此栏与左侧内容并排对比。'
          : '可点击右上角关闭此栏，回到单栏阅读。'}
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
```

5. 替换 `ReaderPane` 导出函数为：

```tsx
export function ReaderPane({
  pane,
  view,
  liveContent,
  liveMeta,
  exporting,
  canSplit,
  canClose,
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
      aria-label={
        pane === 'left' && !canClose
          ? '阅读区'
          : pane === 'left'
            ? '左侧阅读区'
            : '右侧阅读区'
      }
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-[#f8fafc]"
    >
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
            <PaneEmptyPlaceholder pane={pane} />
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
```

**Step 3: 迁移 App 的视图类型与单栏调用点（保持现有单栏行为）**

在 `src/renderer/src/App.tsx` 中做以下最小改动，使工程先恢复编译通过（下一任务再替换状态编排）：

1. 导入调整：

```ts
import { ReaderPane } from './components/ReaderPane'
import type { ReaderView } from './lib/readerPanes'
```

2. 为 `ReaderView` 增加新字段：

- `openFile` 加载态：`{ kind: 'file', specId, relativePath: file.relativePath, content: '', loading: true }`
- `openFile` 成功态：`{ kind: 'file', specId, relativePath: result.data.relativePath, content: result.data.content, loading: false }`
- `loadSpecContent` 开头：`specId && generationsRef.current[specId] ? { kind: 'live', specId } : { kind: 'empty' }`
- `loadSpecContent` 自动打开 live 分支：`applyReader({ kind: 'live', specId })`
- `handleSelectLive`：`applyReader({ kind: 'live', specId })`
- `handleGenerate`：`applyReader({ kind: 'live', specId })`

3. 将阅读区渲染包裹在 `<main>` 中并传入新 props（仍只渲染单栏）：

```tsx
<main
  className="flex min-h-0 min-w-0 flex-1 bg-[#f8fafc]"
  aria-label="阅读区"
>
  <ReaderPane
    pane="left"
    view={reader}
    liveContent={selectedGeneration?.content ?? ''}
    liveMeta={
      selectedGeneration
        ? {
            modelName: selectedGeneration.modelName,
            startedAt: selectedGeneration.startedAt,
            stopping: selectedGeneration.stopping
          }
        : null
    }
    exporting={exporting}
    canSplit={false}
    canClose={false}
    onSplit={() => undefined}
    onClose={() => undefined}
    onExportPdf={() => void handleExportPdf()}
  />
</main>
```

**Step 4: 验证类型、单测与构建**

Run: `npm run typecheck`
Expected: 0 error。

Run: `npm test`
Expected: 全部测试通过（含新增 `readerPanes.test.ts`）。

Run: `npm run build`
Expected: 构建成功输出到 `out/`。

**Step 5: 提交**

```bash
git add src/renderer/src/components/icons.tsx src/renderer/src/components/ReaderPane.tsx src/renderer/src/App.tsx
git commit -m "refactor: 扩展阅读区视图模型并受控化阅读区组件"
```

---

## Task 3: App 阅读区状态编排、双栏路由与生命周期处理

**Files:**
- Modify: `src/renderer/src/App.tsx`

> 本任务用 `ReaderState` 替换单一 `reader: ReaderView`，实现拆分/关闭、目标栏位路由、按视图引用丢弃过期异步结果、跨栏实时事件、删除清理与按栏导出 PDF。以下代码块按函数位置替换。

**Step 1: 引入状态模型并替换阅读区状态、导出状态与辅助函数**

1. 导入 `readerPanes` API：

```ts
import {
  canSplitReader,
  clearLiveViewsForSpec,
  clearPaneViewsForRecord,
  clearPaneViewsForSpec,
  closePane,
  createReaderState,
  findViewPane,
  getPaneView,
  replaceLiveViewsWithRecord,
  replaceViewEverywhere,
  setPaneView,
  splitReader,
  targetPane,
  type PaneId,
  type ReaderState,
  type ReaderView
} from './lib/readerPanes'
```

2. 状态声明替换（原 `reader` 状态、`exporting` / `exportingRef`、`viewSeqRef`）：

```ts
const [reader, setReader] = useState<ReaderState>(createReaderState)
const readerRef = useRef<ReaderState>(reader)
readerRef.current = reader
const [exportingPanes, setExportingPanes] = useState<Record<PaneId, boolean>>({
  left: false,
  right: false
})
const exportingPanesRef = useRef<Record<PaneId, boolean>>({ left: false, right: false })
```

删除 `const [exporting, setExporting] = useState(false)`、`const exportingRef = useRef(false)` 与 `const viewSeqRef = useRef(0)`。`loadSeqRef` 保留。

3. 替换 `applyReader` 并新增 `updateReader`：

```ts
const applyReader = useCallback((next: ReaderState): void => {
  readerRef.current = next
  setReader(next)
}, [])

const updateReader = useCallback(
  (updater: (state: ReaderState) => ReaderState): void => {
    const next = updater(readerRef.current)
    if (next !== readerRef.current) applyReader(next)
  },
  [applyReader]
)
```

4. 替换 `handleExportPdf`：

```ts
const handleExportPdf = useCallback(
  async (pane: PaneId): Promise<void> => {
    if (exportingPanesRef.current[pane]) return
    const view = getPaneView(readerRef.current, pane)
    if (view.kind !== 'file' && view.kind !== 'interpretation') return
    if (view.loading) return

    let target: PdfExportTarget
    if (view.kind === 'file') {
      target = { kind: 'specFile', specId: view.specId, relativePath: view.relativePath }
    } else {
      target = { kind: 'interpretation', interpretationId: view.record.id }
    }

    const setBusy = (busy: boolean): void => {
      exportingPanesRef.current = { ...exportingPanesRef.current, [pane]: busy }
      setExportingPanes(exportingPanesRef.current)
    }
    setBusy(true)
    try {
      const result = await window.api.pdf.export(target)
      if (!result.ok) {
        showToast('error', result.error.message)
        return
      }
      if (result.data.canceled) return
      showToast('success', `PDF 已导出到 ${result.data.filePath}`)
    } catch {
      showToast('error', '导出 PDF 失败，请稍后重试')
    } finally {
      setBusy(false)
    }
  },
  [showToast]
)
```

**Step 2: 替换实时事件处理函数**

1. `handleStreamDone` 完整替换：

```ts
function handleStreamDone(event: InterpretationDoneEvent): void {
  const specId = event.record.specId
  const current = generationsRef.current[specId]
  if (!current) return
  if (current.requestId !== event.requestId) {
    if (current.requestId === null) {
      const early = earlyEventsRef.current.get(event.requestId) ?? { content: '' }
      early.done = event
      earlyEventsRef.current.set(event.requestId, early)
    }
    return
  }

  pendingChunksRef.current.delete(event.requestId)
  if (pendingChunksRef.current.size === 0) clearFlushTimer()
  const nextGenerations = { ...generationsRef.current }
  delete nextGenerations[specId]
  applyGenerations(nextGenerations)

  const stateBefore = readerRef.current
  const activePane = targetPane(stateBefore)
  const activeView = getPaneView(stateBefore, activePane)
  const activeWasLiveForSpec = activeView.kind === 'live' && activeView.specId === specId
  const isSelected = specId === selectedSpecIdRef.current

  if (isSelected) {
    setRecords((prev) => [event.record, ...prev.filter((item) => item.id !== event.record.id)])
  }
  updateReader((state) => replaceLiveViewsWithRecord(state, specId, event.record, event.content))
  if (isSelected) {
    if (activeWasLiveForSpec) {
      setSelectedFilePath(null)
      setSelectedRecordId(event.record.id)
    }
    showToast('success', '智能解读已生成，解读记录已保存到本地')
    return
  }
  markSpecUnread(specId)
}
```

2. `handleStreamError` 完整替换：

```ts
function handleStreamError(event: InterpretationErrorEvent): void {
  const specId = event.specId
  const current = generationsRef.current[specId]
  if (!current) return
  if (current.requestId !== event.requestId) {
    if (current.requestId === null) {
      const early = earlyEventsRef.current.get(event.requestId) ?? { content: '' }
      early.error = event
      earlyEventsRef.current.set(event.requestId, early)
    }
    return
  }

  pendingChunksRef.current.delete(event.requestId)
  if (pendingChunksRef.current.size === 0) clearFlushTimer()
  const nextGenerations = { ...generationsRef.current }
  delete nextGenerations[specId]
  applyGenerations(nextGenerations)

  const stateBefore = readerRef.current
  const activePane = targetPane(stateBefore)
  const activeView = getPaneView(stateBefore, activePane)
  const activeWasLiveForSpec = activeView.kind === 'live' && activeView.specId === specId
  updateReader((state) => clearLiveViewsForSpec(state, specId))

  if (specId === selectedSpecIdRef.current) {
    if (activeWasLiveForSpec) {
      setSelectedFilePath(null)
      setSelectedRecordId(null)
    }
    if (event.cancelled) {
      showToast('info', '已停止生成，本次内容未保存')
    } else {
      showToast('error', event.message)
    }
    return
  }
  if (!event.cancelled) {
    const title = specsRef.current.find((spec) => spec.id === specId)?.title ?? 'Spec'
    showToast('error', `「${title}」智能解读生成失败：${event.message}`)
  }
}
```

**Step 3: 替换打开函数与自动打开逻辑**

1. `openFile` 完整替换（使用视图引用丢弃过期结果，自动写入当前目标栏位）：

```ts
const openFile = useCallback(
  async (specId: string, file: SpecFile): Promise<void> => {
    const pendingView: ReaderView = {
      kind: 'file',
      specId,
      relativePath: file.relativePath,
      content: '',
      loading: true
    }
    updateReader((state) => setPaneView(state, targetPane(state), pendingView))
    setSelectedFilePath(file.relativePath)
    setSelectedRecordId(null)
    const result = await window.api.specs.readFile(specId, file.relativePath)
    if (!findViewPane(readerRef.current, pendingView)) return
    if (!result.ok) {
      showToast('error', result.error.message)
      updateReader((state) => replaceViewEverywhere(state, pendingView, { kind: 'empty' }))
      setSelectedFilePath((prev) => (prev === file.relativePath ? null : prev))
      return
    }
    updateReader((state) =>
      replaceViewEverywhere(state, pendingView, {
        kind: 'file',
        specId,
        relativePath: result.data.relativePath,
        content: result.data.content,
        loading: false
      })
    )
  },
  [showToast, updateReader]
)
```

2. `openRecord` 完整替换：

```ts
const openRecord = useCallback(
  async (
    specId: string,
    record: InterpretationRecord,
    fallbackFile?: SpecFile | null
  ): Promise<void> => {
    const pendingView: ReaderView = {
      kind: 'interpretation',
      record,
      content: '',
      loading: true
    }
    updateReader((state) => setPaneView(state, targetPane(state), pendingView))
    setSelectedFilePath(null)
    setSelectedRecordId(record.id)
    const result = await window.api.interpretations.get(record.id)
    if (!findViewPane(readerRef.current, pendingView)) return
    if (!result.ok) {
      showToast('error', result.error.message)
      updateReader((state) => replaceViewEverywhere(state, pendingView, { kind: 'empty' }))
      setSelectedRecordId((prev) => (prev === record.id ? null : prev))
      if (fallbackFile) {
        await openFile(specId, fallbackFile)
        return
      }
      const listResult = await window.api.interpretations.list(specId)
      if (listResult.ok && selectedSpecIdRef.current === specId) setRecords(listResult.data)
      return
    }
    updateReader((state) =>
      replaceViewEverywhere(state, pendingView, {
        kind: 'interpretation',
        record: result.data,
        content: result.data.content,
        loading: false
      })
    )
  },
  [openFile, showToast, updateReader]
)
```

3. `loadSpecContent` 完整替换：

```ts
const loadSpecContent = useCallback(
  async (specId: string | null): Promise<void> => {
    const seq = ++loadSeqRef.current
    const startState = readerRef.current
    const startSplit = startState.split
    const startPane = targetPane(startState)
    const placeholder: ReaderView =
      specId && generationsRef.current[specId] ? { kind: 'live', specId } : { kind: 'empty' }
    updateReader((state) => setPaneView(state, targetPane(state), placeholder))
    setSelectedFilePath(null)
    setSelectedRecordId(null)

    if (!specId) {
      setFiles([])
      setFilesError(null)
      setFilesLoading(false)
      setRecords([])
      setRecordsLoading(false)
      return
    }

    setFilesLoading(true)
    setFilesError(null)
    setRecordsLoading(true)
    const [filesResult, recordsResult] = await Promise.all([
      window.api.specs.scanFiles(specId),
      window.api.interpretations.list(specId)
    ])
    if (seq !== loadSeqRef.current || selectedSpecIdRef.current !== specId) return

    let nextFiles: SpecFile[] = []
    if (filesResult.ok) {
      nextFiles = filesResult.data
      setFiles(nextFiles)
    } else {
      setFiles([])
      setFilesError(filesResult.error.message)
    }
    setFilesLoading(false)

    let nextRecords: InterpretationRecord[] = []
    if (recordsResult.ok) {
      nextRecords = recordsResult.data
      setRecords(nextRecords)
    } else {
      setRecords([])
      showToast('error', recordsResult.error.message)
    }
    setRecordsLoading(false)

    const stateNow = readerRef.current
    if (
      seq !== loadSeqRef.current ||
      selectedSpecIdRef.current !== specId ||
      stateNow.split !== startSplit ||
      getPaneView(stateNow, startPane) !== placeholder
    ) {
      return
    }

    const target = resolveAutoOpenTarget({
      generating: Boolean(generationsRef.current[specId]),
      records: nextRecords,
      files: nextFiles
    })
    if (target === 'live') {
      const liveView: ReaderView = { kind: 'live', specId }
      updateReader((state) => replaceViewEverywhere(state, placeholder, liveView))
    } else if (target === 'latest-record') {
      void openRecord(specId, nextRecords[0], nextFiles[0] ?? null)
    } else if (target === 'first-file') {
      void openFile(specId, nextFiles[0])
    }
  },
  [openFile, openRecord, showToast, updateReader]
)
```

**Step 4: 更新解读记录、实时条目、生成与删除逻辑**

1. `handleSelectLive` 完整替换：

```ts
function handleSelectLive(): void {
  const specId = selectedSpecIdRef.current
  if (!specId || !generationsRef.current[specId]) return
  const liveView: ReaderView = { kind: 'live', specId }
  setSelectedFilePath(null)
  setSelectedRecordId(null)
  updateReader((state) => setPaneView(state, targetPane(state), liveView))
}
```

2. `handleGenerate` 中只替换两处：

- 开头进入实时视图处，将 `viewSeqRef.current += 1`、`setSelectedFilePath(null)`、`setSelectedRecordId(null)`、`applyReader({ kind: 'live' })` 替换为：

```ts
const liveView: ReaderView = { kind: 'live', specId }
setSelectedFilePath(null)
setSelectedRecordId(null)
updateReader((state) => setPaneView(state, targetPane(state), liveView))
```

- `if (!result.ok)` 分支内部的旧清理逻辑：

```ts
if (currentEntry && currentEntry.awaitingStart) {
  const next = { ...generationsRef.current }
  delete next[specId]
  applyGenerations(next)
  updateReader((state) => replaceViewEverywhere(state, liveView, { kind: 'empty' }))
}
```

3. `handleConfirmDeleteRecord` 完整替换：

```ts
async function handleConfirmDeleteRecord(): Promise<void> {
  const target = recordDeleteTarget
  if (!target) return
  setDeleteBusy(true)
  const result = await window.api.interpretations.delete(target.id)
  setDeleteBusy(false)
  setRecordDeleteTarget(null)
  if (!result.ok) {
    showToast('error', result.error.message)
    return
  }
  setRecords((prev) => prev.filter((item) => item.id !== target.id))
  const stateBefore = readerRef.current
  const activeView = getPaneView(stateBefore, targetPane(stateBefore))
  const activeWasDeletedRecord =
    activeView.kind === 'interpretation' && activeView.record.id === target.id
  updateReader((state) => clearPaneViewsForRecord(state, target.id))
  if (activeWasDeletedRecord || selectedRecordIdRef.current === target.id) {
    setSelectedRecordId(null)
  }
  showToast('success', '已删除解读记录及本地解读文件')
}
```

4. `handleConfirmDeleteSpec` 中，在 `if (!result.ok) { ... return }` 之后、`clearSpecUnread(target.id)` 之前增加：

```ts
updateReader((state) => clearPaneViewsForSpec(state, target.id))
```

5. 新增拆分/关闭处理函数（放在「布局拖拽」分区之前）：

```ts
function handleSplit(): void {
  if (!canSplitReader(readerRef.current)) return
  updateReader((state) => splitReader(state))
  setSelectedFilePath(null)
  setSelectedRecordId(null)
}

function handleClosePane(pane: PaneId): void {
  if (!readerRef.current.split) return
  updateReader((state) => closePane(state, pane))
  const nextExporting: Record<PaneId, boolean> =
    pane === 'left'
      ? { left: exportingPanesRef.current.right, right: false }
      : { left: exportingPanesRef.current.left, right: false }
  exportingPanesRef.current = nextExporting
  setExportingPanes(nextExporting)
  if (pane === 'right') {
    setSelectedFilePath(null)
    setSelectedRecordId(null)
  }
}
```

**Step 5: 更新渲染层为单栏/双栏并绑定栏位状态**

1. 渲染前计算区替换 `const liveSelected = reader.kind === 'live'` 及相关变量：

```ts
const activeView = reader.split ? reader.right : reader.left
const selectedSpec = specs.find((spec) => spec.id === selectedSpecId) ?? null
const selectedModel =
  modelState.models.find((item) => item.id === modelState.selectedModelId) ?? null
const selectedGeneration = selectedSpecId ? generations[selectedSpecId] ?? null : null
const leftLive = reader.left.kind === 'live' ? generations[reader.left.specId] ?? null : null
const rightLive =
  reader.split && reader.right.kind === 'live' ? generations[reader.right.specId] ?? null : null
const generateDisabledReason = selectedGeneration
  ? null
  : !selectedSpecId
    ? '请先在左侧选择或添加一个 Spec'
    : !selectedModel
      ? '请先点击右上角「模型配置」添加并选择一个大模型'
      : null
const canGenerate = Boolean(selectedSpecId && selectedModel && selectedGeneration === null)
const liveSelected = activeView.kind === 'live' && activeView.specId === selectedSpecId
```

2. 将原 `<ReaderPane ... />` 替换为：

```tsx
<main
  className="flex min-h-0 min-w-0 flex-1 bg-[#f8fafc]"
  aria-label="阅读区"
>
  <ReaderPane
    pane="left"
    view={reader.left}
    liveContent={leftLive?.content ?? ''}
    liveMeta={
      leftLive
        ? {
            modelName: leftLive.modelName,
            startedAt: leftLive.startedAt,
            stopping: leftLive.stopping
          }
        : null
    }
    exporting={exportingPanes.left}
    canSplit={canSplitReader(reader)}
    canClose={reader.split}
    onSplit={handleSplit}
    onClose={() => handleClosePane('left')}
    onExportPdf={() => void handleExportPdf('left')}
  />
  {reader.split ? (
    <>
      <div className="w-px shrink-0 bg-slate-200" aria-hidden="true" />
      <ReaderPane
        pane="right"
        view={reader.right}
        liveContent={rightLive?.content ?? ''}
        liveMeta={
          rightLive
            ? {
                modelName: rightLive.modelName,
                startedAt: rightLive.startedAt,
                stopping: rightLive.stopping
              }
            : null
        }
        exporting={exportingPanes.right}
        canSplit={false}
        canClose
        onSplit={handleSplit}
        onClose={() => handleClosePane('right')}
        onExportPdf={() => void handleExportPdf('right')}
      />
    </>
  ) : null}
</main>
```

**Step 6: 清理残留引用并验证**

Run: `grep -n "viewSeqRef\|readerRef\.current\.kind\|readerRef\.current\.record\|applyReader({ kind\|exportingRef" src/renderer/src/App.tsx`
Expected: 无输出（所有旧单栏引用已移除）。

Run: `npm run typecheck`
Expected: 0 error。

Run: `npm test`
Expected: 全部测试通过。

Run: `npm run build`
Expected: 构建成功。

Run: `npm run test:e2e`
Expected: 现有冒烟测试全部通过（拆分 E2E 在下一任务补充）。

**Step 7: 提交**

```bash
git add src/renderer/src/App.tsx
git commit -m "feat: 实现阅读区左右拆分对比与独立路由"
```

---

## Task 4: 补充阅读区拆分对比 E2E 验收

**Files:**
- Modify: `tests/e2e/smoke.mjs`

**Step 1: 在步骤 9.1 补充空状态无拆分按钮断言**

在 `tests/e2e/smoke.mjs` 的步骤 9.1 中，于 `assert.equal(await page.$('[data-testid="reader-content"]'), null)` 之后增加：

```js
assert.equal(
  await page.$('[data-testid="reader-split-button"]'),
  null,
  '欢迎空状态不应显示拆分按钮'
)
```

**Step 2: 在步骤 9.4 之后、步骤 10 之前新增 9.5 拆分对比场景**

在 `tests/e2e/smoke.mjs` 的 `console.log('10. 校验原始 Spec 目录未被修改、控制台无报错')` 之前插入：

```js
  console.log('9.5 阅读区拆分对比：打开路由、独立滚动、关闭与删除清理')
  const leftPaneSelector = '[data-testid="reader-pane-left"]'
  const rightPaneSelector = '[data-testid="reader-pane-right"]'
  assert.equal(await page.$('[data-testid="reader-close-left"]'), null, '单栏不应显示关闭按钮')
  assert.ok(await page.$('[data-testid="reader-split-button"]'), '单栏展示文档时应显示拆分按钮')
  const leftCreatedAtBeforeSplit = (
    await page.textContent(`${leftPaneSelector} [data-testid="reader-created-at"]`)
  )?.trim()
  assert.match(leftCreatedAtBeforeSplit ?? '', /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)

  await page.click('[data-testid="reader-split-button"]')
  await page.waitForSelector(rightPaneSelector)
  await page.waitForSelector('[data-testid="reader-right-empty"]')
  assert.equal(await page.$('[data-testid="reader-split-button"]'), null, '拆分后应隐藏拆分按钮')
  assert.ok(await page.$('[data-testid="reader-close-left"]'))
  assert.ok(await page.$('[data-testid="reader-close-right"]'))
  assert.equal(
    (await page.textContent(`${leftPaneSelector} [data-testid="reader-created-at"]`))?.trim(),
    leftCreatedAtBeforeSplit,
    '拆分后已打开的文档应保留在左栏'
  )
  const [paneLeftBox, paneRightBox] = await Promise.all([
    page.locator(leftPaneSelector).boundingBox(),
    page.locator(rightPaneSelector).boundingBox()
  ])
  assert.ok(paneLeftBox && paneRightBox)
  assert.ok(
    Math.abs(paneLeftBox.width - paneRightBox.width) <= 1.5,
    `拆分后左右栏应各占一半：${paneLeftBox.width} vs ${paneRightBox.width}`
  )

  await page.click('[data-testid="file-item"][data-relative-path="specs/notify/spec.md"]')
  await page.waitForFunction(
    () =>
      document
        .querySelector(
          '[data-testid="reader-pane-right"] [data-testid="reader-file-path"]'
        )
        ?.textContent?.trim() === 'specs/notify/spec.md'
  )
  await page.waitForSelector(`${rightPaneSelector} [data-testid="reader-content"]`)
  assert.equal(
    (await page.textContent(`${leftPaneSelector} [data-testid="reader-created-at"]`))?.trim(),
    leftCreatedAtBeforeSplit,
    '右栏打开新文件不应影响左栏'
  )
  assert.equal(
    await page.$eval(
      '[data-testid="file-item"][data-relative-path="specs/notify/spec.md"]',
      (element) => element.className.includes('bg-indigo-50')
    ),
    true,
    '中栏文件高亮应跟随右栏'
  )

  await selectSpecByTitle('访问控制改造')
  await page.waitForFunction(
    () => {
      const pane = document.querySelector('[data-testid="reader-pane-right"]')
      return Boolean(
        pane &&
          pane.querySelector('[data-testid="reader-model-name"]') &&
          pane.querySelector('[data-testid="reader-content"]')
      )
    },
    undefined,
    { timeout: 15_000 }
  )
  assert.equal(
    (await page.textContent(`${leftPaneSelector} [data-testid="reader-created-at"]`))?.trim(),
    leftCreatedAtBeforeSplit,
    '切换 Spec 自动打开应只更新右栏'
  )
  assert.equal(
    await page.$$eval(
      '[data-testid="history-item"]',
      (items) => items.filter((item) => item.className.includes('bg-indigo-50')).length
    ),
    1,
    '中栏历史记录高亮应跟随右栏'
  )

  const leftScrollSelector = `${leftPaneSelector} [data-testid="reader-scroll"]`
  const rightScrollSelector = `${rightPaneSelector} [data-testid="reader-scroll"]`
  assert.equal(
    await page.$eval(rightScrollSelector, (element) => element.scrollHeight > element.clientHeight + 200),
    true,
    '右栏解读内容应超出视口以便验证滚动'
  )
  await page.$eval(leftScrollSelector, (element) => {
    element.scrollTop = 120
  })
  const leftScrollTop = await page.$eval(leftScrollSelector, (element) => element.scrollTop)
  assert.ok(leftScrollTop > 0, '左栏应可独立滚动')
  await page.$eval(rightScrollSelector, (element) => {
    element.scrollTop = 180
  })
  const rightScrollTop = await page.$eval(rightScrollSelector, (element) => element.scrollTop)
  assert.ok(rightScrollTop > 0, '右栏应可独立滚动')
  assert.equal(
    await page.$eval(leftScrollSelector, (element) => element.scrollTop),
    leftScrollTop,
    '右栏滚动不应影响左栏'
  )

  await page.click('[data-testid="file-item"][data-relative-path="specs/access-control/spec.md"]')
  await page.waitForFunction(
    () =>
      document
        .querySelector(
          '[data-testid="reader-pane-right"] [data-testid="reader-file-path"]'
        )
        ?.textContent?.trim() === 'specs/access-control/spec.md'
  )
  await page.waitForFunction(
    () =>
      (document.querySelector(
        '[data-testid="reader-pane-right"] [data-testid="reader-scroll"]'
      )?.scrollTop ?? -1) === 0
  )
  assert.equal(
    await page.$eval(leftScrollSelector, (element) => element.scrollTop),
    leftScrollTop,
    '右栏切换文档后应回到顶部且不改变左栏滚动位置'
  )

  await page.click('[data-testid="reader-close-right"]')
  await page.waitForFunction(() => !document.querySelector('[data-testid="reader-pane-right"]'))
  assert.equal(await page.$('[data-testid="reader-close-left"]'), null)
  assert.ok(await page.$('[data-testid="reader-split-button"]'))
  const leftPaneFullBox = await page.locator(leftPaneSelector).boundingBox()
  assert.ok(leftPaneFullBox && leftPaneFullBox.width > paneLeftBox.width + 100, '关闭右栏后左栏应占满')
  assert.equal(
    (await page.textContent(`${leftPaneSelector} [data-testid="reader-created-at"]`))?.trim(),
    leftCreatedAtBeforeSplit
  )

  await page.click('[data-testid="reader-split-button"]')
  await page.waitForSelector('[data-testid="reader-right-empty"]')
  assert.equal(
    (await page.textContent(`${leftPaneSelector} [data-testid="reader-created-at"]`))?.trim(),
    leftCreatedAtBeforeSplit,
    '再次拆分应保留当前文档在左栏'
  )
  await page.click('[data-testid="file-item"][data-relative-path="design.md"]')
  await page.waitForFunction(
    () =>
      document
        .querySelector(
          '[data-testid="reader-pane-right"] [data-testid="reader-file-path"]'
        )
        ?.textContent?.trim() === 'design.md'
  )
  await page.click('[data-testid="reader-close-left"]')
  await page.waitForFunction(() => !document.querySelector('[data-testid="reader-pane-right"]'))
  await page.waitForFunction(
    () =>
      document
        .querySelector(
          '[data-testid="reader-pane-left"] [data-testid="reader-file-path"]'
        )
        ?.textContent?.trim() === 'design.md'
  )
  assert.equal(await page.$('[data-testid="reader-close-left"]'), null)
  assert.ok(await page.$('[data-testid="reader-split-button"]'), '关闭左栏后右栏应成为唯一栏并显示拆分按钮')

  await page.click('[data-testid="reader-split-button"]')
  await page.waitForSelector('[data-testid="reader-right-empty"]')
  delayMs = 10
  await clearToasts()
  const historyCountBeforeSplitGenerate = await page.$$eval(
    '[data-testid="history-item"]',
    (items) => items.length
  )
  await page.click('[data-testid="generate-button"]')
  await page.waitForSelector(`${rightPaneSelector} [data-testid="live-content"]`, { timeout: 5000 })
  assert.equal(
    (await page.textContent(`${leftPaneSelector} [data-testid="reader-file-path"]`))?.trim(),
    'design.md',
    '右栏实时生成不应影响左栏'
  )
  await page.waitForFunction(
    (expected) => document.querySelectorAll('[data-testid="history-item"]').length === expected,
    historyCountBeforeSplitGenerate + 1,
    { timeout: 20_000 }
  )
  await page.waitForFunction(() => !document.querySelector('[data-testid="stop-button"]'))
  await page.waitForFunction(
    () => {
      const pane = document.querySelector('[data-testid="reader-pane-right"]')
      return Boolean(
        pane &&
          pane.querySelector('[data-testid="reader-content"]') &&
          !pane.querySelector('[data-testid="live-content"]')
      )
    },
    undefined,
    { timeout: 15_000 }
  )
  assert.equal(
    (await page.textContent(`${leftPaneSelector} [data-testid="reader-file-path"]`))?.trim(),
    'design.md'
  )

  const newestRecordId = await page.getAttribute('[data-testid="history-item"]', 'data-record-id')
  assert.ok(newestRecordId)
  const newestHistoryItem = page.locator(
    `[data-testid="history-item"][data-record-id="${newestRecordId}"]`
  )
  await newestHistoryItem.hover()
  await newestHistoryItem.locator('[data-testid="delete-record-button"]').click()
  await page.waitForFunction(() =>
    document.querySelector('[role="dialog"]')?.textContent?.includes('删除解读记录')
  )
  await page.locator('[role="dialog"]').getByRole('button', { name: '删除', exact: true }).click()
  await page.waitForFunction(
    (expected) => document.querySelectorAll('[data-testid="history-item"]').length === expected,
    historyCountBeforeSplitGenerate
  )
  await page.waitForSelector('[data-testid="reader-right-empty"]')
  assert.equal(
    (await page.textContent(`${leftPaneSelector} [data-testid="reader-file-path"]`))?.trim(),
    'design.md',
    '删除右栏正在查看的记录只应清空右栏'
  )
  assert.ok(await page.$('[data-testid="reader-close-left"]'), '清理单侧后仍应保留拆分结构')

  const specAItem = page.locator('[data-testid="spec-item"]', { hasText: '访问控制改造' })
  await specAItem.hover()
  await specAItem.locator('[data-testid="delete-spec"]').click()
  await page.waitForFunction(() =>
    document.querySelector('[role="dialog"]')?.textContent?.includes('删除 Spec')
  )
  await page.locator('[role="dialog"]').getByRole('button', { name: '删除', exact: true }).click()
  await page.waitForSelector('[data-testid="reader-left-empty"]')
  assert.ok(await page.$('[data-testid="reader-close-left"]'), '删除左栏文档所属 Spec 后仍应保留拆分结构')
```

**Step 3: 构建并运行 E2E**

Run: `npm run build`
Expected: 构建成功。

Run: `npm run test:e2e`
Expected: 冒烟测试全部通过，包括 9.5 拆分对比场景；`docs/screenshots/` 截图正常刷新；退出码 0。

**Step 4: 提交**

```bash
git add tests/e2e/smoke.mjs
git commit -m "test: 补充阅读区拆分对比端到端验证"
```

---

## Task 5: 更新 README 并完成全量验证

**Files:**
- Modify: `README.md`

**Step 1: 更新 README 文档**

对 `README.md` 做以下更新：

1. 「功能特性」在「三栏可拖拽布局」后新增：

```md
- **阅读区左右拆分对比**：阅读区可左右拆分为两栏对比查看（最多两栏），当前文档保留在左栏，新打开的原文、解读记录或实时生成始终更新右栏；两栏独立滚动，可分别关闭任意一栏回到单栏，PDF 导出按栏位目标生效，拆分状态不跨重启保留。
```

2. 「使用指南」在「生成与停止解读」与「阅读区渲染」之间新增 `### 阅读区拆分对比`：

```md
### 阅读区拆分对比

- 单栏已打开原文、历史解读或实时生成视图时，阅读区工具条右侧显示「拆分」按钮；欢迎空状态不显示。点击后当前文档保留在左栏，右栏显示空态占位，左右各占阅读区宽度 50%。
- 拆分后所有新打开动作只更新右栏：点击文件、点击历史解读、点击实时条目、切换 Spec 触发的自动打开、开始「智能解读」；左栏保持不动，除非其正在查看的解读记录或所属 Spec 被删除。中栏选中高亮跟随右栏。
- 两栏上下滚动互不影响；切换某栏展示的文档时仅该栏回到顶部。
- 拆分后左右工具条均显示「关闭」：关闭右栏后左栏占满，关闭左栏后右栏占满，均回到单栏并隐藏关闭按钮；单栏不显示关闭按钮，再次拆分时当前文档移到左栏、右栏重新为空态。
- 每个非空栏的「导出 PDF」以该栏当前文档为导出目标；实时生成失败或被停止时，对应实时栏回到空态占位。
```

3. 「测试与校验」E2E 覆盖列表在 9.4 后增加：

```md
   - 9.5 阅读区拆分对比：拆分后左栏保留原文档、右栏空态与等宽布局；新打开文件/切换 Spec 只更新右栏且中栏高亮跟随；左右栏独立滚动与右栏切换回顶；关闭左/右栏回到单栏并可再次拆分；拆分下实时生成与完成后切换；删除右栏记录、删除左栏文件所属 Spec 的局部清理
```

4. 「项目结构」在 `lib/autoOpen.ts` 行下增加：

```
│           ├── lib/readerPanes.ts       # 阅读区拆分状态、路由与按记录/Spec 清理纯函数
```

5. 将「测试与校验」中的测试文件/用例数量更新为本次实际运行 `npm test` 输出的数量；E2E 说明补充拆分对比场景。

**Step 2: 运行完整校验命令**

Run: `npm run typecheck`
Expected: 0 error。

Run: `npm test`
Expected: 全部测试通过（含新增 `readerPanes.test.ts`），记录输出中的测试文件与用例数量并更新 README。

Run: `npm run build`
Expected: 构建成功。

Run: `npm run test:e2e`
Expected: E2E 全部通过，退出码 0，原始 Spec 目录快照未变化，控制台无错误。

> 本次不涉及打包配置，无需运行 `npm run dist:mac*`。

**Step 3: 提交**

```bash
git add README.md
git commit -m "docs: 更新阅读区拆分对比说明"
```
