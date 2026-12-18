# OpenSpec智能解读 — 设计文档

- 日期：2026-12-18
- 状态：已评审确认
- 技术路线：electron-vite + React + TypeScript + Tailwind CSS + electron-builder

## 1. 背景与目标

OpenSpec 生成的文档（`proposal.md`、`specs/**/spec.md`、`design.md`、`tasks.md` 等）以 AI 编码智能体为目标读者，强调行为契约与增量描述，人类直接阅读晦涩。本项目开发一款 Electron 桌面应用「OpenSpec智能解读」，读取指定 Spec 目录下的全部 Markdown，调用 OpenAI 兼容大模型，生成整合、通俗、可视化的中文解读报告，并在应用内管理 Spec、模型配置与历史解读。

### 成功标准

- macOS 本地可启动，三栏布局清晰美观，无控制台报错。
- 完整走通：添加 Spec → 浏览多层级 Markdown 原文 → 添加模型配置 → 选择模型并记住选择 → 流式生成解读（含表格与 Mermaid）→ 历史回看（显示模型与时间）→ 删除解读（本地文件同步清除）。
- 交付 `.npmrc`、`README.md`、`AGENTS.md`、全套尺寸 Logo、electron-builder 配置，并实际完成一次 macOS 打包验证。

### 非目标

- 不编辑、格式化或回写用户的 Spec 文档。
- 不实现会话式追问、向量检索、多模型并行对比。
- 不处理非 OpenAI Chat Completions 协议（如 Anthropic Messages、Responses API）。
- 不实现代码签名/公证；打包产物为未签名应用。

## 2. 技术选型

| 关注点 | 选型 | 说明 |
| --- | --- | --- |
| 桌面框架 | Electron | `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true` |
| 构建 | electron-vite | 统一构建主进程 / preload / 渲染进程，支持 HMR |
| 界面 | React 19 + TypeScript + Tailwind CSS v4 | 不引入额外状态库，使用 hooks 管理状态 |
| Markdown | react-markdown + remark-gfm + rehype-highlight + highlight.js | 不启用 `rehype-raw`，原始 HTML 默认转义 |
| 图表 | mermaid | 代码块 `language-mermaid` 渲染，失败回退展示源码 |
| 打包 | electron-builder | macOS `dmg` + `zip`，支持 arm64 / x64 |
| 测试 | Vitest（单元）+ 本地 Mock SSE 服务 + Playwright Electron 冒烟 | E2E 视沙箱能力执行，不能执行时如实记录 |
| 图标生成 | sharp（devDependency）+ `iconutil` | SVG 源图 → 1024 PNG → iconset → `icon.icns` |

对比过的其他方案：手写 Vite 并行构建脚本（样板多、监听重启需自维护）；Electron Forge（Vite 插件繁琐、macOS 打包灵活度较低）。均不采用。

## 3. 进程架构

```
src/
├── shared/          # 主进程、preload、渲染进程共享的类型、IPC 通道、Provider 预设、提示词
├── main/
│   ├── index.ts     # 应用生命周期、窗口创建、安全策略、Dock 图标
│   ├── ipc/         # IPC Handler 注册（specs / models / interpretations / dialog）
│   └── services/
│       ├── store.ts                  # userData 下 JSON 原子读写与索引管理
│       ├── specScanner.ts            # 递归扫描 .md/.markdown、排序、安全读文件
│       ├── secretStore.ts            # safeStorage 加解密 API Key（含回退）
│       ├── llmClient.ts              # OpenAI 兼容流式客户端、测试连接、错误映射
│       ├── sse.ts                    # SSE 流解析
│       └── interpretationService.ts  # 解读请求生命周期、单活动请求守卫、流式推送、落盘
├── preload/
│   └── index.ts     # contextBridge 暴露类型安全的 window.api
└── renderer/
    ├── index.html
    └── src/
        ├── App.tsx
        ├── components/   # 三栏布局、面板、阅读区、弹窗、Toast
        └── hooks/        # 流式状态、拖拽分栏、Mermaid 渲染等
```

### 安全基线

- 渲染进程关闭 Node 集成、开启上下文隔离与沙箱；仅通过 preload 暴露的白名单方法访问主进程能力。
- 渲染进程永不直接接触文件系统与明文 API Key；编辑模型时 API Key 留空表示沿用已存密钥。
- 外部链接通过 `shell.openExternal` 打开且仅允许 `http:` / `https:`。
- 所有写操作只发生在 `app.getPath('userData')` 下；**严禁向用户 Spec 目录写入、重命名或删除任何内容**。

## 4. 数据与存储

存储根目录：`app.getPath('userData')/data/`。

| 文件 | 内容 |
| --- | --- |
| `specs.json` | `Spec[]`：`{ id, title, directory, createdAt, updatedAt }` |
| `models.json` | `ModelConfig[]`：`{ id, name, provider, baseUrl, model, apiKeyEncrypted?, createdAt, updatedAt }` |
| `settings.json` | `{ selectedModelId: string \| null }` |
| `interpretations/index.json` | `InterpretationRecord[]`（不含正文） |
| `interpretations/files/<id>.md` | 单条解读的 Markdown 正文 |

- 所有 JSON 写入采用「写临时文件 → rename」原子替换；文件缺失时按空初始值处理，损坏 JSON 报错而非静默覆盖。
- `InterpretationRecord`：`{ id, specId, modelConfigId, modelName, provider, model, createdAt, fileCount, charCount }`；列表按 `createdAt` 倒序。
- 删除解读：先删 md 文件（不存在则忽略），再从索引移除。
- 删除 Spec：从 `specs.json` 移除；若用户选择「同时删除关联的解读记录」，级联删除其全部解读文件与索引项，否则保留孤立索引（界面不再可达，确认框明确提示）。绝不操作原目录。
- 密钥存储：`safeStorage.isEncryptionAvailable()` 为真时用 `safeStorage.encryptString` 加密并 base64 存入 `apiKeyEncrypted`（带 `enc:` 前缀）；不可用时回退为 `plain:` + base64（仅编码），并在界面注明受系统密钥链保护/本地编码的差异。

## 5. 大模型接入

### Provider 预设（内置，可编辑）

| Provider | 名称 | Base URL 预设 | 默认模型预设 |
| --- | --- | --- | --- |
| `deepseek` | DeepSeek | `https://api.deepseek.com` | `deepseek-flash` |
| `zhipu` | 智谱 GLM | `https://open.bigmodel.cn/api/paas/v4/` | `glm-5.4` |
| `opencode-go` | OpenCode Go | `https://opencode.ai/inference/go/openai/v1` | `kimi-k2.6` |
| `custom` | 自定义 OpenAI Compatible | 空 | 空 |

- 请求端点规范化：去掉末尾 `/`，若已以 `/chat/completions` 结尾则原样使用，否则追加 `/chat/completions`。
- 请求头：`Authorization: Bearer <key>`、`Content-Type: application/json`、自定义 `User-Agent`、每次生成携带稳定的 `x-opencode-session`（OpenCode Go 要求，其他兼容服务忽略）。
- 测试连接：以 `max_tokens: 1` 的非流式请求验证 Base URL、Key 与 Model，返回成功或中文失败原因。
- 流式：`stream: true`，解析 `data: {...}` 行与 `[DONE]`；兼容 `choices[0].delta.content` 为字符串/分段数组，忽略 `reasoning_content` 与空 delta；仅当 `content` 非空才落盘。

### 模型选择

- 下拉选择器默认选中第一个配置；切换后写入 `settings.json`。
- 上次选中的配置被删除或不存在时，自动回退到第一个可用配置；无配置时选择器显示引导并禁用「智能解读」。

## 6. 智能解读流程

1. 渲染进程调用 `interpretations:start({ specId, modelConfigId })`；主进程校验 Spec 目录存在、模型配置与密钥可用，生成 `requestId`。
2. 主进程维护单活动请求守卫：已有请求进行中时直接拒绝新请求，渲染进程同时禁用按钮。
3. 扫描目录下所有 `.md`/`.markdown` 并按相对路径排序，读取内容拼接为带文件分隔头的上下文，构造 `[system, user]` 消息发起流式请求。
4. 每个增量通过 `interpretations:chunk` 推送；渲染进程按约 50ms 批量刷新阅读区。
5. 正常结束且内容非空：写入 md 文件 → 追加索引 → 推送 `interpretations:done`（附完整记录）。
6. 出错、超时、空响应或用户停止：中止请求，推送 `interpretations:error`（区分 `cancelled` 与其他错误），不创建记录、不残留文件；界面恢复按钮可点击。
7. 每次成功生成都是全新记录，不覆盖旧记录。生成期间切换查看原文或其他历史时，流式状态保留，中栏提供置顶「正在生成…」实时条目可随时回到实时预览。

### 超时与错误映射

- 首包超时 60 秒、流空闲超时 90 秒、测试连接超时 20 秒；由 `AbortController` 与定时器实现。
- 401/403 → API Key 无效或无权限；404 → 接口地址或模型名称不正确；429 → 请求过于频繁或额度不足；5xx → 模型服务暂时不可用；网络错误 → 网络连接失败/无法访问接口地址；超时 → 请求超时；空响应 → 模型未返回有效内容。

## 7. 内置 System Prompt

强制输出以下中文 Markdown 结构：

1. 标题 + 「一句话看懂」摘要
2. 这次改动到底在做什么（背景、动机、目标）
3. 新旧行为对照表：`功能/场景 | 原本怎样 | 现在怎样 | 影响范围 | 风险等级`，重点标注 MODIFIED / REMOVED
4. 架构与流程解读：架构师视角说明为什么这样设计、为什么不选其他方案，并附至少一张 Mermaid 图（flowchart / sequenceDiagram / stateDiagram-v2 等）
5. 字段 / 接口 / 配置变更清单：结构化表格集中列出
6. 用户故事与验收清单：把 WHEN/THEN 场景改写成「作为…我希望…以便…」+ 可手工执行的验收结果
7. 风险与待确认决策点：3～5 条最易产生理解偏差、隐藏副作用或需人工拍板的问题

写作约束：跨文件整合而非逐文件复述；日常口语化，避免 SHALL/MUST 与契约腔；不编造原文没有的内容，无某类变更时明确写「本次无此类变更」；Mermaid 节点文本用双引号包裹，避免未转义括号与特殊字符。

User 消息：列出目录与文件清单，每个文件以 `===== FILE: <relativePath> =====` 分隔并附原文。

## 8. 界面与交互

- **顶栏**：Logo、「OpenSpec智能解读」、模型下拉选择器、「模型配置」按钮。
- **左栏（Spec 列表）**：添加 Spec；条目显示标题与目录路径，悬停显示编辑/删除。宽度可拖拽并持久化。
- **中栏上（文件列表）**：显示当前 Spec 全部 Markdown 全路径，按相对路径排序；提供刷新；目录失效时展示错误与重试入口。点击文件在阅读区预览原文（只读）。
- **中栏下（解读列表）**：顶部为「智能解读」/「停止生成」按钮；生成中置顶「正在生成…」实时条目；历史记录按生成时间倒序，显示本地时间 `YYYY-MM-DD HH:mm:ss` 与模型名称，支持删除（二次确认）。中栏上下比例可拖拽。
- **右栏（阅读区）**：顶部信息条——原文显示相对路径；解读显示**模型名称**与**生成时间**。正文渲染 GFM、代码高亮、Mermaid；Mermaid 渲染失败回退源码并提示。包含流式生成中的实时渲染。
- **弹窗**：Spec 表单（标题必填、目录必填且需存在、原生目录选择）；模型配置管理（列表 + 表单、Provider 预设自动填充可改、API Key 密码显示、测试连接状态反馈）；确认删除弹窗（删 Spec 含「同时删除关联的解读记录」勾选项，默认勾选，并说明不会删除磁盘原目录）。
- **反馈**：Toast 统一提示成功与错误；空状态有操作引导；浅色专业文档风配色。

## 9. Logo 与打包

- 设计方向：圆角方形渐变底（靛蓝→青色），文档卡片 + 清单勾选/规范线条 + 智能闪光/对话镜片元素，体现「规范文档 + 智能解读」。
- 产物：`build/icon.svg`（源）、`build/icon.png`（1024×1024）、`build/icon.icns`（含 16/32/64/128/256/512/1024 对应尺寸）。生成脚本 `scripts/generate-icons.mjs` 使用 sharp 与 macOS `iconutil`。
- 窗口：开发模式下通过 `app.dock.setIcon` 与 BrowserWindow `icon` 使用 Logo；打包应用使用 `icon.icns`。
- electron-builder：`appId: com.openspec.reader`、`productName: OpenSpec智能解读`、mac target `dmg` + `zip`、arch `arm64` / `x64`、`identity: null`（不签名），产物输出到 `release/`。
- `.npmrc` 配置 `registry`、`electron_mirror`、`electron_builder_binaries_mirror` 指向 npmmirror；README 说明对应环境变量用法。

## 10. 测试与验证

- 单元测试（Vitest，node 环境）：`specScanner`（过滤、排序、缺失目录、路径越界）、`store`（原子写、解读索引增删、级联删除、损坏文件报错）、`secretStore`（加密与回退）、`sse`（分块、多字节字符跨块、`[DONE]`、错误行）、`llmClient`（URL 规范化、请求构造、流式/非流式、HTTP 与网络错误映射、超时、取消）、`prompt`（结构与文件拼接）。
- 集成：本地 Mock OpenAI 兼容 SSE 服务，覆盖成功流式落盘、取消不落盘、401/500、空响应场景。
- E2E 冒烟：Playwright Electron 驱动完成添加 Spec、浏览原文、添加模型（指向本地 Mock SSE 服务）、生成流式解读、回看元信息、删除记录并校验文件清除；若运行环境无法启动 Electron 自动化则如实记录。
- 构建验证：`npm run typecheck`、`npm run build`、`npm run dist:mac:arm64`（及 x64 视耗时执行）。

## 11. 交付物清单

`README.md`、`AGENTS.md`（superpowers 流程、目录结构、IPC 规范、红线）、`.npmrc`、Logo 源图与全套尺寸、`electron-builder` 配置、完整源码与测试、设计文档与实施计划。
