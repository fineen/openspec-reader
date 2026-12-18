# AGENTS.md

本文件面向参与本仓库开发的协作者与 AI 编码智能体，约定开发流程、架构边界、IPC 规范与不可违反的红线。修改代码前请先阅读本文件、`README.md` 与 `docs/plans/` 下的设计文档。

## 1. 项目定位

**OpenSpec智能解读** 是一款 macOS Electron 桌面应用：读取用户指定的 OpenSpec 目录下全部 Markdown 文档（只读），调用 OpenAI Chat Completions 兼容大模型流式生成中文解读报告，并提供 Spec 管理、模型配置管理与历史解读管理。

- 设计文档：`docs/plans/2026-12-18-openspec-reader-design.md`
- 实施计划：`docs/plans/2026-12-18-openspec-reader.md`
- 用户文档：`README.md`

## 2. 开发流程约定（superpowers）

功能开发与新需求请遵循以下流程，不要跳过设计与验证：

1. **brainstorming / 需求澄清**：先明确目标、非目标、交互与数据边界，再动代码。
2. **writing-plans / 设计沉淀**：将设计与实施计划保存到 `docs/plans/`，命名约定：
   - 设计文档：`YYYY-MM-DD-<topic>-design.md`
   - 实施计划：`YYYY-MM-DD-<topic>.md`
3. **executing-plans / 分步实施**：按计划小步提交，每个步骤完成可独立验证的改动并补充对应测试。
4. **verification-before-completion**：在宣称完成前实际运行相关校验命令并检查输出，失败或跳过必须如实说明；不得把未验证的改动标记为完成。
   - 每次改动至少运行：`npm run typecheck`、`npm test`、`npm run build`
   - 涉及界面交互、IPC、流式生成、模型配置、存储或打包配置时，额外运行：`npm run test:e2e`（需先 `npm run build`）
   - 涉及打包配置时运行 `npm run dist:mac:arm64`（或 `npm run dist:mac`）并确认 `release/` 产物
   - 涉及主进程/渲染进程公共行为时，在最终回复中列出实际执行的命令与结果
5. 提交信息使用中文、语义化前缀（如 `feat:`、`fix:`、`docs:`、`test:`、`chore:`、`refactor:`）。

## 3. 目录结构

```
src/
├── shared/                 # 三进程共享：类型、错误码、IPC 通道、window.api 契约、Provider 预设、提示词
│   ├── types.ts
│   ├── ipc.ts
│   ├── api.ts
│   ├── providers.ts
│   └── prompt.ts
├── main/
│   ├── index.ts            # 生命周期、BrowserWindow、安全策略、CSP、Dock 图标
│   ├── ipc.ts              # IPC Handler 注册、参数校验、Service 组装
│   └── services/           # 纯业务服务（禁止 import electron，依赖注入，可独立单测）
│       ├── errors.ts
│       ├── store.ts
│       ├── specScanner.ts
│       ├── secretStore.ts
│       ├── sse.ts
│       ├── llmClient.ts
│       ├── modelService.ts
│       ├── promptService.ts     # 自定义系统提示词 CRUD、全局单选、回退与读取快照
│       ├── interpretationService.ts
│       └── pdfExportService.ts  # PDF 导出任务解析、路径校验、原子写入与页眉页脚模板
├── preload/index.ts        # contextBridge.exposeInMainWorld('api', ...)
└── renderer/
    └── src/
        ├── App.tsx         # 状态编排与三栏布局
        ├── components/     # 各面板、弹窗、阅读区、导出视图（ExportView.tsx）、Toast、图标
        ├── lib/autoOpen.ts # 选中 Spec 自动打开目标决策纯函数
        ├── lib/format.ts   # 时间/大小等格式化
        └── assets/logo.svg # 与 build/icon.svg 同步
tests/
├── shared/                 # prompt / providers 单测
├── main/                   # 服务与核心逻辑单测（Vitest，node 环境）
├── renderer/               # 格式化、自动打开决策等纯函数单测
└── e2e/smoke.mjs           # Playwright Electron 冒烟测试（真实窗口 + 本地 Mock SSE）
build/                      # 图标源文件与生成产物（icon.svg / icon.png / icon.icns / icon.iconset）
scripts/generate-icons.mjs  # 图标生成脚本
docs/plans/                 # 设计文档与实施计划
docs/screenshots/           # E2E 自动生成的界面截图
electron-builder.yml        # macOS arm64/x64 打包配置
```

### 路径别名与 TypeScript 注意事项

- 别名：`@shared` → `src/shared`，`@main` → `src/main`，`@renderer` → `src/renderer/src`（见 `electron.vite.config.ts`、`tsconfig*.json`、`vitest.config.mts`）。
- 当前使用 TypeScript 7，`tsconfig` 中**没有 `baseUrl`**：非相对模块路径必须写成 `./` 形式（如 `./services/store`），不要写裸路径（如 `services/store`）。
- 代码风格：TypeScript strict、无分号、单引号、2 空格缩进；React 函数组件显式标注返回类型 `React.JSX.Element`；不引入额外状态库，使用 React hooks。
- 交互文案、错误文案、提示词均为中文；新增可交互元素或关键状态请添加 `data-testid` 以便 E2E 定位。

## 4. IPC 规范

### 契约位置

- 通道常量统一定义在 `src/shared/ipc.ts`，禁止在 handler 或 preload 中写裸字符串。
  - 命名约定：领域 + 动作，驼峰，如 `specs:list`、`models:save`、`interpretations:start`。
  - 事件通道以 `interpretations:` 为前缀：`interpretations:chunk`、`interpretations:done`、`interpretations:error`。
- 请求/响应类型定义在 `src/shared/types.ts`；渲染进程可见的 API 形状定义在 `src/shared/api.ts` 的 `DesktopApi`。
- preload（`src/preload/index.ts`）只能通过白名单对象 `window.api` 暴露方法，并保持与 `DesktopApi` 类型一致；**禁止暴露 `ipcRenderer` 或任意通道调用**。

### 返回结构

所有 `ipcMain.handle` 请求统一返回 `IpcResult<T>`：

```ts
type IpcResult<T> = { ok: true; data: T } | { ok: false; error: { code: ErrorCode; message: string } }
```

- 业务错误在主进程使用 `throw new AppErrorException(code, '中文消息')`，由 `registerIpcHandlers` 中的 `handle()` 统一经 `toAppError` 捕获并转换；不要把原始异常抛给渲染进程。
- 新增错误场景时在 `ErrorCode` 中增加语义化错误码，并映射为可直接展示的中文消息。
- 渲染进程调用 `window.api.*` 后必须判断 `result.ok`，失败时通过 Toast 或表单错误区展示 `result.error.message`。

### 事件订阅

- 主进程通过 `broadcast(channel, payload)` 只向所有未销毁窗口的 `webContents` 发送事件。
- `window.api.events.onChunk / onDone / onError` 必须返回取消订阅函数；渲染进程在 `useEffect` 清理函数中调用。
- 事件 payload 携带 `requestId`，`chunk` / `error` 同时携带 `specId`（`done` 通过 `record.specId` 归属）；渲染进程必须按 `requestId` 与 `specId` 精确归属，并过滤过期事件。

### 参数校验

- 每个 handler 在入口处校验参数类型与非空（`requireObject` / `requireString` 或服务层校验），不得假设渲染进程传入合法值。
- 主进程 handler 应保持轻薄：参数校验 → 调用 Service → 返回数据；业务规则放在 `src/main/services/` 中。
- `src/main/services/` 下的服务**禁止 import `electron`**，依赖通过参数注入（store、secrets、testConnection、streamChat、resolveModel、emit 等），确保可在 Vitest（node 环境）中独立测试。Electron 相关能力（`safeStorage`、`dialog`、`app`）只允许出现在 `src/main/ipc.ts`、`src/main/index.ts` 中。

## 5. 红线（不可违反）

1. **禁止修改原始 Spec 目录**
   - 原始 Spec 目录是用户资产。主进程与渲染进程都绝不能向其写入、创建、重命名、移动或删除任何文件/目录，也不能调用格式化或回写逻辑。
   - 对 Spec 目录只能做只读扫描与读取；读取必须通过 `specScanner` 的路径校验（拒绝越界路径、非 Markdown 扩展名、符号链接逃逸）。
   - 应用内「删除 Spec」只删除 `userData` 中的配置与（按用户勾选）应用自建的解读记录，绝不操作原目录。
   - 相关测试：`tests/main/specScanner.test.ts`，以及 E2E 第 10 步对全部 Spec 目录快照的一致性校验；改动后必须保持通过。

2. **所有写操作只发生在 `userData` 下**
   - 应用数据统一位于 `app.getPath('userData')/data/`（测试可通过 `OPENSPEC_READER_USER_DATA` 覆盖）。
   - 禁止在项目目录、Spec 目录或系统其他位置落盘用户数据；JSON 写入必须使用原子替换（临时文件 + rename）。
   - **唯一例外（PDF 导出）**：用户通过系统保存面板明确选择的 PDF 导出路径允许写入；主进程必须校验并拒绝写入任何已登记 Spec 目录及其子目录，且写入采用目标同目录临时文件 + rename，失败时清理临时文件。其余所有写操作仍只发生在 `userData` 下。

3. **API Key 安全**
   - 禁止把明文 API Key 或 `apiKeyEncrypted` 返回给渲染进程；对外只暴露 `PublicModelConfig`（含 `hasApiKey: boolean`）。
   - 编辑模型时 API Key 留空表示沿用旧密文；新增配置必须填写。
   - 禁止在日志、Toast、错误消息、IPC 事件中输出 API Key（包括请求头与请求体日志）。
   - 密钥读写必须经过 `SecretStore`（`safeStorage` 异步加密 `enc:`；不可用/失败时降级 `plain:` 本地编码）。不要绕过 `SecretStore` 直接读写 `apiKeyEncrypted`。

4. **Electron 安全基线不可放松**
   - `BrowserWindow.webPreferences` 必须保持 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`、`webSecurity: true`。
   - 渲染进程不得直接访问 Node/文件系统；不要引入 `@electron/remote` 或开启 `nodeIntegration`。
   - 生产环境 CSP 通过 `onHeadersReceived` 注入，不要放宽到 `unsafe-eval` 或任意远程源。
   - 外部链接只允许 `http:` / `https:` 且仅通过 `shell.openExternal` 打开；`setWindowOpenHandler` 与 `will-navigate` 防护不可删除。
   - Markdown 渲染不要启用 `rehype-raw`；Mermaid 保持 `securityLevel: 'strict'`，只插入渲染得到的 SVG，不要将模型输出原文直接注入 HTML。

5. **解读生命周期与数据一致性**
   - 每个 Spec 同一时间只允许一个活动的生成请求（按 Spec 的 `BUSY` 守卫）；不同 Spec 可同时生成、互不干扰。生成期间仅该 Spec 禁用「智能解读」按钮并展示「停止生成」；「停止生成」只取消当前选中 Spec 的请求。
   - 选中 Spec（启动默认选中、点击列表、添加/编辑保存后、删除当前 Spec 后落到下一个）时按「该 Spec 正在生成 → 最新解读 → 第一个 Spec 文件 → 欢迎空状态」自动打开阅读区；快速切换或自动打开加载期间手动操作时以最新操作为准，过期异步结果必须丢弃。
   - 后台（非当前选中）Spec 生成成功不弹成功 Toast，仅在该 Spec 列表项显示会话内未读圆点，选中后清除；后台生成失败弹带 Spec 标题的错误 Toast、不标未读；未读状态不跨重启持久化。
   - 失败、超时、空响应、手动停止：必须中止请求、不创建记录、不残留 `interpretations/files/<id>.md`。
   - 成功：先写 md 文件，再追加索引，最后推送 `done`；每次成功都生成新记录，**禁止覆盖旧记录**。
   - 删除解读记录必须同步删除本地 md 文件和索引项；删除 Spec 勾选级联删除时同样清理其全部解读文件与索引项（仅阻止删除自身正在生成的 Spec）。
   - 历史列表按 `createdAt` 倒序；记录中的 `modelName` 与 `createdAt` 必须来自当次生成实际使用的模型与时间。

6. **不要破坏交付与测试基础设施**
   - 修改 Provider 预设、接口地址规范化、SSE 解析、错误映射、提示词结构时，必须同步更新并运行对应单测与 E2E。
   - 修改 `src/shared/prompt.ts` 时保持七大结构要求（全局整合、新旧行为对照表含 MODIFIED/REMOVED、架构师视角 + Mermaid、字段/接口/配置清单、用户故事与验收、3～5 条风险与决策点、不编造），并更新 `tests/shared/prompt.test.ts`。
   - 修改打包配置后验证 `npm run dist:mac` 能产出 arm64/x64 的 dmg/zip，且 `app.asar` 不意外打入 `node_modules`。应用产物保持未签名（`identity: null`）。
   - E2E 启动参数中的 `--no-sandbox --disable-gpu` 仅用于自动化环境兼容，不得据此修改应用自身的 `webPreferences`。

## 6. 命令速查

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 开发模式启动 Electron（HMR） |
| `npm run typecheck` | 两侧 TypeScript 类型检查 |
| `npm test` | Vitest 单元/集成测试 |
| `npm run build` | electron-vite 构建到 `out/` |
| `npm run test:e2e` | Playwright Electron 冒烟测试（需先 `npm run build`；使用本地 Mock SSE，无需真实 Key） |
| `npm run icons` | 由 `build/icon.svg` 重新生成全套图标（需要 macOS `iconutil`） |
| `npm run dist:mac` | 打包 arm64 + x64 的 dmg/zip 到 `release/` |
| `npm run dist:mac:arm64` / `npm run dist:mac:x64` | 单架构打包 |

测试隔离要求：

- 新增主进程服务测试请使用临时目录（`mkdtempSync(join(tmpdir(), ...))`）并在 `afterEach` 清理，禁止读写真实 `userData` 或任何真实 Spec 目录。
- E2E 通过 `OPENSPEC_READER_USER_DATA` 指向临时目录，并在结束时断言原始 Spec 目录快照未变化、控制台无错误。
- 测试中不得写入真实 API Key；统一使用本地 Mock SSE 服务或测试替身。

## 7. 修改指引（常见任务）

- **新增 IPC 能力**：`src/shared/ipc.ts` 加通道 → `src/shared/types.ts` / `api.ts` 定义类型 → `src/main/services/` 实现业务 → `src/main/ipc.ts` 注册 handler 并校验参数 → `src/preload/index.ts` 暴露方法 → 渲染进程调用并处理 `IpcResult` → 补单测/E2E。
- **调整界面交互**：组件位于 `src/renderer/src/components/`，全局状态编排在 `App.tsx`；保持浅色专业文档风与现有 Tailwind 设计语言；新增交互控件记得加 `data-testid` 并补充 E2E 或单元测试。
- **调整模型接入**：预设见 `src/shared/providers.ts`；URL 规范化、请求构造、超时与错误映射见 `src/main/services/llmClient.ts`、`sse.ts`；同步维护 `tests/main/llmClient.test.ts`、`tests/main/sse.test.ts`。
- **调整提示词**：`src/shared/prompt.ts` 与 `tests/shared/prompt.test.ts` 同步修改；自定义提示词的校验、选择、删除回退与读取见 `src/main/services/promptService.ts` 与 `tests/main/promptService.test.ts`，界面交互见 `src/renderer/src/components/PromptConfigDialog.tsx`，修改后同步维护单测与 E2E。
- **调整打包 / 图标**：`electron-builder.yml`、`package.json` 的 `scripts`、`scripts/generate-icons.mjs`、`build/`；打包后检查 `release/` 与 `app.asar` 内容。
