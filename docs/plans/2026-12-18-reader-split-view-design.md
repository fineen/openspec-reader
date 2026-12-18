# 阅读区左右拆分对比 — 设计文档

- 日期：2026-12-18
- 状态：已评审确认
- 范围：阅读区支持左右两栏对比查看（Spec 原文 / 智能解读 / 实时生成），两栏独立滚动与关闭

> 注：其中「全局单阅读区状态」「拆分后所有打开固定进入右栏」「左栏不可打开新文档」等约定已被 `docs/plans/2026-12-18-reader-pane-workspaces-design.md` 取代。

## 1. 背景与目标

当前阅读区同一时间只能展示一个 `ReaderView`：打开新文件、解读记录或开始生成都会替换当前内容，无法把 Spec 文档与另一个 Spec 文档、或文档与解读报告并排对照。本次改动在现有阅读区上增加「左右拆分」模式。

### 目标

- 阅读区可拆分为左右两栏，最多两栏；拆分后左右两栏上下滚动互不影响。
- 点击拆分按钮时，当前已打开的文档保留在左栏，右栏为空态占位；拆分后所有新打开的文档/解读/实时视图始终更新右栏，左栏保持不动。
- 两栏均可关闭，关闭任意一栏后另一栏占满整个阅读区并回到单栏状态；只有一栏时不能关闭。
- 不修改主进程、IPC、存储与打包配置，不触碰原始 Spec 目录。

### 非目标

- 不支持 3 个及以上阅读区。
- 不实现左右宽度拖拽及比例记忆（固定 50/50），不做双栏同步滚动。
- 不提供左右互换按钮；左栏不支持再次打开其他文档（需关闭左栏后重新拆分）。
- 拆分状态不跨应用重启或刷新持久化，重启后恢复单栏。
- 不改变自动打开优先级、未读圆点、模型配置、提示词、PDF 导出主进程逻辑与外部链接安全策略。

## 2. 交互设计

### 2.1 拆分入口与布局

- 单栏且当前视图为 `file` / `interpretation` / `live` 时，`MetaBar` 右侧在「导出 PDF」之后显示「拆分」按钮（`data-testid="reader-split-button"`）。欢迎空状态（`empty`）不显示拆分按钮。
- 点击「拆分」：
  - 当前视图原样移到左栏（内容、加载状态与滚动位置保持）；左栏不可被新打开动作替换。
  - 右栏初始为 `empty` 状态，但渲染精简工具条（标题「对比阅读」+「关闭」按钮）与空态占位（`data-testid="reader-right-empty"`），提示从左侧选择文件、解读记录或开始生成以进行对比。
  - 左右各占阅读区宽度 50%，中间以细分隔线分隔；拆分按钮隐藏，左右工具条右侧各显示「关闭」按钮（`data-testid="reader-close-left"` / `reader-close-right"`）。
- 两栏各自维护独立滚动容器（保留 `scroll-area` 与 `data-testid="reader-scroll"`）。切换某一栏展示的文档时仅该栏滚动回顶部；左栏不被替换，滚动位置保持不变。

### 2.2 打开路由与中栏联动

- 拆分后所有「新打开」动作只写入右栏：
  - 左侧切换 Spec（含启动默认、添加/编辑保存后、删除当前 Spec 后落到下一个）触发的自动打开；
  - 点击文件列表中的文件；
  - 点击历史解读记录或实时条目；
  - 点击「智能解读」开始生成进入实时视图。
- 左栏仅在以下情况回到 `empty` 占位（仍保持左右结构并带关闭按钮）：左栏正在展示的解读记录被删除；左栏正在展示的文件所属 Spec 被删除；左栏展示的解读所属 Spec 被删除；左栏正在展示的实时生成失败或被停止。
- 中栏的选中高亮（文件 `selectedPath`、解读 `selectedRecordId`）只跟随「单栏 / 右栏」的打开动作；点击拆分时清空中栏选中高亮。
- 右栏空态占位在拆分状态下始终带有关闭按钮；单栏 `empty` 仍显示原欢迎空态，不渲染 `MetaBar`。

### 2.3 关闭与再次拆分

- 拆分状态下关闭任意一栏：
  - 关闭右栏：左栏内容成为唯一视图，占满阅读区，回到单栏状态。
  - 关闭左栏：右栏内容移动到唯一槽位并占满阅读区，回到单栏状态。
- 回到单栏后：若唯一视图非 `empty`，重新显示「拆分」按钮；不显示关闭按钮。单栏任何时候都不显示关闭按钮。
- 再次点击「拆分」时，当前唯一视图移到左栏、右栏重新变为空态占位，行为与首次拆分一致。
- 关闭正在加载的栏位时，递增该槽位视图序号，丢弃随后返回的过期异步结果。

### 2.4 实时生成

- 拆分模式下点击「智能解读」，右栏进入该 Spec 的实时流式视图，左栏保留原文档，用于「原文 vs 实时解读」对照。
- 两栏可同时展示不同 Spec 的实时视图（例如左栏保留 A 的实时视图，选中 B 后开始生成使右栏进入 B 的实时视图）。
- `done` / `error` 事件按 `specId` 扫描左右栏：所有展示该 Spec `live` 视图的栏按结果处理（成功替换为新解读；取消/失败回到空态占位），不依赖当前选中 Spec。
- 成功 Toast 与未读规则保持不变：仅当前选中 Spec 成功时弹 Toast；非当前选中 Spec 完成时仅在左侧列表标未读圆点，但仍更新正在展示其实时视图的栏位。

### 2.5 PDF 导出

- 每个非空栏自身 `MetaBar` 中的「导出 PDF」以该栏文档为导出目标：原文目标使用该栏视图携带的 `specId`，解读目标使用 `record.id`；不再使用当前选中 Spec。
- 导出中的状态按栏位记录，只有触发导出的栏显示「正在导出…」并禁用，另一栏按钮仍可点击；主进程仍只允许单个导出任务，并发时按现有错误提示 Toast。

## 3. 数据模型与状态编排

### 3.1 视图模型

`ReaderView`（定义于 `ReaderPane.tsx`）调整为：

```ts
export type ReaderView =
  | { kind: 'empty' }
  | { kind: 'file'; specId: string; relativePath: string; content: string; loading: boolean }
  | { kind: 'interpretation'; record: InterpretationRecord; content: string; loading: boolean }
  | { kind: 'live'; specId: string }
```

- `file` 携带 `specId`，用于导出 PDF 与删除 Spec 时清理。
- `live` 携带 `specId`，实时内容与元信息由该 `specId` 从 `generations` 读取，不再隐式绑定当前选中 Spec。

### 3.2 阅读区状态与纯函数

`App.tsx` 以如下状态管理阅读区：

```ts
interface ReaderState {
  split: boolean
  left: ReaderView
  right: ReaderView
}
```

- 单栏时使用 `left` 槽位，`right` 恒为 `{ kind: 'empty' }`；拆分时 `left` 为左栏、`right` 为右栏。
- 目标槽位统一为 `split ? 'right' : 'left'`。
- 抽取纯函数模块 `src/renderer/src/lib/readerPanes.ts` 承载状态变换，便于单测：
  - `canSplitReader(state)`：非拆分且 `left.kind !== 'empty'`；
  - `splitReader(state)`：非拆分且可拆分时保留 `left`、清空 `right`、置 `split = true`；
  - `targetPane(state)`：返回 `'right' | 'left'`；
  - `getPaneView(state, pane)` / `setPaneView(state, pane, view)`；
  - `closePane(state, pane)`：仅拆分状态生效，按 2.3 规则归位并置 `split = false`；关闭左栏时递增左槽位序号由调用方处理或返回所需序号信息；
  - `clearPaneViewsForRecord(state, recordId)`：将 `interpretation` 且 `record.id` 匹配的栏置为 `empty`；
  - `clearPaneViewsForSpec(state, specId)`：将 `file.specId` / `interpretation.record.specId` / `live.specId` 匹配的栏置为 `empty`；
  - `clearPaneViewsForLiveSpec(state, specId, fallback)` 或复用 `clearPaneViewsForSpec` 的实时分支，用于实时失败/停止。

### 3.3 竞态与选中态

- 原单一 `viewSeqRef` 拆为左右槽位各自的视图序号 `paneSeqRef: Record<PaneId, number>`。
- `openFile` / `openRecord` / `handleSelectLive` / `handleGenerate` / 自动打开打开动作均接收目标槽位或在 `split` 时取右栏：递增该槽位序号、立即写入加载态/实时态，异步返回后校验槽位序号一致才写入结果；导出等读取视图时使用 `getPaneView`。
- `loadSpecContent` 保持独立 `loadSeqRef` 保护文件与解读列表加载；自动打开前记录目标槽位的当前序号作为 epoch，异步返回后若槽位序号已变化或选中 Spec 已变化则丢弃过期自动打开。
- `selectedFilePath` / `selectedRecordId` 仅由目标为「单栏/右栏」的打开动作更新；拆分动作清空两者。
- 实时内容渲染：`ReaderPane` 接收 `liveContent` / `liveMeta`，由 `App` 依据该栏 `view.kind === 'live' ? generations[view.specId] : null` 提供。

### 3.4 事件与删除处理

- `handleStreamDone`：清理生成状态后，若 `event.record.specId === selectedSpecId` 则更新 `records` 列表；仅当该 Spec 为当前选中时弹成功 Toast，否则标记未读并返回（未读逻辑保持在栏位更新之后执行，确保左栏实时视图也能收到结果）。扫描左右栏，将 `live` 且 `specId === event.record.specId` 的栏替换为 `{ kind: 'interpretation', record: event.record, content: event.content, loading: false }`；若该栏正是原本的单栏实时槽位，同步清除 `selectedFilePath`/`selectedRecordId` 并选中新记录（保持现有单栏行为）。
- `handleStreamError`：扫描左右栏，将展示该 `specId` `live` 视图的栏置为 `empty`；Toast 与未读规则保持现有按选中 Spec 判断的逻辑。
- `handleConfirmDeleteRecord`：移除 `records` 列表项；扫描左右栏，将正在查看该记录的栏置为 `empty`；若被清理的是单栏/右栏，清除 `selectedRecordId`。
- `handleConfirmDeleteSpec`：删除后扫描左右栏，清理属于该 Spec 的原文/解读/实时视图；若删除的是当前选中 Spec，沿用现有加载下一个 Spec 的逻辑（拆分状态下自动打开进右栏）。
- `handleGenerate`：进入实时视图时，单栏写左槽位、拆分写右槽位；`handleSelectLive` 同理。
- 自动打开失败回退（`openRecord` 失败回退第一个文件）在目标槽位内完成。

## 4. 组件接口

- `ReaderPane` 改为受控单栏展示组件，不再假设自身是唯一阅读区：

```ts
interface ReaderPaneProps {
  pane: 'left' | 'right'
  view: ReaderView
  liveContent: string
  liveMeta: LiveMeta | null
  exporting: boolean
  canSplit: boolean
  canClose: boolean
  showEmptyPlaceholder: boolean
  onSplit: () => void
  onClose: () => void
  onExportPdf: () => void
}
```

- `App` 根据 `reader.split` 渲染一个或两个 `ReaderPane`，外层使用 flex 横向布局；拆分时每栏 `w-1/2 min-w-0`，中间使用细边框分隔。
- 单栏渲染时仍保留现有 `MetaBar` 隐藏逻辑（`empty` 不渲染工具条）；拆分状态下 `empty` 栏渲染精简工具条（含标题与关闭按钮）及空态占位。
- 单栏与左右栏分别用 `data-testid="reader-pane-left"` / `reader-pane-right` 包裹；内部 `reader-scroll`、`reader-content`、`reader-file-path`、`reader-model-name`、`reader-created-at`、`export-pdf-button` 等既有 `data-testid` 保留在各栏内部。单栏时 `reader-pane-left` 为唯一阅读区，兼容现有 E2E 选择器。
- 新增 `data-testid`：`reader-split-button`、`reader-close-left`、`reader-close-right`、`reader-pane-left`、`reader-pane-right`、`reader-right-empty`。
- `ReaderPane` 在 `view` 变化时将该栏滚动容器滚回顶部（`useEffect` 依赖视图标识，如 `view.kind` + 文件路径/记录 id/实时 specId）；左栏视图未变化时不触发。

## 5. 测试与验收

### 5.1 单元测试

新增 `tests/renderer/readerPanes.test.ts`，使用 Vitest（node 环境）：

- `canSplitReader`：空视图不可拆分；file / interpretation / live 单栏可拆分；已拆分不可再次拆分。
- `splitReader`：保留左栏、右栏为空、`split = true`。
- `targetPane`：单栏返回 `left`，拆分返回 `right`。
- `setPaneView` / `getPaneView`：左右独立写入互不影响。
- `closePane`：关闭右栏保留左栏并回到单栏；关闭左栏时右栏视图归位到左栏、右栏清空并回到单栏；非拆分状态关闭为无操作。
- `clearPaneViewsForRecord` / `clearPaneViewsForSpec`：命中左栏、右栏、两栏、未命中均正确，且不改变 `split` 标志。

### 5.2 E2E（`tests/e2e/smoke.mjs`）

在现有流程后增补拆分对比验证（使用临时 `OPENSPEC_READER_USER_DATA` 与本地 Mock SSE）：

1. 打开原文后显示拆分按钮；点击拆分后左栏保留原文、右栏显示 `reader-right-empty`，两栏宽度近似相等（允许 1px 误差），左右各有关闭按钮、拆分按钮隐藏。
2. 点击另一份文件 / 解读记录 / 切换 Spec 自动打开，仅右栏更新，左栏文件路径与内容保持不变；中栏选中高亮跟随右栏。
3. 左右栏独立滚动：分别设置左右 `reader-scroll` 的 `scrollTop`，右栏滚动不影响左栏；切换右栏文档后右栏回到顶部、左栏保持原滚动位置。
4. 关闭右栏后左栏占满、显示拆分按钮且无关闭按钮；再次拆分后原文档在左、右栏空态；关闭左栏后右栏文档占满并回到单栏。
5. 拆分下开始生成：右栏进入实时视图、左栏保留原文，完成后右栏变为解读；删除左栏正在查看的记录或 Spec 后左栏回到空态占位，仍保留左右结构。
6. 现有冒烟步骤（单栏自动打开、PDF 导出、未读圆点、原始 Spec 目录快照一致性、控制台无错误）全部保持通过。

### 5.3 验证命令

- `npm run typecheck`
- `npm test`
- `npm run build`
- `npm run build && npm run test:e2e`

不改打包配置与主进程，无需执行 `npm run dist:mac*`。

## 6. 风险与边界

- **异步竞态**：右栏频繁切换文档/自动打开时，必须按槽位序号丢弃过期结果，避免旧文件内容覆盖新视图。
- **跨 Spec 左栏**：左栏可能长期展示非当前选中 Spec 的文档，所有导出、删除清理与实时事件都必须使用视图自身的 `specId`，不得依赖 `selectedSpecId`。
- **E2E 选择器兼容**：拆分后会有两个 `reader-content` / `export-pdf-button`，新增断言必须限定在 `reader-pane-left` / `reader-pane-right` 内；单栏旧断言保持唯一匹配。
- **窗口最小宽度**：主窗口 `minWidth: 1080`，拆分后每栏较窄时保持 `min-w-0` 与内容自适应，不产生横向溢出。
