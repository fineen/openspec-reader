# 阅读区分栏按 Spec 独立工作区与选中栏位 — 设计文档

- 日期：2026-12-18
- 状态：已评审确认
- 范围：左右拆分下支持选中阅读区并路由新打开的文档；每个 Spec 独立记忆自己的分栏工作区（仅本次运行内）
- 关联：`docs/plans/2026-12-18-reader-split-view-design.md`（本设计调整其中「全局单阅读区状态」「拆分后所有打开固定进右栏」「左栏不可打开新文档」的约定）

## 1. 背景与目标

现有左右拆分只有一个全局阅读区状态：拆分后当前文档保留在左栏，所有新打开的文档、解读、实时生成都固定进入右栏。用户无法在左栏更换文档，也无法让不同 Spec 各自保留一套左右对比布局；切换到另一个 Spec 时会沿用同一份左右栏内容。

### 目标

- 左右拆分时，鼠标左键点击哪个阅读区就选中哪个阅读区；后续点击文件、解读、实时条目或开始「智能解读」都在选中栏打开，另一栏保持不动。
- 选中栏有明确但不影响布局的边框效果（2px 内描边）；只在拆分状态存在选中概念。点击「拆分」时自动选中右栏。
- 每个 Spec 独立记忆一套工作区：是否拆分、当前选中栏、左右两栏当前展示的视图；切换 Spec 后恢复该 Spec 的工作区，互不覆盖。
- 中栏的文件/解读/实时选中高亮跟随选中栏当前展示的文档，保证高亮与「新内容将进入哪一栏」一致。
- 不修改主进程、IPC、存储、提示词、PDF 主进程逻辑与打包配置，不触碰原始 Spec 目录。

### 非目标

- 不再支持同一屏左栏显示 Spec A、右栏显示 Spec B：每个 Spec 的工作区只展示该 Spec 自己的原文、解读与实时生成。
- 工作区不跨应用重启或刷新持久化，不写入 `userData`；不记忆每个 Spec 的滚动位置（切回时回到顶部）。
- 仍不支持 3 个及以上阅读区、左右宽度拖拽、双栏同步滚动、左右互换。
- 不新增键盘快捷选中（本迭代仅鼠标主键点击）。
- 不改变自动打开优先级（实时生成 → 最新解读 → 第一个文件）、未读圆点、成功/失败 Toast 规则、模型与提示词配置、PDF 导出安全边界与外部链接策略。

## 2. 数据模型与工作区语义

### 2.1 单个工作区：`ReaderState`

```ts
interface ReaderState {
  split: boolean
  activePane: PaneId // 'left' | 'right'
  left: ReaderView
  right: ReaderView
}
```

- `ReaderView` 保持不变（`empty` / `file` / `interpretation` / `live`）。
- 不变量：单栏（`split = false`）时 `activePane = 'left'` 且 `right = empty`；拆分（`split = true`）时 `activePane` 为 `'left'` 或 `'right'`。
- 只有拆分时 `activePane` 参与路由；单栏目标栏固定为左栏。
- `activePane` 与视图内容相互独立：切换选中栏不替换、不清空、不滚动任何视图；视图被清理/关闭/删除后选中栏仍保留（该栏变为空栏，等待下一次打开）。

### 2.2 按 Spec 保存工作区

- `App` 以 `specId -> ReaderState` 的映射保存已初始化的工作区；另有当前正在显示的工作区作为界面状态。
- 每个 Spec 的工作区只包含该 Spec 的文档视图，左右栏均从该 Spec 的文件、解读记录、实时生成中选择。
- 切换 Spec 时先保留当前工作区，再激活目标 Spec：
  - **首次访问**（尚无已初始化工作区）：按现有优先级自动打开到单栏左栏；若当前无任何可自动打开内容，初始化并保存为空单栏。
  - **再次访问**：直接恢复拆分结构、左右栏内容、选中栏与空栏位置，不重新自动打开，也不把空栏替换为默认文档。
  - 切回已访问 Spec 时滚动回顶部（不记忆滚动位置）。
- 工作区仅在本次运行内保存；应用启动或渲染进程刷新后全部清空，回到首访流程。

### 2.3 生命周期与边界操作

| 操作 | 工作区行为 |
| --- | --- |
| 启动并选中首个 Spec | 首访流程：自动打开到单栏左栏 |
| 点击未访问过的 Spec | 首访流程 |
| 点击已访问过的 Spec | 恢复其工作区，仅刷新中栏文件/解读列表 |
| 添加 Spec 成功 | 新 Spec 首访流程，并切换到该 Spec |
| 编辑 Spec 保存成功 | 删除该 Spec 旧工作区，重新走首访流程（延续现有「保存后重新加载并自动打开」） |
| 删除当前 Spec | 删除其工作区；落到下一个 Spec 时优先恢复其已初始化工作区，没有则走首访流程；无剩余 Spec 时回到欢迎空状态 |
| 删除非当前 Spec | 仅删除其工作区，不影响当前工作区 |
| 重启或刷新 | 清空全部工作区 |
| 删除解读记录 | 清理所有工作区中展示该记录的栏位为空栏，不改变拆分与选中栏 |
| 删除 Spec | 其工作区整体移除；其他 Spec 工作区不受影响 |

### 2.4 首次访问与快速切换

- 首次访问在文件/解读列表未返回前，不留下「未初始化但已持久到内存映射」的空工作区：用户在此期间切换到其他 Spec 时丢弃本次自动打开，再次进入该 Spec 重新走首访流程。
- 若列表返回前用户已经手动打开文件/解读/实时、开始生成或拆分，则视为已手动操作：以用户操作为准，放弃待执行的自动打开并保存该工作区。
- 自动打开完成、或用户手动操作使工作区非首次后，该工作区标记为已初始化。
- 中栏列表异步返回后仍校验「当前加载序号 + 当前选中 Spec」；过期响应不写入列表，也不触发自动打开。

## 3. 选中交互与视觉

### 3.1 选中规则

- 只在 `split = true` 时存在选中的阅读区；单栏时点击阅读区不产生选中状态，目标栏始终为左栏。
- 点击「拆分」：当前视图留在左栏，右栏为空态占位，`activePane` 置为 `'right'`，右栏立即呈现选中效果。
- 拆分状态下，鼠标左键在某一阅读区任意位置按下即选中该栏：正文、空白区、工具条、滚动条、Markdown 链接均生效。右键不改变选中。
- 点击栏内按钮（导出 PDF、关闭）时先选中该栏，再执行按钮动作。
- 选中只改变 `activePane`，不改变两栏内容、不滚动、不打断文字选择/复制，也不触发打开动作。
- 每份工作区独立记忆自己的选中栏：在 Spec A 选中左栏，切到 Spec B（默认由拆分动作选右栏或恢复 B 自己的选择），再切回 A 仍选中左栏。
- 关闭任意一栏回到单栏后选中概念失效；再次拆分重新默认选中右栏。

### 3.2 视觉与可访问性

- 选中栏使用不占布局的 2px 内描边（indigo，`ring-2 ring-inset` 或等效阴影），左右仍保持 50/50 宽度，不产生位移；未选中栏不显示描边。
- `ReaderPane` 接收 `selected` 与 `onSelect`：拆分时 `section` 带 `data-selected="true" | "false"`，仅在主键 `pointerdown` 时调用 `onSelect`。
- 不改动工具条底色，选中效果仅用内描边，避免视觉噪声。
- 空态占位文案按栏位选中状态区分：
  - 选中的空栏：`当前已选中此栏，点击文件、历史解读、实时条目或「智能解读」将在此栏打开`。
  - 未选中的空栏：`点击此栏选中后，新打开的内容会显示在这里`。
  - 单栏欢迎空状态保持不变。
- 既有 `data-testid`（`reader-pane-left` / `reader-pane-right`、`reader-scroll`、`reader-content`、`export-pdf-button`、`reader-close-left/right`、`reader-split-button` 等）全部保留；新增 `data-selected` 用于断言。

## 4. 打开路由、中栏联动与异步一致性

### 4.1 目标栏规则

- `targetPane(state) = state.split ? state.activePane : 'left'`。
- 拆分后所有打开动作写入当前选中栏：点击文件、点击历史解读、点击实时条目、开始「智能解读」进入实时视图，以及同工作区内失败回退的打开。
- 首访自动打开发生在单栏阶段，因此进入左栏。
- 选中左栏后上述操作只更新左栏，右栏保持不动；选中右栏后只更新右栏。另一栏的内容、滚动位置和导出状态不受影响。
- 新打开的文档渲染到目标栏时，仅该栏按视图标识变化滚回顶部；另一栏不滚动。

### 4.2 中栏高亮派生

- 中栏高亮不再单独存储，而是由当前工作区的目标栏（即选中栏）当前视图计算：
  - 视图为 `file`（含加载中）：文件高亮该 `relativePath`，解读不高亮；
  - 视图为 `interpretation`（含加载中）：解读高亮该 `record.id`，文件不高亮；
  - 视图为 `live`：实时条目高亮（`liveSelected`）；
  - 视图为 `empty`：文件与解读均不高亮。
- 点击选中另一栏时，中栏高亮立即切到该栏当前文档；选中栏为空则清空高亮。
- 该规则同时适用于单栏与拆分，删除记录、关闭栏位、切换 Spec 恢复工作区后高亮自然一致，不保留独立的 `selectedFilePath` / `selectedRecordId` 状态。

### 4.3 异步读取与失败回退

- 每次打开动作捕获「所属 `specId` + 实际目标栏 + pending 视图对象」，只更新该 Spec 工作区的该栏位。
- 结果返回时校验：
  - 该 Spec 工作区仍存在（Spec 未被删除）；
  - pending 视图仍存在于工作区中（未被新打开动作替换、未被关闭/清理）；
  - 否则丢弃结果，不写任何栏位、不弹额外 Toast。
- 仅切换选中栏或切换到其他 Spec 不使请求过期：结果仍写回原 Spec 工作区的原栏位；若该 Spec 当前正在显示则刷新界面，否则留在后台工作区，切回后可见。
- 读取失败：Toast 提示，将 pending 视图置为 `empty`；若清理的是选中栏，中栏高亮随之为空。
- 解读读取失败需要回退第一个文件时，回退文件写回原目标栏（即使此时选中栏已经改变），不写当前选中栏。
- 读取进行中切换 Spec 时，原 Spec 工作区的 pending 视图仍在，返回后正常完成；首访自动打开仍遵守第 2.4 节的加载序号与当前选中校验。

### 4.4 实时生成

- 开始「智能解读」将当前选中 Spec 的实时视图写入当前工作区目标栏；用户可继续选中另一栏查看/打开其他文档，不改变正在生成的目标栏。
- 生成过程中切换 Spec：原 Spec 工作区的 `live` 视图保留在其原栏位；`done` 按 `event.record.specId`、`error` 按 `event.specId` 更新对应 Spec 的工作区，不依赖当前选中 Spec。
  - 成功：所有展示该 Spec `live` 的栏替换为该解读记录；当前选中该 Spec 时按现有规则弹成功 Toast，否则仅标未读圆点。
  - 失败或取消：对应 `live` 栏回到 `empty`；Toast 与未读规则保持现有逻辑（后台生成失败带 Spec 标题的错误 Toast、不标未读）。
- 停止生成仍只针对当前选中 Spec；开始失败（IPC 未启动）时清理该次 `live` 视图。
- 生成完成/失败清理栏位后，选中栏保持不变；中栏高亮由派生规则自动更新。

### 4.5 删除与 PDF 导出

- 删除解读记录：在全部工作区中把展示该记录的 `interpretation` 栏置为空栏；拆分与选中栏保持不变。若被删除的是选中栏当前记录，中栏高亮随派生规则清空，选中栏仍是空栏，可直接继续打开新内容。
- 删除 Spec：移除该 Spec 的工作区，其他 Spec 工作区中的视图不清理（每个工作区只含自身 Spec 文档）。
- PDF 导出仍针对触发按钮所在栏的文档，不受选中栏影响；忙碌态按「`specId` + 栏位」记录，在 Spec A 导出时切到 Spec B，B 的相同栏位不会错误显示「正在导出…」；导出结束（含失败、取消）清理对应忙碌标记。

## 5. 实现结构

### 5.1 `src/renderer/src/lib/readerPanes.ts`

- `ReaderState` 增加 `activePane: PaneId`；`createReaderState()` 返回 `{ split: false, activePane: 'left', left: empty, right: empty }`。
- `splitReader(state)`：可拆分时返回 `{ split: true, activePane: 'right', left: state.left, right: empty }`。
- 新增 `selectPane(state, pane)`：非拆分或已选中该栏时原样返回；拆分时返回 `{ ...state, activePane: pane }`，不修改视图。
- `targetPane(state)` 改为 `state.split ? state.activePane : 'left'`。
- `closePane` 关闭右栏或左栏后均设 `split: false`、`activePane: 'left'`，视图归位规则不变。
- `getPaneView` / `setPaneView` / `replaceViewEverywhere` / `findViewPane` 及按记录/Spec/实时清理函数保持纯函数，并保留 `activePane`。

### 5.2 新增 `src/renderer/src/lib/readerWorkspaces.ts`

承载按 Spec 的纯函数工作区集合操作，便于单测：

- 读取/判断某 `specId` 是否存在工作区；
- 获取或创建空白工作区；
- 更新指定 `specId` 工作区（不存在或未变化时返回原映射）；
- 删除指定 `specId` 工作区；
- 跨全部工作区应用视图清理（用于删除解读记录）。

所有操作不可变返回新映射，不修改入参。

### 5.3 `App.tsx` 状态编排

- 维护当前可见工作区 `reader` / `readerRef`，以及 `workspacesRef`（`specId -> ReaderState`）作为唯一事实来源；统一通过「按 specId 更新工作区」的 helper 写入：
  - 始终写回 `workspacesRef`；
  - 仅当 `specId` 等于当前选中 Spec 时同步更新可见 `reader` 与 `readerRef`。
- 任何异步回调（读文件、读解读、实时开始/结束、导出忙碌、删除）都按捕获的 `specId` 更新，禁止依赖 `readerRef` 代表其他 Spec。
- 激活逻辑与列表加载逻辑分离：已初始化工作区只恢复并加载中栏列表；首访工作区在加载列表后按第 2.4 节校验并自动打开，具体见第 2.3、2.4 节。
- 中栏高亮的 `selectedFilePath` / `selectedRecordId` / `liveSelected` 全部改为派生值，移除对应独立状态与手动同步。
- 导出忙碌状态由 `Record<PaneId, boolean>` 改为按 `specId` 分组（如 `Record<string, Partial<Record<PaneId, boolean>>>`），并保留 ref 供并发守卫与异步回写。
- 删除解读记录通过 `workspacesRef` 全量映射清理并同步可见工作区；删除 Spec 移除映射；流式 `done` / `error` 按事件 `specId` 更新对应工作区。

### 5.4 `ReaderPane.tsx`

- props 新增 `selected: boolean`、`onSelect: () => void`。
- 拆分状态由 `App` 传入 `selected={reader.split && reader.activePane === pane}`；`onSelect` 调用 `selectPane` 更新当前工作区。
- `section` 在 `onPointerDown` 判断主键（`event.button === 0`）后调用 `onSelect`，不阻止默认行为，保证文字选择、滚动和链接正常。
- 选中时附加内描边类名与 `data-selected`；单栏也输出 `data-selected="false"`，不显示描边。
- `PaneEmptyPlaceholder` 根据 `selected` 与拆分状态选择第 3.2 节的文案；滚动重置仍只依赖 `viewKey`。

## 6. 测试与验收

### 6.1 单元测试

- 更新 `tests/renderer/readerPanes.test.ts`：
  - 初始 `activePane = 'left'`；`splitReader` 保留左栏、清空右栏、`split = true`、`activePane = 'right'`。
  - `selectPane`：拆分下左右切换、重复选中同一栏返回原对象、单栏下无操作；不改变左右视图与 `split`。
  - `targetPane`：单栏恒为 `'left'`，拆分下随 `activePane` 变化。
  - `closePane` 关闭左/右后回到单栏且 `activePane = 'left'`，视图归位不变。
  - 拆分下写入视图按 `targetPane` 命中选中栏；按记录/Spec/实时清理后 `activePane` 保持。
- 新增 `tests/renderer/readerWorkspaces.test.ts`：
  - 获取/创建/更新/删除工作区互不影响其他 Spec，未变化时返回原映射，不修改入参。
  - 跨工作区清理指定解读记录：命中多栏或未命中均正确，且不改变拆分与选中栏。
  - 工作区存在性判断覆盖空工作区（已初始化但为空）与不存在两种状态。
- 既有 `tests/renderer/autoOpen.test.ts` 保持通过。

### 6.2 E2E（`tests/e2e/smoke.mjs`，本地 Mock SSE + 临时 `OPENSPEC_READER_USER_DATA`）

1. **默认选中与选中切换**：拆分后右栏 `data-selected="true"`、左栏 `false`，右栏空态占位为选中态文案；点击左栏正文/空白/工具条后左栏选中、右栏取消选中，反之中栏高亮跟随选中栏当前文档。
2. **按选中栏路由**：选中左栏后点击另一文件、解读记录或实时条目，仅左栏更新，右栏内容不变；再选中右栏点击另一文档，仅右栏更新，左栏不变；各栏独立滚动与顶部重置规则保持。
3. **按 Spec 恢复工作区**：Spec A 拆分并放置左右文档、选中左栏；切到 Spec B 为独立首访/自有分栏；切回 A 恢复拆分、左右内容、选中左栏与中栏高亮；再切回 B 恢复 B 自己的布局。切回时滚动回顶部。
4. **编辑与删除**：编辑保存 A 后 A 重置为单栏并自动打开；删除当前 Spec 后落到下一个 Spec 优先恢复其已记住工作区；删除展示在选中栏的解读记录后该栏为空且仍保持选中，再次点击其他文档进入该栏。
5. **拆分内生成**：选中左栏开始生成，实时与完成后的解读进入左栏，右栏保留；生成过程中切到其他 Spec 再切回，规则与新工作区语义一致；未读圆点与 Toast 规则不回归。
6. **回归**：原有单栏自动打开、PDF 按栏导出、未读圆点、原始 Spec 目录快照一致性、控制台无错误全部保持通过；原拆分测试中「跨 Spec 保留左栏」「切 Spec 自动覆盖右栏」等依赖全局单工作区的断言按本设计更新。

### 6.3 验证命令

- `npm run typecheck`
- `npm test`
- `npm run build`
- `npm run test:e2e`（在 `npm run build` 之后）

不改主进程与打包配置，无需运行 `npm run dist:mac*`。

## 7. 风险与边界

- **状态分叉**：可见工作区与按 Spec 映射必须经统一 helper 写入，避免只更新其一；中栏高亮全部派生，消除此前独立状态在切 Spec 后错位的问题。
- **异步写错 Spec/栏位**：所有异步回调以捕获的 `specId`、原目标栏与 pending 视图为准；切换选中栏或切换 Spec 不应丢弃请求，只有视图被替换、栏关闭或 Spec 删除才丢弃。
- **首访竞态**：列表未返回前切走不得留下未初始化空工作区；用户先手动打开时必须放弃自动打开。
- **后台事件**：`done` / `error` 必须按事件 `specId` 更新对应工作区，不能只更新当前可见工作区；后台成功/失败 Toast 与未读逻辑保持原规则。
- **导出忙碌态**：按 Spec + 栏位隔离，并在成功、失败、取消、异常及工作区被删除时可靠清理，避免按钮永久禁用。
- **内存**：工作区随访问过的 Spec 增长，仅保存当前会话的视图对象（含已读 Markdown 内容），不持久化；删除 Spec 时同步释放其工作区。
- **E2E 选择器**：拆分下同一 `data-testid` 在左右栏各有一份，断言必须限定在 `reader-pane-left` / `reader-pane-right` 内，并用 `data-selected` 区分选中栏。
