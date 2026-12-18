# Spec 自动打开与按 Spec 独立生成解读 — 设计文档

- 日期：2026-12-18
- 状态：已评审确认
- 范围：选择 Spec 时自动打开阅读区内容；智能解读生成、停止与未读提示按 Spec 隔离

## 1. 背景与目标

当前应用在切换 Spec 时仅清空阅读区，需要用户手动点击文件或历史记录；同时主进程只维护一个全局活动生成请求，任一 Spec 生成中都会阻塞其他 Spec，且「智能解读中…」与「停止生成」是全局状态。本次改动让阅读区在选中 Spec 后自动呈现最有用的内容，并让多个 Spec 可以独立并行地生成智能解读。

### 目标

- 选择 Spec（启动默认选中第一个、点击左侧列表、添加/编辑保存后、删除当前 Spec 后落到下一个）时，统一按规则自动打开阅读区内容。
- 每个 Spec 同一时间最多只有一个智能解读生成请求；不同 Spec 可同时生成、互不阻塞、互不干扰。
- 「智能解读中…」「停止生成」、实时条目与阅读区实时视图只反映当前选中 Spec 的状态；停止只取消当前选中 Spec 的请求。
- 后台（非当前选中）Spec 生成成功时，在左侧 Spec 列表该项显示会话内未读圆点，不弹成功 Toast；选中该 Spec 后清除未读。
- 不修改原始 Spec 目录，不新增非 `userData` 写路径，不向渲染进程暴露 API Key，不降低 Electron 安全基线。

### 非目标

- 未读状态不跨应用重启持久化（仅保存在渲染进程内存）。
- 不新增取消/排队/优先级调度；不限制不同 Spec 使用同一模型配置并发生成。
- 不改变读取历史记录失败、删除解读记录、删除 Spec 的现有行为（除删除守卫收窄为按 Spec 判断）。
- 不改变提示词、模型配置、PDF 导出与打包配置。

## 2. 交互设计

### 2.1 自动打开规则

任一导致「选中某个 Spec」的入口都调用统一的 Spec 内容加载流程，按以下优先级决定阅读区视图：

| 优先级 | 条件 | 阅读区展示 | 中栏选中态 |
| --- | --- | --- | --- |
| 1 | 该 Spec 正在生成智能解读 | 实时流式视图（`live`） | 置顶实时条目高亮 |
| 2 | 该 Spec 已有解读记录 | 最新一条解读（`createdAt` 倒序，与 `listInterpretations` 一致） | 该历史记录高亮 |
| 3 | 该 Spec 有 Markdown 文件 | 按相对路径排序的第一个文件（直接复用 `scanFiles` 顺序） | 该文件高亮 |
| 4 | 既无生成、无解读、无文件 | 现有「欢迎使用 OpenSpec智能解读」空状态 | 无 |

- 自动打开加载中沿用现有阅读区加载态（文件「正在读取文件…」、记录「正在加载解读记录…」）；加载失败时 Toast 展示主进程错误。
- 最新解读读取失败（如本地 `.md` 丢失）时，回退尝试打开第一个 Spec 文件；没有文件则回到空状态。
- 竞态保护：快速切换 Spec，或自动打开异步加载期间用户手动点击其他文件/历史记录/实时条目/开始生成，均以用户最新操作为准，过期异步结果直接丢弃。

### 2.2 按 Spec 隔离的生成状态

- **生成中**：当前选中 Spec 有活动生成时，「智能解读」按钮显示「智能解读中…」并禁用，旁边显示「停止生成」（停止中显示「停止中…」并禁用）；历史区顶部显示该 Spec 的实时条目。其他 Spec 的按钮不受影响。
- **并行生成**：在 Spec A 生成中切换到 Spec B，B 可正常点击「智能解读」开始自己的生成；两个 Spec 各自的流式内容、完成/失败结果独立更新。
- **停止生成**：只作用于当前选中 Spec 的活动请求；若在 `start` 尚未返回（`awaitingStart`）时点击停止，记录该 Spec 的取消意图，`start` 返回后立即调用取消。
- **切回正在生成的 Spec**：自动进入其实时流式视图（见 2.1 优先级 1）。
- **当前选中 Spec 生成成功**：沿用现有成功 Toast「智能解读已生成，解读记录已保存到本地」；历史列表置顶新记录；仅当阅读区仍处于该 Spec 的实时视图时自动切换到新解读，若用户正在查看该 Spec 的其他文件或旧记录则不打断当前阅读。
- **后台 Spec 生成成功**：不弹成功 Toast，仅将该 Spec 标记为未读；不切换当前选中 Spec、不打断当前阅读区。
- **后台 Spec 生成失败**（非取消）：弹出带 Spec 标题的错误 Toast（如「Spec 标题」生成失败提示），不标未读；取消类事件不提示。
- **未读标记**：左侧 Spec 列表项显示小圆点（`data-testid="spec-unread-dot"`，`aria-label` 说明「有新的智能解读」）；选中该 Spec 后立即清除。删除 Spec 时同步清除其未读标记。未读仅保存在会话内。
- **删除 Spec 守卫**：仅当被删除的 Spec 自身正在生成时阻止删除（沿用现有提示）；删除其他 Spec 不影响后台生成；删除当前选中 Spec 后落到剩余第一个 Spec 并按自动打开规则加载。
- **删除解读记录**：保持现有行为；正在生成的 Spec 删除旧记录不影响生成与最终落盘。

## 3. 架构与数据流

```
渲染进程 App.tsx
  ├─ generations: Record<specId, ActiveGeneration>   // 每 Spec 独立生成状态
  ├─ unreadSpecIds: Set<specId>                      // 会话内未读标记
  ├─ viewSeqRef                                       // 统一视图序号，丢弃过期异步打开结果
  ├─ resolveAutoOpenTarget()（纯函数）               // 决策：live > latest-record > first-file > empty
  └─ 事件处理（按 requestId + specId 归属到 Spec 条目）
        ▲ interpretations:chunk / done / error（payload 带 specId）
        │
主进程 interpretationService
  ├─ activeBySpec: Map<specId, ActiveRequest>
  │    { requestId, specId, controller }
  ├─ start：校验 Spec → 同步占位 → resolveModel/扫描/读取 → 调度流式任务
  │    同 Spec 已占位 → BUSY；启动前失败 → 清理占位
  ├─ cancel(requestId)：按 requestId 找到条目并 abort
  └─ dispose()：中止全部条目并清空
```

### 3.1 主进程：按 Spec 隔离并发

修改 `src/main/services/interpretationService.ts`（仍禁止 import `electron`）：

- 将单活动字段替换为 `Map<specId, ActiveRequest>`，`ActiveRequest` 包含 `requestId`、`specId`、`controller`。
- `start(input)`：
  - `disposed` 检查保持不变；`getSpec(input.specId)` 校验 Spec 存在后，若该 `specId` 已有活动条目，抛出 `BUSY`（文案：「该 Spec 已有解读正在生成，请先停止或等待完成」）。
  - 在 `getSpec` 后、任何 `await` 之前生成 `requestId` 并同步写入 Map 占位，防止同一 Spec 的并发 `start` 同时穿过检查。
  - 后续 `resolveModel`、扫描/读取文件任一步失败时，仅当 Map 中仍是本次 `requestId` 时删除占位后抛出。
  - 流式任务内，清理/占位比对均以 `requestId` + `specId` 为准；最终保存记录与事件推送不受其他 Spec 的并发任务影响。
- `cancel(requestId)`：在 Map 中找到 `requestId` 对应条目并 `abort()`，返回是否命中；只影响该条目。
- `dispose()`：标记 `disposed`，遍历 Map 中止全部控制器并清空。
- 事件 payload：
  - `InterpretationChunkEvent` 增加 `specId`；
  - `InterpretationErrorEvent` 增加 `specId`；
  - `InterpretationDoneEvent` 已通过 `record.specId` 携带归属，保持不变。
  - 通道名沿用 `interpretations:chunk` / `interpretations:done` / `interpretations:error`，不新增 IPC 通道。
- 主进程 `src/main/ipc.ts` 无需新增 handler；现有 `broadcast` 继续向所有窗口发送事件。

### 3.2 渲染进程：状态表与自动打开编排

- **生成状态**：`App.tsx` 将单个 `generation` 替换为 `generations: Record<string, ActiveGeneration>`；`selectedGeneration = selectedSpecId ? generations[selectedSpecId] ?? null : null`。`ActiveGeneration` 增加每 Spec 的取消意图字段（如 `cancelRequested`）与 `awaitingStart`。
- **流式增量**：按 `requestId` 分桶缓冲增量（约 50ms 批量刷新），刷新时只更新对应 Spec 条目；早于 `start` 返回的 `chunk` / `done` / `error` 仍按 `requestId` 暂存，`start` 返回后再归并到对应 Spec 条目，不依赖当前选中项。
- **事件路由**：
  - `chunk` / `error`：先按 `requestId` 匹配 `generations` 条目（并用 `specId` 校验）；未匹配且属于等待中的 `requestId` 时进入早期事件缓冲。
  - `done`：用 `event.record.specId` 与 `requestId` 定位对应条目并清理；若该 Spec 非当前选中 → 加入 `unreadSpecIds`；若为当前选中 → 更新 `records`，并在阅读区为该 Spec 实时视图时切到新解读；成功 Toast 仅当前选中 Spec 弹出。
  - `error`：定位对应条目并清理；当前选中 Spec 走现有取消/错误提示与实时视图回退空状态；后台 Spec 仅在非取消错误时弹带 Spec 标题的错误 Toast。
- **自动打开**：
  - 抽出纯函数（如 `src/renderer/src/lib/autoOpen.ts` 的 `resolveAutoOpenTarget({ generating, records, files })`）返回 `'live' | 'latest-record' | 'first-file' | 'empty'`，便于单测。
  - 复用统一的 `openFile` / `openRecord` 异步加载函数（现有 `handleSelectFile` / `handleSelectRecord` 的加载与失败处理逻辑），用单一 `viewSeqRef` 视图序号替代分散的文件/记录序号：每次打开动作递增序号，异步返回后校验序号与当前选中 Spec，不一致则丢弃。
  - `loadSpecContent(specId)` 并行获取文件列表与解读列表后，依据 `resolveAutoOpenTarget` 决定：生成中直接进入 `live`；最新记录走 `openRecord`（失败回退第一个文件）；第一个文件走 `openFile`；否则设置空视图。空内容时选中态清空。
- **未读**：`unreadSpecIds` 为 `Set<string>`；在 `handleSelectSpec`、初始默认选中、保存 Spec 后选中、删除当前 Spec 后自动选中时清除对应标记；`SpecSidebar` 接收 `unreadSpecIds` 并渲染未读圆点。
- **组件接口**：
  - `InterpretationsPanel` 传入当前选中 Spec 的 `selectedGeneration`（行为与现有单 Spec 逻辑一致，`canGenerate` 改为 `selectedSpecId && selectedModel && selectedGeneration === null`）。
  - `ReaderPane` 的 `liveContent` / `liveMeta` 取自 `selectedGeneration`。
  - `SpecSidebar` 新增未读标记能力。

### 3.3 IPC 契约变更

仅扩展事件 payload 类型（`src/shared/types.ts`）：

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

- 不新增 IPC 通道或 preload API；`cancel` 仍以 `requestId` 为参数。
- `StartInterpretationResult`、`InterpretationRecord` 等结构不变。

## 4. 错误处理与边界情况

| 场景 | 处理 |
| --- | --- |
| 同一 Spec 生成中再次 `start` | 前端按钮已禁用；主进程返回 `BUSY`，前端清理该 Spec 等待条目并 Toast 错误 |
| `start` 立即失败（无文件、Spec/模型不存在、BUSY） | 清理该 Spec 占位与前端等待条目；若阅读区是该 Spec 实时视图则回空状态；Toast 错误 |
| `awaitingStart` 阶段点「停止生成」 | 置该 Spec `stopping` 并记录取消意图；`start` 返回后立即取消该 `requestId`，不产生记录 |
| 后台 Spec 生成成功 | 不弹 Toast，加入未读集合；选中该 Spec 后清除并按规则打开 |
| 后台 Spec 生成失败 | 弹带 Spec 标题的错误 Toast，不标未读 |
| 当前 Spec 停止生成或失败 | 取消提示「已停止生成，本次内容未保存」/ 错误 Toast；实时视图回到欢迎空状态；不落盘 |
| 选中 Spec 正在生成 | 自动展示实时流式视图，同时正常加载文件与历史列表 |
| 自动打开最新解读失败（本地 `.md` 缺失） | Toast 错误；回退打开第一个 Spec 文件，无文件则空状态 |
| 自动打开加载期间用户切换 Spec/点击其他内容 | 由视图序号判定为过期结果并丢弃，以用户最新操作为准 |
| 删除自身正在生成的 Spec | 仍阻止并提示先停止生成；后端启动前/运行中状态不受影响 |
| 删除其他 Spec 或删除当前选中 Spec | 其他 Spec 后台生成继续；删除当前选中后选中剩余第一个 Spec 并自动打开 |
| 应用退出 | `dispose()` 同时中止多个 Spec 的活动请求，均不产生记录或 `.md` 文件 |
| 无解读且无文件 | 显示现有「欢迎使用 OpenSpec智能解读」空状态，不保留上一个 Spec 的阅读内容 |

## 5. 安全与红线

- **不修改原始 Spec 目录**：自动打开仅通过现有 `specs.scanFiles`、`specs.readFile`、`interpretations.list`、`interpretations.get` 读取；E2E 继续校验 Spec 目录快照不变。
- **写操作边界不变**：解读落盘仍只在 `userData` 下，由 `store.saveInterpretation` 原子写入；无新增写路径。
- **API Key 安全不变**：事件 payload 仅增加 `specId`，不包含密钥或请求头。
- **Electron 安全基线不变**：不修改 `webPreferences`、CSP、导航拦截与 Mermaid 安全配置。
- **生命周期一致性**：失败、超时、空响应、手动停止均不创建记录、不残留 `interpretations/files/<id>.md`；成功仍先写 md 再追加索引最后推送 `done`，每次成功创建新记录。
- **文档红线同步**：`AGENTS.md` 第 5 节原「同一时间只允许一个活动的生成请求」需更新为「每个 Spec 同一时间只允许一个生成请求；不同 Spec 可同时生成，互不干扰」。

## 6. 测试计划

- **主进程单测**（更新 `tests/main/interpretationService.test.ts`）：
  - 现有事件断言补齐 `specId`。
  - 新建两个 Spec，同时 `start` 均成功；各自 `chunk` / `done` 事件带自己的 `specId` 与 `requestId`；两份记录分别入库，内容互不串扰。
  - 同一 Spec 生成中再次 `start` 返回 `BUSY`，同时另一 Spec 仍可正常 `start` 并完成。
  - `cancel(requestId)` 只中止对应 Spec；另一 Spec 继续流式完成并落盘；被取消方不落盘。
  - `dispose()` 同时中止多个 Spec 的进行中请求，均不产生记录与 `.md` 文件。
  - 保留原有成功、覆盖保护、空响应、取消、早期取消、上游错误、目录缺失、模型/Spec 不存在等用例并适配新事件结构。
- **渲染进程单测**（新增 `tests/renderer/autoOpen.test.ts`）：
  - `resolveAutoOpenTarget` 决策表：生成中优先 `live`；其次最新记录；其次第一个文件；均无则 `empty`。
- **E2E**（扩展 `tests/e2e/smoke.mjs`，沿用本地 Mock SSE 与临时 `userData`）：
  - 添加首个 Spec 后断言自动打开排序第一个的 Spec 文件（`design.md`）并高亮；随后仍可手动点击 `specs/access-control/spec.md` 预览与导出。
  - 新增第二个 Spec（独立临时目录）及其文件，覆盖：
    - 生成中 Spec A 后切换到 Spec B，B 的生成按钮可用，可独立开始并完成；
    - B 以慢速生成中切回 A 或 A 完成时选中 B：后台成功不弹成功 Toast、A 列表项出现未读圆点；选中 A 后未读消失并自动打开最新解读；
    - 切回仍在生成的 Spec 时阅读区展示实时流式内容；
    - 分别停止不同 Spec 的生成只影响对应 Spec，已完成的另一 Spec 记录与文件保持不变；
    - 原始 Spec 目录（含两个目录）快照未变化、控制台无错误。
  - 保留现有 PDF 导出、停止生成、连续生成、删除记录及目录一致性校验。
- **验证命令**：`npm run typecheck`、`npm test`、`npm run build`、`npm run test:e2e`。本次不涉及打包配置，无需执行 `dist:mac`。

## 7. 文档与后续

- 新增本设计文档 `docs/plans/2026-12-18-spec-auto-open-per-spec-generation-design.md` 与实施计划 `docs/plans/2026-12-18-spec-auto-open-per-spec-generation.md`。
- 更新 `AGENTS.md` 第 5 节生命周期红线（按 Spec 隔离并发）与 `README.md` 功能特性、使用说明及 E2E 步骤说明。
- 实现按计划小步提交，提交信息使用中文语义化前缀（如 `feat:`、`test:`、`docs:`）。
