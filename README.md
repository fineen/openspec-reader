# OpenSpec智能解读

> 把 OpenSpec 规范文档整合成人类一眼就能看懂的 AI 中文解读报告。

OpenSpec 生成的 `proposal.md`、`specs/**/spec.md`、`design.md`、`tasks.md` 等文档是写给 AI 编码智能体看的“行为契约”，人类直接阅读往往晦涩。**OpenSpec智能解读** 是一款 macOS 桌面应用：读取指定 Spec 目录下的全部 Markdown，调用任意 OpenAI Chat Completions 兼容大模型，流式生成整合、通俗、可视化的中文解读报告，并在应用内管理 Spec、模型配置、系统提示词与历史解读。

应用**只读**原始 Spec 目录，绝不编辑、重命名或删除其中的任何文件。

![主界面：三栏布局与智能解读报告（Mermaid 流程图）](docs/screenshots/main.png)

> 截图来自 E2E 冒烟测试（使用本地 Mock 模型服务与示例 Spec 目录）。

## 功能特性

- **三栏可拖拽布局**：左侧 Spec 列表；中栏上方 Markdown 文件列表、下方解读历史；右侧阅读区。分栏宽度与中栏上下比例可拖拽并持久化。
- **阅读区左右拆分与按 Spec 工作区**：阅读区可左右拆分为两栏；拆分后点击任意一栏即可选中，新打开的原文、解读或实时生成进入选中栏，另一栏保持不动，中栏高亮跟随选中栏。每个 Spec 独立保留自己的分栏结构与选中栏（仅本次运行内），切回时自动恢复；两栏独立滚动并可分别关闭，PDF 导出仍以所在栏文档为目标。
- **Spec 管理与自动打开**：添加、编辑、删除 Spec；支持原生目录选择；中栏按相对路径排序展示全部 `.md` / `.markdown` 文件并支持只读原文预览。选择 Spec 时自动打开阅读区：正在生成则展示实时内容，其次打开最新一条智能解读，其次打开排序第一个 Spec 文件，均无则显示欢迎空状态。
- **模型配置管理**：内置 DeepSeek、智谱 GLM、OpenCode Go 与自定义 OpenAI Compatible 四种 Provider 预设；支持新增、编辑、删除、测试连接；API Key 以密码框输入且不回显已存密钥；默认选中第一个配置，切换选择会持久化，选中项被删除时自动回退到第一个可用配置。
- **系统提示词配置**：可只读查看应用提供的内置系统提示词；支持新增、编辑、删除多个自定义系统提示词（标题 + 内容），并全局单选一个当前使用项。选中自定义提示词后完全替换内置提示词；删除当前使用的自定义提示词时自动回退到内置提示词。
- **流式智能解读**：按 Spec 独立生成，单个 Spec 同时仅允许一个生成；不同 Spec 可并行生成、互不干扰。生成中仅该 Spec 禁用「智能解读」并提供「停止生成」，停止只取消当前 Spec；后台 Spec 完成时在列表项显示会话内未读圆点，选中后清除。失败、超时、空响应或手动停止均**不会**产生记录或残留文件；每次成功生成都是全新记录，不覆盖旧记录。
- **解读历史**：按时间倒序展示，每条记录显示生成时间与模型名称；阅读区顶部高亮**模型名称**与**生成时间**；删除记录时同步清除本地对应的 `.md` 文件。
- **高质量阅读区**：GFM 表格、任务列表、代码高亮、Mermaid 图表渲染；Mermaid 渲染失败时回退展示源码并提示；流式生成中实时渲染。
- **导出 PDF**：阅读区可将当前正在查看的 Spec 文档或单条智能解读导出为 PDF（系统保存面板选择位置，含页眉元信息与页码，保留表格、代码高亮与 Mermaid 矢量图）。
- **内置中文 System Prompt**：强制要求全局整合、口语化表达、新旧行为对照表（重点标注 MODIFIED / REMOVED）、架构师视角 + Mermaid、数据库变更清单、字段/接口/配置变更清单、用户故事与验收清单、3～5 条风险与待确认决策点；可在「提示词配置」中改用自定义系统提示词完整替换它。
- **本地安全存储**：所有应用数据只写入 `userData` 目录（唯一例外是用户经系统保存面板明确选择的 PDF 导出路径，且拒绝写入任何已登记 Spec 目录）；API Key 优先使用系统密钥链（Electron `safeStorage` 异步加密）保存，不向渲染进程回传明文。

## 界面截图

| 模型配置与测试连接 | 添加 Spec | 提示词配置 |
| --- | --- | --- |
| ![模型配置弹窗](docs/screenshots/model-config.png) | ![添加 Spec 弹窗](docs/screenshots/spec-form.png) | ![提示词配置弹窗](docs/screenshots/prompt-config.png) |

| 删除解读二次确认 | 主界面（Mermaid 流程图） |
| --- | --- |
| ![删除解读确认](docs/screenshots/delete-confirm.png) | ![主界面](docs/screenshots/main.png) |

## 技术栈

| 关注点 | 选型 |
| --- | --- |
| 桌面框架 | Electron 45（`contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`） |
| 构建 | electron-vite 6 + Vite 8 + TypeScript 7 |
| 界面 | React 19 + Tailwind CSS v4 |
| Markdown / 图表 | react-markdown + remark-gfm + rehype-highlight + highlight.js；mermaid（`securityLevel: 'strict'`） |
| 打包 | electron-builder 26（macOS `dmg` + `zip`，arm64 / x64） |
| 测试 | Vitest（单元/集成）+ 本地 Mock OpenAI SSE 服务 + Playwright Electron E2E |
| 图标生成 | sharp（devDependency）+ macOS `iconutil` |

## 环境要求

- macOS 11 及以上（本次开发与打包验证环境：macOS 15.6.1 arm64，Node.js 22.22.0，npm 10.9.4）。
- 开发与打包需要下载 npm 包、Electron 二进制与 electron-builder 工具；仓库根目录的 `.npmrc` 已配置国内 npmmirror 镜像。

## 快速开始

### 1. 安装依赖

```bash
npm install
```

若 `npm install` 后 `node_modules/electron/dist` 缺失（部分 npm 版本不会自动执行 Electron 的 postinstall 下载），手动执行一次：

```bash
ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ node node_modules/electron/install.js
```

### 2. 开发运行

```bash
npm run dev          # 启动开发模式（主进程 + preload + 渲染进程 HMR）
npm run build        # 构建产物到 out/
npm run start        # 预览构建产物
```

### 3. 测试与校验

```bash
npm run typecheck    # 主进程/Node 侧与渲染进程两侧 TypeScript 检查
npm test             # Vitest 单元与集成测试（14 个测试文件，132 个用例）
npm run build        # 构建
npm run test:e2e     # Playwright Electron 冒烟测试（含提示词配置、多 Spec 并发生成与阅读区拆分对比场景，约 30 秒）
```

E2E 冒烟测试会启动真实 Electron 窗口，并内置了一个本地 Mock OpenAI 兼容 SSE 服务与临时 `userData` 目录，无需真实 API Key。测试脚本覆盖：

1. 添加 Spec 并校验文件列表排序与过滤，以及自动打开首个 Spec 文件
2. 预览嵌套目录（`specs/access-control/spec.md`）的 Markdown 原文
   - 2.1 导出当前 Spec 文档为 PDF（校验 Toast 提示、PDF 文件头 `%PDF-` 与非空大小、按钮恢复可用）
3. 添加模型配置并测试连接
4. 添加第二个配置，验证模型选择持久化与删除回退
   - 4.1 提示词配置：只读查看内置提示词，确认无编辑/删除入口且默认选中
   - 4.2 新增自定义提示词为当前使用项，验证「保存」不改变选中、未保存修改确认与选择持久化
5. 流式生成解读（校验流式推送、按钮禁用/恢复、表格与 Mermaid 渲染、模型名称/生成时间高亮、落盘内容、自定义 System Prompt 完整替换内置提示词与全部文件上下文）
   - 5.1 导出当前智能解读为 PDF（校验 Toast 提示、PDF 文件头 `%PDF-` 与非空大小、按钮恢复可用）
   - 5.2 编辑并删除当前自定义提示词：确认回退提示、`settings.json` 置空、界面自动回退内置提示词，后续生成使用内置提示词
6. 停止生成：不产生记录、不残留文件、按钮恢复可点击
7. 再次生成新解读：不覆盖旧记录
8. 删除解读记录：索引与本地 `.md` 文件同步清除并回到欢迎空状态
9. 多 Spec 场景：
   - 9.1 无解读且无文件：保持欢迎空状态
   - 9.2 有文件无解读：自动打开第一个文件；切回有解读的 Spec：自动打开最新解读
   - 9.3 并发生成：后台 Spec 生成中切到另一个 Spec 仍可独立开始生成；切回生成中的 Spec 自动展示实时内容；停止只影响当前 Spec 且不残留记录/文件
   - 9.4 后台完成：不弹成功 Toast，Spec 列表项出现未读圆点；选中后清除未读并自动打开最新解读
   - 9.5 阅读区选中栏位与按 Spec 独立工作区：拆分默认选中右栏与等宽布局；点击左/右栏切换选中且中栏高亮跟随；选中栏独立打开文件/记录、独立滚动与回顶；关闭栏位回到单栏并重置选中；不同 Spec 各自恢复拆分布局、左右内容与选中栏；删除选中栏记录后保持选中；编辑保存重置工作区；删除当前 Spec 后其他 Spec 工作区不受影响
10. 校验全部原始 Spec 目录完全未被修改、控制台无报错

测试还会校验空状态与生成中不显示「导出 PDF」按钮；除主窗口外，导出 PDF 使用的隐藏窗口控制台错误同样会被收集并在第 10 步断言为空。

> E2E 脚本启动 Electron 时附加了 `--no-sandbox --disable-gpu` 测试参数，用于兼容受限制的沙箱/CI 环境（嵌套 Chromium 沙箱在这些环境中可能无法初始化）。应用自身的 `webPreferences`（`contextIsolation`、`sandbox`、`nodeIntegration: false`）保持不变。
>
> 同时，E2E 会刷新 `docs/screenshots/` 下的界面截图；`npm run test:e2e -- --keep` 可保留临时目录便于排查。

### 4. 打包 macOS 应用

```bash
npm run dist:mac         # 依次打包 arm64 与 x64
npm run dist:mac:arm64   # 仅 arm64
npm run dist:mac:x64     # 仅 x64
```

产物输出到 `release/`：

| 文件 | 说明 |
| --- | --- |
| `release/OpenSpecReader-0.1.0-arm64.dmg` | Apple Silicon 安装镜像 |
| `release/OpenSpecReader-0.1.0-x64.dmg` | Intel 安装镜像 |
| `release/OpenSpecReader-0.1.0-arm64.zip` / `-x64.zip` | 对应架构压缩包 |
| `release/mac-arm64/OpenSpec智能解读.app` / `release/mac/OpenSpec智能解读.app` | 解包后的应用 |

打包配置见 `electron-builder.yml`：`appId: com.openspec.reader`、`productName: OpenSpec智能解读`、`icon: build/icon.icns`、`identity: null`（不签名/不公证）、`asar: true`，`app.asar` 仅包含 `out/` 与 `package.json`（不携带 `node_modules`，渲染进程依赖已由 Vite 打包）。

> 应用为未签名版本。若从网络下载后首次打开被 Gatekeeper 拦截，请在 Finder 中右键应用选择「打开」，或执行：
>
> ```bash
> xattr -dr com.apple.quarantine "/Applications/OpenSpec智能解读.app"
> ```

### 5. 重新生成图标

```bash
npm run icons
```

以 `build/icon.svg` 为源，生成 `build/icon.png`（1024×1024）、`build/icon-512.png`、`build/icon-32.png`、`build/icon.iconset/` 全部尺寸，并经 macOS `iconutil` 合成 `build/icon.icns`，同时同步到 `src/renderer/src/assets/logo.svg`。开发模式下窗口与 Dock 图标使用 `build/icon.png`，打包应用使用 `build/icon.icns`。

## 使用指南

### Spec 管理

- 点击左栏「添加 Spec」，填写标题并选择包含 OpenSpec 文档的目录（或直接粘贴路径）。标题必填；目录必须存在且为目录。
- 选中 Spec 时阅读区会自动打开内容：若该 Spec 正在生成智能解读则展示实时流式内容；否则若有解读记录则打开最新一条；否则若有 Markdown 文件则打开按相对路径排序的第一个文件；否则显示欢迎空状态。快速切换 Spec，或在自动打开加载期间手动点击其他文件/记录/实时条目时，以最新操作为准。
- 选中 Spec 后，中栏上方列出目录下递归扫描到的全部 `.md` / `.markdown` 文件（按相对路径排序），点击即可在阅读区只读预览原文。
- 悬停 Spec 条目可编辑或删除。删除 Spec 时会弹出确认框，默认勾选「同时删除关联的解读记录」：
  - 勾选：同时删除该 Spec 的全部历史解读索引项与本地 `.md` 文件。
  - 取消勾选：仅从应用列表中移除该 Spec，保留孤立的解读记录文件。
  - 无论哪种选择，**都不会触碰磁盘上的原始 Spec 目录**。
- 若原目录被移动或删除，文件面板会展示错误与重试入口，可通过编辑 Spec 修正目录。

### 模型配置

点击顶栏「模型配置」打开管理弹窗。Provider 预设如下（Base URL 与默认模型均可手动修改）：

| Provider | 名称 | Base URL 预设 | 默认模型预设 |
| --- | --- | --- | --- |
| `deepseek` | DeepSeek | `https://api.deepseek.com` | `deepseek-flash` |
| `zhipu` | 智谱 GLM | `https://open.bigmodel.cn/api/paas/v4/` | `glm-5.4` |
| `opencode-go` | OpenCode Go | `https://opencode.ai/inference/go/openai/v1` | `kimi-k2.6` |
| `custom` | 自定义 OpenAI Compatible | 空 | 空 |

- 接口端点会自动规范化：去掉末尾 `/`，若尚未以 `/chat/completions` 结尾则自动追加。
- 每次请求携带 `Authorization: Bearer <API Key>`、`Content-Type: application/json`、自定义 `User-Agent` 与稳定的 `x-opencode-session` 请求头（OpenCode Go 需要，其他兼容服务会忽略）。
- 「测试连接」使用非流式请求（`max_tokens: 16`）验证地址、Key 与模型，返回耗时与模型回复，或中文失败原因。
- 新增配置必须填写 API Key；编辑配置时留空表示沿用已保存密钥，填写则替换。已保存的 API Key 不会回显到界面，也不会返回给渲染进程。
- 顶栏模型下拉选择器默认选中第一个配置；切换后写入 `settings.json`。若上次选中的配置被删除或已不存在，会自动回退到第一个可用配置；没有任何配置时禁用「智能解读」并引导前往配置。

### 系统提示词配置

点击顶栏「提示词配置」打开弹窗（位于「模型配置」右侧），左侧列出应用提供的内置提示词与自定义提示词，右侧查看或编辑：

- **内置提示词**：只读展示完整内容，不可编辑或删除；默认选中内置提示词。
- **自定义提示词**：可新增多个，每条包含标题（最多 60 字）与提示词内容（最多 20000 字）；支持编辑与删除。
- **当前使用**：全局只保存一个当前使用项（`settings.json.selectedPromptId`，为 `null` 时使用内置）。点击右上角「设为当前使用」生效；对正在编辑的自定义提示词会先保存再设为当前。「保存」按钮只保存内容，不改变当前选中。
- **完全替换**：选中自定义提示词后，模型只收到该提示词作为 system 消息，不再拼接内置提示词。
- **删除回退**：删除当前使用的自定义提示词后，自动回退选中应用提供的内置提示词；删除非当前项不影响当前选中。
- **生成快照**：每次点击「智能解读」时读取当时的当前提示词；生成过程中再修改、删除或切换提示词，不影响已发起的请求。
- 表单有未保存修改时，切换列表项、点击「新增提示词」或关闭弹窗会先确认是否放弃修改。

### 生成与停止解读

- 选中 Spec 与模型后，点击中栏紫色的「智能解读」按钮开始流式生成；生成期间仅该 Spec 禁用「智能解读」并显示「停止生成」，其他 Spec 仍可各自开始生成，互不阻塞。
- 生成中的实时内容会置顶显示为「正在生成…」条目，切换查看其他 Spec、原文或历史解读不会丢失流式状态；切回正在生成的 Spec 时自动展示其实时内容。
- 点击「停止生成」只会中止当前选中 Spec 的请求；出错、超时、空响应或手动停止都不会创建记录或残留本地文件，界面恢复可操作。
- 后台（非当前选中）Spec 生成成功时不会弹出成功 Toast，而是在左侧该 Spec 项显示未读圆点；选中该 Spec 后清除未读并自动打开最新解读。后台生成失败时会弹出带 Spec 标题的错误 Toast。未读标记仅保存在本次运行内。
- 成功生成后，报告保存为一条全新历史记录（不覆盖旧记录），阅读区顶部高亮展示模型名称与生成时间（本地时间 `YYYY-MM-DD HH:mm:ss`）；仅当阅读区仍停留在该 Spec 的实时视图时自动切换到新记录，不打断正在查看的其他内容。

### 阅读区拆分对比与按 Spec 工作区

- 单栏已打开原文、历史解读或实时生成视图时，阅读区工具条右侧显示「拆分」按钮；欢迎空状态不显示。点击后当前文档保留在左栏，右栏显示空态占位并自动成为选中栏，左右各占阅读区宽度 50%。
- 只有左右拆分时才存在「选中的阅读区」：鼠标左键点击栏内任意位置（正文、空白、工具条等）即选中该栏，选中栏用 2px indigo 内描边高亮且不改变布局；单栏无选中描边。右键不改变选中。
- 拆分后所有新打开动作（点击文件、历史解读、实时条目、开始「智能解读」）只更新当前选中栏，另一栏的内容与滚动位置保持不动；中栏选中的文件/解读/实时高亮跟随选中栏当前展示的文档，选中栏为空时不高亮。
- 选中空栏时占位提示会说明将在此栏打开；关闭任意一栏回到单栏后选中失效，再次拆分重新默认选中右栏。
- 每个 Spec 独立记忆自己的左右分栏内容、当前选中栏与空栏位置：切换到其他 Spec 再切回时原样恢复，不重新自动打开；首次访问某 Spec 仍按「实时生成 → 最新解读 → 第一个文件」自动打开到单栏左栏。添加 Spec 或编辑保存后该 Spec 重置并按首次访问重新自动打开；删除当前 Spec 后优先恢复下一个 Spec 的已有工作区。工作区仅在本次运行内保存，切回时滚动回到顶部。
- 两栏上下滚动互不影响；切换某栏展示的文档时仅该栏回到顶部。删除选中栏正在展示的解读记录后该栏回到空栏且保持选中。
- 拆分后左右工具条均显示「关闭」：关闭右栏后左栏占满，关闭左栏后右栏占满，均回到单栏并隐藏关闭按钮；单栏不显示关闭按钮。
- 每个非空栏的「导出 PDF」以该栏当前文档为导出目标，忙碌状态按 Spec 与栏位隔离；实时生成失败或被停止时，对应实时栏回到空态占位。

### 阅读区渲染

- 支持 GitHub Flavored Markdown：表格、任务列表、删除线等。
- 代码块使用 highlight.js 高亮；`language-mermaid` 代码块渲染为 Mermaid 图表。
- Mermaid 语法错误或渲染失败时回退展示源码并给出提示。
- 不启用 `rehype-raw`，原始 HTML 默认转义；外部链接仅允许 `http:` / `https:` 并通过系统浏览器打开。

### 导出 PDF

- 阅读区顶部在查看 Spec 文档或历史解读时显示「导出 PDF」按钮；生成中、加载中与空状态不显示。
- 点击后按钮立即显示「正在导出…」并禁用（此时弹出系统保存面板，默认文件名按内容自动生成）；取消保存面板后恢复可用，确认并导出成功后 Toast 提示导出路径。
- 导出的 PDF 沿用阅读区渲染（表格、代码高亮、Mermaid 矢量图、可点击链接），页眉显示文档元信息，页脚显示页码。
- 为保护用户资产，不能将 PDF 保存到任何已登记的 Spec 目录内；除此之外不会向 Spec 目录写入任何内容。

## 内置 System Prompt

`src/shared/prompt.ts` 内置中文解读提示词（可在「提示词配置」中只读查看），默认选中时强制模型输出以下结构；若改选自定义提示词，内置提示词不再发送，由自定义提示词完整替代：

1. 标题 + 「一句话看懂」摘要
2. 这次改动到底在做什么（背景、动机、目标）
3. 新旧行为对照表：`功能 / 场景 | 原本怎样 | 现在怎样 | 影响范围 | 风险等级`，重点标注 MODIFIED / REMOVED
4. 架构与流程解读：架构师视角说明为什么这样设计、为什么不选其他方案，并附至少一张 Mermaid 图
5. 数据库变更清单：`变更类型 | 对象（库/表/列/索引） | 具体改动 | 迁移与兼容影响 | 风险等级`，写明迁移影响（停机、锁表、回填、双写/灰度回滚等），无此类变更时写「本次无此类变更」
6. 字段 / 接口 / 配置变更清单表格
7. 用户故事与验收清单（把 WHEN/THEN 改写成「作为…我希望…以便…」+ 可手工执行的验收结果）
8. 风险与待确认决策点（3～5 条）

写作约束包括：跨文件整合而非逐文件复述；日常口语化，避免 SHALL/MUST 契约腔；不编造原文没有的内容，无某类变更时明确写「本次无此类变更」；Mermaid 节点文本用双引号包裹。User 消息按 `===== FILE: <relativePath> =====` 分隔并附全部文件原文。

## 数据与安全

### 存储位置

所有应用数据只写在 Electron `userData` 目录下，默认：

```
~/Library/Application Support/OpenSpec智能解读/data/
├── specs.json                    # Spec[]
├── models.json                   # ModelConfig[]（API Key 为密文或本地编码）
├── prompts.json                  # 自定义系统提示词（内置提示词不落盘）
├── settings.json                 # { selectedModelId: string | null; selectedPromptId: string | null }
└── interpretations/
    ├── index.json                # InterpretationRecord[]（不含正文，按时间倒序）
    └── files/<id>.md             # 每条解读的 Markdown 正文
```

- JSON 写入均采用「写临时文件 → rename」的原子替换；文件缺失按空初始值处理，损坏 JSON 报错而非静默覆盖。
- `settings.json` 中的 `selectedPromptId` 为 `null` 表示使用内置提示词；若指向已删除或不存在的自定义项，读取时自动回退内置并写回 `null`。模型选择与提示词选择写入时合并字段，互不覆盖。
- 可通过环境变量 `OPENSPEC_READER_USER_DATA` 覆盖 `userData` 目录（E2E 与便携/测试场景使用）：

  ```bash
  OPENSPEC_READER_USER_DATA=/tmp/openspec-user-data npm run dev
  ```

- 删除解读时先删除对应的 `interpretations/files/<id>.md`（不存在则忽略），再从索引中移除。
- PDF 导出是唯一例外：仅写入用户在系统保存面板中明确选择的路径，主进程会拒绝写入任何已登记 Spec 目录及其子目录；写入采用目标同目录临时文件 + rename，失败时清理临时文件。其余写操作仍只发生在 `userData` 下。

### API Key 保护

- 主进程通过 Electron `safeStorage` 异步接口（`isAsyncEncryptionAvailable` / `encryptStringAsync` / `decryptStringAsync`）加密 API Key，以 `enc:` + base64 存入 `models.json`。
- 若系统密钥链不可用，或可用性为真但实际加密失败（例如受限环境、密钥链被锁定），自动降级为 `plain:` + base64 本地编码存储。`plain:` 仅为编码而非加密，仅作兼容回退；此时界面中仍不会回显密钥。
- 已保存的 `enc:` 密钥在无法访问密钥链解密时，会提示编辑该模型配置重新填写 API Key。
- 渲染进程只能拿到 `hasApiKey` 布尔值，永远接触不到明文或密文 API Key；日志与错误消息中不输出密钥。

### Electron 安全基线

- `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`、`webSecurity: true`。
- 渲染进程仅通过 preload 的 `contextBridge` 白名单 `window.api` 访问主进程能力，不暴露 `ipcRenderer`。
- 生产打包版本通过 `onHeadersReceived` 注入 CSP：`default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'`。
- 窗口创建、外部链接打开、路径越界防护均在主进程完成；扫描 Spec 时过滤符号链接/越界路径，读取文件必须位于 Spec 目录内且为允许的 Markdown 扩展名。

## 项目结构

```
openspec_reader/
├── .npmrc                        # npmmirror 镜像（registry / electron / electron-builder）
├── electron-builder.yml          # macOS arm64/x64 打包配置
├── electron.vite.config.ts       # 主进程 / preload / 渲染进程构建配置
├── vitest.config.mts             # 单元测试配置
├── build/                        # 应用图标源与全套产物（icon.svg / icon.png / icon.icns / icon.iconset）
├── scripts/generate-icons.mjs    # 图标生成脚本
├── docs/
│   ├── plans/                    # 设计文档与实施计划（superpowers 流程产物）
│   └── screenshots/              # README 使用的界面截图（由 E2E 生成）
├── src/
│   ├── shared/                   # 三进程共享契约
│   │   ├── types.ts              # 领域类型、IPC 结果与错误码
│   │   ├── ipc.ts                # IPC 通道常量
│   │   ├── api.ts                # window.api 的类型定义 DesktopApi
│   │   ├── providers.ts          # Provider 预设
│   │   └── prompt.ts             # 内置 System Prompt、提示词元信息与上下文拼接
│   ├── main/
│   │   ├── index.ts              # 生命周期、窗口、Dock 图标、CSP、外链策略
│   │   ├── ipc.ts                # IPC Handler 注册与 Service 组装
│   │   └── services/             # 不依赖 electron，可独立单测
│   │       ├── store.ts          # userData JSON 原子读写、索引与级联删除
│   │       ├── specScanner.ts    # Markdown 扫描、排序、目录校验与安全读取
│   │       ├── secretStore.ts    # safeStorage 加解密与降级
│   │       ├── sse.ts            # SSE 流解析
│   │       ├── llmClient.ts      # OpenAI 兼容流式客户端、测试连接、超时与错误映射
│   │       ├── modelService.ts   # 模型配置 CRUD、选中项记忆与回退、连接测试
│   │       ├── promptService.ts  # 自定义提示词 CRUD、全局单选、回退与读取
│   │       ├── interpretationService.ts  # 按 Spec 隔离的并发请求守卫、流式推送、成功落盘
│   │       ├── pdfExportService.ts       # PDF 导出任务解析、路径校验、原子写入与页眉页脚模板
│   │       └── errors.ts         # AppErrorException 与错误归一化
│   ├── preload/index.ts          # contextBridge 暴露类型安全 window.api
│   └── renderer/
│       ├── index.html
│       └── src/
│           ├── main.tsx / App.tsx / styles.css
│           ├── assets/logo.svg
│           ├── lib/autoOpen.ts         # 选中 Spec 自动打开目标决策
│           ├── lib/readerPanes.ts      # 单个阅读区工作区状态、选中栏、路由与按记录/Spec 清理纯函数
│           ├── lib/readerWorkspaces.ts # 按 Spec 保存/恢复/更新/清理阅读区工作区
│           ├── lib/exportingPanes.ts   # 按 Spec 与栏位隔离的 PDF 导出忙碌状态
│           ├── lib/format.ts
│           └── components/       # TopBar、SpecSidebar、FilesPanel、InterpretationsPanel、
│                                 # ReaderPane、MarkdownView、MermaidDiagram、ExportView、
│                                 # Modal、SpecFormDialog、ModelConfigDialog、PromptConfigDialog、
│                                 # ConfirmDialog、Toast 等
└── tests/
    ├── shared/                   # prompt / providers
    ├── main/                     # store / specScanner / secretStore / sse / llmClient / 服务
    ├── renderer/                 # format、autoOpen 等纯函数
    └── e2e/smoke.mjs             # Playwright Electron 冒烟测试
```

## 常见问题

**启动 Electron 报 `sandbox initialization failed: Operation not permitted` 或 GPU 进程崩溃？**
这是受限沙箱/容器环境不允许 Chromium 嵌套沙箱导致的，不是应用代码问题。请在正常 macOS 桌面会话中运行；CI 中可参考 E2E 脚本附加 `--no-sandbox --disable-gpu` 启动参数（仅用于测试环境）。

**`npm install` 成功但 `npm run dev` 报找不到 Electron？**
部分 npm 版本不会执行 Electron 的 postinstall 下载脚本，执行：

```bash
ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ node node_modules/electron/install.js
```

**镜像配置不生效或处于企业代理环境？**
`.npmrc` 已写入 `registry`、`electron_mirror`、`electron_builder_binaries_mirror`（npmmirror）。可改用环境变量覆盖：

```bash
export npm_config_registry=https://registry.npmmirror.com
export ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/
export ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/
```

**测试连接/生成失败如何排查？**
主进程已将常见错误映射为中文原因：401/403（API Key 无效或无权限）、404（接口地址或模型名不正确）、429（请求过于频繁或额度不足）、5xx（模型服务暂时不可用）、网络错误（无法访问接口地址）、超时（首包 60 秒 / 流空闲 90 秒）、空响应（模型未返回有效内容）。先检查 Base URL（可只填到 `/v1`，应用会自动补 `/chat/completions`）、模型名称与 Key 是否有效。

**提示「当前环境无法访问系统密钥链，无法解密已保存的 API Key」？**
已保存的 `enc:` 密钥需要系统密钥链才能解密。请打开「模型配置」编辑该配置并重新填写 API Key；保存后如环境仍不可用会自动降级为 `plain:` 本地编码。

**停止生成或生成失败后为什么没有历史记录？**
这是设计行为：只有正常结束且返回有效内容的生成才会写入记录；取消、超时、出错、空响应都不会创建记录或残留文件。

**打包应用首次打开提示「无法验证开发者」？**
产物未签名（`identity: null`），请右键应用选择「打开」，或执行 `xattr -dr com.apple.quarantine "/Applications/OpenSpec智能解读.app"`。

## 验证记录

系统提示词配置功能交付实际执行并通过（同时回归原有功能）：

- `npm run typecheck`：通过
- `npm test`：13 个测试文件、125 个用例全部通过（含新增 `tests/main/promptService.test.ts` 与更新后的 store、prompt、interpretationService 用例）
- `npm run build`：构建成功
- `npm run test:e2e`：全部步骤通过，含 4.1/4.2 提示词配置、5.2 删除当前提示词回退内置、自定义/内置 System Prompt 请求断言、多 Spec 场景与第 10 步快照校验（真实 Electron 窗口 + 本地 Mock SSE 服务）
- 本次未改动打包配置，未重新执行 `npm run dist:mac`；上一轮 PDF 导出交付已通过打包验证
- 未使用真实大模型 API Key 进行联调（E2E 使用本地 Mock 服务），Provider 真实服务连通性请以「测试连接」结果为准

## 相关文档

- 设计文档：`docs/plans/2026-12-18-openspec-reader-design.md`
- 实施计划：`docs/plans/2026-12-18-openspec-reader.md`
- PDF 导出设计文档：`docs/plans/2026-12-18-pdf-export-design.md`
- PDF 导出实施计划：`docs/plans/2026-12-18-pdf-export.md`
- Spec 自动打开与按 Spec 独立生成设计文档：`docs/plans/2026-12-18-spec-auto-open-per-spec-generation-design.md`
- Spec 自动打开与按 Spec 独立生成实施计划：`docs/plans/2026-12-18-spec-auto-open-per-spec-generation.md`
- 系统提示词配置设计文档：`docs/plans/2026-12-18-prompt-config-design.md`
- 系统提示词配置实施计划：`docs/plans/2026-12-18-prompt-config.md`
- 协作者与智能体规范：`AGENTS.md`
