# 阅读区分栏按 Spec 独立工作区与选中栏位 实施计划

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 左右拆分时支持点击选中阅读区并将新打开内容路由到选中栏；每个 Spec 在本次运行内独立记忆自己的拆分结构、左右文档与选中栏，切回时恢复。

**Architecture:** `readerPanes.ts` 的单个工作区状态增加 `activePane` 与 `selectPane`；新增 `readerWorkspaces.ts` 管理按 `specId` 的不可变工作区映射，`exportingPanes.ts` 以 token 隔离每个 Spec/栏位的导出忙碌态；`App.tsx` 以 `workspacesRef` 为唯一事实来源，按捕获的 `specId + 原栏位 + pending 视图对象` 更新异步结果，中栏高亮由选中栏当前视图派生；`ReaderPane` 增加选中 props、内描边与空栏文案。

**Tech Stack:** TypeScript 7（strict、无分号、单引号）、Electron 45、React 19、Tailwind CSS 4、Vitest 5、Playwright Electron E2E。

**设计文档:** `docs/plans/2026-12-18-reader-pane-workspaces-design.md`

---

## 约定与注意事项

- 别名：`@shared`、`@renderer`；`src/renderer/src` 内非相对模块必须写 `./lib/...`。
- `src/renderer/src/**` 下 `noUnusedLocals`、`noUnusedParameters` 开启，重构后清理旧 imports/变量。
- 仅改渲染进程、测试与文档，不改主进程、IPC、存储与打包配置。
- Tailwind CSS 4 使用任意阴影实现不占布局的 2px 内描边：`shadow-[inset_0_0_0_2px_var(--color-indigo-500)]`。
- 每个 Task 完成后运行对应校验并提交；提交信息中文、语义化前缀。

---

## Task 1: `readerPanes` 增加选中栏位模型

**Files:**
- Modify: `src/renderer/src/lib/readerPanes.ts`
- Test: `tests/renderer/readerPanes.test.ts`

**Step 1: 先更新测试（预期失败）**

修改 `tests/renderer/readerPanes.test.ts` 的 import，加入 `selectPane`；把两个构造 helper 改为显式带 `activePane`：

```ts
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
  selectPane,
  setPaneView,
  splitReader,
  targetPane,
  type ReaderState,
  type ReaderView
} from '@renderer/lib/readerPanes'

function singleWith(view: ReaderView): ReaderState {
  return { split: false, activePane: 'left', left: view, right: emptyView() }
}

function splitWith(
  left: ReaderView,
  right: ReaderView,
  activePane: 'left' | 'right' = 'right'
): ReaderState {
  return { split: true, activePane, left, right }
}
```

更新既有断言：

- `'拆分保留左栏并清空右栏'` 增加 `expect(next.activePane).toBe('right')`。
- `'关闭右栏或左栏后剩余视图占满并回到单栏'` 改为：
  ```ts
  const closedRight = closePane(state, 'right')
  expect(closedRight).toEqual({
    split: false,
    activePane: 'left',
    left: viewA,
    right: { kind: 'empty' }
  })

  const closedLeft = closePane(state, 'left')
  expect(closedLeft.split).toBe(false)
  expect(closedLeft.activePane).toBe('left')
  expect(closedLeft.left).toBe(viewB)
  expect(closedLeft.right).toEqual({ kind: 'empty' })
  ```

在 `describe` 内新增测试：

```ts
  it('拆分时自动选中右栏，关闭任意栏后重置为左栏', () => {
    const state = singleWith(fileView())
    expect(state.activePane).toBe('left')
    const split = splitReader(state)
    expect(split.activePane).toBe('right')
    expect(targetPane(split)).toBe('right')
    expect(closePane(split, 'right').activePane).toBe('left')
    expect(closePane(split, 'left').activePane).toBe('left')
  })

  it('selectPane 仅在拆分时切换选中栏且不改变视图', () => {
    const left = fileView('s1', 'a.md')
    const right = recordView('r1', 's1')
    const split = splitWith(left, right)
    const leftSelected = selectPane(split, 'left')
    expect(leftSelected.activePane).toBe('left')
    expect(leftSelected.left).toBe(left)
    expect(leftSelected.right).toBe(right)
    expect(leftSelected.split).toBe(true)
    expect(targetPane(leftSelected)).toBe('left')
    expect(selectPane(leftSelected, 'left')).toBe(leftSelected)
    expect(selectPane(leftSelected, 'right').activePane).toBe('right')

    const single = singleWith(left)
    expect(selectPane(single, 'right')).toBe(single)
    expect(selectPane(single, 'left')).toBe(single)
  })

  it('清理记录、Spec、实时视图后保留当前选中栏', () => {
    const recordState = splitWith(recordView('r1', 's1'), fileView('s1', 'a.md'), 'left')
    expect(clearPaneViewsForRecord(recordState, 'r1').activePane).toBe('left')

    const specState = splitWith(fileView('s1', 'a.md'), fileView('s1', 'b.md'), 'right')
    expect(clearPaneViewsForSpec(specState, 's1').activePane).toBe('right')

    const liveState = splitWith(liveView('s1'), fileView('s1', 'a.md'), 'left')
    expect(clearLiveViewsForSpec(liveState, 's1').activePane).toBe('left')
  })
```

**Step 2: 运行测试确认失败**

Run: `npx vitest run tests/renderer/readerPanes.test.ts`

Expected: FAIL —— `selectPane` 未导出，或 `activePane`/`targetPane` 行为不符。

**Step 3: 最小实现**

修改 `src/renderer/src/lib/readerPanes.ts`：

```ts
export interface ReaderState {
  split: boolean
  activePane: PaneId
  left: ReaderView
  right: ReaderView
}

export function createReaderState(): ReaderState {
  return { split: false, activePane: 'left', left: emptyView(), right: emptyView() }
}

export function splitReader(state: ReaderState): ReaderState {
  if (!canSplitReader(state)) return state
  return { split: true, activePane: 'right', left: state.left, right: emptyView() }
}

export function selectPane(state: ReaderState, pane: PaneId): ReaderState {
  if (!state.split || state.activePane === pane) return state
  return { ...state, activePane: pane }
}

export function targetPane(state: ReaderState): PaneId {
  return state.split ? state.activePane : 'left'
}

export function closePane(state: ReaderState, pane: PaneId): ReaderState {
  if (!state.split) return state
  if (pane === 'right') {
    return { split: false, activePane: 'left', left: state.left, right: emptyView() }
  }
  return { split: false, activePane: 'left', left: state.right, right: emptyView() }
}
```

其余 `getPaneView` / `setPaneView` / `replaceMatchingView` / 清理函数保持不变（`...state` 会保留 `activePane`）。

**Step 4: 运行测试与类型检查**

Run:

```bash
npx vitest run tests/renderer/readerPanes.test.ts
npm run typecheck
```

Expected: 测试文件全部 PASS；`typecheck` PASS（若测试 helper 未补 `activePane` 会先行失败，按上面修改）。

**Step 5: 提交**

```bash
git add src/renderer/src/lib/readerPanes.ts tests/renderer/readerPanes.test.ts
git commit -m "feat: 阅读区状态支持选中栏位"
```

---

## Task 2: 新增按 Spec 的工作区纯函数模块

**Files:**
- Create: `src/renderer/src/lib/readerWorkspaces.ts`
- Test: `tests/renderer/readerWorkspaces.test.ts`

**Step 1: 先写失败测试**

创建 `tests/renderer/readerWorkspaces.test.ts`：

```ts
import { describe, expect, it } from 'vitest'
import type { InterpretationRecord } from '@shared/types'
import type { ReaderState, ReaderView } from '@renderer/lib/readerPanes'
import {
  clearRecordViewsInWorkspaces,
  getWorkspace,
  hasWorkspace,
  putWorkspace,
  removeWorkspace,
  updateAllWorkspaces,
  type WorkspaceMap
} from '@renderer/lib/readerWorkspaces'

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

function fileView(specId: string, relativePath: string): ReaderView {
  return { kind: 'file', specId, relativePath, content: '# Design', loading: false }
}

function recordView(recordId: string, specId: string): ReaderView {
  return {
    kind: 'interpretation',
    record: { ...record, id: recordId, specId },
    content: '# Report',
    loading: false
  }
}

function workspace(left: ReaderView, right: ReaderView = { kind: 'empty' }): ReaderState {
  return { split: right.kind !== 'empty', activePane: 'right', left, right }
}

describe('readerWorkspaces 工作区映射', () => {
  it('判断、读取、更新和删除指定 Spec 工作区互不影响', () => {
    const empty: WorkspaceMap = {}
    expect(hasWorkspace(empty, 's1')).toBe(false)
    expect(getWorkspace(empty, 's1')).toBeNull()

    const stateA = workspace(fileView('s1', 'a.md'))
    const withA = putWorkspace(empty, 's1', stateA)
    expect(withA).not.toBe(empty)
    expect(empty).toEqual({})
    expect(hasWorkspace(withA, 's1')).toBe(true)
    expect(getWorkspace(withA, 's1')).toBe(stateA)
    expect(putWorkspace(withA, 's1', stateA)).toBe(withA)

    const stateB = workspace(fileView('s2', 'b.md'))
    const both = putWorkspace(withA, 's2', stateB)
    expect(getWorkspace(both, 's1')).toBe(stateA)
    expect(getWorkspace(both, 's2')).toBe(stateB)

    const removed = removeWorkspace(both, 's1')
    expect(removed).not.toBe(both)
    expect(hasWorkspace(removed, 's1')).toBe(false)
    expect(getWorkspace(removed, 's2')).toBe(stateB)
    expect(removeWorkspace(both, 'missing')).toBe(both)
    expect(both.s1).toBe(stateA)
  })

  it('updateAllWorkspaces 只在状态变化时返回新映射', () => {
    const map: WorkspaceMap = {
      s1: workspace(fileView('s1', 'a.md')),
      s2: workspace(fileView('s2', 'b.md'))
    }
    expect(updateAllWorkspaces(map, (state) => state)).toBe(map)

    const next = updateAllWorkspaces(map, (state, specId) =>
      specId === 's1' ? { ...state, activePane: 'left' } : state
    )
    expect(next).not.toBe(map)
    expect(next.s1.activePane).toBe('left')
    expect(next.s2).toBe(map.s2)
    expect(map.s1.activePane).toBe('right')
  })

  it('跨工作区清理指定解读记录并保留拆分与选中栏', () => {
    const map: WorkspaceMap = {
      s1: {
        split: true,
        activePane: 'left',
        left: recordView('r1', 's1'),
        right: fileView('s1', 'a.md')
      },
      s2: {
        split: false,
        activePane: 'left',
        left: recordView('r1', 's2'),
        right: { kind: 'empty' }
      },
      s3: workspace(fileView('s3', 'c.md'))
    }

    const next = clearRecordViewsInWorkspaces(map, 'r1')
    expect(next).not.toBe(map)
    expect(next.s1.left).toEqual({ kind: 'empty' })
    expect(next.s1.right).toBe(map.s1.right)
    expect(next.s1.split).toBe(true)
    expect(next.s1.activePane).toBe('left')
    expect(next.s2.left).toEqual({ kind: 'empty' })
    expect(next.s2.split).toBe(false)
    expect(next.s3).toBe(map.s3)
    expect(map.s1.left.kind).toBe('interpretation')
    expect(clearRecordViewsInWorkspaces(map, 'missing')).toBe(map)
  })
})
```

**Step 2: 运行测试确认失败**

Run: `npx vitest run tests/renderer/readerWorkspaces.test.ts`

Expected: FAIL —— 找不到 `@renderer/lib/readerWorkspaces`。

**Step 3: 实现模块**

创建 `src/renderer/src/lib/readerWorkspaces.ts`：

```ts
import { clearPaneViewsForRecord, type ReaderState } from './readerPanes'

export type WorkspaceMap = Record<string, ReaderState>

export function hasWorkspace(map: WorkspaceMap, specId: string): boolean {
  return Object.prototype.hasOwnProperty.call(map, specId)
}

export function getWorkspace(map: WorkspaceMap, specId: string): ReaderState | null {
  return hasWorkspace(map, specId) ? map[specId] : null
}

export function putWorkspace(
  map: WorkspaceMap,
  specId: string,
  state: ReaderState
): WorkspaceMap {
  if (map[specId] === state) return map
  return { ...map, [specId]: state }
}

export function removeWorkspace(map: WorkspaceMap, specId: string): WorkspaceMap {
  if (!hasWorkspace(map, specId)) return map
  const next = { ...map }
  delete next[specId]
  return next
}

export function updateAllWorkspaces(
  map: WorkspaceMap,
  updater: (state: ReaderState, specId: string) => ReaderState
): WorkspaceMap {
  let changed = false
  const next: WorkspaceMap = {}
  for (const [specId, state] of Object.entries(map)) {
    const updated = updater(state, specId)
    next[specId] = updated
    if (updated !== state) changed = true
  }
  return changed ? next : map
}

export function clearRecordViewsInWorkspaces(
  map: WorkspaceMap,
  recordId: string
): WorkspaceMap {
  return updateAllWorkspaces(map, (state) => clearPaneViewsForRecord(state, recordId))
}
```

**Step 4: 运行测试与类型检查**

Run:

```bash
npx vitest run tests/renderer/readerWorkspaces.test.ts
npm run typecheck
```

Expected: PASS。

**Step 5: 提交**

```bash
git add src/renderer/src/lib/readerWorkspaces.ts tests/renderer/readerWorkspaces.test.ts
git commit -m "feat: 新增按 Spec 阅读区工作区纯函数"
```

---

## Task 3: 新增导出忙碌状态纯函数（按 Spec + 栏位 token）

**Files:**
- Create: `src/renderer/src/lib/exportingPanes.ts`
- Test: `tests/renderer/exportingPanes.test.ts`

目标：同一 Spec 的不同栏位、不同 Spec 的同名栏位互不干扰；关闭左栏时右栏 token 迁移到左栏，异步结束按 token 清理迁移后的栏位，避免按钮永久禁用。

**Step 1: 先写失败测试**

创建 `tests/renderer/exportingPanes.test.ts`：

```ts
import { describe, expect, it } from 'vitest'
import {
  clearExportToken,
  hasPaneExport,
  migrateExportingOnClose,
  removeSpecExporting,
  setPaneExportToken,
  type ExportingBySpec
} from '@renderer/lib/exportingPanes'

describe('exportingPanes 导出忙碌状态', () => {
  it('按 Spec 与栏位记录 token，互不干扰', () => {
    const empty: ExportingBySpec = {}
    expect(hasPaneExport(empty, 's1', 'left')).toBe(false)
    const leftBusy = setPaneExportToken(empty, 's1', 'left', 1)
    expect(leftBusy).not.toBe(empty)
    expect(hasPaneExport(leftBusy, 's1', 'left')).toBe(true)
    expect(hasPaneExport(leftBusy, 's1', 'right')).toBe(false)
    expect(hasPaneExport(leftBusy, 's2', 'left')).toBe(false)

    const otherSpec = setPaneExportToken(leftBusy, 's2', 'left', 2)
    expect(otherSpec).not.toBe(leftBusy)
    expect(otherSpec.s1.left).toBe(1)
    expect(otherSpec.s2.left).toBe(2)

    const rightBusy = setPaneExportToken(otherSpec, 's1', 'right', 3)
    expect(rightBusy.s1).toEqual({ left: 1, right: 3 })
    expect(setPaneExportToken(rightBusy, 's1', 'right', 3)).toBe(rightBusy)
  })

  it('按 token 清理任意栏位，最后一个 token 清理后移除 Spec 键', () => {
    const busy = setPaneExportToken(setPaneExportToken({}, 's1', 'right', 7), 's2', 'left', 8)
    const migrated = migrateExportingOnClose(busy, 's1', 'left')
    expect(migrated.s1).toEqual({ left: 7 })

    const cleared = clearExportToken(migrated, 's1', 7)
    expect(cleared.s1).toBeUndefined()
    expect(cleared.s2).toEqual({ left: 8 })
    expect(clearExportToken(cleared, 's1', 7)).toBe(cleared)
    expect(clearExportToken(cleared, 's2', 999)).toBe(cleared)
  })

  it('关闭右栏只移除右栏 token；关闭左栏把右栏 token 迁移到左栏', () => {
    const both: ExportingBySpec = { s1: { left: 1, right: 2 } }
    expect(migrateExportingOnClose(both, 's1', 'right')).toEqual({ s1: { left: 1 } })
    expect(migrateExportingOnClose(both, 's1', 'left')).toEqual({ s1: { left: 2 } })

    const onlyLeft: ExportingBySpec = { s1: { left: 1 } }
    const afterCloseLeft = migrateExportingOnClose(onlyLeft, 's1', 'left')
    expect(afterCloseLeft).toEqual({})

    const onlyRight: ExportingBySpec = { s1: { right: 2 } }
    expect(migrateExportingOnClose(onlyRight, 's1', 'right')).toEqual({})

    expect(migrateExportingOnClose(both, 'missing', 'left')).toBe(both)
    expect(migrateExportingOnClose(both, 's1', 'right')).not.toBe(both)
  })

  it('removeSpecExporting 移除该 Spec 全部栏位且不改动入参', () => {
    const busy: ExportingBySpec = { s1: { left: 1, right: 2 }, s2: { left: 3 } }
    const next = removeSpecExporting(busy, 's1')
    expect(next).toEqual({ s2: { left: 3 } })
    expect(busy).toEqual({ s1: { left: 1, right: 2 }, s2: { left: 3 } })
    expect(removeSpecExporting(busy, 'missing')).toBe(busy)
  })
})
```

**Step 2: 运行测试确认失败**

Run: `npx vitest run tests/renderer/exportingPanes.test.ts`

Expected: FAIL —— 模块不存在。

**Step 3: 实现模块**

创建 `src/renderer/src/lib/exportingPanes.ts`：

```ts
import type { PaneId } from './readerPanes'

export type ExportingBySpec = Record<string, Partial<Record<PaneId, number>>>

const PANES: readonly PaneId[] = ['left', 'right']

function withSpecState(
  map: ExportingBySpec,
  specId: string,
  nextSpec: Partial<Record<PaneId, number>>
): ExportingBySpec {
  const next = { ...map }
  if (nextSpec.left === undefined && nextSpec.right === undefined) delete next[specId]
  else next[specId] = nextSpec
  return next
}

export function hasPaneExport(map: ExportingBySpec, specId: string, pane: PaneId): boolean {
  return map[specId]?.[pane] !== undefined
}

export function setPaneExportToken(
  map: ExportingBySpec,
  specId: string,
  pane: PaneId,
  token: number
): ExportingBySpec {
  const prev = map[specId] ?? {}
  if (prev[pane] === token) return map
  return withSpecState(map, specId, { ...prev, [pane]: token })
}

export function clearExportToken(
  map: ExportingBySpec,
  specId: string,
  token: number
): ExportingBySpec {
  const prev = map[specId]
  if (!prev) return map
  const nextSpec = { ...prev }
  let changed = false
  for (const pane of PANES) {
    if (nextSpec[pane] === token) {
      delete nextSpec[pane]
      changed = true
    }
  }
  if (!changed) return map
  return withSpecState(map, specId, nextSpec)
}

export function migrateExportingOnClose(
  map: ExportingBySpec,
  specId: string,
  closedPane: PaneId
): ExportingBySpec {
  const prev = map[specId]
  if (!prev) return map
  if (closedPane === 'right') {
    if (prev.right === undefined) return map
    const nextSpec = { ...prev }
    delete nextSpec.right
    return withSpecState(map, specId, nextSpec)
  }
  if (prev.right === undefined) {
    return prev.left === undefined ? map : withSpecState(map, specId, {})
  }
  return withSpecState(map, specId, { left: prev.right })
}

export function removeSpecExporting(map: ExportingBySpec, specId: string): ExportingBySpec {
  if (map[specId] === undefined) return map
  const next = { ...map }
  delete next[specId]
  return next
}
```

**Step 4: 运行测试与类型检查**

Run:

```bash
npx vitest run tests/renderer/exportingPanes.test.ts
npm run typecheck
```

Expected: PASS。

**Step 5: 提交**

```bash
git add src/renderer/src/lib/exportingPanes.ts tests/renderer/exportingPanes.test.ts
git commit -m "feat: 按 Spec 与栏位隔离 PDF 导出忙碌状态"
```

---

## Task 4: `ReaderPane` 选中效果、空栏提示与 App 选中切换/高亮派生

**Files:**
- Modify: `src/renderer/src/components/ReaderPane.tsx`
- Modify: `src/renderer/src/App.tsx`

此任务先不引入按 Spec 映射，只把单个全局工作区的“选中栏位 + 中栏高亮派生”接通；默认选中右栏，所以现有 E2E 保持通过。

**Step 1: 修改 `ReaderPane.tsx`**

1. `ReaderPaneProps` 增加：

```ts
  selected: boolean
  onSelect: () => void
```

2. `PaneEmptyPlaceholder` 改为接收选中状态并更新文案：

```tsx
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
```

3. `ReaderPane` 解构新增 `selected`、`onSelect`，`section` 改为：

```tsx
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
      className={`relative flex min-h-0 min-w-0 flex-1 flex-col bg-[#f8fafc] ${
        selected ? 'shadow-[inset_0_0_0_2px_var(--color-indigo-500)]' : ''
      }`}
    >
      <MetaBar
        ...
      />
      ...
        {view.kind === 'empty' ? (
          canClose ? (
            <PaneEmptyPlaceholder pane={pane} selected={selected} />
          ) : (
            <EmptyReader />
          )
        ) : null}
      ...
    </section>
  )
```

注意：`onPointerDown` 不调用 `preventDefault`/`stopPropagation`，保持文字选择、滚动、按钮点击和链接正常；选中态只通过 `data-selected` 与内描边表现。

**Step 2: 修改 `App.tsx`（全局单工作区阶段）**

1. import 增加 `selectPane`。
2. 删除独立高亮状态：

```ts
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null)
  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(null)
  const selectedRecordIdRef = useRef<string | null>(null)
  selectedRecordIdRef.current = selectedRecordId
```

3. 删除所有 `setSelectedFilePath` / `setSelectedRecordId` 调用及相关局部高亮判断：

   - `openFile`：删除开头两处设置与失败回滚时的 `setSelectedFilePath`。
   - `openRecord`：删除开头设置与失败回滚时的 `setSelectedRecordId`。
   - `loadSpecContent`：删除开头两处设置。
   - `handleSelectLive`、`handleGenerate`、`handleSplit`：删除开头两处设置。
   - `handleClosePane`：删除 `if (pane === 'right') { setSelected... }` 整块。
   - `handleConfirmDeleteRecord`：删除 `stateBefore` / `activeView` / `activeWasDeletedRecord` 计算及两个 setter，只保留：
     ```ts
     updateReader((state) => clearPaneViewsForRecord(state, target.id))
     ```
   - `handleStreamDone` 中删除 `stateBefore` / `activePane` / `activeView` / `activeWasLiveForSpec` 计算；`if (isSelected)` 内不再设置高亮，只保留成功 Toast 与 `return`。
   - `handleStreamError` 中删除 `stateBefore` / `activePane` / `activeView` / `activeWasLiveForSpec` 计算；`if (specId === selectedSpecIdRef.current)` 内只保留 Toast 分支。
4. 新增选中处理（放在 `handleSplit` 附近）：

```ts
  function handleSelectPane(pane: PaneId): void {
    updateReader((state) => selectPane(state, pane))
  }
```

5. 渲染阶段把旧高亮状态改为派生值（替换 `const activeView = ...` 和 `const liveSelected = ...`）：

```ts
  const targetView = getPaneView(reader, targetPane(reader))
  const selectedFilePath = targetView.kind === 'file' ? targetView.relativePath : null
  const selectedRecordId =
    targetView.kind === 'interpretation' ? targetView.record.id : null
  const liveSelected = targetView.kind === 'live' && targetView.specId === selectedSpecId
```

6. 两个 `<ReaderPane>` 传入新 props：

```tsx
// 左栏
selected={reader.split && reader.activePane === 'left'}
onSelect={() => handleSelectPane('left')}
```

```tsx
// 右栏
selected={reader.split && reader.activePane === 'right'}
onSelect={() => handleSelectPane('right')}
```

**Step 3: 验证**

Run:

```bash
npm run typecheck
npm test
npm run build && npm run test:e2e
```

Expected: 全部 PASS；现有 9.5 步骤仍通过（默认右栏选中，路由与旧行为一致；高亮派生与旧同步结果一致）。

**Step 4: 提交**

```bash
git add src/renderer/src/components/ReaderPane.tsx src/renderer/src/App.tsx
git commit -m "feat: 拆分阅读区支持点击选中并派生中栏高亮"
```

---

## Task 5: 先写按 Spec 工作区的 E2E 验收（预期失败）

**Files:**
- Modify: `tests/e2e/smoke.mjs`

此任务只改 E2E 用例，不改应用代码。目标是把 `9.2`～`9.5` 改为按 Spec 工作区语义，并加入选中栏、独立路由、恢复、编辑重置与删除清理场景。完成后运行 E2E 应失败在 `9.2`（旧实现切回 A 会重新自动打开最新解读，而不是恢复 A 的空工作区）。

### Step 1: 调整 9.2 切回 A 的断言

把 `9.2` 末尾 `await selectSpecByTitle(specTitleA)` 到 `export-pdf-button` 断言（当前约 777–788 行）替换为：

```js
  await selectSpecByTitle(specTitleA)
  await page.waitForSelector('text=欢迎使用 OpenSpec智能解读')
  assert.equal(
    await page.$('[data-testid="reader-content"]'),
    null,
    '再次进入 A 应恢复其空工作区而不是重新自动打开'
  )
  await page.waitForFunction(
    () => document.querySelectorAll('[data-testid="history-item"]').length === 1
  )
  await page.click('[data-testid="history-item"]')
  await page.waitForSelector('[data-testid="reader-model-name"]')
  await page.waitForSelector('[data-testid="reader-content"]')
  assert.equal(await page.$('[data-testid="reader-file-path"]'), null)
  assert.equal((await page.textContent('[data-testid="reader-model-name"]'))?.trim(), 'Mock 主力')
  assert.match(
    (await page.textContent('[data-testid="reader-created-at"]'))?.trim() ?? '',
    /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/
  )
  assert.match((await page.textContent('[data-testid="reader-content"]')) ?? '', /OpenSpec 智能解读/)
  assert.ok(await page.$('[data-testid="export-pdf-button"]'), '自动打开解读后应可导出 PDF')
```

说明：A 在第 7 步生成、第 8 步删除正在查看的第二条记录后，A 工作区是已初始化的空工作区；再次进入恢复为空，点击历史记录才在单栏左栏打开。

### Step 2: 调整 9.3

在 `await selectSpecByTitle(specTitleB)`（约 792 行）后，将等待 `file-item` 改为先确认恢复首访文档：

```js
  await selectSpecByTitle(specTitleB)
  await page.waitForFunction(
    () => document.querySelector('[data-testid="reader-file-path"]')?.textContent?.trim() === 'a.md'
  )
  assert.equal(await page.isDisabled('[data-testid="generate-button"]'), false)
  assert.equal(await page.$('[data-testid="stop-button"]'), null)
```

其余 9.3 流程保持：切回 A 恢复到 9.2 打开的记录，生成完成；切回 B 恢复实时视图；停止后 B 工作区回到空单栏欢迎状态，原断言保持。

### Step 3: 调整 9.4 进入 B 的前提

把约 854–857 行：

```js
  await selectSpecByTitle(specTitleB)
  await page.waitForFunction(
    () => document.querySelector('[data-testid="reader-file-path"]')?.textContent?.trim() === 'a.md'
  )
```

替换为：

```js
  await selectSpecByTitle(specTitleB)
  await page.waitForSelector('text=欢迎使用 OpenSpec智能解读')
  assert.equal(
    await page.$('[data-testid="reader-content"]'),
    null,
    'B 停止生成后再次进入应恢复为空工作区'
  )
```

其余 9.4 保持：从空工作区点击生成，切到 A 后等待 B 未读圆点、无成功 Toast；后台完成后切回 B 恢复为自动更新后的解读记录。

### Step 4: 重写 9.5 为“选中栏位与按 Spec 工作区”

用以下完整段落替换原 `console.log('9.5 ...')` 到第 10 步之前（约 913–1162 行）。该用例起始状态：当前选中 B（`通知中心改造`），B 单栏显示唯一一条后台生成的解读记录；Spec 顺序为 `[A, 空 Spec 目录, B]`。

```js
  console.log('9.5 阅读区选中栏位与按 Spec 独立工作区')

  const leftPaneSelector = '[data-testid="reader-pane-left"]'
  const rightPaneSelector = '[data-testid="reader-pane-right"]'
  const paneSelected = (selector) => page.getAttribute(selector, 'data-selected')
  const selectedHistoryIds = () =>
    page.$$eval('[data-testid="history-item"]', (items) =>
      items
        .filter((item) => item.className.includes('bg-indigo-50'))
        .map((item) => item.getAttribute('data-record-id'))
    )
  const fileHighlighted = (relativePath) =>
    page.$eval(
      `[data-testid="file-item"][data-relative-path="${relativePath}"]`,
      (element) => element.className.includes('bg-indigo-50')
    )
  const waitPaneFile = (selector, relativePath) =>
    page.waitForFunction(
      ({ pane, path }) =>
        document.querySelector(`${pane} [data-testid="reader-file-path"]`)?.textContent?.trim() ===
        path,
      { pane: selector, path: relativePath }
    )
  const waitPaneRecord = (selector) =>
    page.waitForFunction(
      (pane) =>
        Boolean(
          document.querySelector(
            `${pane} [data-testid="reader-model-name"]`
          ) &&
            document.querySelector(`${pane} [data-testid="reader-content"]`) &&
            !document.querySelector(`${pane} [data-testid="live-content"]`)
        ),
      selector
    )

  // A. 拆分默认选中右栏
  await page.click('[data-testid="reader-split-button"]')
  await page.waitForSelector(rightPaneSelector)
  await page.waitForSelector('[data-testid="reader-right-empty"]')
  assert.equal(await paneSelected(leftPaneSelector), 'false')
  assert.equal(await paneSelected(rightPaneSelector), 'true')
  assert.match(
    (await page.textContent('[data-testid="reader-right-empty"]')) ?? '',
    /当前已选中此栏/
  )
  assert.equal(await page.$('[data-testid="reader-split-button"]'), null)
  assert.ok(await page.$('[data-testid="reader-close-left"]'))
  assert.ok(await page.$('[data-testid="reader-close-right"]'))
  const [paneLeftBox, paneRightBox] = await Promise.all([
    page.locator(leftPaneSelector).boundingBox(),
    page.locator(rightPaneSelector).boundingBox()
  ])
  assert.ok(paneLeftBox && paneRightBox)
  assert.ok(Math.abs(paneLeftBox.width - paneRightBox.width) <= 1.5)
  const splitScreenshotPath = join(screenshotDir, 'split-selection.png')
  await page.screenshot({ path: splitScreenshotPath })

  // B. 点击左栏选中：边框状态与中栏高亮跟随
  const bRecordId = await page.getAttribute('[data-testid="history-item"]', 'data-record-id')
  assert.ok(bRecordId)
  await page.click(`${leftPaneSelector} [data-testid="reader-created-at"]`)
  assert.equal(await paneSelected(leftPaneSelector), 'true')
  assert.equal(await paneSelected(rightPaneSelector), 'false')
  assert.match(
    (await page.textContent('[data-testid="reader-right-empty"]')) ?? '',
    /点击此栏选中后/
  )
  assert.deepEqual(await selectedHistoryIds(), [bRecordId])

  // C. 选中左栏打开文件/记录只更新左栏
  await page.click('[data-testid="file-item"][data-relative-path="specs/notify/spec.md"]')
  await waitPaneFile(leftPaneSelector, 'specs/notify/spec.md')
  assert.ok(await page.$(`${rightPaneSelector} [data-testid="reader-right-empty"]`))
  assert.equal(await fileHighlighted('specs/notify/spec.md'), true)
  assert.deepEqual(await selectedHistoryIds(), [])

  await page.click(`[data-testid="history-item"][data-record-id="${bRecordId}"]`)
  await waitPaneRecord(leftPaneSelector)
  assert.ok(await page.$(`${rightPaneSelector} [data-testid="reader-right-empty"]`))
  assert.deepEqual(await selectedHistoryIds(), [bRecordId])
  const leftScrollSelector = `${leftPaneSelector} [data-testid="reader-scroll"]`
  const rightScrollSelector = `${rightPaneSelector} [data-testid="reader-scroll"]`
  await page.waitForFunction(
    (selector) => {
      const element = document.querySelector(selector)
      return element instanceof HTMLElement && element.scrollHeight > element.clientHeight + 200
    },
    leftScrollSelector
  )
  await page.$eval(leftScrollSelector, (element) => {
    element.scrollTop = 120
  })
  const leftScrollTop = await page.$eval(leftScrollSelector, (element) => element.scrollTop)
  assert.ok(leftScrollTop > 0)

  // D. 点击右栏选中并独立打开/滚动
  await page.click('[data-testid="reader-right-empty"]')
  assert.equal(await paneSelected(leftPaneSelector), 'false')
  assert.equal(await paneSelected(rightPaneSelector), 'true')
  assert.deepEqual(await selectedHistoryIds(), [])

  await page.click('[data-testid="file-item"][data-relative-path="a.md"]')
  await waitPaneFile(rightPaneSelector, 'a.md')
  assert.equal(await fileHighlighted('a.md'), true)
  await page.waitForFunction(
    (selector) => {
      const element = document.querySelector(selector)
      return element instanceof HTMLElement && element.scrollTop === 0
    },
    rightScrollSelector
  )
  assert.equal(
    await page.$eval(leftScrollSelector, (element) => element.scrollTop),
    leftScrollTop,
    '右栏打开文件不应影响左侧滚动'
  )
  await waitPaneRecord(leftPaneSelector)

  await page.click(`[data-testid="history-item"][data-record-id="${bRecordId}"]`)
  await waitPaneRecord(rightPaneSelector)
  await page.$eval(rightScrollSelector, (element) => {
    element.scrollTop = 180
  })
  const rightScrollTop = await page.$eval(rightScrollSelector, (element) => element.scrollTop)
  assert.ok(rightScrollTop > 0)
  assert.equal(
    await page.$eval(leftScrollSelector, (element) => element.scrollTop),
    leftScrollTop,
    '右栏滚动不应影响左栏'
  )
  await page.click('[data-testid="file-item"][data-relative-path="a.md"]')
  await waitPaneFile(rightPaneSelector, 'a.md')
  await page.waitForFunction(
    (selector) => {
      const element = document.querySelector(selector)
      return element instanceof HTMLElement && element.scrollTop === 0
    },
    rightScrollSelector
  )
  assert.equal(await page.$eval(leftScrollSelector, (element) => element.scrollTop), leftScrollTop)

  // E. 关闭任意一栏回到单栏并清除选中；再次拆分重新选中右栏
  await page.click('[data-testid="reader-close-right"]')
  await page.waitForFunction(() => !document.querySelector('[data-testid="reader-pane-right"]'))
  await waitPaneRecord(leftPaneSelector)
  assert.equal(await paneSelected(leftPaneSelector), 'false')
  assert.equal(await page.$('[data-testid="reader-close-left"]'), null)
  assert.ok(await page.$('[data-testid="reader-split-button"]'))
  assert.deepEqual(await selectedHistoryIds(), [bRecordId])

  await page.click('[data-testid="reader-split-button"]')
  await page.waitForSelector('[data-testid="reader-right-empty"]')
  assert.equal(await paneSelected(rightPaneSelector), 'true')
  await page.click('[data-testid="file-item"][data-relative-path="a.md"]')
  await waitPaneFile(rightPaneSelector, 'a.md')
  await page.click(`${leftPaneSelector} [data-testid="reader-created-at"]`)
  await page.click('[data-testid="reader-close-left"]')
  await page.waitForFunction(() => !document.querySelector('[data-testid="reader-pane-right"]'))
  await waitPaneFile(leftPaneSelector, 'a.md')
  assert.equal(await fileHighlighted('a.md'), true)
  assert.ok(await page.$('[data-testid="reader-split-button"]'))

  // 为 B 建立拆分状态：左 a.md、右 notify 规范、选中左栏
  await page.click('[data-testid="reader-split-button"]')
  await page.waitForSelector('[data-testid="reader-right-empty"]')
  await page.click('[data-testid="file-item"][data-relative-path="specs/notify/spec.md"]')
  await waitPaneFile(rightPaneSelector, 'specs/notify/spec.md')
  await page.click(`${leftPaneSelector} [data-testid="reader-file-path"]`)
  assert.equal(await paneSelected(leftPaneSelector), 'true')
  assert.equal(await fileHighlighted('a.md'), true)

  // F. 切换 Spec 恢复各自工作区（拆分、内容、选中栏）
  await selectSpecByTitle(specTitleA)
  await page.waitForFunction(() => !document.querySelector('[data-testid="reader-pane-right"]'))
  await waitPaneRecord(leftPaneSelector)
  assert.equal(await paneSelected(leftPaneSelector), 'false')
  await page.waitForFunction(
    () => document.querySelectorAll('[data-testid="history-item"]').length === 2
  )
  const aHistoryIds = await page.$$eval('[data-testid="history-item"]', (items) =>
    items.map((item) => item.getAttribute('data-record-id'))
  )
  assert.deepEqual(await selectedHistoryIds(), [aHistoryIds[0]])

  await page.click('[data-testid="reader-split-button"]')
  await page.waitForSelector('[data-testid="reader-right-empty"]')
  await page.click('[data-testid="file-item"][data-relative-path="design.md"]')
  await waitPaneFile(rightPaneSelector, 'design.md')
  await page.click(`${leftPaneSelector} [data-testid="reader-created-at"]`)
  assert.equal(await paneSelected(leftPaneSelector), 'true')
  await page.click(`[data-testid="history-item"][data-record-id="${aHistoryIds[0]}"]`)
  await waitPaneRecord(leftPaneSelector)
  assert.equal(await fileHighlighted('design.md'), false)
  assert.deepEqual(await selectedHistoryIds(), [aHistoryIds[0]])
  await page.$eval(leftScrollSelector, (element) => {
    element.scrollTop = 150
  })
  assert.ok((await page.$eval(leftScrollSelector, (element) => element.scrollTop)) > 0)

  await selectSpecByTitle(specTitleB)
  await waitPaneFile(leftPaneSelector, 'a.md')
  await waitPaneFile(rightPaneSelector, 'specs/notify/spec.md')
  assert.equal(await paneSelected(leftPaneSelector), 'true')
  assert.equal(await paneSelected(rightPaneSelector), 'false')
  assert.equal(await fileHighlighted('a.md'), true)
  await page.click(`${rightPaneSelector} [data-testid="reader-file-path"]`)
  assert.equal(await paneSelected(rightPaneSelector), 'true')
  assert.equal(await fileHighlighted('specs/notify/spec.md'), true)

  await selectSpecByTitle(specTitleA)
  await waitPaneFile(rightPaneSelector, 'design.md')
  await waitPaneRecord(leftPaneSelector)
  assert.equal(await paneSelected(leftPaneSelector), 'true')
  assert.equal(await fileHighlighted('specs/access-control/spec.md'), false)
  await page.waitForFunction(
    (selector) => {
      const element = document.querySelector(selector)
      return element instanceof HTMLElement && element.scrollTop === 0
    },
    leftScrollSelector
  )

  await selectSpecByTitle(specTitleB)
  await waitPaneFile(leftPaneSelector, 'a.md')
  await waitPaneFile(rightPaneSelector, 'specs/notify/spec.md')
  assert.equal(await paneSelected(rightPaneSelector), 'true')
  assert.equal(await fileHighlighted('specs/notify/spec.md'), true)

  // G. 删除选中栏正在查看的记录：栏位清空但保持选中
  await selectSpecByTitle(specTitleA)
  await waitPaneRecord(leftPaneSelector)
  assert.equal(await paneSelected(leftPaneSelector), 'true')
  assert.deepEqual(await selectedHistoryIds(), [aHistoryIds[0]])
  const recordToDelete = page.locator(
    `[data-testid="history-item"][data-record-id="${aHistoryIds[0]}"]`
  )
  await recordToDelete.hover()
  await recordToDelete.locator('[data-testid="delete-record-button"]').click()
  await page.waitForFunction(() =>
    document.querySelector('[role="dialog"]')?.textContent?.includes('删除解读记录')
  )
  await page.locator('[role="dialog"]').getByRole('button', { name: '删除', exact: true }).click()
  await page.waitForFunction(
    () => document.querySelectorAll('[data-testid="history-item"]').length === 1
  )
  await page.waitForSelector(`${leftPaneSelector} [data-testid="reader-left-empty"]`)
  assert.equal(await paneSelected(leftPaneSelector), 'true')
  assert.equal(await paneSelected(rightPaneSelector), 'false')
  await waitPaneFile(rightPaneSelector, 'design.md')
  assert.deepEqual(await selectedHistoryIds(), [])
  assert.ok(await page.$('[data-testid="reader-close-left"]'))

  await page.click('[data-testid="history-item"]')
  await waitPaneRecord(leftPaneSelector)
  const remainingAHistoryIds = await selectedHistoryIds()
  assert.equal(remainingAHistoryIds.length, 1)

  // H. 编辑保存重置该 Spec 工作区并重新自动打开
  await selectSpecByTitle(specTitleB)
  await waitPaneFile(leftPaneSelector, 'a.md')
  const specBItem = page.locator('[data-testid="spec-item"]', { hasText: specTitleB })
  await specBItem.hover()
  await specBItem.locator('[data-testid="edit-spec"]').click()
  await page.waitForSelector('[data-testid="spec-save-button"]')
  await page.click('[data-testid="spec-save-button"]')
  await page.waitForSelector('text=已保存 Spec 修改')
  await page.waitForFunction(() => !document.querySelector('[data-testid="reader-pane-right"]'))
  await waitPaneRecord(leftPaneSelector)
  assert.equal(await page.$('[data-testid="reader-split-button"]') === null, false)
  assert.deepEqual(await selectedHistoryIds(), [bRecordId])

  // I. 删除当前 Spec 落到下一个 Spec，其他 Spec 工作区不受影响
  await selectSpecByTitle(specTitleA)
  await waitPaneFile(rightPaneSelector, 'design.md')
  await waitPaneRecord(leftPaneSelector)
  const specAItem = page.locator('[data-testid="spec-item"]', { hasText: specTitleA })
  await specAItem.hover()
  await specAItem.locator('[data-testid="delete-spec"]').click()
  await page.waitForFunction(() =>
    document.querySelector('[role="dialog"]')?.textContent?.includes('删除 Spec')
  )
  await page.locator('[role="dialog"]').getByRole('button', { name: '删除', exact: true }).click()
  await page.waitForSelector('text=欢迎使用 OpenSpec智能解读')
  assert.equal(await page.$('[data-testid="reader-pane-right"]'), null)
  assert.equal(await page.$('[data-testid="reader-left-empty"]'), null)
  assert.equal(await page.$('[data-testid="reader-content"]'), null)

  await selectSpecByTitle(specTitleB)
  await waitPaneRecord(leftPaneSelector)
  assert.equal(await page.$('[data-testid="reader-pane-right"]'), null)
  assert.deepEqual(await selectedHistoryIds(), [bRecordId])
```

> 实现提示：`page.waitForFunction` 的第二个参数在 Playwright 中是传给页面函数的参数；`waitPaneFile` 使用对象传参时按上面写法即可。若实现时改用更直接的 selector 轮询，保持断言内容不变。

### Step 5: 运行 E2E 确认先失败

Run: `npm run build && npm run test:e2e`

Expected: FAIL 在 `9.2`（旧实现切回 A 会显示最新解读而非空工作区）。若更早失败（例如旧行为在 9.4 已不符），同样说明新用例已覆盖旧语义，可继续 Task 6。

---

## Task 6: `App.tsx` 接入按 Spec 工作区与导出隔离

**Files:**
- Modify: `src/renderer/src/App.tsx`

按下面顺序改造。每个替换块完成后保持 `updateReader` 不再被引用（除 `applyReader` 外全部改为 `updateSpecWorkspace`）；最终删除 `updateReader` 定义。

### Step 1: imports、状态与统一更新 helper

1. 更新 imports：

```ts
import {
  canSplitReader,
  clearLiveViewsForSpec,
  closePane,
  createReaderState,
  findViewPane,
  getPaneView,
  replaceLiveViewsWithRecord,
  replaceViewEverywhere,
  selectPane,
  setPaneView,
  splitReader,
  targetPane,
  type PaneId,
  type ReaderState,
  type ReaderView
} from './lib/readerPanes'
import {
  clearRecordViewsInWorkspaces,
  getWorkspace,
  hasWorkspace,
  putWorkspace,
  removeWorkspace,
  type WorkspaceMap
} from './lib/readerWorkspaces'
import {
  clearExportToken,
  hasPaneExport,
  migrateExportingOnClose,
  removeSpecExporting,
  setPaneExportToken,
  type ExportingBySpec
} from './lib/exportingPanes'
```

删除 `clearPaneViewsForRecord`、`clearPaneViewsForSpec` 的直接 import（分别由 `clearRecordViewsInWorkspaces`、`removeWorkspace` 取代）。

2. 替换旧的阅读区/导出/高亮状态为：

```ts
  const [reader, setReader] = useState<ReaderState>(createReaderState)
  const readerRef = useRef<ReaderState>(reader)
  readerRef.current = reader
  const workspacesRef = useRef<WorkspaceMap>({})
  const [exportingBySpec, setExportingBySpec] = useState<ExportingBySpec>({})
  const exportingBySpecRef = useRef<ExportingBySpec>(exportingBySpec)
  const exportTokenSeqRef = useRef(0)
```

3. 用下面的 helpers 替换 `applyReader` / `updateReader` 区域：

```ts
  const applyReader = useCallback((next: ReaderState): void => {
    readerRef.current = next
    setReader(next)
  }, [])

  const updateSpecWorkspace = useCallback(
    (specId: string, updater: (state: ReaderState) => ReaderState): boolean => {
      const map = workspacesRef.current
      const existing = map[specId]
      const isActive = selectedSpecIdRef.current === specId
      const current = existing ?? (isActive ? readerRef.current : null)
      if (!current) return false
      const next = updater(current)
      if (next === current) return false
      workspacesRef.current = putWorkspace(map, specId, next)
      if (isActive) applyReader(next)
      return true
    },
    [applyReader]
  )

  const clearRecordViewsAcrossWorkspaces = useCallback(
    (recordId: string): void => {
      const map = workspacesRef.current
      const next = clearRecordViewsInWorkspaces(map, recordId)
      if (next === map) return
      workspacesRef.current = next
      const activeId = selectedSpecIdRef.current
      if (activeId && next[activeId] && next[activeId] !== map[activeId]) {
        applyReader(next[activeId])
      }
    },
    [applyReader]
  )

  const commitExportingBySpec = useCallback((next: ExportingBySpec): void => {
    if (next === exportingBySpecRef.current) return
    exportingBySpecRef.current = next
    setExportingBySpec(next)
  }, [])
```

### Step 2: 打开文件/解读与自动打开

1. 用完整的新函数替换 `handleExportPdf` 之前或之后的旧 `openFile`、`openRecord`、`loadSpecContent`（保留 `handleExportPdf` 位置不动，下面 Step 4 再替换它）：

```ts
  const openFile = useCallback(
    async (specId: string, file: SpecFile, pane: PaneId): Promise<void> => {
      const pendingView: ReaderView = {
        kind: 'file',
        specId,
        relativePath: file.relativePath,
        content: '',
        loading: true
      }
      const applied = updateSpecWorkspace(specId, (state) =>
        setPaneView(state, pane, pendingView)
      )
      if (!applied) return
      const result = await window.api.specs.readFile(specId, file.relativePath)
      const workspace = workspacesRef.current[specId]
      if (!workspace || findViewPane(workspace, pendingView) === null) return
      if (!result.ok) {
        showToast('error', result.error.message)
        updateSpecWorkspace(specId, (state) =>
          replaceViewEverywhere(state, pendingView, { kind: 'empty' })
        )
        return
      }
      updateSpecWorkspace(specId, (state) =>
        replaceViewEverywhere(state, pendingView, {
          kind: 'file',
          specId,
          relativePath: result.data.relativePath,
          content: result.data.content,
          loading: false
        })
      )
    },
    [showToast, updateSpecWorkspace]
  )

  const openRecord = useCallback(
    async (
      specId: string,
      record: InterpretationRecord,
      pane: PaneId,
      fallbackFile?: SpecFile | null
    ): Promise<void> => {
      const pendingView: ReaderView = {
        kind: 'interpretation',
        record,
        content: '',
        loading: true
      }
      const applied = updateSpecWorkspace(specId, (state) =>
        setPaneView(state, pane, pendingView)
      )
      if (!applied) return
      const result = await window.api.interpretations.get(record.id)
      const workspace = workspacesRef.current[specId]
      if (!workspace || findViewPane(workspace, pendingView) === null) return
      if (!result.ok) {
        showToast('error', result.error.message)
        updateSpecWorkspace(specId, (state) =>
          replaceViewEverywhere(state, pendingView, { kind: 'empty' })
        )
        if (fallbackFile) {
          await openFile(specId, fallbackFile, pane)
          return
        }
        const listResult = await window.api.interpretations.list(specId)
        if (listResult.ok && selectedSpecIdRef.current === specId) setRecords(listResult.data)
        return
      }
      updateSpecWorkspace(specId, (state) =>
        replaceViewEverywhere(state, pendingView, {
          kind: 'interpretation',
          record: result.data,
          content: result.data.content,
          loading: false
        })
      )
    },
    [openFile, showToast, updateSpecWorkspace]
  )

  const loadSpecContent = useCallback(
    async (specId: string | null): Promise<void> => {
      const seq = ++loadSeqRef.current

      if (!specId) {
        applyReader(createReaderState())
        setFiles([])
        setFilesError(null)
        setFilesLoading(false)
        setRecords([])
        setRecordsLoading(false)
        return
      }

      const existing = getWorkspace(workspacesRef.current, specId)
      applyReader(existing ?? createReaderState())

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

      if (hasWorkspace(workspacesRef.current, specId)) return

      const target = resolveAutoOpenTarget({
        generating: Boolean(generationsRef.current[specId]),
        records: nextRecords,
        files: nextFiles
      })
      if (target === 'live') {
        updateSpecWorkspace(specId, (state) =>
          setPaneView(state, 'left', { kind: 'live', specId })
        )
      } else if (target === 'latest-record') {
        void openRecord(specId, nextRecords[0], 'left', nextFiles[0] ?? null)
      } else if (target === 'first-file') {
        void openFile(specId, nextFiles[0], 'left')
      } else {
        updateSpecWorkspace(specId, () => createReaderState())
      }
    },
    [applyReader, openFile, openRecord, showToast, updateSpecWorkspace]
  )
```

要点：

- `loadSpecContent` 在首个 `await` 前同步把当前可见工作区切换为目标 Spec 的已保存工作区或新的空工作区；列表加载完成后若 `hasWorkspace` 为真（已有工作区恢复，或用户加载期间已手动打开/生成）则跳过自动打开。
- 自动打开调用 `openRecord / openFile` 时显式传入 `'left'`；`openFile / openRecord` 的 `updateSpecWorkspace` 会把 pending 视图立即存入映射，因此用户后续切换选中栏/切 Spec 不会丢失读取结果。
- 读取失败回退文件时 `openFile(specId, fallbackFile, pane)` 固定回原目标栏。

2. 更新 `handleSelectFile` / `handleSelectRecord`：

```ts
  function handleSelectFile(file: SpecFile): void {
    const specId = selectedSpecIdRef.current
    if (!specId) return
    const workspace = workspacesRef.current[specId] ?? readerRef.current
    void openFile(specId, file, targetPane(workspace))
  }
```

```ts
  async function handleSelectRecord(record: InterpretationRecord): Promise<void> {
    const specId = selectedSpecIdRef.current
    if (!specId) return
    const workspace = workspacesRef.current[specId] ?? readerRef.current
    await openRecord(specId, record, targetPane(workspace))
  }
```

3. 按 Spec 生命周期更新 `handleSpecSaved` 与 `handleConfirmDeleteSpec`：

```ts
  async function handleSpecSaved(saved: Spec, mode: 'add' | 'edit'): Promise<void> {
    setSpecDialog(null)
    await refreshSpecs()
    clearSpecUnread(saved.id)
    workspacesRef.current = removeWorkspace(workspacesRef.current, saved.id)
    commitExportingBySpec(removeSpecExporting(exportingBySpecRef.current, saved.id))
    setSelectedSpecId(saved.id)
    selectedSpecIdRef.current = saved.id
    await loadSpecContent(saved.id)
    showToast('success', mode === 'add' ? '已添加 Spec' : '已保存 Spec 修改')
  }
```

```ts
  async function handleConfirmDeleteSpec(): Promise<void> {
    const target = specDeleteTarget
    if (!target) return
    setDeleteBusy(true)
    const result = await window.api.specs.remove({
      id: target.id,
      deleteInterpretations: deleteRelated
    })
    setDeleteBusy(false)
    setSpecDeleteTarget(null)
    if (!result.ok) {
      showToast('error', result.error.message)
      return
    }
    workspacesRef.current = removeWorkspace(workspacesRef.current, target.id)
    commitExportingBySpec(removeSpecExporting(exportingBySpecRef.current, target.id))
    clearSpecUnread(target.id)
    const remaining = await refreshSpecs()
    if (selectedSpecIdRef.current === target.id) {
      if (remaining && remaining.length > 0) {
        const next = remaining[0]
        clearSpecUnread(next.id)
        setSelectedSpecId(next.id)
        selectedSpecIdRef.current = next.id
        await loadSpecContent(next.id)
      } else {
        setSelectedSpecId(null)
        selectedSpecIdRef.current = null
        await loadSpecContent(null)
      }
    }
    const removedCount = result.data.removedInterpretationIds.length
    showToast(
      'success',
      removedCount > 0
        ? `已删除 Spec「${target.title}」及关联的 ${removedCount} 条解读记录`
        : `已删除 Spec「${target.title}」`
    )
  }
```

4. `handleSelectSpec`、启动 effect、`handleReloadFiles` 无需逻辑改动；`handleSelectSpec` 仍先设 ref 再 `void loadSpecContent(spec.id)`。

### Step 3: 流式事件、生成、拆分/关闭与删除记录

1. `handleStreamDone` 中替换高亮/工作区更新段：

```ts
    const isSelected = specId === selectedSpecIdRef.current
    if (isSelected) {
      setRecords((prev) => [event.record, ...prev.filter((item) => item.id !== event.record.id)])
    }
    updateSpecWorkspace(specId, (state) =>
      replaceLiveViewsWithRecord(state, specId, event.record, event.content)
    )
    if (isSelected) {
      showToast('success', '智能解读已生成，解读记录已保存到本地')
      return
    }
    markSpecUnread(specId)
```

2. `handleStreamError` 中替换清理段：

```ts
    updateSpecWorkspace(specId, (state) => clearLiveViewsForSpec(state, specId))

    if (specId === selectedSpecIdRef.current) {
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
```

3. `handleSelectRecord` 已在 Step 2 更新；`handleConfirmDeleteRecord` 替换为：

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
    clearRecordViewsAcrossWorkspaces(target.id)
    showToast('success', '已删除解读记录及本地解读文件')
  }
```

4. `handleSelectLive`：

```ts
  function handleSelectLive(): void {
    const specId = selectedSpecIdRef.current
    if (!specId || !generationsRef.current[specId]) return
    const liveView: ReaderView = { kind: 'live', specId }
    updateSpecWorkspace(specId, (state) =>
      setPaneView(state, targetPane(state), liveView)
    )
  }
```

5. `handleGenerate`：

- 原先把 `liveView` 写入阅读区的位置替换为：
  ```ts
  const liveView: ReaderView = { kind: 'live', specId }
  const applied = updateSpecWorkspace(specId, (state) =>
    setPaneView(state, targetPane(state), liveView)
  )
  if (!applied) return
  ```
- 启动失败分支中的清理替换为：
  ```ts
  updateSpecWorkspace(specId, (state) =>
    replaceViewEverywhere(state, liveView, { kind: 'empty' })
  )
  ```
- 其余 `pending`、`applyGenerations`、early events、停止请求逻辑保持不变。

6. 替换 `handleSplit`、`handleClosePane` 并确保 `handleSelectPane` 使用工作区 helper：

```ts
  function handleSelectPane(pane: PaneId): void {
    const specId = selectedSpecIdRef.current
    if (!specId) return
    updateSpecWorkspace(specId, (state) => selectPane(state, pane))
  }

  function handleSplit(): void {
    const specId = selectedSpecIdRef.current
    if (!specId) return
    updateSpecWorkspace(specId, (state) => splitReader(state))
  }

  function handleClosePane(pane: PaneId): void {
    const specId = selectedSpecIdRef.current
    if (!specId) return
    const workspace = workspacesRef.current[specId] ?? readerRef.current
    if (!workspace.split) return
    if (!updateSpecWorkspace(specId, (state) => closePane(state, pane))) return
    commitExportingBySpec(
      migrateExportingOnClose(exportingBySpecRef.current, specId, pane)
    )
  }
```

### Step 4: PDF 导出按 Spec + 栏位 token

用以下版本替换 `handleExportPdf`：

```ts
  const handleExportPdf = useCallback(
    async (pane: PaneId): Promise<void> => {
      const specId = selectedSpecIdRef.current
      if (!specId) return
      const workspace = workspacesRef.current[specId] ?? readerRef.current
      if (hasPaneExport(exportingBySpecRef.current, specId, pane)) return
      const view = getPaneView(workspace, pane)
      if (view.kind !== 'file' && view.kind !== 'interpretation') return
      if (view.loading) return

      let target: PdfExportTarget
      if (view.kind === 'file') {
        target = { kind: 'specFile', specId: view.specId, relativePath: view.relativePath }
      } else {
        target = { kind: 'interpretation', interpretationId: view.record.id }
      }

      const token = ++exportTokenSeqRef.current
      commitExportingBySpec(
        setPaneExportToken(exportingBySpecRef.current, specId, pane, token)
      )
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
        commitExportingBySpec(
          clearExportToken(exportingBySpecRef.current, specId, token)
        )
      }
    },
    [commitExportingBySpec, showToast]
  )
```

### Step 5: 渲染阶段

1. 在渲染计算区确保存在（保留 Task 4 的派生高亮）：

```ts
  const targetView = getPaneView(reader, targetPane(reader))
  const selectedFilePath = targetView.kind === 'file' ? targetView.relativePath : null
  const selectedRecordId =
    targetView.kind === 'interpretation' ? targetView.record.id : null
  const liveSelected = targetView.kind === 'live' && targetView.specId === selectedSpecId
  const exportingLeft = selectedSpecId
    ? hasPaneExport(exportingBySpec, selectedSpecId, 'left')
    : false
  const exportingRight = selectedSpecId
    ? hasPaneExport(exportingBySpec, selectedSpecId, 'right')
    : false
```

2. 两个 `<ReaderPane>` 的 `exporting` props 分别改为 `exporting={exportingLeft}`、`exporting={exportingRight}`。`selected`/`onSelect`、`canSplit`、`canClose`、`liveContent`、`liveMeta` 保持 Task 4 与现有逻辑。

3. 清理：确认 `updateReader`、`setSelectedFilePath`、`setSelectedRecordId`、`exportingPanes`/`exportingPanesRef` 已完全移除；`clearPaneViewsForSpec`、`clearPaneViewsForRecord` 不再在 App 中直接 import/使用。

**Step 6: 运行单元测试、类型检查、构建与 E2E**

Run:

```bash
npm run typecheck
npm test
npm run build
npm run test:e2e
```

Expected: 全部 PASS，包括 Task 5 重写的 9.2～9.5 与原有步骤 1～8、第 10 步原始 Spec 快照与控制台无错误校验。

若 E2E 有选择器/时序细节差异，只调整测试等待与定位，不改变设计语义；任何失败都必须定位到实现或测试后再提交。

**Step 7: 提交**

```bash
git add src/renderer/src/App.tsx tests/e2e/smoke.mjs
git commit -m "feat: 按 Spec 独立保存阅读区工作区并支持选中栏路由"
```

---

## Task 7: 更新文档、截图与最终验证

**Files:**
- Modify: `README.md`
- Modify: `docs/plans/2026-12-18-reader-split-view-design.md`（仅顶部加被取代说明）
- 可能新增/更新：`docs/screenshots/split-selection.png`（由 Task 5 的 E2E 生成）

**Step 1: 更新 README**

1. 功能概览（第 16 行附近）替换为：

```md
- **阅读区左右拆分与按 Spec 工作区**：阅读区可左右拆分为两栏；拆分后点击任意一栏即可选中，新打开的原文、解读或实时生成进入选中栏，另一栏保持不动，中栏高亮跟随选中栏。每个 Spec 独立保留自己的分栏结构与选中栏（仅本次运行内），切回时自动恢复；两栏独立滚动并可分别关闭，PDF 导出仍以所在栏文档为目标。
```

2. `### 阅读区拆分对比` 整节替换为：

```md
### 阅读区拆分对比与按 Spec 工作区

- 单栏已打开原文、历史解读或实时生成视图时，阅读区工具条右侧显示「拆分」按钮；欢迎空状态不显示。点击后当前文档保留在左栏，右栏显示空态占位并自动成为选中栏，左右各占阅读区宽度 50%。
- 只有左右拆分时才存在「选中的阅读区」：鼠标左键点击栏内任意位置（正文、空白、工具条、滚动条）即选中该栏，选中栏用 2px indigo 内描边高亮且不改变布局；单栏无选中描边。右键不改变选中。
- 拆分后所有新打开动作（点击文件、历史解读、实时条目、开始「智能解读」）只更新当前选中栏，另一栏的内容与滚动位置保持不动；中栏选中的文件/解读/实时高亮跟随选中栏当前展示的文档，选中栏为空时不高亮。
- 选中空栏时占位提示会说明将在此栏打开；关闭任意一栏回到单栏后选中失效，再次拆分重新默认选中右栏。
- 每个 Spec 独立记忆自己的左右分栏内容、当前选中栏与空栏位置：切换到其他 Spec 再切回时原样恢复，不重新自动打开；首次访问某 Spec 仍按「实时生成 → 最新解读 → 第一个文件」自动打开到单栏左栏。添加 Spec 或编辑保存后该 Spec 重置并按首次访问重新自动打开；删除当前 Spec 后优先恢复下一个 Spec 的已有工作区。工作区仅在本次运行内保存，切回时滚动回到顶部。
- 两栏上下滚动互不影响；切换某栏展示的文档时仅该栏回到顶部。删除选中栏正在展示的解读记录后该栏回到空栏且保持选中。
- 拆分后左右工具条均显示「关闭」：关闭右栏后左栏占满，关闭左栏后右栏占满，均回到单栏并隐藏关闭按钮；单栏不显示关闭按钮。
- 每个非空栏的「导出 PDF」以该栏当前文档为导出目标，忙碌状态按 Spec 与栏位隔离；实时生成失败或被停止时，对应实时栏回到空态占位。
```

3. E2E 说明（约第 105 行）把 `9.5` 条目替换为：

```md
   - 9.5 阅读区选中栏位与按 Spec 独立工作区：拆分默认选中右栏与等宽布局；点击左/右栏切换选中且中栏高亮跟随；选中栏独立打开文件/记录、独立滚动与回顶；关闭栏位回到单栏并重置选中；不同 Spec 各自恢复拆分布局、左右内容与选中栏；删除选中栏记录后保持选中；编辑保存重置工作区；删除当前 Spec 后其他 Spec 工作区不受影响
```

4. 目录树（约第 317 行附近）在 `readerPanes.ts` 后补：

```md
│           ├── lib/readerWorkspaces.ts # 按 Spec 保存/恢复/更新/清理阅读区工作区
│           ├── lib/exportingPanes.ts  # 按 Spec 与栏位隔离的 PDF 导出忙碌状态
```

并把 `readerPanes.ts` 注释改为 `# 单个阅读区工作区状态、选中栏、路由与按记录/Spec 清理纯函数`。

**Step 2: 旧拆分设计文档加注**

在 `docs/plans/2026-12-18-reader-split-view-design.md` 顶部范围行后加：

```md
> 注：其中「全局单阅读区状态」「拆分后所有打开固定进入右栏」「左栏不可打开新文档」等约定已被 `docs/plans/2026-12-18-reader-pane-workspaces-design.md` 取代。
```

**Step 3: 检查截图与工作区状态**

Run:

```bash
git status --short
```

Expected: 只出现 README、旧设计文档，以及 E2E 生成的 `docs/screenshots/split-selection.png`（若 E2E 重跑导致其他截图变化，检查 diff 确认是否仅为本次 UI 变化并一并提交）。

**Step 4: 最终验证（必须全部实际执行）**

Run:

```bash
npm run typecheck
npm test
npm run build
npm run build && npm run test:e2e
```

Expected:

- `typecheck`：两侧 TypeScript 检查通过。
- `test`：全部单元测试通过（新增 `readerWorkspaces`、`exportingPanes` 与更新后的 `readerPanes`）。
- `build`：构建成功。
- `test:e2e`：全部冒烟通过，含重写后的 9.x 与第 10 步原始 Spec 目录快照一致性、控制台无错误。

本次不改主进程、IPC、存储与打包配置，不运行 `npm run dist:mac*`。

**Step 5: 提交文档与截图**

```bash
git add README.md docs/plans/2026-12-18-reader-split-view-design.md docs/screenshots/split-selection.png
git commit -m "docs: 更新阅读区按 Spec 工作区与选中栏说明"
```

如 E2E 顺带刷新了既有截图，单独提交：

```bash
git add docs/screenshots
git commit -m "chore: 刷新 E2E 界面截图"
```

---

## 完成标准

- 拆分后默认选中右栏；左键点击任意栏立即切换选中，内描边不引起布局位移；空栏文案按选中状态区分。
- 所有打开动作进入 `split ? activePane : left`，另一栏内容与滚动不变；中栏高亮由选中栏当前视图派生，无独立同步状态。
- 每个 Spec 在本次运行内独立保存工作区：切回恢复、首访自动打开、编辑保存重置、删除当前 Spec 落到下一 Spec 并保留其他工作区、后台生成更新对应工作区、删除解读记录跨工作区清理且保持选中栏。
- 导出忙碌按 Spec + 栏位 token 隔离，关闭栏位迁移/清理、删除或重置 Spec 清理、异步完成按 token 清理。
- 原始 Spec 目录只读，`userData` 不新增工作区持久化；无主进程/IPC/打包配置改动。
- `npm run typecheck`、`npm test`、`npm run build`、`npm run test:e2e` 全部实际运行并通过。
