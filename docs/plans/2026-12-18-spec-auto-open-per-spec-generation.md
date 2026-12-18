# Spec 自动打开与按 Spec 独立生成解读 实施计划

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 选中 Spec 时按「正在生成 > 最新解读 > 第一个文件 > 欢迎空状态」自动打开阅读区；让每个 Spec 独立生成/停止智能解读、互不阻塞，并以后台未读圆点提示已完成的解读。

**Architecture:** 主进程 `interpretationService` 用 `Map<specId, ActiveRequest>` 隔离并发与取消，事件 payload 增加 `specId`；渲染进程 `App.tsx` 用按 `specId` 键控的 `generations` 状态表、`unreadSpecIds` 会话集合与统一 `viewSeqRef` 视图序号，抽出 `resolveAutoOpenTarget` 纯函数并复用 `openFile`/`openRecord` 加载路径完成自动打开与竞态保护。

**Tech Stack:** TypeScript 7、Electron 45、React 19、Vitest、Playwright Electron E2E。

**设计文档:** `docs/plans/2026-12-18-spec-auto-open-per-spec-generation-design.md`

---

## Task 1: 共享事件契约与按 Spec 并发的解读服务

**Files:**
- Modify: `src/shared/types.ts`
- Modify: `src/main/services/interpretationService.ts`
- Test: `tests/main/interpretationService.test.ts`

**Step 1: 先更新/新增失败测试**

在 `tests/main/interpretationService.test.ts`：

1. 所有 `chunks` / `errors` 的 `toEqual` / `toMatchObject` 断言补齐 `specId`。
2. `setupSpec` 支持指定目录与标题，便于创建第二个 Spec：

```ts
function setupSpec(
  files: Record<string, string> = {
    'proposal.md': '# Proposal 内容',
    'specs/access-control/spec.md': '# 访问控制 内容',
    'notes.txt': 'ignored'
  },
  options: { dir?: string; title?: string } = {}
): string {
  const dir = options.dir ?? specDir
  for (const [relativePath, content] of Object.entries(files)) {
    const full = join(dir, relativePath)
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, content, 'utf8')
  }
  return store.createSpec({ title: options.title ?? '访问控制改造', directory: dir }).id
}
```

3. 新增用例：
   - 两个不同 Spec 同时 `start` 均成功；各自 `chunk` / `done` 事件带自己的 `specId` 与 `requestId`；两份记录各自落盘且内容不串扰。
   - 同一 Spec 生成中再次 `start` 返回 `BUSY`，同时另一 Spec 仍可 `start` 并完成。
   - `cancel(requestId)` 只中止对应 Spec，另一 Spec 继续完成并落盘；被取消方无记录。
   - `dispose()` 同时中止多个 Spec 的活动请求，均不落盘、不产生 `interpretations` 目录写入。

**Step 2: 运行测试确认失败**

Run: `npx vitest run tests/main/interpretationService.test.ts`
Expected: 失败（事件缺少 `specId`、多 Spec 并发返回 `BUSY`）。

**Step 3: 扩展共享事件类型**

`src/shared/types.ts`：

```ts
export interface InterpretationChunkEvent {
  requestId: string
  specId: string
  delta: string
}

export interface InterpretationErrorEvent {
  requestId: string
  specId: string
  code: ErrorCode
  message: string
  cancelled: boolean
}
```

**Step 4: 改造 `interpretationService.ts`**

- `ActiveRequest`：`{ requestId: string; specId: string; controller: AbortController }`。
- 单 `active` 替换为 `const activeBySpec = new Map<string, ActiveRequest>()`。
- `start(input)`：
  - `disposed` 检查后取 `spec = store.getSpec(input.specId)`，不存在抛 `NOT_FOUND`。
  - `activeBySpec.has(spec.id)` 时抛 `new AppErrorException('BUSY', '该 Spec 已有解读正在生成，请先停止或等待完成')`。
  - 同步生成 `requestId` / `controller` 并 `activeBySpec.set(spec.id, entry)` 占位，再执行 `resolveModel`、扫描读取文件；预检 `catch` 中按 `activeBySpec.get(spec.id)?.requestId === requestId` 清理后重新抛出。
  - `onDelta` 推送 `{ requestId, specId: spec.id, delta }`；`catch` 推送错误事件包含 `specId: spec.id`，阻塞前取消（`controller.signal.aborted`）仍抛 `CANCELLED`。
  - 保存成功后仅当 Map 中仍是本次 `requestId` 时删除条目，再 `emit.done`。
- `cancel(requestId)`：遍历 `activeBySpec.values()` 找到匹配 `requestId` 的条目并 `abort()`，返回是否命中。
- `dispose()`：`disposed = true`，遍历中止全部控制器并 `activeBySpec.clear()`。

**Step 5: 运行测试与类型检查**

Run: `npx vitest run tests/main/interpretationService.test.ts && npm run typecheck`
Expected: PASS。

**Step 6: 提交**

```bash
git add src/shared/types.ts src/main/services/interpretationService.ts tests/main/interpretationService.test.ts
git commit -m "feat: 智能解读支持按 Spec 独立并发并隔离事件归属"
```

---

## Task 2: 渲染层自动打开决策纯函数与单测（TDD）

**Files:**
- Create: `tests/renderer/autoOpen.test.ts`
- Create: `src/renderer/src/lib/autoOpen.ts`

**Step 1: 先写失败测试**

`tests/renderer/autoOpen.test.ts`：

```ts
import { describe, expect, it } from 'vitest'
import { resolveAutoOpenTarget } from '@renderer/lib/autoOpen'
import type { InterpretationRecord, SpecFile } from '@shared/types'

const record = { id: 'r1', specId: 's1', createdAt: '2026-12-18T00:00:00.000Z' } as InterpretationRecord
const file = { relativePath: 'design.md' } as SpecFile

describe('resolveAutoOpenTarget', () => {
  it('生成中优先展示实时内容', () => {
    expect(resolveAutoOpenTarget({ generating: true, records: [record], files: [file] })).toBe('live')
  })

  it('无生成时优先打开最新解读，其次第一个文件，最后空状态', () => {
    expect(resolveAutoOpenTarget({ generating: false, records: [record], files: [file] })).toBe('latest-record')
    expect(resolveAutoOpenTarget({ generating: false, records: [], files: [file] })).toBe('first-file')
    expect(resolveAutoOpenTarget({ generating: false, records: [], files: [] })).toBe('empty')
  })
})
```

**Step 2: 运行测试确认失败**

Run: `npx vitest run tests/renderer/autoOpen.test.ts`
Expected: 失败（模块不存在）。

**Step 3: 实现纯函数**

`src/renderer/src/lib/autoOpen.ts`：

```ts
import type { InterpretationRecord, SpecFile } from '@shared/types'

export type AutoOpenTarget = 'live' | 'latest-record' | 'first-file' | 'empty'

export interface AutoOpenInput {
  generating: boolean
  records: readonly InterpretationRecord[]
  files: readonly SpecFile[]
}

export function resolveAutoOpenTarget(input: AutoOpenInput): AutoOpenTarget {
  if (input.generating) return 'live'
  if (input.records.length > 0) return 'latest-record'
  if (input.files.length > 0) return 'first-file'
  return 'empty'
}
```

**Step 4: 运行测试**

Run: `npx vitest run tests/renderer/autoOpen.test.ts && npm run typecheck`
Expected: PASS。

**Step 5: 提交**

```bash
git add src/renderer/src/lib/autoOpen.ts tests/renderer/autoOpen.test.ts
git commit -m "feat: 新增 Spec 自动打开目标决策逻辑"
```

---

## Task 3: 渲染进程按 Spec 状态表、自动打开与未读标记

**Files:**
- Modify: `src/renderer/src/App.tsx`
- Modify: `src/renderer/src/components/SpecSidebar.tsx`
- 复用不改契约：`InterpretationsPanel.tsx`、`ReaderPane.tsx`

**Step 1: `SpecSidebar` 增加未读圆点**

- Props 增加 `unreadSpecIds: ReadonlySet<string>`。
- Spec 标题行改为 `flex items-center gap-1.5`；未读时在标题旁渲染：

```tsx
{unreadSpecIds.has(spec.id) ? (
  <span
    data-testid="spec-unread-dot"
    className="h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-500"
    title="有新的智能解读"
    aria-label="有新的智能解读"
  />
) : null}
```

**Step 2: `App.tsx` 状态重构**

- `ActiveGeneration` 增加 `cancelRequested: boolean`；`EarlyEvents` 不变。
- 单 `generation` 改为 `generations: Record<string, ActiveGeneration>` + `generationsRef`，通过稳定的 `applyGenerations(next)` 同步更新 ref 与 state。
- 新增 `unreadSpecIds: Set<string>` 状态与 `markSpecUnread` / `clearSpecUnread`；新增 `specsRef` 供后台错误 Toast 取 Spec 标题。
- 删除 `activeRequestIdRef`、`cancelRequestedRef`、`fileSeqRef`、`recordSeqRef`；统一用 `viewSeqRef` 表示阅读区视图序号。
- 流式增量缓冲改为 `pendingChunksRef: Map<requestId, string>`，`flushChunks` 按 `requestId` 定位对应 Spec 条目追加内容；`done` / `error` 到达时删除该 `requestId` 的缓冲。

**Step 3: 事件路由与未读**

- `handleStreamChunk(event)`：用 `event.specId` 找条目，`requestId` 匹配则入缓冲并 50ms 批量刷新；条目存在但 `requestId` 不同则丢弃过期事件；无条目或仍 `awaitingStart` 时进入 `earlyEventsRef`（按 `requestId` 暂存）。
- `handleStreamDone(event)`：
  - 以 `event.record.specId` 找条目并校验 `requestId`；不匹配且无确定请求时存入 early。
  - 清除该请求缓冲并移除该 Spec 的生成条目。
  - 若 `specId !== selectedSpecIdRef.current`：`markSpecUnread(specId)`，不弹 Toast，不碰阅读区。
  - 若为当前选中 Spec：`setRecords` 置顶去重；若 `readerRef.current.kind === 'live'`，`viewSeqRef.current += 1`，清空文件选中，选中新记录并展示新解读；弹现有成功 Toast。
- `handleStreamError(event)`：
  - 同理匹配条目、清除缓冲并移除条目。
  - 若 `specId === selectedSpecIdRef.current`：若阅读区为 `live` 则 `viewSeqRef.current += 1` 并回到 `empty`；`cancelled` 提示「已停止生成，本次内容未保存」，否则 Toast 错误消息。
  - 后台 Spec：`cancelled` 不提示；非取消错误 Toast `「${title}」智能解读生成失败：${event.message}`，不标未读。

**Step 4: 自动打开与竞态**

- 抽出稳定 `useCallback` 的 `openFile(specId, file)` / `openRecord(specId, record, fallbackFile?)`：
  - 每次执行先 `const seq = ++viewSeqRef.current`，写入加载态；异步返回后校验 `seq === viewSeqRef.current` 且当前仍选中该 Spec，否则丢弃。
  - `openRecord` 的 `get` 失败：Toast 错误；若有 `fallbackFile` 则调用 `openFile(specId, fallbackFile)`；否则清空选中与阅读区并尝试刷新列表。
- `loadSpecContent(specId)` 开始：`loadSeqRef` 与 `viewSeqRef` 各递增，清空选中；若该 Spec 已有生成条目则阅读区立即置 `live`，否则 `empty`。
- `Promise.all([scanFiles, interpretations.list])` 返回且 `loadSeqRef`、当前选中仍匹配后更新 `files` / `records`；若 `viewEpoch !== viewSeqRef.current`（期间有手动打开/生成/停止等操作）则跳过自动打开。
- 否则调用 `resolveAutoOpenTarget({ generating: Boolean(generationsRef.current[specId]), records: nextRecords, files: nextFiles })`：
  - `live` → `applyReader({ kind: 'live' })`
  - `latest-record` → `void openRecord(specId, nextRecords[0], nextFiles[0] ?? null)`
  - `first-file` → `void openFile(specId, nextFiles[0])`
  - `empty` → 保持空状态。

**Step 5: 按 Spec 生成/停止/删除**

- `handleSelectSpec`：切换前 `clearSpecUnread(spec.id)`；切换仍调用 `loadSpecContent`。
- `handleSpecSaved`：选中保存后的 Spec 前清除其未读。
- 初始加载默认选中第一个 Spec；删除当前选中后落到剩余第一个 Spec 时清除其未读。
- `handleGenerate`：以 `selectedSpecIdRef.current` 为目标；若 `generationsRef.current[specId]` 已存在直接返回；`generationsRef` 中写入 `awaitingStart` 条目并置阅读区 `live`；`start` 失败清理该 Spec 的等待条目（仍选中且 live 时回 `empty`）并 Toast 错误；成功合并 `requestId` 等元信息、归并 early 事件；`cancelRequested` 为真时置 `stopping` 并 `cancel(requestId)`。
- `handleStopGeneration`：仅读取当前选中 Spec 的条目；置 `stopping: true, cancelRequested: true`；有 `requestId` 时调用 `cancel`；`awaitingStart` 阶段等 `start` 返回后补发取消。
- `handleSelectLive`：仅当当前选中 Spec 有生成条目时生效，递增 `viewSeqRef`。
- 删除解读记录清空阅读区时递增 `viewSeqRef`。
- `handleRequestDeleteSpec`：`generationsRef.current[spec.id]` 存在则阻止；删除确认后清除该 Spec 未读（若待删除的其它 Spec 有未读且未被选中则保留，删除勾选后随列表移除）。
- 派生 `selectedGeneration = selectedSpecId ? generations[selectedSpecId] ?? null : null`；`canGenerate = Boolean(selectedSpecId && selectedModel && selectedGeneration === null)`；生成中的按钮禁用原因置 `null`。
- 向子组件传参：
  - `SpecSidebar` 传 `unreadSpecIds`。
  - `InterpretationsPanel` 传 `generation={selectedGeneration}`。
  - `ReaderPane` 传 `liveContent={selectedGeneration?.content ?? ''}` 与 `liveMeta={selectedGeneration ? { modelName, startedAt, stopping } : null}`。

**Step 6: 验证**

Run: `npm run typecheck && npm test`
Expected: 全部通过。

Run: `npm run build`
Expected: 构建成功。

**Step 7: 提交**

```bash
git add src/renderer/src/App.tsx src/renderer/src/components/SpecSidebar.tsx
git commit -m "feat: 选中 Spec 自动打开阅读区并按 Spec 隔离生成状态"
```

---

## Task 4: E2E 扩展

**Files:**
- Modify: `tests/e2e/smoke.mjs`

**Step 1: Mock SSE 支持按 Spec 控制速度**

服务端根据 user prompt 是否包含 `SLOW_SPEC_MARKER` 使用较慢分片间隔（如 140ms），其余沿用全局 `delayMs`。

**Step 2: 自动打开断言**

- 步骤 1 添加 Spec 后等待自动打开首个文件 `design.md`（`reader-file-path` 与 `reader-content`）。
- 删除步骤 8 的解读后仍断言回到「欢迎使用 OpenSpec智能解读」且不显示导出按钮（无关断言保留在此）。

**Step 3: 新增多 Spec 场景**

在临时目录新增第二个 Spec 目录（含 `a.md` 与 `specs/notify/spec.md`，内容含 `SLOW_SPEC_MARKER`）与第三个空目录：

1. 添加空 Spec：自动打开欢迎空状态，文件数与历史数为 0。
2. 添加第二个 Spec：自动打开排序首个文件 `a.md`；再选回第一个 Spec：自动打开最新解读（模型名、生成时间、历史条数）。
3. 并发与独立停止：在第二个 Spec 开始慢速生成 → 切到第一个 Spec，确认第一个 Spec 的「智能解读」可点击且无「停止生成」；在第一个 Spec 快速生成完成，历史增加；切回仍在生成中的第二个 Spec，断言阅读区自动显示 `live-content` 与「停止生成」；点击「停止生成」后仅第二个 Spec 取消（无记录、无残留 `.md`），第一个 Spec 记录保留，Toast 含「已停止生成」。
4. 后台未读：清空 Toast；在第二个 Spec 快速开始慢速生成后立即切到第一个 Spec；等待第二个 Spec 列表项出现 `spec-unread-dot`，期间第一个 Spec 阅读区保持最新解读、历史不变且无成功 Toast；点击第二个 Spec 后未读圆点消失、自动打开最新解读并展示模型与时间。
5. 最终断言：三个 Spec 目录快照与开始前一致、控制台无错误。

**Step 4: 构建并跑 E2E**

Run: `npm run build && npm run test:e2e`
Expected: 全部通过。

**Step 5: 提交**

```bash
git add tests/e2e/smoke.mjs
git commit -m "test: E2E 覆盖自动打开、按 Spec 并发生成与未读标记"
```

---

## Task 5: 文档同步与最终校验

**Files:**
- Modify: `AGENTS.md`
- Modify: `README.md`
- Create: `docs/plans/2026-12-18-spec-auto-open-per-spec-generation.md`（本文件）

**Step 1: 更新红线**

`AGENTS.md` 第 5 节第 5 条「同一时间只允许一个活动的生成请求」改为：

- 每个 Spec 同一时间只允许一个活动生成请求（按 Spec 的 `BUSY` 守卫）；不同 Spec 可同时生成、互不干扰；生成期间该 Spec 禁用「智能解读」并展示「停止生成」；后台完成的解读在 Spec 列表标记未读并在选中后清除。
- 补充「选择 Spec 自动打开」优先级约定与合并失败不落盘、未读仅会话内。

**Step 2: 更新 README**

在功能特性、使用指南（选择 Spec 自动打开、按 Spec 生成/停止、未读圆点）与 E2E 步骤列表中同步说明。

**Step 3: 最终验证**

Run: `npm run typecheck && npm test && npm run build && npm run test:e2e`
Expected: 全部通过（不涉及打包配置，不执行 `dist:mac`）。

**Step 4: 提交**

```bash
git add AGENTS.md README.md docs/plans/2026-12-18-spec-auto-open-per-spec-generation.md
git commit -m "docs: 更新 Spec 自动打开与按 Spec 独立生成说明"
```
