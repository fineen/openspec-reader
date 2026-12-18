# 阅读区导出 PDF — 设计文档

- 日期：2026-12-18
- 状态：已评审确认
- 范围：阅读区当前查看的 Spec 文档或单条智能解读报告导出为 PDF

## 1. 背景与目标

阅读区目前支持浏览 Spec Markdown 原文与历史智能解读（含表格、代码高亮、Mermaid 图），但无法将内容带出应用。本次为阅读区增加「导出 PDF」能力，便于用户分享、归档或打印当前阅读内容。

### 目标

- 阅读区顶部 `MetaBar` 提供「导出 PDF」入口，仅对**已加载完成的当前内容**生效：单篇 Spec 文件或单条智能解读记录。
- 通过系统「另存为」面板让用户选择保存位置；默认文件名为按内容生成的安全文件名，默认目录为系统下载目录。
- 导出的 PDF 视觉与阅读区一致：保留 Markdown 排版、表格、代码高亮、Mermaid 矢量图（失败时回退展示源码）、可点击链接。
- PDF 附带页眉元信息与页脚页码。
- 严格保持现有安全基线，绝不向原始 Spec 目录写入任何文件。

### 非目标

- 不导出整个 Spec 目录、全部历史解读或合并打包。
- 不提供 PDF 封面页、目录页或水印。
- 不导出生成中的实时内容（`live` 状态不显示导出按钮）。
- 不支持导出为 Word/HTML 等其他格式，不增加批量导出与导出历史管理。
- 不修改任何原始 Spec 目录内容。

## 2. 交互设计

- **入口**：`ReaderPane` 的 `MetaBar` 右侧新增「导出 PDF」按钮（`data-testid="export-pdf-button"`），仅在 `view.kind === 'file'` 或 `view.kind === 'interpretation'` 且 `loading === false` 时显示；`empty`、`live`、加载中不显示。
- **点击流程**：
  1. 渲染进程调用 `window.api.pdf.export(target)`，仅传递目标标识：Spec 文件为 `{ kind: 'specFile', specId, relativePath }`，解读为 `{ kind: 'interpretation', interpretationId }`。
  2. 主进程校验参数并解析内容，随后弹出系统保存面板（`dialog.showSaveDialog`，默认目录 `app.getPath('downloads')`，过滤器仅 `pdf`）。
  3. 点击后即进入导出中状态：按钮切换为「正在导出…」并禁用（此时弹出系统保存面板）；同一时间仅允许一个导出任务。
  4. 用户取消：取消保存面板后按钮恢复可用，静默返回 `{ canceled: true }`，不提示、不报错。
  5. 成功：Toast 提示「PDF 已导出到 `<filePath>`」；失败：按 `IpcResult.error.message` 通过 Toast 展示；按钮恢复可用。
- **默认文件名**（对非法字符 `/ \ : * ? " < > |` 与控制字符清洗，替换为 `-`，去除首尾空白与结尾的 `.`）：
  - Spec 文件：`<Spec 标题>-<relativePath 将 / 替换为 ->.pdf`（保留原 `.md` 后缀后追加 `.pdf`），例如 `阅读器-specs-auth-spec.md.pdf`。
  - 智能解读：`<Spec 标题>-智能解读-<YYYYMMDD-HHmm>.pdf`（时间来自记录的 `createdAt`）。
- 导出过程中用户仍可切换阅读内容；导出任务以点击时的目标快照为准，完成后按钮恢复可用。

## 3. 架构与数据流

```
渲染进程 ReaderPane（导出按钮）
  │ window.api.pdf.export(target)
  ▼
主进程 ipc.ts（参数校验）
  │ pdfExportService.exportPdf(target)
  ├─ store / readSpecFile 解析正文与元信息（不信任渲染进程正文）
  ├─ chooseSavePath（dialog.showSaveDialog，注入）
  ├─ 目标路径校验（禁止写入任何已登记 Spec 目录）
  ├─ renderPdf(task)（注入：隐藏 BrowserWindow + printToPDF）
  │    ├─ 创建隐藏窗口 → 加载 renderer 导出路由 #export?token=...
  │    ├─ 导出视图 pdf:getTask(token) 拉取任务（token 仅可读取一次）
  │    └─ 导出视图渲染 MarkdownView/Mermaid → 就绪后 pdf:ready(token)
  ├─ 同目录临时文件 + rename 写入 PDF
  └─ finally 关闭隐藏窗口、清理 token 与临时文件
```

### 3.1 主进程纯业务服务

新增 `src/main/services/pdfExportService.ts`，禁止 import `electron`，全部外部能力通过参数注入，可在 Vitest（node 环境）独立测试：

- 依赖注入：`store`、`readSpecFile`、`chooseSavePath(defaultFileName): Promise<string | null>`、`renderPdf(task): Promise<Buffer>`、`writePdfFile(filePath, data)` / `renamePdfFile(from, to)`（默认实现使用 `node:fs/promises` 的 `writeFile` / `rename`）与 `generateTempSuffix()`（默认 `randomUUID`，用于同目录临时文件名）。
- 职责：
  - 目标解析：Spec 文件通过 `store.getSpec(specId)` + `readSpecFile(spec.directory, relativePath)` 读取；解读通过 `store.getInterpretation(interpretationId)` 读取记录与正文，并用 `store.getSpec(record.specId)` 获取 Spec 标题（缺失时回退 `未知 Spec`）。
  - 生成导出任务 `PdfExportTask`（正文、类型、Spec 标题、页眉文本、默认文件名）。
  - 单活动导出守卫：已有导出进行中时抛出 `EXPORT_BUSY`。
  - 保存路径校验：解析目标路径与所有已登记 Spec 目录的真实路径，若目标位于任一 Spec 目录内，抛出 `EXPORT_PATH_FORBIDDEN`。
  - 调用 `renderPdf` 并将返回的 `Buffer` 写入目标路径（同目录临时文件 + `rename`，失败时删除临时文件）。
- 导出路由与 `pdf:getTask` / `pdf:ready` 的 token 管理可放在主进程 `ipc.ts` 中（token 仅保存在内存，`pdf:getTask` 仅能读取一次，token 在导出任务结束时清理）。

### 3.2 隐藏窗口复用渲染组件

- 隐藏窗口加载与主窗口相同的 renderer 入口，通过 `location.hash`（`#export?token=<token>`）切换到导出视图 `src/renderer/src/components/ExportView.tsx`；主应用 `App` 不挂载，导出视图不包含侧栏、栏头等界面元素。
- 导出视图：
  1. 通过 `window.api.pdf.getTask(token)` 获取任务；失败时在页面内展示错误状态。
  2. 使用与阅读区相同的 `MarkdownView`（`react-markdown` + `remark-gfm` + `rehype-highlight`）与 `MermaidDiagram` 渲染正文，沿用 `styles.css` 与 `highlight.js` 主题；`MarkdownView` 不启用 `rehype-raw`。
  3. 等待 `document.fonts.ready` 与全部 Mermaid 图完成渲染（`MermaidDiagram` 增加 `data-mermaid-state="pending|ready|error"` 标记，导出视图等待不再存在 `pending` 状态），随后调用 `window.api.pdf.ready(token)` 通知主进程。
- 导出专用打印样式（在 `styles.css` 中以 `.export-document` / 类选中）：
  - 白色背景，A4 正文宽度自适应，保留 `.markdown-body` 排版与代码块/表头背景。
  - 代码块与表格允许换行，避免右侧裁切；表格行、Mermaid 图设置 `break-inside: avoid`；标题避免孤行（`break-after: avoid`）。
  - 隐藏滚动条与流式光标（导出视图非流式渲染，本身无光标）。
- 主进程 `src/main/ipc.ts`（Electron 能力仅允许出现在 `ipc.ts` / `index.ts`）创建隐藏窗口：
  - `show: false`，`webPreferences` 保持 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`、`webSecurity: true`，复用现有 preload。
  - 禁用导航与新开窗口（`will-navigate` 拦截、`setWindowOpenHandler` 拒绝）。
  - 加载完成后等待 `pdf:ready`，超时时间 15 秒；随后 `webContents.printToPDF`：
    - `pageSize: 'A4'`、`printBackground: true`、`displayHeaderFooter: true`；
    - 页眉 `headerTemplate`：Spec 文件显示 `Spec 标题 · 相对路径`；智能解读显示 `Spec 标题 · 模型名 · 生成时间`；对动态文本做 HTML 转义；
    - 页脚 `footerTemplate`：`第 <span class="pageNumber"></span> / <span class="totalPages"></span> 页`。
  - 无论成功失败都在 `finally` 中关闭隐藏窗口并清理 token。

## 4. IPC 契约

在 `src/shared/ipc.ts` 新增通道常量：

| 常量 | 通道 | 方向 | 说明 |
| --- | --- | --- | --- |
| `pdfExport` | `pdf:export` | 主窗口 → 主进程 | 发起导出，入参 `PdfExportTarget`，返回 `PdfExportResult` |
| `pdfGetTask` | `pdf:getTask` | 导出窗口 → 主进程 | 用 token 获取 `PdfExportTask`（仅可读取一次） |
| `pdfReady` | `pdf:ready` | 导出窗口 → 主进程 | 通知渲染就绪，返回 `boolean` |

类型定义（`src/shared/types.ts`）：

```ts
export type PdfExportTarget =
  | { kind: 'specFile'; specId: string; relativePath: string }
  | { kind: 'interpretation'; interpretationId: string }

export type PdfExportResult =
  | { canceled: true }
  | { canceled: false; filePath: string; fileName: string }

export interface PdfExportTask {
  kind: 'specFile' | 'interpretation'
  content: string
  specTitle: string
  headerText: string
  title: string
}
```

- `src/shared/api.ts` 的 `DesktopApi` 增加 `pdf` 命名空间：`export`、`getTask`、`ready`。
- `src/preload/index.ts` 仅暴露上述白名单方法，继续禁止暴露 `ipcRenderer` 或任意通道调用。
- 主进程 handler 入口使用 `requireObject` / `requireString` 校验：`kind` 仅接受 `specFile` 或 `interpretation`；`pdf:getTask` 与 `pdf:ready` 仅接受当前隐藏导出窗口（校验 `event.sender.id`）；token 仅保存在内存中，`pdf:getTask` 仅能读取一次（`taskTaken` 后拒绝重复读取），token 在导出任务结束（`finally`）时清理。
- `ErrorCode` 新增：
  - `EXPORT_BUSY`：「正在导出另一个 PDF，请稍候完成后再试。」
  - `EXPORT_PATH_FORBIDDEN`：「不能将 PDF 保存到 Spec 目录内，请选择其他位置。」
  - `EXPORT_FAILED`：「导出 PDF 失败：<原因>」
- 既有错误码沿用：目标 Spec/解读不存在用 `NOT_FOUND`，文件丢失用 `FILE_NOT_FOUND`，路径越界用 `PATH_OUTSIDE_SPEC`，非 Markdown 用 `FILE_NOT_ALLOWED`。

## 5. 安全与红线

- **不修改 Spec 目录**：所有读取必须经过 `store` 与 `specScanner`（`readSpecFile`）的校验；导出写入前再次校验目标路径不在任何已登记 Spec 目录内；`tests/main/specScanner.test.ts` 与 E2E 对 Spec 目录快照的一致性校验保持通过。
- **写操作例外说明**：在 `AGENTS.md` 红线 2 中补充明确例外——除 `userData` 外，仅允许写入用户通过系统保存面板明确选择的导出文件路径，且必须拒绝写入 Spec 目录及其子目录；其余写操作仍只发生在 `userData` 下。
- **不向渲染进程暴露敏感信息**：导出任务不包含 API Key 或任何密钥字段；错误消息与日志不输出正文内容或密钥。
- **Electron 安全基线不放松**：隐藏窗口同样启用 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`、`webSecurity: true`；生产环境 CSP 继续通过 `onHeadersReceived` 注入；导出视图不启用 `rehype-raw`，Mermaid 保持 `securityLevel: 'strict'`。
- **临时文件**：PDF 写入采用目标同目录临时文件 + rename，异常时清理临时文件，不向 Spec 目录写入临时文件（已提前拒绝）。

## 6. 错误处理与边界情况

| 场景 | 处理 |
| --- | --- |
| 用户取消保存面板 | 返回 `{ canceled: true }`，界面无提示 |
| 已有导出任务进行中 | 返回 `EXPORT_BUSY`，Toast 提示 |
| 目标 Spec/文件/解读不存在或已被删除 | 返回既有 `NOT_FOUND` / `FILE_NOT_FOUND` 中文消息 |
| 保存路径位于 Spec 目录内 | 返回 `EXPORT_PATH_FORBIDDEN`，不渲染、不写入 |
| 隐藏窗口加载失败、渲染超时（15 秒）、`printToPDF` 失败 | 关闭窗口与清理 token，返回 `EXPORT_FAILED` |
| 写入失败（无权限、磁盘错误） | 清理临时文件，返回 `EXPORT_FAILED` |
| Mermaid 图渲染失败 | 导出视图沿用阅读区的回退展示（显示错误提示与源码），不阻断 PDF 导出 |
| 导出期间阅读区切换内容或生成解读 | 导出任务不受影响；按钮在任务结束后恢复 |

## 7. 测试计划

- **单元测试**（`tests/main/pdfExportService.test.ts`，临时目录 + `afterEach` 清理）：
  - Spec 文件与解读两类目标解析，正文、Spec 标题、页眉文本与默认文件名正确。
  - 文件名清洗与时间格式（`YYYYMMDD-HHmm`）。
  - 取消保存面板静默返回；单活动导出守卫；目标不存在/越界错误映射。
  - 保存路径位于已登记 Spec 目录内时拒绝且不写任何文件。
  - `renderPdf` 失败与写入失败时清理临时文件、释放守卫。
  - token 一次性读取与来源校验（仅接受当前隐藏导出窗口、重复读取被拒绝）由 E2E 导出流程间接覆盖，未单独编写 token 管理器单测。
- **E2E**（扩展 `tests/e2e/smoke.mjs`）：
  - 通过 Playwright 在主进程替换 `dialog.showSaveDialog` 返回临时目录下的目标路径。
  - 在 Spec 文件阅读视图点击 `[data-testid="export-pdf-button"]`，断言 Toast 出现且生成 PDF 文件以 `%PDF-` 开头、大小非零。
  - 在智能解读视图重复导出，断言同样成功。
  - 继续断言原始 Spec 目录快照未变化、控制台无错误；空状态/生成中不出现导出按钮。
- **必须运行的验证命令**：`npm run typecheck`、`npm test`、`npm run build`、`npm run test:e2e`（需先 build）。本次不涉及打包配置，不要求执行 `dist`。

## 8. 文档与后续

- 新增本设计文档 `docs/plans/2026-12-18-pdf-export-design.md`。
- 新增实施计划 `docs/plans/2026-12-18-pdf-export.md`（实施前通过 writing-plans 编写）。
- 更新 `AGENTS.md`（红线 2 导出路径例外；目录结构补充 `pdfExportService.ts`、`ExportView.tsx`）与 `README.md`（导出 PDF 使用说明）。
- 实现按步骤进行并补充测试，提交信息使用中文语义化前缀（如 `feat: 阅读区支持导出 PDF`）。
