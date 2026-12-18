# 系统提示词配置 Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 在应用内提供系统提示词查看、自定义增删改与全局单选启用能力，选中的自定义提示词完全替换内置系统提示词。

**Architecture:** 内置提示词继续由 `src/shared/prompt.ts` 提供且不落盘；自定义提示词存入 `userData/data/prompts.json`，全局选中项存入 `settings.json.selectedPromptId`；新增纯业务 `PromptService` 负责校验、CRUD、回退与解析，`InterpretationService` 在生成开始时取得提示词快照；渲染层新增 `PromptConfigDialog`，顶栏增加入口。

**Tech Stack:** Electron + React + TypeScript strict + Vitest + Playwright Electron E2E。

**设计文档：** `docs/plans/2026-12-18-prompt-config-design.md`

---

### Task 1: Store 支持自定义提示词与 settings 合并写入

**Files:**
- Modify: `src/shared/types.ts`（先加入 `PromptItem` / `PromptListResult` / `PromptInput` 类型）
- Modify: `src/main/services/store.ts:19-64`、`src/main/services/store.ts:135-165`、`src/main/services/store.ts:278-285`
- Test: `tests/main/store.test.ts`

**Step 1: 写失败测试**

在 `tests/main/store.test.ts` 增加：

```ts
it('自定义提示词支持 CRUD 并跨实例持久化', () => {
  const store = makeStore()
  const prompt = store.createPrompt({ title: '我的提示词', content: '请输出报告' })
  expect(prompt).toMatchObject({ id: 'id-1', title: '我的提示词', content: '请输出报告' })
  expect(store.listPromptsRaw()).toHaveLength(1)
  expect(store.getPromptRaw(prompt.id)?.title).toBe('我的提示词')

  const updated = store.updatePrompt(prompt.id, { title: '新标题', content: '新内容' })
  expect(updated.createdAt).toBe(prompt.createdAt)
  expect(updated.title).toBe('新标题')

  const reloaded = makeStore()
  expect(reloaded.getPromptRaw(prompt.id)?.content).toBe('新内容')
  expect(reloaded.deletePrompt(prompt.id)).toBe(true)
  expect(reloaded.deletePrompt(prompt.id)).toBe(false)
  expect(makeStore().listPromptsRaw()).toEqual([])
})

it('模型与提示词的选中项写入 settings.json 时互不覆盖', () => {
  const store = makeStore()
  const model = store.createModel({
    name: 'DeepSeek',
    provider: 'deepseek',
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-flash',
    apiKeyEncrypted: 'plain:abc'
  })
  const prompt = store.createPrompt({ title: '我的提示词', content: '内容' })
  store.setSelectedModelId(model.id)
  store.setSelectedPromptId(prompt.id)
  expect(makeStore().getSelectedModelId()).toBe(model.id)
  expect(makeStore().getSelectedPromptId()).toBe(prompt.id)

  store.setSelectedPromptId(null)
  expect(makeStore().getSelectedModelId()).toBe(model.id)
  expect(makeStore().getSelectedPromptId()).toBeNull()
  store.setSelectedModelId(null)
  expect(makeStore().getSelectedModelId()).toBeNull()
})
```

**Step 2: 运行测试确认失败**

Run: `npx vitest run tests/main/store.test.ts`
Expected: FAIL（`createPrompt` / `getSelectedPromptId` 不存在）。

**Step 3: 最小实现**

- `src/shared/types.ts` 增加设计文档第 5.1 节的 `PromptItem`、`PromptListResult`、`PromptInput`。
- `store.ts` 增加 `StoredPrompt { id, title, content, createdAt, updatedAt }`、`CreatePromptInput`、`PromptPatch`。
- `DataStore` 增加：`listPromptsRaw`、`getPromptRaw`、`createPrompt`、`updatePrompt`、`deletePrompt`、`getSelectedPromptId`、`setSelectedPromptId`。
- `promptsFile = join(dataDir, 'prompts.json')`，使用 `writeJsonAtomic` / `readJson`。
- `SettingsData` 扩展 `selectedPromptId: string | null`；`readSettings` 返回两个字段且缺省为 `null`；新增 `updateSettings(patch)` 先读后合并再原子写入；`setSelectedModelId` 与 `setSelectedPromptId` 均调用 `updateSettings`。
- `createPrompt` 设置 `createdAt` / `updatedAt`；`updatePrompt` 保留 `createdAt`、合并 patch 并更新 `updatedAt`；找不到时抛 `NOT_FOUND('未找到要编辑的提示词')`；`deletePrompt` 按 id 过滤返回布尔值。
- `generateId` 复用 store 现有注入方式，测试中 id 递增可预测。

**Step 4: 运行测试确认通过**

Run: `npx vitest run tests/main/store.test.ts`
Expected: PASS。

**Step 5: 提交**

```bash
git add src/shared/types.ts src/main/services/store.ts tests/main/store.test.ts
git commit -m "feat: 存储层支持自定义提示词与选择记忆"
```

---

### Task 2: 提示词常量、消息装配与 IPC 契约

**Files:**
- Modify: `src/shared/prompt.ts:1-10`、`src/shared/prompt.ts:74-79`
- Modify: `src/shared/ipc.ts`
- Modify: `src/shared/api.ts`
- Modify: `src/preload/index.ts`
- Test: `tests/shared/prompt.test.ts`

**Step 1: 写失败测试**

`tests/shared/prompt.test.ts` 增加：

```ts
import { BUILT_IN_PROMPT_ID, BUILT_IN_PROMPT_TITLE } from '@shared/prompt'

it('内置提示词元信息稳定且非空', () => {
  expect(BUILT_IN_PROMPT_ID).toBe('builtin')
  expect(BUILT_IN_PROMPT_TITLE).toBe('内置默认提示词')
})

it('buildChatMessages 支持替换 system 提示词', () => {
  const messages = buildChatMessages(
    '/tmp/spec',
    [{ relativePath: 'proposal.md', content: '# Proposal' }],
    '自定义系统提示词'
  )
  expect(messages[0]).toEqual({ role: 'system', content: '自定义系统提示词' })
  expect(messages[1].role).toBe('user')
})
```

**Step 2: 运行测试确认失败**

Run: `npx vitest run tests/shared/prompt.test.ts`
Expected: FAIL（导出不存在 / 自定义 system 未生效）。

**Step 3: 实现**

- `prompt.ts` 导出：
  ```ts
  export const BUILT_IN_PROMPT_ID = 'builtin'
  export const BUILT_IN_PROMPT_TITLE = '内置默认提示词'
  export interface ResolvedPrompt { id: string; title: string; content: string }
  ```
- `buildChatMessages(directory, files, systemPrompt: string = SYSTEM_PROMPT)`，system 消息使用 `systemPrompt`。不改动 `SYSTEM_PROMPT` 正文与 `buildUserPrompt`。
- `ipc.ts` 增加 `promptsList: 'prompts:list'`、`promptsSave: 'prompts:save'`、`promptsRemove: 'prompts:remove'`、`promptsSetSelected: 'prompts:setSelected'`。
- `api.ts` 的 `DesktopApi` 增加：
  ```ts
  prompts: {
    list(): Promise<IpcResult<PromptListResult>>
    save(input: PromptInput): Promise<IpcResult<PromptListResult>>
    remove(id: string): Promise<IpcResult<PromptListResult>>
    setSelected(id: string): Promise<IpcResult<PromptListResult>>
  }
  ```
- `preload/index.ts` 白名单暴露 `prompts` 四方法，分别 invoke 对应通道。

**Step 4: 运行测试确认通过**

Run: `npx vitest run tests/shared/prompt.test.ts`
Expected: PASS。

**Step 5: 提交**

```bash
git add src/shared/prompt.ts src/shared/ipc.ts src/shared/api.ts src/preload/index.ts tests/shared/prompt.test.ts
git commit -m "feat: 扩展提示词契约与消息装配"
```

---

### Task 3: PromptService 业务服务

**Files:**
- Create: `src/main/services/promptService.ts`
- Create: `tests/main/promptService.test.ts`

**Step 1: 写失败测试**

`tests/main/promptService.test.ts` 使用 `mkdtempSync(join(tmpdir(), 'openspec-prompts-'))` 与 `afterEach rmSync`，构造 `createStore` 与 `createPromptService`。覆盖：

1. 初始列表仅含内置项且 `selectedPromptId === BUILT_IN_PROMPT_ID`；
2. 新增自定义提示词：标题与内容 `trim()` 后保存，列表包含内置 + 自定义且按创建顺序排列，选中项不变；返回的列表不包含内置项的 `createdAt`；
3. 校验：空标题、空内容、标题超过 60 字、内容超过 20000 字均抛 `VALIDATION`；
4. 编辑自定义提示词：保留 `createdAt`、更新标题/内容，`id` 不存在抛 `NOT_FOUND`；
5. 内置保护：`save({ id: BUILT_IN_PROMPT_ID, ... })`、`remove(BUILT_IN_PROMPT_ID)` 均抛 `VALIDATION`；
6. 选择自定义提示词后 `selectedPromptId` 持久化，`resolveSelected()` 返回该提示词内容；
7. 选择 `BUILT_IN_PROMPT_ID` 后 `resolveSelected()` 返回内置内容；
8. 删除当前自定义提示词后自动回退内置，`settings.json` 中 `selectedPromptId` 为 `null`；删除非当前项不改变选中；
9. 手动把 `settings.json` 的 `selectedPromptId` 改为不存在的 id 后，`list()` / `resolveSelected()` 自动回退内置并回写 `null`；
10. 设置提示词选择不影响已选模型（合并写入）。

**Step 2: 运行测试确认失败**

Run: `npx vitest run tests/main/promptService.test.ts`
Expected: FAIL（模块不存在）。

**Step 3: 实现 `promptService.ts`（不 import electron）**

接口：

```ts
export interface PromptServiceDeps {
  store: DataStore
  now?: () => Date
  generateId?: () => string
}

export interface PromptService {
  list(): PromptListResult
  save(input: PromptInput): PromptListResult
  remove(id: string): PromptListResult
  setSelected(id: string): PromptListResult
  resolveSelected(): ResolvedPrompt
}
```

实现要点：
- `builtInPrompt(): PromptItem` 返回 `{ id: BUILT_IN_PROMPT_ID, title: BUILT_IN_PROMPT_TITLE, content: SYSTEM_PROMPT, builtIn: true }`。
- `computeSelection(raw, stored)`：若 `stored` 命中自定义项则保留；否则返回 `BUILT_IN_PROMPT_ID`，并在 `stored !== null` 时写回 `store.setSelectedPromptId(null)`（自愈）。
- `list()` 返回 `{ prompts: [builtIn, ...raw.map(toItem)], selectedPromptId }`。
- `save(input)`：标题与内容 `trim()` 后必填；标题 `length > 60`、内容 `length > 20000` 抛 `VALIDATION`；`input.id === BUILT_IN_PROMPT_ID` 抛 `VALIDATION('内置提示词不可编辑')`；有 `id` 时校验存在并 `store.updatePrompt`，无 `id` 时 `store.createPrompt`；返回 `list()`。
- `remove(id)`：内置 id 抛 `VALIDATION('内置提示词不可删除')`；`store.deletePrompt(id)` 为 false 抛 `NOT_FOUND('未找到要删除的提示词')`；若 `store.getSelectedPromptId() === id` 则先重置 `null`；返回 `list()`。
- `setSelected(id)`：内置 id → 写 `null`；否则查 `store.getPromptRaw(id)`，不存在抛 `NOT_FOUND('所选提示词不存在，请重新选择')`，存在则写入 id；返回 `list()`。
- `resolveSelected()`：读取并自愈后，返回自定义或内置的 `{ id, title, content }`。

**Step 4: 运行测试确认通过**

Run: `npx vitest run tests/main/promptService.test.ts`
Expected: PASS。

**Step 5: 提交**

```bash
git add src/main/services/promptService.ts tests/main/promptService.test.ts
git commit -m "feat: 新增系统提示词服务"
```

---

### Task 4: InterpretationService 生成时使用提示词快照

**Files:**
- Modify: `src/main/services/interpretationService.ts:23-33`、`src/main/services/interpretationService.ts:68-119`
- Modify: `tests/main/interpretationService.test.ts`

**Step 1: 写失败测试**

- 修改测试 `makeService` 默认注入内置提示词：
  ```ts
  resolvePrompt: () => ({
    id: BUILT_IN_PROMPT_ID,
    title: BUILT_IN_PROMPT_TITLE,
    content: SYSTEM_PROMPT
  })
  ```
- 新增用例 1：通过 `resolvePrompt` 返回 `{ id: 'custom-1', title: '自定义', content: '我的系统提示词' }`，生成后断言 `captured[0].messages[0]` 为 `{ role: 'system', content: '我的系统提示词' }`。
- 新增用例 2：`resolvePrompt` 第一次返回自定义内容，生成流挂起期间把返回内容切换为其他内容并再次 `start` 另一个 Spec，断言前一个已捕获请求的 system 消息仍为启动时内容（快照隔离）。
- 新增用例 3：`resolvePrompt` 抛出 `AppErrorException('STORAGE', ...)` 时 `start` 拒绝且释放活动状态（随后可正常 `start`）。

**Step 2: 运行测试确认失败**

Run: `npx vitest run tests/main/interpretationService.test.ts`
Expected: FAIL（`resolvePrompt` 不被使用或不接受该依赖）。

**Step 3: 实现**

- `InterpretationServiceDeps` 增加必填 `resolvePrompt: () => ResolvedPrompt`。
- `start()` 中把 `resolvePrompt()` 放入现有 `try` 块，在加载文件后调用：
  `const messages = buildChatMessages(spec.directory, loadedFiles, prompt.content)`。
- 失败保持 `releaseActive(spec.id, requestId)` 并重新抛出；后续流式逻辑与记录结构不变。

**Step 4: 运行测试确认通过**

Run: `npx vitest run tests/main/interpretationService.test.ts tests/shared/prompt.test.ts`
Expected: PASS。

**Step 5: 提交**

```bash
git add src/main/services/interpretationService.ts tests/main/interpretationService.test.ts
git commit -m "feat: 生成解读时使用当前系统提示词快照"
```

---

### Task 5: IPC 处理与主进程装配

**Files:**
- Modify: `src/main/ipc.ts:11-48`、`src/main/ipc.ts:153-207`、`src/main/ipc.ts:245-327`

**Step 1: 实现**

- `AppServices` 增加 `prompts: PromptService`。
- `createServices()` 中创建 `prompts = createPromptService({ store })`，并给 `createInterpretationService` 注入 `resolvePrompt: () => prompts.resolveSelected()`。
- 注册：
  - `IPC.promptsList` → `prompts.list()`
  - `IPC.promptsSave` → `requireObject(rawInput, 'input')`，`title`/`content` 用 `requireString`，`id` 若存在则 `requireString`，再调用 `prompts.save(...)`
  - `IPC.promptsRemove` → `requireString(rawId, 'id')` → `prompts.remove(id)`
  - `IPC.promptsSetSelected` → `requireString(rawId, 'id')` → `prompts.setSelected(id)`
- 返回 `AppServices` 中加入 `prompts`。

**Step 2: 类型检查**

Run: `npm run typecheck`
Expected: PASS（若 preload/api/renderer 尚未补齐引用可能仅剩后续任务相关错误，可先只确认主进程模块无错）。

**Step 3: 提交**

```bash
git add src/main/ipc.ts
git commit -m "feat: 注册系统提示词 IPC 并注入生成服务"
```

---

### Task 6: 渲染层入口与 PromptConfigDialog

**Files:**
- Modify: `src/renderer/src/components/TopBar.tsx`
- Create: `src/renderer/src/components/PromptConfigDialog.tsx`
- Modify: `src/renderer/src/App.tsx:20-35`、`src/renderer/src/App.tsx:128-140`、`src/renderer/src/App.tsx:929-940`、`src/renderer/src/App.tsx:1028-1036`

**Step 1: TopBar 与 App 接线**

- `TopBarProps` 增加 `onOpenPromptConfig: () => void`；在「模型配置」按钮右侧加入按钮：
  ```tsx
  <button type="button" data-testid="open-prompt-config" className="btn-secondary h-8 gap-1.5 px-3 text-[13px]" onClick={onOpenPromptConfig}>
    <FileTextIcon className="h-3.5 w-3.5" />
    提示词配置
  </button>
  ```
- `App.tsx` 增加 `const [promptDialogOpen, setPromptDialogOpen] = useState(false)`；传入 `onOpenPromptConfig={() => setPromptDialogOpen(true)}`；在 `ModelConfigDialog` 附近条件渲染：
  ```tsx
  {promptDialogOpen ? (
    <PromptConfigDialog onClose={() => setPromptDialogOpen(false)} onNotify={showToast} />
  ) : null}
  ```

**Step 2: 实现 `PromptConfigDialog.tsx`**

状态与行为：
- 加载：`window.api.prompts.list()`；成功后 `listResult`，默认视图定位到当前选中项（内置或自定义），表单填充该项（自定义）或空。
- 视图类型：`{ kind: 'builtin' } | { kind: 'custom'; id: string } | { kind: 'new' }`；`form = { title, content }`。
- 脏检查：`new` 时任一字段非空即脏；`custom` 时与列表中的持久化值比较；内置永远不脏。
- 左侧列表：`新增提示词`（`data-testid="new-prompt"`）；内置项（`data-testid="prompt-item"`、`data-prompt-id="builtin"`，徽标「应用内置」，当前项显示「当前」，无删除/编辑按钮）；自定义项（`data-testid="prompt-item"`、`data-prompt-id`，当前项显示「当前」，悬停显示删除图标 `data-testid="delete-prompt"`，点击行切换右侧）。
- 右侧内置视图：只读 `<pre data-testid="prompt-builtin-content">` 展示完整内容；提示“应用提供，只读，不可编辑或删除”；右上角 `data-testid="prompt-use-current"` 按钮：已选中且未变化时禁用显示「当前使用中」，否则「设为当前使用」，点击调用 `setSelected(BUILT_IN_PROMPT_ID)`。
- 右侧自定义/新建视图：标题输入（`data-testid="prompt-title-input"`，`maxLength=60`）、内容文本域（`data-testid="prompt-content-input"`，`maxLength=20000`）、错误区（`data-testid="prompt-form-error"`）；校验空标题/空内容/长度；标题「新增提示词」或「编辑：<名称>」。
- 按钮：
  - `设为当前使用`（`data-testid="prompt-use-current"`，右上角）：若自定义/新建则先保存（失败显示表单错误并中止），成功后调用 `setSelected` 并更新列表、表单、视图（新建时定位到新建出的 id，通过对比保存前后 id 集合找到新 id）；提示「已设为当前提示词」。若当前已是该提示词且未修改，则禁用显示「当前使用中」。
  - `保存`（`data-testid="save-prompt"`，footer）：保存但不改变选中，提示「已添加提示词」或「已保存提示词」；保存后表单规范化（trim 后值）。
  - `关闭`（footer）：有未保存修改时先弹「放弃未保存的修改」确认，否则直接关闭。
  - 删除图标：弹 `ConfirmDialog` 标题「删除提示词」；若目标是当前选中项，描述包含将自动回退到内置提示词；确认后调用 `remove`，更新列表；若删除的是当前视图则切到内置视图；Toast 提示已删除。
- 切换列表项、点击新增、关闭：若表单脏，先弹放弃确认框；确认后执行原动作。表单脏检查需忽略首尾空白差异（以 trim 后比较）。
- 加载中展示与 `ModelConfigDialog` 一致风格；`Modal` 宽度 `max-w-4xl`，标题「提示词配置」，副标题说明自定义提示词只保存在本机 `userData`、不会写入 Spec 目录。
- 所有可交互元素补齐上述 `data-testid`。

**Step 3: 类型检查与构建**

Run: `npm run typecheck && npm run build`
Expected: PASS。

**Step 4: 提交**

```bash
git add src/renderer/src/components/TopBar.tsx src/renderer/src/components/PromptConfigDialog.tsx src/renderer/src/App.tsx
git commit -m "feat: 增加系统提示词配置弹窗"
```

---

### Task 7: E2E 扩展与文档更新

**Files:**
- Modify: `tests/e2e/smoke.mjs`
- Modify: `README.md`
- Modify: `AGENTS.md`

**Step 1: E2E 场景**

在模型配置步骤（第 4 步）之后、首次生成（第 5 步）之前新增：

- `4.1 提示词配置：只读查看内置提示词`：点击 `open-prompt-config`，等待 `prompt-item`；断言内置项不存在 `delete-prompt` 按钮；读取 `prompt-builtin-content` 包含「全局整合」「不编造」；「设为当前使用」按钮禁用且文本为「当前使用中」；关闭弹窗。
- `4.2 新增、编辑保护并设为当前`：打开弹窗 → 新增 → 填写标题「我的解读提示词」与内容 `CUSTOM_SYSTEM_PROMPT_FOR_E2E` → 点击保存 → 断言 `prompts.json` 长度为 1 且 `settings.json.selectedPromptId === null` → 修改内容但不保存 → 点击内置项 → 出现「放弃未保存的修改」确认 → 点击「放弃修改」→ 再次点击自定义项 → 点击「设为当前使用」→ 断言 `settings.json.selectedPromptId` 等于自定义 id → 断言列表项显示「当前」→ 关闭弹窗。
- 第 5 步首次生成后增加断言：`generationRequests[0].body.messages[0].content === 'CUSTOM_SYSTEM_PROMPT_FOR_E2E'`。
- 在 `5.1 导出 PDF` 之后加入 `5.2 删除当前自定义提示词自动回退内置`：打开弹窗（默认定位当前自定义项）→ 修改内容并点击保存 → 断言 `prompts.json` 内容更新且选中不变 → 点击删除图标 → 确认弹窗说明包含「自动回退到内置」→ 点击「删除」→ 断言 `prompts.json` 为空、`settings.json.selectedPromptId === null`、右侧切回内置且显示「当前使用中」→ 关闭并重新打开弹窗确认内置项仍显示「当前」→ 关闭。
- 第 7 步成功生成后增加断言：最后一次 `stream === true` 请求的 `messages[0].content` 包含「软件架构师」（即已回退内置提示词）。

**Step 2: 文档更新**

- `README.md`：功能列表补充系统提示词配置；使用说明补充提示词配置弹窗操作与回退规则；数据目录加入 `prompts.json`，`settings.json` 字段更新为 `{ selectedModelId, selectedPromptId }`；目录结构补充 `promptService.ts` 与 `PromptConfigDialog.tsx`。
- `AGENTS.md`：目录结构补充 `promptService.ts`、`PromptConfigDialog.tsx`；红线/约束如无变化则不改。

**Step 3: 运行 E2E**

Run: `npm run build && npm run test:e2e`
Expected: PASS，控制台无错误、Spec 快照不变。

**Step 4: 提交**

```bash
git add tests/e2e/smoke.mjs README.md AGENTS.md
git commit -m "test: 补充系统提示词配置端到端验证与文档"
```

---

### Task 8: 全量校验

**Step 1: 运行全部校验**

```bash
npm run typecheck
npm test
npm run build
npm run test:e2e
```

Expected: 全部通过；如出现失败必须修复后再声称完成。

**Step 2: 检查最终改动**

```bash
git status --short
git log --oneline -8
```

确认无临时文件、无对 Spec 目录的写入逻辑，所有改动已按任务提交。
