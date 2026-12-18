# 系统提示词配置 — 设计文档

- 日期：2026-12-18
- 状态：已评审确认
- 范围：查看内置系统提示词、增删改自定义系统提示词、全局选择当前使用的提示词

## 1. 背景与目标

当前智能解读的系统提示词写死在 `src/shared/prompt.ts` 的 `SYSTEM_PROMPT` 中，用户无法调整模型收到的 system 消息。本次提供系统提示词配置能力，让用户在不修改内置默认行为的前提下，维护并启用自己编写的提示词。

### 目标

- 只读查看应用提供的系统提示词，不可编辑、不可删除。
- 支持新增、编辑、删除多个自定义系统提示词，每条包含标题与提示词内容。
- 在应用提供或自定义提示词中全局单选一个当前使用项，对所有 Spec 生效。
- 选中的自定义提示词被删除时，自动回退到应用提供的系统提示词。
- 选中自定义提示词后，**完全替换**内置系统提示词，模型只收到选中那一份 system 消息。
- 不修改内置提示词内容与既有七大结构要求。

### 非目标

- 不按 Spec 或按次选择提示词；全局只保存一个当前选中项。
- 不提供“在内置提示词后追加补充”的拼接模式。
- 不支持从内置提示词一键复制为自定义模板。
- 不在解读历史记录中保存或展示所用提示词，不修改 `InterpretationRecord` 结构。
- 不提供提示词版本管理、导入导出、变量模板或搜索。
- 不修改任何原始 Spec 目录内容。

## 2. 交互设计

- **入口**：`TopBar` 在「模型配置」按钮右侧新增「提示词配置」按钮（`data-testid="open-prompt-config"`），点击打开独立弹窗 `PromptConfigDialog`。顶栏不增加提示词下拉框，不显示当前提示词名称。
- **弹窗布局**：参考 `ModelConfigDialog`，`Modal` 宽度 `max-w-4xl`，左侧为提示词列表，右侧为查看/编辑区。
  - 左侧顶部为「新增提示词」按钮（`data-testid="new-prompt"`）。
  - 应用提供的提示词固定排在第一位，带「应用内置」标记，当前选中时显示「当前」徽标，且没有编辑/删除按钮。
  - 自定义提示词依次显示标题，当前选中时显示「当前」徽标；悬停/聚焦时显示编辑与删除图标。
  - 点击列表项切换右侧内容，不自动改变当前选中项。
- **右侧 — 内置提示词**：只读展示标题与完整提示词内容（可滚动），显示说明“应用提供，只读，不可编辑或删除”。右上角提供「设为当前使用」按钮（`data-testid="prompt-use-current"`），已选中时禁用并显示「当前使用中」。底部仅「关闭」按钮。
- **右侧 — 自定义提示词**：标题输入框（`data-testid="prompt-title-input"`）、提示词多行文本框（`data-testid="prompt-content-input"`）、表单错误区（`data-testid="prompt-form-error"`）。
  - 「保存」（`data-testid="save-prompt"`）只保存新增/编辑内容，不改变当前选中项。
  - 「设为当前使用」先校验并保存当前编辑内容（新增时即创建），再设为当前；校验失败时保留输入并在表单错误区提示。
  - 编辑当前使用中的自定义提示词并保存后，选中状态不变，后续新生成立即使用新内容。
- **删除**：点击自定义项的删除图标弹出确认框。删除当前使用项时，确认文案说明将自动回退到内置提示词；删除完成后右侧自动切换到内置提示词并显示「当前」。删除非当前项不改变当前选中，右侧切到相邻项或内置项。
- **未保存保护**：表单有未保存修改时，切换列表项、点击「新增提示词」或关闭弹窗均先弹出确认框询问是否放弃修改。
- **反馈**：表单校验/保存失败在表单错误区展示；删除与列表加载失败通过 Toast 展示；新增、保存、设为当前、删除成功后给出 Toast（如「已设为当前提示词」）。

## 3. 架构与数据流

```
渲染进程 PromptConfigDialog
  │ window.api.prompts.{list, save, remove, setSelected}
  ▼
主进程 ipc.ts（requireObject / requireString 参数形状校验）
  │ PromptService（纯业务，不 import electron）
  ├─ store：prompts.json 读写 / settings.json.selectedPromptId 读写
  ├─ 内置提示词由 @shared/prompt 提供，不落盘
  └─ 返回最新 PromptListResult

生成时：
InterpretationService.start
  ├─ resolvePrompt() → PromptService.resolveSelected()（当时快照）
  ├─ buildChatMessages(directory, files, prompt.content)
  └─ 异步流式调用模型；期间提示词再次变更不影响本次请求
```

## 4. 数据模型与存储

### 4.1 内置提示词

- `src/shared/prompt.ts` 保留 `SYSTEM_PROMPT`，新增 `BUILT_IN_PROMPT_ID = 'builtin'` 与内置标题（如「内置默认提示词」），内置提示词内容不落盘。
- 列表结果始终优先返回内置项：`{ id: BUILT_IN_PROMPT_ID, title, content: SYSTEM_PROMPT, builtIn: true }`，无 `createdAt` / `updatedAt`。
- 内置内容与七大结构要求保持不变。

### 4.2 自定义提示词

- 存储文件：`userData/data/prompts.json`，结构为 `CustomPrompt[]`。
- 每条自定义提示词字段：`{ id, title, content, createdAt, updatedAt }`。
- 写入复用 `store` 的原子替换逻辑（临时文件 + rename），禁止写往其他目录。
- 校验规则（服务层执行）：标题与内容均以 `trim()` 后结果保存且不得为空；标题不超过 60 字，内容不超过 20000 字。
- 自定义 ID 为 UUID；服务层显式拒绝针对内置 ID 的新增、编辑、删除及将内置 ID 当作自定义项写入。

### 4.3 当前选中项

- 存储在 `settings.json` 的 `selectedPromptId: string | null`，`null` 表示使用内置提示词；列表返回的 `selectedPromptId` 始终为非空字符串（内置 ID 或有效自定义 ID）。
- 调整现有 `store` 设置读写：`readSettings` 同时读取 `selectedModelId` 与 `selectedPromptId`；写入时合并更新已有字段，避免 `setSelectedModelId` 覆盖 `selectedPromptId`，反之亦然。
- 读取时若 `selectedPromptId` 指向不存在的自定义提示词（如手动编辑文件或删除中断），自动回退为内置提示词（回写 `null`）。
- 删除当前自定义提示词时：先删除提示词，再将 `selectedPromptId` 置 `null`；若两步之间异常中断，下次 `list()` 通过上述自愈逻辑回退内置。

## 5. IPC 契约

### 5.1 共享类型（`src/shared/types.ts`）

```ts
export interface PromptItem {
  id: string
  title: string
  content: string
  builtIn: boolean
  createdAt?: string
  updatedAt?: string
}

export interface PromptListResult {
  prompts: PromptItem[]
  selectedPromptId: string
}

export interface PromptInput {
  id?: string
  title: string
  content: string
}
```

### 5.2 通道与 API

- `src/shared/ipc.ts` 新增：`promptsList: 'prompts:list'`、`promptsSave: 'prompts:save'`、`promptsRemove: 'prompts:remove'`、`promptsSetSelected: 'prompts:setSelected'`。
- `DesktopApi` 增加 `prompts: { list, save, remove, setSelected }`，preload 白名单同步暴露，全部返回 `IpcResult<T>`。
- Handler 入口校验入参形状（`requireObject`、`requireString` 等），业务规则放在 `PromptService`。
- `save`（新增/编辑）、`remove`、`setSelected` 均返回最新 `PromptListResult`，便于弹窗一次刷新列表与选中状态。

### 5.3 错误码

复用现有错误码：入参或业务校验失败返回 `VALIDATION`，目标不存在返回 `NOT_FOUND`，持久化失败返回 `STORAGE`。均为可直接展示的中文消息。

## 6. 提示词装配与生成生命周期

- `buildChatMessages(directory, files, systemPrompt = SYSTEM_PROMPT)` 增加第三个参数，默认值保持现有行为；`buildUserPrompt` 不变。
- `InterpretationServiceDeps` 增加 `resolvePrompt: () => ResolvedPrompt`（含 `id`、`title`、`content`），由 `src/main/ipc.ts` 注入 `promptService.resolveSelected`。
- `start()` 在进入异步生成前同步解析当前提示词并构造 `messages`，形成快照：
  - 生成中修改、删除或切换提示词不影响本次请求；
  - 生成失败、取消、超时、空响应的清理逻辑不变；
  - 成功仍生成新的解读记录，不覆盖旧记录，`InterpretationRecord` 字段不变。

## 7. 边界与错误处理

- `prompts.json` 损坏时沿用 `store` 现有的 `STORAGE` 中文错误提示。
- 内置提示词为只读；伪造 IPC 请求对内置 ID 执行保存/删除/设为自定义项均被 `PromptService` 以 `VALIDATION` 拒绝。
- 删除不存在的自定义提示词返回 `NOT_FOUND`；选中不存在的提示词 ID 返回 `NOT_FOUND`。
- 空标题、空内容、超长内容在渲染层与主进程服务层双重校验。
- 弹窗内所有写操作只发生在本机 `userData`，不触碰 Spec 目录。

## 8. 测试与验证计划

### 单测

- 新增 `tests/main/promptService.test.ts`（临时目录隔离）：新增/编辑/删除、校验规则、内置项只读保护、全局选择持久化、删除当前项回退内置、失效 `selectedPromptId` 自愈、与 `selectedModelId` 的合并写入互不覆盖。
- 更新 `tests/main/interpretationService.test.ts`：默认使用内置提示词、选中自定义提示词作为 system 消息、生成开始后切换/删除提示词不影响本次请求、原有失败清理用例保持通过。
- 更新 `tests/shared/prompt.test.ts`：`buildChatMessages` 默认参数与自定义提示词参数。
- 如新增 store 方法，补充 `tests/main/store.test.ts` 相关用例。

### E2E（`tests/e2e/smoke.mjs`）

- 打开提示词配置弹窗，只读查看内置提示词且无编辑/删除入口。
- 新增自定义提示词并设为当前，Mock SSE 校验模型请求的 system 消息为自定义内容。
- 编辑当前自定义提示词后再次生成使用新内容。
- 删除当前项后自动回退到内置提示词并显示「当前」；重新打开弹窗选中状态保留。
- 保持原有断言：原始 Spec 目录快照未变化、控制台无错误。

### 必跑校验

实现完成后运行：`npm run typecheck`、`npm test`、`npm run build`、`npm run test:e2e`。本次不改打包配置，无需重新打包；不改 `SYSTEM_PROMPT` 内容。
