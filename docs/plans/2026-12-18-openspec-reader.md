# OpenSpec智能解读 Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 交付可在 macOS 运行与打包的 Electron 桌面应用「OpenSpec智能解读」，实现 Spec 管理、模型配置、流式智能解读与 Markdown/Mermaid 阅读。

**Architecture:** electron-vite 统一构建主进程 / preload / 渲染进程；主进程承载文件扫描、userData 原子存储、safeStorage 密钥加密、OpenAI 兼容流式请求；渲染进程仅通过 preload 暴露的类型安全 IPC 与主进程交互；三栏布局 + 可拖拽分栏 + 弹窗表单。

**Tech Stack:** Electron、electron-vite、React 19、TypeScript、Tailwind CSS v4、react-markdown、remark-gfm、rehype-highlight、highlight.js、mermaid、electron-builder、Vitest、playwright-core、sharp。

**设计文档:** `docs/plans/2026-12-18-openspec-reader-design.md`

---

## 约定

- 所有主进程核心服务不直接 import `electron`，依赖（`dataDir`、`safeStorage` 适配器、`emit` 回调、时间与 ID 生成器）全部注入，便于 Vitest 在 node 环境测试。
- 所有 IPC 通道名、类型集中在 `src/shared/`；每个 Handler 返回 `IpcResult<T>`。
- 错误统一用 `AppErrorException(code, message)` 抛出，IPC 层转成 `{ code, message }`，消息为中文。
- 提交粒度：每个 Task 结束 `npm run typecheck && npm test` 通过后提交一次。
- 不触碰用户 Spec 目录：只有只读操作（`stat` / `readdir` / `readFile`）。

---

### Task 0: 工程脚手架与国内镜像

**Files:**
- Create: `.npmrc`、`.gitignore`、`package.json`、`tsconfig.json`、`tsconfig.node.json`、`tsconfig.web.json`、`electron.vite.config.ts`、`vitest.config.ts`、`src/renderer/index.html`、`src/renderer/src/main.tsx`、`src/renderer/src/App.tsx`、`src/renderer/src/styles.css`、`src/main/index.ts`（占位）、`src/preload/index.ts`（占位）

**Steps:**
1. `.npmrc` 写入 `registry=https://registry.npmmirror.com`、`electron_mirror=https://npmmirror.com/mirrors/electron/`、`electron_builder_binaries_mirror=https://npmmirror.com/mirrors/electron-builder-binaries/`。
2. `package.json`：`name: openspec-reader`、`version: 0.1.0`、`main: ./out/main/index.js`（不设 `"type": "module"`，主进程/preload 输出 CJS，兼容 `sandbox: true`）。scripts：
   - `dev: electron-vite dev`
   - `build: electron-vite build`
   - `start: electron-vite preview`
   - `typecheck: tsc --noEmit -p tsconfig.node.json && tsc --noEmit -p tsconfig.web.json`
   - `test: vitest run`
   - `test:e2e: node tests/e2e/smoke.mjs`
   - `icons: node scripts/generate-icons.mjs`
   - `dist:mac: electron-builder --mac`
   - `dist:mac:arm64: electron-builder --mac --arm64`
   - `dist:mac:x64: electron-builder --mac --x64`
3. 安装依赖：`npm i react react-dom react-markdown remark-gfm rehype-highlight highlight.js mermaid`；`npm i -D electron electron-vite vite @vitejs/plugin-react typescript @types/react @types/react-dom @types/node tailwindcss @tailwindcss/vite electron-builder vitest sharp playwright-core`。
4. `electron.vite.config.ts`：main/preload 用 `externalizeDepsPlugin()`，renderer 用 `react()` 与 `tailwindcss()`；三端配置别名 `@shared`（renderer 另加 `@renderer`）。
5. 最小可启动窗口（安全配置：`contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`）。
6. 验证：`npm run typecheck`、`npm run build`、`npm run dev` 能打开窗口。
7. Commit：`chore: 初始化 electron-vite 工程与国内镜像配置`。

---

### Task 1: 共享类型、IPC 契约、Provider 预设与提示词

**Files:**
- Create: `src/shared/types.ts`、`src/shared/ipc.ts`、`src/shared/providers.ts`、`src/shared/prompt.ts`、`src/shared/api.ts`
- Test: `tests/shared/providers.test.ts`、`tests/shared/prompt.test.ts`

**关键契约（types.ts）：** `ProviderType`、`Spec`、`SpecInput`、`ModelConfig`（含内部 `apiKeyEncrypted`）、`PublicModelConfig`、`ModelConfigInput`、`ModelListResult`、`ConnectionTestResult`、`SpecFile`、`SpecFileContent`、`InterpretationRecord`、`InterpretationDetail`、`StartInterpretationInput`、`StartInterpretationResult`、`InterpretationChunkEvent`、`InterpretationDoneEvent`、`InterpretationErrorEvent`、`ErrorCode`、`AppError`、`IpcResult<T>`、`DesktopApi`。

**providers.ts：**
- `PROVIDER_PRESETS`：`deepseek`（`https://api.deepseek.com`，`deepseek-flash`）、`zhipu`（`https://open.bigmodel.cn/api/paas/v4/`，`glm-5.4`）、`opencode-go`（`https://opencode.ai/inference/go/openai/v1`，`kimi-k2.6`）、`custom`（空）。
- `getProviderPreset(type)`。

**prompt.ts：**
- `SYSTEM_PROMPT`：按设计文档第 7 节，中文，强制 7 段结构（一句话看懂 / 改动在做什么 / 新旧行为对照表 / 架构与流程含 Mermaid / 字段接口配置变更清单 / 用户故事与验收 / 风险与待确认决策点 3~5 条），要求口语化、跨文件整合、Mermaid 节点双引号、不编造。
- `buildUserPrompt(directory, files)`：头部列出目录与文件数与清单，每个文件 `===== FILE: <relativePath> =====\n<content>`，文件间空行。
- `buildChatMessages(directory, files)` → `[{ role: 'system', content: SYSTEM_PROMPT }, { role: 'user', content: buildUserPrompt(...) }]`。

**测试：** 预设完整、字段正确；提示词包含七段要求关键词、Mermaid 约束；用户消息包含所有文件相对路径与原文且顺序保持。

**Steps:** 写失败测试 → 运行确认失败 → 实现 → `npm test` 通过 → Commit `feat: 定义共享类型、Provider 预设与智能解读提示词`。

---

### Task 2: 错误模型、原子 JSON 存储与密钥加密

**Files:**
- Create: `src/main/services/errors.ts`、`src/main/services/store.ts`、`src/main/services/secretStore.ts`
- Test: `tests/main/store.test.ts`、`tests/main/secretStore.test.ts`

**errors.ts：** `AppErrorException extends Error { code: ErrorCode }`；`toAppError(err): AppError`（未知错误包装中文消息，不泄漏堆栈）。

**store.ts：**
- `createStore({ dataDir, now?, generateId? })`。
- 原子写：写 `<file>.<pid>.<uuid>.tmp` 后 `renameSync`；目录自动创建。JSON 损坏时抛 `STORAGE` 错误并保留文件。
- Specs：`listSpecs`、`getSpec`、`createSpec({title,directory})`、`updateSpec({id,title,directory})`、`deleteSpec(id, deleteInterpretations)`（返回被删解读 ID 列表；先写索引再 unlink md，忽略 ENOENT）。
- Models：`listModelsRaw`、`getModelRaw`、`createModel(raw)`、`updateModel(id, patch)`、`deleteModel(id)`。
- Settings：`getSelectedModelId`、`setSelectedModelId`。
- Interpretations：`listInterpretations(specId)`（按 `createdAt` 倒序）、`getInterpretation(id)`（读 md 正文；缺失返回 null）、`saveInterpretation(record, content)`（先 md 后索引）、`deleteInterpretation(id)`（先索引后删 md）。
- 数据路径：`<dataDir>/specs.json`、`models.json`、`settings.json`、`interpretations/index.json`、`interpretations/files/<id>.md`。

**secretStore.ts：** `SafeStorageBackend` 接口注入；`createSecretStore(backend | null)` 返回 `{ isEncrypted(): boolean; encrypt(plain): string; decrypt(stored): string }`；可用时 `enc:` + base64(encryptString)，否则 `plain:` + base64；解密失败或后端不可用抛 `CONFIG` 中文错误。

**测试：** CRUD、持久化跨实例、原子写无残留 tmp、损坏 JSON 报错、解读排序/落盘/删除（md 与索引同步）、级联删除 Spec 解读、保留解读选项、enc 与 plain 回退、错误密文报错。

**Commit：** `feat: 实现原子存储与 API Key 本地加密`

---

### Task 3: Spec 目录扫描与安全读取

**Files:**
- Create: `src/main/services/specScanner.ts`
- Test: `tests/main/specScanner.test.ts`

**API：** `assertSpecDirectory(directory)`、`scanSpecDirectory(directory): Promise<SpecFile[]>`、`readSpecFile(directory, relativePath): Promise<SpecFileContent>`。
- 递归读取，仅 `.md`/`.markdown`（大小写不敏感），跳过 `.git`、`node_modules` 与符号链接；`relativePath` 用 `/` 分隔；按 `relativePath` 升序排序。
- 目录不存在 → `SPEC_DIR_NOT_FOUND`（附目录路径与建议）；非目录 → `SPEC_DIR_NOT_DIRECTORY`；无文件不报错（返回空数组）。
- `readSpecFile`：拒绝绝对路径、`..` 越界、非 md/markdown、符号链接；文件缺失 → `FILE_NOT_FOUND`。

**测试：** 多层级扫描与排序、扩展名过滤、隐藏/忽略目录、缺失目录错误码、路径穿越 `../x.md` 与绝对路径拒绝、符号链接拒绝、正常读取内容与元信息。

**Commit：** `feat: 实现 Spec 目录扫描与只读文件访问`

---

### Task 4: SSE 解析与 OpenAI 兼容流式客户端

**Files:**
- Create: `src/main/services/sse.ts`、`src/main/services/llmClient.ts`
- Test: `tests/main/sse.test.ts`、`tests/main/llmClient.test.ts`

**sse.ts：** `SseParser` 类（`feed(chunk: string): string[]`、`end(): string[]`），处理跨 chunk 拆行、`\r\n`、注释行、多 `data:` 行合并、末尾无空行刷出。`extractDeltaContent(dataPayload): string | null` 解析 choices[0].delta.content（字符串或分段数组），忽略 `reasoning_content` 与空 delta。

**llmClient.ts：**
- `normalizeChatEndpoint(baseUrl)`：去尾斜杠，已以 `/chat/completions` 结尾原样，否则追加。
- `streamChat({ config, messages, signal, onDelta, firstTokenTimeoutMs=60000, idleTimeoutMs=90000, fetchImpl=fetch })`：POST，`stream: true`；头含 Authorization、Content-Type、User-Agent；`config.provider === 'opencode-go'` 时附加 `x-opencode-session`。用 `TextDecoder` 流式解码 + `SseParser`；累计 content 并通过 `onDelta` 回调；支持服务端忽略 stream 返回普通 JSON 的降级；首包与空闲超时转 `TIMEOUT`；外部 signal 取消转 `CANCELLED`；HTTP 非 2xx 读取错误体映射 401/403 → `UNAUTHORIZED`、404 → `HTTP_NOT_FOUND`、429 → `RATE_LIMITED`、5xx → `HTTP_ERROR`，消息含状态码与服务端简要信息；网络异常 → `NETWORK`。
- `testConnection(config, opts?)`：非流式、`max_tokens: 16`、20s 超时，返回 `{ latencyMs, reply }`；失败抛映射后的 `AppErrorException`。

**测试（真实本地 `http.createServer` 模拟）：** URL 规范化各形态；正常流式（多 chunk、中文跨字节、`[DONE]`）；普通 JSON 降级；401/404/429/500 映射；网络错误；首包超时与空闲超时；外部取消；OpenCode Go 会话头存在；`testConnection` 成功与失败。

**Commit：** `feat: 实现 SSE 解析与 OpenAI 兼容模型客户端`

---

### Task 5: 模型服务、解读服务与 IPC 注册

**Files:**
- Create: `src/main/services/modelService.ts`、`src/main/services/interpretationService.ts`、`src/main/ipc.ts`、`src/main/index.ts`（完善）、`src/preload/index.ts`、`src/renderer/src/env.d.ts`
- Test: `tests/main/modelService.test.ts`、`tests/main/interpretationService.test.ts`

**modelService.ts：** `createModelService({ store, secrets, testConnection })` → `list()`（校正失效选择并持久化）、`save(input)`（校验名称/URL/模型/密钥；新建必须密钥；编辑密钥留空沿用旧密文；返回 `ModelListResult`）、`remove(id)`（返回回退后的 `ModelListResult`）、`setSelected(id | null)`（无效 ID 回退第一个）、`test(input)`（未填新密钥时用已存密钥）、`resolve(id)`（返回含明文密钥的 `ResolvedModel`，密钥无法解密时抛 `CONFIG`）。

**interpretationService.ts：** `createInterpretationService({ store, modelService, streamChat, emit, now, generateId })`：
- `start(input)`：单活动请求守卫（`BUSY`）；校验 Spec/目录/模型；扫描并读取全部 Markdown；无文件 → `NO_FILES`；构造消息；返回 `StartInterpretationResult`，流式任务在 `setTimeout(0)` 中启动。
- 流式成功且内容非空 → 生成 `InterpretationRecord`（完成时间 `createdAt`、`durationMs`、`fileCount`、`charCount`）→ `store.saveInterpretation` → `emit.done`；空内容抛 `EMPTY_RESPONSE`。
- 失败/取消 → `emit.error`（`cancelled` 标记），不写任何文件或索引；清理活动状态。
- `cancel(requestId)`：命中活动请求则 `abort()` 返回 true，否则 false；`dispose()` 取消进行中请求。

**ipc.ts / index.ts：** `app.getPath('userData')` 下 `data/` 注入 `createStore`；用 `safeStorage` 构造真实加密后端；`dialog:selectDirectory` 使用 `dialog.showOpenDialog`；所有通道按 `src/shared/ipc.ts` 注册并返回 `IpcResult`；`generateId` 用 `randomUUID`；`emit` 推送到所有窗口 `webContents.send`。窗口：1360×860，最小 1080×680，`titleBarStyle: 'hiddenInset'`，开发模式 Dock 图标，`setWindowOpenHandler` 仅外部 http(s) 链接，生产环境通过 `onHeadersReceived` 注入 CSP；支持 `OPENSPEC_READER_USER_DATA` 环境变量覆盖 `userData`（供 E2E 隔离）。退出前 `dispose()`。

**preload/index.ts：** 通过 `contextBridge` 暴露 `window.api: DesktopApi`，事件订阅函数返回取消订阅闭包。

**测试：** 模型校验失败场景、默认选中第一个、记住选择、删除选中回退第一个、编辑留空保留密钥、测试连接使用已存密钥；解读成功落盘并推送 chunk/done、取消不落盘、上游错误不落盘、空响应报错、并发 start 返回 BUSY、无 Markdown 文件报错、目录缺失报错。

**Commit：** `feat: 实现模型服务、解读服务与安全 IPC 层`

---

### Task 6: 渲染进程骨架、样式与三栏可拖拽布局

**Files:**
- Create: `src/renderer/src/App.tsx`、`src/renderer/src/styles.css`、`src/renderer/src/lib/format.ts`、`src/renderer/src/components/TopBar.tsx`、`ResizeHandle.tsx`、`SpecSidebar.tsx`、`FilesPanel.tsx`、`InterpretationsPanel.tsx`、`ReaderPane.tsx`、`Toast.tsx`、`ConfirmDialog.tsx`
- Test: `tests/renderer/format.test.ts`

**要点：**
- 浅色专业文档风：底色 `#f5f7fb`，白色面板，slate 文本与边框，indigo 主色；系统字体（PingFang SC / -apple-system）；`styles.css` 用 `@import "tailwindcss"`、highlight.js `github.css` 与自定义 `.markdown-body` 样式（标题、段落、表格斑马纹、代码块、引用、Mermaid 居中）。
- 顶栏高度 52px，macOS 交通灯左侧留白，拖拽区域 + 按钮 `no-drag`。
- 三栏 flex 布局：左栏默认 250px（200–380）、中栏默认 330px（270–480）、右侧自适应（最小 420px）；拖拽手柄 4px，宽度持久化到 `localStorage`；中栏上下比例可拖拽（默认 42% / 58%，最小 140px），持久化。
- `formatDateTime(iso)` → 本地 `YYYY-MM-DD HH:mm:ss`。

**Commit：** `feat: 搭建浅色三栏可拖拽界面骨架`

---

### Task 7: Spec 管理（列表、添加、编辑、删除）

**Files:**
- Create: `src/renderer/src/components/SpecFormDialog.tsx`、完善 `SpecSidebar.tsx` 与 `App.tsx`

**要点：**
- 左栏展示 Spec 标题、截断目录路径、悬停编辑/删除按钮；空状态引导「添加 Spec」。
- `SpecFormDialog`：标题必填；目录可输入也可点「选择目录」调用 `window.api.selectDirectory()`；保存时展示提交中状态与校验错误；编辑回填。
- 删除确认弹窗：说明仅移除应用内记录、磁盘原目录不受影响；复选框「同时删除关联的解读记录」（默认勾选）；确认后刷新列表并清理相关选择状态。
- 添加/编辑后自动选中该 Spec 并触发文件与解读列表加载。

**Commit：** `feat: 实现 Spec 管理界面与删除确认流程`

---

### Task 8: 文件列表与 Markdown 原文预览

**Files:**
- Create: `src/renderer/src/components/MarkdownView.tsx`、`MermaidDiagram.tsx`；完善 `FilesPanel.tsx`、`ReaderPane.tsx`

**要点：**
- `FilesPanel`：加载中 / 空目录 / 目录失效错误（含错误信息与「重试」按钮）/ 文件列表（相对路径、悬停高亮、选中态）；刷新按钮。
- 点击文件调用 `specs.readFile`，阅读区显示原文，信息条显示相对路径与只读标识。
- `MarkdownView`：`react-markdown` + `remarkGfm` + `rehypeHighlight({ ignoreMissing: true })`；不启用 raw HTML；`code` 渲染器识别 `language-mermaid` → `MermaidDiagram`；链接 `target="_blank"` 由主进程拦截外部打开。
- `MermaidDiagram`：动态 `import('mermaid')`，`securityLevel: 'strict'`，唯一渲染 ID，300ms 防抖，模块级 SVG 缓存，失败捕获并回退展示源码与错误提示，卸载/切换时清理临时 DOM。
- 流式过程中未闭合的 Mermaid 代码块不会导致界面报错。

**Commit：** `feat: 实现文件列表、原文预览与 Mermaid 渲染`

---

### Task 9: 模型配置管理与模型选择器

**Files:**
- Create: `src/renderer/src/components/ModelConfigDialog.tsx`；完善 `TopBar.tsx`、`App.tsx`

**要点：**
- 顶栏模型下拉：选项显示「配置名称 · 模型」；默认选中第一个；切换即调用 `models.setSelected` 并更新状态；无配置时显示「请先添加模型配置」。
- `ModelConfigDialog`：左侧（或顶部）配置列表 + 「新增配置」；表单字段：配置名称、Provider 下拉（切换自动填入预设 Base URL 与默认模型，custom 不覆盖或置空）、Base URL、API Key（password + 显示/隐藏切换；编辑时留空提示沿用已保存密钥）、模型名称。
- 「测试连接」：调用 `models.test`，展示测试中 / 成功（含耗时）/ 失败原因（红色错误文案与图标）。
- 保存 / 删除（二次确认）/ 关闭；操作后刷新顶栏选择器与弹窗内列表。

**Commit：** `feat: 实现模型配置管理与选择记忆`

---

### Task 10: 流式智能解读、历史列表与删除

**Files:**
- 完善 `InterpretationsPanel.tsx`、`ReaderPane.tsx`、`App.tsx`；新增 `src/renderer/src/hooks/useStreamingInterpretation.ts`（或等价逻辑）

**要点：**
- 中栏下按钮：无选中 Spec 或无模型配置时禁用；生成中变为「停止生成」（红色/次要样式），调用 `interpretations.cancel`；完成后恢复。
- 点击「智能解读」：调用 `interpretations.start`；事件订阅在 App 挂载时注册一次；按 `requestId` 匹配（对早到事件做临时缓冲）。
- chunk 批量刷新（约 50ms）：阅读区切换为实时预览，信息条显示「生成中…」+ 模型名称；中栏历史顶部出现置顶「正在生成…」实时条目，点击可回到实时预览。
- 正常完成：使用 `done` 事件内容刷新历史列表（新记录置顶），实时条目变为正式记录；若阅读区仍在实时预览则自动展示新记录并选中；不覆盖旧记录。
- 取消：提示「已停止生成」，不新增记录；错误：Toast 显示主进程中文错误信息并恢复按钮；若阅读区为实时预览则回到原视图或空态。
- 历史列表显示 `formatDateTime(createdAt)` 与模型名称；点击 `interpretations.get(id)` 后阅读区顶部展示模型名称与生成时间。
- 删除：二次确认（说明同步删除本地解读文件）→ `interpretations.delete` → 刷新列表；若正查看被删记录则清空阅读区。

**Commit：** `feat: 实现流式智能解读、历史回看与记录删除`

---

### Task 11: Logo 设计与图标生成

**Files:**
- Create: `build/icon.svg`、`scripts/generate-icons.mjs`；生成 `build/icon.png`（1024）、`build/icon.icns`、`build/icon.iconset/*`

**要点：**
- SVG 1024×1024：macOS 圆角方形留白、靛蓝→天青渐变底、白色文档卡片（折角、清单圆点与文本线）叠加右下角智能闪光/对话气泡徽章。
- 脚本用 sharp 输出各尺寸 PNG（16, 32, 64, 128, 256, 512, 1024）并调用 macOS `iconutil -c icns`。
- 用 `ViewImage` 查看 1024 PNG 与 32px 小图确认效果与清晰度。
- 主进程开发模式 Dock 图标与 BrowserWindow icon 指向 `build/icon.png`。

**Commit：** `feat: 设计应用 Logo 并生成 macOS 全套图标`

---

### Task 12: electron-builder 打包配置与实际打包验证

**Files:**
- Create: `electron-builder.yml`；完善 `package.json`

**要点：**
- `appId: com.openspec.reader`、`productName: OpenSpec智能解读`、`artifactName: OpenSpecReader-${version}-${arch}.${ext}`、`directories.output: release`、`directories.buildResources: build`、`files: [out/**/*, package.json]`、`asar: true`、`mac.icon: build/icon.icns`、`mac.target: [dmg, zip]`、`mac.identity: null`、`mac.hardenedRuntime: false`、`dmg.writeUpdateInfo: false`。
- 执行 `npm run build` 后 `npm run dist:mac:arm64`，检查 `release/` 下产物存在；再按耗时执行 x64 打包验证（`--mac --x64`）。
- 启动打包后的 `.app` 验证无崩溃（可配合 E2E 或 `open` 后检查进程）。
- 必要时在 `.gitignore` 中排除 `release/`。

**Commit：** `build: 配置 electron-builder 并验证 macOS 打包`

---

### Task 13: 自动化验证（单元 + 集成 + E2E 冒烟）

**Files:**
- Create: `tests/e2e/smoke.mjs`（如可行）；完善已有测试

**要点：**
- 先完成所有单元测试通过、`npm run typecheck`、`npm run build`。
- E2E 脚本（playwright-core `_electron` + 本地 Mock SSE 服务）：
  1. 用临时目录覆盖 `OPENSPEC_READER_USER_DATA`，生成样例 OpenSpec 目录（`proposal.md`、`specs/access-control/spec.md`、`design.md`、`tasks.md`）。
  2. 启动应用；添加 Spec（输入标题与目录）；确认文件列表显示完整相对路径；点击嵌套 `specs/access-control/spec.md` 预览原文。
  3. 打开模型配置，新增自定义配置指向本地 Mock SSE 服务（密钥测试值），点击测试连接成功，保存；确认顶栏选中并重启后记住选择。
  4. 点击智能解读：Mock 服务分片流式返回含 GFM 表格与 Mermaid flowchart 的中文报告；断言按钮期间禁用、阅读区实时显示内容、完成后出现历史记录（含模型名与时间）、表格与 Mermaid SVG 渲染成功。
  5. 校验 `userData/data/interpretations/files/*.md` 与索引存在、用户 Spec 目录文件清单与内容未被修改。
  6. 删除解读记录并确认 → 断言列表清空且本地 md 文件被删除。
  7. 尝试截图保存到 `docs/screenshots/` 供 README 使用（成功则引用真实截图，否则保留占位）。
- 如沙箱/环境导致 Electron 无法自动化启动，记录真实原因并改为手动启动冒烟 + 主进程集成测试覆盖。

**Commit：** `test: 补充端到端冒烟测试与验证脚本`

---

### Task 14: 文档交付

**Files:**
- Create: `README.md`、`AGENTS.md`

**README 要点：** 项目简介与三栏功能说明、功能截图（真实截图或占位）、环境要求（macOS、Node 20+）、国内镜像安装（`.npmrc` 说明与 `ELECTRON_MIRROR` 等环境变量备用命令）、启动与构建命令、macOS arm64/x64 打包命令与产物位置、数据存储说明（`userData/data` 目录结构、safeStorage、删除行为）、模型 Provider 预设表、常见问题（目录失效、401、超时等）。

**AGENTS 要点：** 项目定位、superpowers 开发流程约定（brainstorming → writing-plans → executing-plans / verification-before-completion，设计与计划位于 `docs/plans/`）、目录结构说明、IPC 规范（通道命名、`IpcResult`、preload 白名单、事件方法）、服务层不 import electron 的可测试性原则、红线（严禁写入/删除用户 Spec 目录；严禁向渲染进程返回明文 API Key；保持 contextIsolation/sandbox；所有写入限于 userData；不把密钥写入日志）、常用命令与测试要求。

**Commit：** `docs: 添加 README 与 AGENTS 开发约定`

---

## 最终验收清单

- [ ] 添加/编辑/删除 Spec 可用，目录失效提示清晰，删除不触碰原目录。
- [ ] 添加/编辑/删除/测试模型配置可用，顶栏记住选择并正确回退。
- [ ] 流式解读可停止、按钮状态正确、失败不产生记录、每次生成新记录。
- [ ] 阅读区展示模型名称与生成时间，Markdown 表格、代码高亮、Mermaid 正常渲染。
- [ ] 删除解读同步删除本地 md 文件与索引。
- [ ] `npm run typecheck`、`npm test`、`npm run build` 通过；打包产物生成。
- [ ] README、AGENTS、.npmrc、Logo 全套资源、electron-builder 配置齐全。
