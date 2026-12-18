# 阅读区导出 PDF 实施计划

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 在阅读区为当前查看的单篇 Spec Markdown 或单条智能解读提供「导出 PDF」（系统保存面板、页眉元信息 + 页码、隐藏窗口复用渲染组件），不触碰 Spec 目录。

**Architecture:** 渲染进程只传目标标识；主进程纯业务服务 `pdfExportService` 负责读取正文/元信息、默认文件名、路径校验、单活动守卫与原子写文件（可注入、可单测）；`src/main/ipc.ts` 创建保持安全基线的隐藏 `BrowserWindow` 加载 renderer 的 `#export?token=...` 路由，复用 `MarkdownView`/`MermaidDiagram` 渲染后由 `printToPDF` 产出 PDF。

**Tech Stack:** Electron（`BrowserWindow`、`dialog`、`webContents.printToPDF`）、React 19 + react-markdown + remark-gfm + rehype-highlight + mermaid、Vitest、Playwright Electron E2E。

**设计文档:** `docs/plans/2026-12-18-pdf-export-design.md`

**工作区:** 在隔离 worktree `.worktrees/pdf-export`（分支 `feat/pdf-export`）中执行全部任务。

---

## Task 1: 共享契约（类型、IPC 通道、API、preload）

**Files:**
- Modify: `src/shared/types.ts`
- Modify: `src/shared/ipc.ts`
- Modify: `src/shared/api.ts`
- Modify: `src/preload/index.ts`

**Step 1: 扩展 `src/shared/types.ts`**

在 `StartInterpretationResult` 后（或文件末尾 `IpcResult` 之前）新增：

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

并在 `ErrorCode` 联合类型中追加：

```ts
  | 'EXPORT_BUSY'
  | 'EXPORT_PATH_FORBIDDEN'
  | 'EXPORT_FAILED'
```

**Step 2: 扩展 `src/shared/ipc.ts`**

在 `interpretationsCancel` 后、事件通道前新增：

```ts
  pdfExport: 'pdf:export',
  pdfGetTask: 'pdf:getTask',
  pdfReady: 'pdf:ready',
```

**Step 3: 扩展 `src/shared/api.ts`**

导入 `PdfExportResult`、`PdfExportTarget`、`PdfExportTask`，在 `DesktopApi` 中 `interpretations` 与 `events` 之间新增：

```ts
  pdf: {
    export(target: PdfExportTarget): Promise<IpcResult<PdfExportResult>>
    getTask(token: string): Promise<IpcResult<PdfExportTask>>
    ready(token: string): Promise<IpcResult<boolean>>
  }
```

**Step 4: 扩展 `src/preload/index.ts`**

补充类型导入，并在 `api` 对象中新增：

```ts
  pdf: {
    export: (target: PdfExportTarget) => invoke<PdfExportResult>(IPC.pdfExport, target),
    getTask: (token: string) => invoke<PdfExportTask>(IPC.pdfGetTask, token),
    ready: (token: string) => invoke<boolean>(IPC.pdfReady, token)
  },
```

不暴露 `ipcRenderer` 或其他任意通道调用。

**Step 5: 类型检查并提交**

Run: `npm run typecheck`
Expected: 通过（此时主进程尚未实现 `pdf:export` handler，类型检查不校验 handler 是否存在）

```bash
git add src/shared/types.ts src/shared/ipc.ts src/shared/api.ts src/preload/index.ts
git commit -m "feat: 新增 PDF 导出共享契约与 preload API"
```

---

## Task 2: 纯业务服务 `pdfExportService` 与单元测试（TDD）

**Files:**
- Create: `tests/main/pdfExportService.test.ts`
- Create: `src/main/services/pdfExportService.ts`

**Step 1: 先写失败测试**

创建 `tests/main/pdfExportService.test.ts`：

```ts
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppErrorException } from '@main/services/errors'
import {
  buildPdfFooterTemplate,
  buildPdfHeaderTemplate,
  createPdfExportService,
  formatCompactTimestamp,
  sanitizeFileNamePart,
  type PdfExportServiceDeps
} from '@main/services/pdfExportService'
import { readSpecFile } from '@main/services/specScanner'
import { createStore, type DataStore } from '@main/services/store'
import type { PdfExportTask } from '@shared/types'

let root: string
let dataDir: string
let specDir: string
let exportDir: string
let store: DataStore

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'openspec-reader-pdf-'))
  dataDir = join(root, 'user-data')
  specDir = join(root, 'spec')
  exportDir = join(root, 'exports')
  mkdirSync(specDir, { recursive: true })
  mkdirSync(exportDir, { recursive: true })
  mkdirSync(join(specDir, 'specs', 'auth'), { recursive: true })
  writeFileSync(join(specDir, 'proposal.md'), '# Proposal\n\n正文内容\n', 'utf8')
  writeFileSync(join(specDir, 'specs', 'auth', 'spec.md'), '# Auth Spec\n', 'utf8')
  store = createStore({ dataDir })
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

function setupService(overrides: Partial<PdfExportServiceDeps> = {}): {
  service: ReturnType<typeof createPdfExportService>
  renderPdf: ReturnType<typeof vi.fn<(task: PdfExportTask) => Promise<Buffer>>>
  chooseSavePath: ReturnType<typeof vi.fn<(defaultFileName: string) => Promise<string | null>>>
} {
  const renderPdf = vi.fn(async (_task: PdfExportTask) => Buffer.from('%PDF-1.7 test'))
  const chooseSavePath = vi.fn(async (name: string) => join(exportDir, name))
  const service = createPdfExportService({
    store,
    readSpecFile,
    chooseSavePath,
    renderPdf,
    ...overrides
  })
  return { service, renderPdf, chooseSavePath }
}

function expectAppError(error: unknown, code: string): AppErrorException {
  expect(error).toBeInstanceOf(AppErrorException)
  const appError = error as AppErrorException
  expect(appError.code).toBe(code)
  return appError
}

describe('pdfExportService', () => {
  it('导出当前 Spec 文件：读取正文、生成任务与安全默认文件名，并原子写入 PDF', async () => {
    const spec = store.createSpec({ title: '访问控制/改造', directory: specDir })
    const { service, renderPdf } = setupService()

    const result = await service.exportPdf({
      kind: 'specFile',
      specId: spec.id,
      relativePath: 'proposal.md'
    })

    const expectedPath = join(exportDir, '访问控制-改造-proposal.md.pdf')
    expect(result).toEqual({
      canceled: false,
      filePath: expectedPath,
      fileName: '访问控制-改造-proposal.md.pdf'
    })
    expect(renderPdf).toHaveBeenCalledTimes(1)
    expect(renderPdf.mock.calls[0][0]).toEqual({
      kind: 'specFile',
      content: '# Proposal\n\n正文内容\n',
      specTitle: '访问控制/改造',
      headerText: '访问控制/改造 · proposal.md',
      title: '访问控制/改造 - proposal.md'
    })
    expect(readFileSync(expectedPath).subarray(0, 5).toString()).toBe('%PDF-')
    expect(readdirSync(exportDir).filter((name) => name.endsWith('.tmp'))).toEqual([])
  })

  it('嵌套相对路径的分隔符在默认文件名中替换为 -，且读取受路径边界保护', async () => {
    const spec = store.createSpec({ title: 'Auth', directory: specDir })
    const { service, renderPdf } = setupService()

    const result = await service.exportPdf({
      kind: 'specFile',
      specId: spec.id,
      relativePath: 'specs/auth/spec.md'
    })

    expect(result.canceled ? '' : result.fileName).toBe('Auth-specs-auth-spec.md.pdf')
    expect(renderPdf.mock.calls[0][0].headerText).toBe('Auth · specs/auth/spec.md')

    const error = await service
      .exportPdf({ kind: 'specFile', specId: spec.id, relativePath: '../outside.md' })
      .catch((err: unknown) => err)
    expectAppError(error, 'PATH_OUTSIDE_SPEC')
  })

  it('导出智能解读：正文取本地记录、页眉含模型名与生成时间', async () => {
    const spec = store.createSpec({ title: '访问控制改造', directory: specDir })
    const createdAt = '2026-12-18T04:05:00.000Z'
    store.saveInterpretation(
      {
        id: 'record-1',
        specId: spec.id,
        modelConfigId: 'model-1',
        modelName: 'Mock 主力',
        provider: 'custom',
        model: 'mock-model',
        createdAt,
        durationMs: 1200,
        fileCount: 2,
        charCount: 10
      },
      '# 智能解读正文'
    )
    const { service, renderPdf } = setupService()

    const result = await service.exportPdf({
      kind: 'interpretation',
      interpretationId: 'record-1'
    })

    const expectedStamp = formatCompactTimestamp(createdAt)
    expect(result.canceled ? '' : result.fileName).toBe(
      `访问控制改造-智能解读-${expectedStamp}.pdf`
    )
    expect(renderPdf.mock.calls[0][0].kind).toBe('interpretation')
    expect(renderPdf.mock.calls[0][0].content).toBe('# 智能解读正文')
    expect(renderPdf.mock.calls[0][0].headerText).toContain('Mock 主力')
    expect(renderPdf.mock.calls[0][0].headerText).toContain('访问控制改造')
  })

  it('用户取消保存面板时静默返回 canceled，不渲染也不写文件', async () => {
    const spec = store.createSpec({ title: 'Auth', directory: specDir })
    const { service, renderPdf } = setupService({
      chooseSavePath: vi.fn(async () => null)
    })

    const result = await service.exportPdf({
      kind: 'specFile',
      specId: spec.id,
      relativePath: 'proposal.md'
    })

    expect(result).toEqual({ canceled: true })
    expect(renderPdf).not.toHaveBeenCalled()
    expect(readdirSync(exportDir)).toEqual([])
  })

  it('拒绝将 PDF 保存到已登记 Spec 目录内，且不触发渲染', async () => {
    const spec = store.createSpec({ title: 'Auth', directory: specDir })
    const forbiddenPath = join(specDir, 'exported.pdf')
    const { service, renderPdf } = setupService({
      chooseSavePath: vi.fn(async () => forbiddenPath)
    })

    const error = await service
      .exportPdf({ kind: 'specFile', specId: spec.id, relativePath: 'proposal.md' })
      .catch((err: unknown) => err)

    expectAppError(error, 'EXPORT_PATH_FORBIDDEN')
    expect(renderPdf).not.toHaveBeenCalled()
    expect(readdirSync(specDir).sort()).toEqual(['proposal.md', 'specs'])
  })

  it('同一时间只允许一个导出任务（EXPORT_BUSY），结束后释放守卫', async () => {
    const spec = store.createSpec({ title: 'Auth', directory: specDir })
    let releaseFirst: (() => void) | null = null
    const chooseSavePath = vi
      .fn<(defaultFileName: string) => Promise<string | null>>()
      .mockImplementationOnce(
        (name) =>
          new Promise((resolvePath) => {
            releaseFirst = () => resolvePath(join(exportDir, name))
          })
      )
      .mockImplementation(async (name) => join(exportDir, name))
    const { service } = setupService({ chooseSavePath })

    const first = service.exportPdf({
      kind: 'specFile',
      specId: spec.id,
      relativePath: 'proposal.md'
    })
    await Promise.resolve()
    const error = await service
      .exportPdf({ kind: 'specFile', specId: spec.id, relativePath: 'proposal.md' })
      .catch((err: unknown) => err)
    expectAppError(error, 'EXPORT_BUSY')

    releaseFirst?.()
    await first
    const second = await service.exportPdf({
      kind: 'specFile',
      specId: spec.id,
      relativePath: 'proposal.md'
    })
    expect(second.canceled).toBe(false)
  })

  it('目标不存在时返回 NOT_FOUND', async () => {
    const { service } = setupService()
    const missingSpec = await service
      .exportPdf({ kind: 'specFile', specId: 'missing', relativePath: 'proposal.md' })
      .catch((err: unknown) => err)
    expectAppError(missingSpec, 'NOT_FOUND')

    const missingInterpretation = await service
      .exportPdf({ kind: 'interpretation', interpretationId: 'missing' })
      .catch((err: unknown) => err)
    expectAppError(missingInterpretation, 'NOT_FOUND')
  })

  it('渲染失败返回 EXPORT_FAILED 并释放守卫，不残留临时文件', async () => {
    const spec = store.createSpec({ title: 'Auth', directory: specDir })
    const renderPdf = vi
      .fn<(task: PdfExportTask) => Promise<Buffer>>()
      .mockRejectedValueOnce(new Error('print failed'))
      .mockResolvedValueOnce(Buffer.from('%PDF-1.7 ok'))
    const { service } = setupService({ renderPdf })

    const error = await service
      .exportPdf({ kind: 'specFile', specId: spec.id, relativePath: 'proposal.md' })
      .catch((err: unknown) => err)
    const appError = expectAppError(error, 'EXPORT_FAILED')
    expect(appError.message).toContain('print failed')
    expect(readdirSync(exportDir)).toEqual([])

    const retry = await service.exportPdf({
      kind: 'specFile',
      specId: spec.id,
      relativePath: 'proposal.md'
    })
    expect(retry.canceled).toBe(false)
  })

  it('写入或重命名失败时清理临时文件并返回 EXPORT_FAILED', async () => {
    const spec = store.createSpec({ title: 'Auth', directory: specDir })
    const { service } = setupService({
      writePdfFile: async (filePath) => {
        writeFileSync(filePath, '%PDF-1.7 partial')
        throw new Error('disk full')
      }
    })

    const error = await service
      .exportPdf({ kind: 'specFile', specId: spec.id, relativePath: 'proposal.md' })
      .catch((err: unknown) => err)
    const appError = expectAppError(error, 'EXPORT_FAILED')
    expect(appError.message).toContain('disk full')
    expect(readdirSync(exportDir)).toEqual([])
  })

  it('文件名清洗与页眉/页脚模板会转义动态文本', () => {
    expect(sanitizeFileNamePart('  a/b:c*?  ')).toBe('a-b-c')
    expect(sanitizeFileNamePart('...')).toBe('未命名')

    const header = buildPdfHeaderTemplate('<b>标题 & "引号"</b>')
    expect(header).toContain('&lt;b&gt;标题 &amp; &quot;引号&quot;&lt;/b&gt;')
    expect(header).not.toContain('<b>')

    const footer = buildPdfFooterTemplate()
    expect(footer).toContain('class="pageNumber"')
    expect(footer).toContain('class="totalPages"')
    expect(footer).toContain('第 ')
  })
})
```

**Step 2: 运行测试确认失败**

Run: `npm test -- tests/main/pdfExportService.test.ts`
Expected: FAIL（模块 `@main/services/pdfExportService` 不存在）

**Step 3: 实现 `src/main/services/pdfExportService.ts`**

```ts
import { randomUUID } from 'node:crypto'
import { realpath, rename, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type {
  PdfExportResult,
  PdfExportTarget,
  PdfExportTask,
  SpecFileContent
} from '@shared/types'
import { AppErrorException } from './errors'
import type { DataStore } from './store'

export type ReadSpecFile = (directory: string, relativePath: string) => Promise<SpecFileContent>

export interface PdfExportServiceDeps {
  store: DataStore
  readSpecFile: ReadSpecFile
  chooseSavePath: (defaultFileName: string) => Promise<string | null>
  renderPdf: (task: PdfExportTask) => Promise<Buffer>
  writePdfFile?: (filePath: string, data: Buffer) => Promise<void>
  generateTempSuffix?: () => string
}

export interface PdfExportService {
  exportPdf(target: PdfExportTarget): Promise<PdfExportResult>
}

interface PreparedExport {
  task: PdfExportTask
  defaultFileName: string
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

export function sanitizeFileNamePart(value: string): string {
  const cleaned = value
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/-+/g, '-')
    .trim()
    .replace(/^[-.]+|[-.]+$/g, '')
  return cleaned || '未命名'
}

export function formatCompactTimestamp(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '未知时间'
  return `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}-${pad2(date.getHours())}${pad2(date.getMinutes())}`
}

export function formatDisplayTimestamp(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '未知时间'
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function buildPdfHeaderTemplate(headerText: string): string {
  return `<div style="width:100%;padding:0 0.6in;font-family:-apple-system,BlinkMacSystemFont,'PingFang SC',sans-serif;font-size:8px;line-height:1.4;color:#64748b;"><span style="display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(headerText)}</span></div>`
}

export function buildPdfFooterTemplate(): string {
  return `<div style="width:100%;padding:0 0.6in;font-family:-apple-system,BlinkMacSystemFont,'PingFang SC',sans-serif;font-size:8px;line-height:1.4;color:#94a3b8;text-align:right;">第 <span class="pageNumber"></span> / <span class="totalPages"></span> 页</div>`
}

function isInsideDirectory(candidate: string, directory: string): boolean {
  const rel = relative(resolve(directory), resolve(candidate))
  if (rel === '') return true
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`)
}

async function canonicalDirectory(directory: string): Promise<string> {
  return realpath(directory).catch(() => resolve(directory))
}

async function canonicalPathForWrite(filePath: string): Promise<string> {
  const parent = await canonicalDirectory(dirname(filePath))
  return join(parent, basename(filePath))
}

export function createPdfExportService(deps: PdfExportServiceDeps): PdfExportService {
  const writePdfFile = deps.writePdfFile ?? ((filePath, data) => writeFile(filePath, data))
  const generateTempSuffix = deps.generateTempSuffix ?? (() => randomUUID())
  let exporting = false

  async function prepare(target: PdfExportTarget): Promise<PreparedExport> {
    if (target.kind === 'specFile') {
      const spec = deps.store.getSpec(target.specId)
      if (!spec) {
        throw new AppErrorException('NOT_FOUND', '未找到当前选中的 Spec，请重新选择。')
      }
      const file = await deps.readSpecFile(spec.directory, target.relativePath)
      const safeTitle = sanitizeFileNamePart(spec.title)
      const safePath = sanitizeFileNamePart(file.relativePath.split('/').join('-'))
      return {
        task: {
          kind: 'specFile',
          content: file.content,
          specTitle: spec.title,
          headerText: `${spec.title} · ${file.relativePath}`,
          title: `${spec.title} - ${file.relativePath}`
        },
        defaultFileName: `${safeTitle}-${safePath}.pdf`
      }
    }

    const detail = deps.store.getInterpretation(target.interpretationId)
    if (!detail) {
      throw new AppErrorException('NOT_FOUND', '该解读记录不存在或本地解读文件已被删除。')
    }
    const spec = deps.store.getSpec(detail.specId)
    const specTitle = spec?.title ?? '未知 Spec'
    return {
      task: {
        kind: 'interpretation',
        content: detail.content,
        specTitle,
        headerText: `${specTitle} · ${detail.modelName} · ${formatDisplayTimestamp(detail.createdAt)}`,
        title: `${specTitle} - 智能解读`
      },
      defaultFileName: `${sanitizeFileNamePart(specTitle)}-智能解读-${formatCompactTimestamp(detail.createdAt)}.pdf`
    }
  }

  async function assertDestinationAllowed(filePath: string): Promise<void> {
    const candidate = await canonicalPathForWrite(filePath)
    for (const spec of deps.store.listSpecs()) {
      const directory = await canonicalDirectory(spec.directory)
      if (isInsideDirectory(candidate, directory)) {
        throw new AppErrorException(
          'EXPORT_PATH_FORBIDDEN',
          '不能将 PDF 保存到 Spec 目录内，请选择其他位置。'
        )
      }
    }
  }

  return {
    async exportPdf(target: PdfExportTarget): Promise<PdfExportResult> {
      if (exporting) {
        throw new AppErrorException('EXPORT_BUSY', '正在导出另一个 PDF，请稍候完成后再试。')
      }
      exporting = true
      let tempPath: string | null = null
      try {
        const prepared = await prepare(target)
        const chosen = await deps.chooseSavePath(prepared.defaultFileName)
        if (!chosen) return { canceled: true }
        const filePath = resolve(chosen)
        await assertDestinationAllowed(filePath)

        let buffer: Buffer
        try {
          buffer = await deps.renderPdf(prepared.task)
        } catch (error) {
          if (error instanceof AppErrorException) throw error
          throw new AppErrorException('EXPORT_FAILED', `导出 PDF 失败：${errorMessage(error)}`)
        }

        tempPath = `${filePath}.${generateTempSuffix()}.tmp`
        try {
          await writePdfFile(tempPath, buffer)
          await rename(tempPath, filePath)
          tempPath = null
        } catch (error) {
          throw new AppErrorException('EXPORT_FAILED', `导出 PDF 失败：${errorMessage(error)}`)
        }

        return { canceled: false, filePath, fileName: basename(filePath) }
      } finally {
        if (tempPath) {
          await unlink(tempPath).catch(() => undefined)
        }
        exporting = false
      }
    }
  }
}
```

说明：
- 目标路径校验在渲染之前执行，避免无谓渲染；校验使用 `realpath` 解析已存在目录（失败回退 `resolve`），并用 `relative` 判断目标是否落在任一已登记 Spec 目录内。
- 写入使用目标同目录临时文件 + `rename`，失败时在 `finally` 清理临时文件。
- 文件名清洗会折叠连续 `-` 并去除首尾 `-`/`.`。

**Step 4: 运行测试确认通过**

Run: `npm test -- tests/main/pdfExportService.test.ts`
Expected: PASS（10 个用例通过）

Run: `npm run typecheck`
Expected: 通过

**Step 5: 提交**

```bash
git add tests/main/pdfExportService.test.ts src/main/services/pdfExportService.ts
git commit -m "feat: 实现 PDF 导出纯业务服务与单元测试"
```

---

## Task 3: 主进程隐藏导出窗口与 IPC 接线

**Files:**
- Modify: `src/main/ipc.ts`

**Step 1: 修改 `src/main/ipc.ts`**

1. 顶部增加 `import { randomUUID } from 'node:crypto'`；路径导入保持 `import { join, resolve } from 'node:path'`。
2. 类型导入补充 `PdfExportResult`、`PdfExportTarget`、`PdfExportTask`。
3. 新增导入：

```ts
import {
  buildPdfFooterTemplate,
  buildPdfHeaderTemplate,
  createPdfExportService,
  type PdfExportService
} from './services/pdfExportService'
```

4. 在 `AppServices` 中新增 `pdf: PdfExportService`。
5. 在 `createServices` 之前新增模块级隐藏窗口渲染实现：

```ts
interface ActivePdfJob {
  token: string
  task: PdfExportTask
  window: BrowserWindow
  taskTaken: boolean
  resolveReady: () => void
}

let activePdfJob: ActivePdfJob | null = null

function loadExportRoute(win: BrowserWindow, token: string): Promise<void> {
  const hash = `export?token=${encodeURIComponent(token)}`
  if (process.env.ELECTRON_RENDERER_URL) {
    const base = (process.env.ELECTRON_RENDERER_URL.split('#')[0] ?? '').replace(/\/$/, '')
    return win.loadURL(`${base}#${hash}`)
  }
  return win.loadFile(join(__dirname, '../renderer/index.html'), { hash })
}

async function renderPdfInHiddenWindow(task: PdfExportTask): Promise<Buffer> {
  const token = randomUUID()
  let settled = false
  let resolveReady!: () => void
  let rejectReady!: (error: Error) => void
  const readyPromise = new Promise<void>((resolvePromise, rejectPromise) => {
    resolveReady = resolvePromise
    rejectReady = rejectPromise
  })
  const settleResolve = (): void => {
    if (settled) return
    settled = true
    resolveReady()
  }
  const settleReject = (error: Error): void => {
    if (settled) return
    settled = true
    rejectReady(error)
  }

  const win = new BrowserWindow({
    show: false,
    width: 900,
    height: 1200,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false
    }
  })
  activePdfJob = { token, task, window: win, taskTaken: false, resolveReady: settleResolve }
  const timeout = setTimeout(() => settleReject(new Error('导出 PDF 渲染超时')), 15_000)

  try {
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', (event, url) => {
      if (url === win.webContents.getURL()) return
      event.preventDefault()
    })
    win.webContents.on('did-fail-load', (_event, errorCode, errorDescription) => {
      settleReject(new Error(`导出页面加载失败（${errorCode} ${errorDescription}）`))
    })
    win.webContents.on('render-process-gone', () => {
      settleReject(new Error('导出页面渲染进程异常退出'))
    })
    win.on('closed', () => settleReject(new Error('导出窗口已关闭')))

    await loadExportRoute(win, token)
    await readyPromise
    return await win.webContents.printToPDF({
      pageSize: 'A4',
      printBackground: true,
      displayHeaderFooter: true,
      margins: { top: 0.75, bottom: 0.7, left: 0.6, right: 0.6 },
      headerTemplate: buildPdfHeaderTemplate(task.headerText),
      footerTemplate: buildPdfFooterTemplate()
    })
  } finally {
    clearTimeout(timeout)
    if (activePdfJob?.token === token) activePdfJob = null
    if (!win.isDestroyed()) win.destroy()
  }
}
```

6. 在 `createServices` 中构造导出服务并随对象返回：

```ts
  const pdf = createPdfExportService({
    store,
    readSpecFile,
    chooseSavePath: async (defaultFileName) => {
      const parent = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
      const options: Electron.SaveDialogOptions = {
        title: '导出 PDF',
        buttonLabel: '导出',
        defaultPath: join(app.getPath('downloads'), defaultFileName),
        filters: [{ name: 'PDF 文档', extensions: ['pdf'] }]
      }
      const result = parent
        ? await dialog.showSaveDialog(parent, options)
        : await dialog.showSaveDialog(options)
      return result.canceled || !result.filePath ? null : result.filePath
    },
    renderPdf: renderPdfInHiddenWindow
  })

  return {
    store,
    models,
    interpretations,
    pdf,
    dispose: () => interpretations.dispose()
  }
```

7. 在 `registerIpcHandlers` 末尾注册三个 handler：

```ts
  handle(IPC.pdfExport, async (_event, rawTarget): Promise<PdfExportResult> => {
    const input = requireObject(rawTarget, 'target')
    const kind = requireString(input.kind, 'kind')
    let target: PdfExportTarget
    if (kind === 'specFile') {
      target = {
        kind: 'specFile',
        specId: requireString(input.specId, 'specId'),
        relativePath: requireString(input.relativePath, 'relativePath')
      }
    } else if (kind === 'interpretation') {
      target = {
        kind: 'interpretation',
        interpretationId: requireString(input.interpretationId, 'interpretationId')
      }
    } else {
      throw new AppErrorException('VALIDATION', '不支持的导出类型')
    }
    return services.pdf.exportPdf(target)
  })

  handle(IPC.pdfGetTask, (event, rawToken): PdfExportTask => {
    const token = requireString(rawToken, 'token')
    const job = activePdfJob
    if (
      !job ||
      job.token !== token ||
      job.window.isDestroyed() ||
      event.sender.id !== job.window.webContents.id
    ) {
      throw new AppErrorException('UNAUTHORIZED', '无权访问该导出任务。')
    }
    if (job.taskTaken) {
      throw new AppErrorException('NOT_FOUND', '导出任务已读取。')
    }
    job.taskTaken = true
    return job.task
  })

  handle(IPC.pdfReady, (event, rawToken): boolean => {
    const token = requireString(rawToken, 'token')
    const job = activePdfJob
    if (
      !job ||
      job.token !== token ||
      job.window.isDestroyed() ||
      event.sender.id !== job.window.webContents.id
    ) {
      throw new AppErrorException('UNAUTHORIZED', '无权访问该导出任务。')
    }
    job.resolveReady()
    return true
  })
```

**Step 2: 类型检查**

Run: `npm run typecheck`
Expected: 通过

**Step 3: 提交**

```bash
git add src/main/ipc.ts
git commit -m "feat: 主进程接入隐藏窗口 PDF 渲染与导出 IPC"
```

---

## Task 4: 导出视图、路由、Mermaid 状态与打印样式

**Files:**
- Create: `src/renderer/src/components/ExportView.tsx`
- Modify: `src/renderer/src/main.tsx`
- Modify: `src/renderer/src/components/MermaidDiagram.tsx`
- Modify: `src/renderer/src/styles.css`

**Step 1: 为 `MermaidDiagram` 增加渲染状态标记**

在 `src/renderer/src/components/MermaidDiagram.tsx` 中：
- ready 容器：`<div className="mermaid-block" data-testid="mermaid-diagram" data-mermaid-state="ready" ... />`
- 流式占位：`<div className="mermaid-placeholder" data-mermaid-state="pending">Mermaid 图表生成中，内容完整后自动渲染…</div>`
- 错误回退块：在 `<div className="my-4 rounded-xl border ..." data-testid="mermaid-error">` 上增加 `data-mermaid-state="error"`
- 加载占位：`<div className="mermaid-placeholder" data-mermaid-state="pending">正在渲染 Mermaid 图表…</div>`

**Step 2: 创建 `src/renderer/src/components/ExportView.tsx`**

```tsx
import { useEffect, useState } from 'react'
import type { PdfExportTask } from '@shared/types'
import { MarkdownView } from './MarkdownView'

export function ExportView({ token }: { token: string }): React.JSX.Element {
  const [task, setTask] = useState<PdfExportTask | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const result = await window.api.pdf.getTask(token)
      if (cancelled) return
      if (!result.ok) {
        setError(result.error.message)
        return
      }
      setTask(result.data)
    })()
    return () => {
      cancelled = true
    }
  }, [token])

  useEffect(() => {
    if (!task) return
    let cancelled = false
    const waitForReady = async (): Promise<void> => {
      await document.fonts.ready
      await new Promise<void>((resolveFrame) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolveFrame()))
      )
      const deadline = Date.now() + 12_000
      while (document.querySelector('[data-mermaid-state="pending"]')) {
        if (Date.now() > deadline) throw new Error('等待 Mermaid 图表渲染超时')
        await new Promise((resolveDelay) => setTimeout(resolveDelay, 100))
      }
      await new Promise<void>((resolveFrame) => requestAnimationFrame(() => resolveFrame()))
    }
    void (async () => {
      try {
        await waitForReady()
        if (cancelled) return
        await window.api.pdf.ready(token)
      } catch {
        // 超时由主进程统一返回 EXPORT_FAILED
      }
    })()
    return () => {
      cancelled = true
    }
  }, [task, token])

  if (error) {
    return (
      <div className="export-page p-6 text-sm text-red-600" data-testid="export-error">
        {error}
      </div>
    )
  }

  if (!task) {
    return <div className="export-page p-6 text-sm text-slate-500">正在准备导出内容…</div>
  }

  return (
    <div className="export-page" data-testid="export-document">
      <div className="export-document">
        <MarkdownView content={task.content} />
      </div>
    </div>
  )
}
```

**Step 3: 修改 `src/renderer/src/main.tsx` 按 hash 切换导出视图**

```tsx
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import 'highlight.js/styles/github.css'
import App from './App'
import { ExportView } from './components/ExportView'
import './styles.css'

function exportTokenFromHash(): string | null {
  const hash = window.location.hash
  if (!hash.startsWith('#export')) return null
  const queryIndex = hash.indexOf('?')
  if (queryIndex < 0) return null
  const token = new URLSearchParams(hash.slice(queryIndex + 1)).get('token')
  return token && token.trim() ? token : null
}

const token = exportTokenFromHash()
const container = document.getElementById('root') as HTMLElement

if (token) {
  document.documentElement.classList.add('export-document-root')
  // 导出视图不包 StrictMode，避免开发模式重复执行一次性的 getTask 副作用
  createRoot(container).render(<ExportView token={token} />)
} else {
  createRoot(container).render(
    <StrictMode>
      <App />
    </StrictMode>
  )
}
```

**Step 4: 在 `src/renderer/src/styles.css` 末尾追加导出样式**

```css
/* ---------- 导出 PDF 视图 ---------- */
html.export-document-root,
html.export-document-root body,
html.export-document-root #root {
  height: auto;
  min-height: 100%;
}

html.export-document-root body {
  overflow: visible;
  background: #ffffff;
}

.export-page {
  min-height: 100vh;
  background: #ffffff;
  color: #0f172a;
}

.export-document {
  width: 100%;
  max-width: 820px;
  margin: 0 auto;
  padding: 12px 20px 32px;
}

.export-document .markdown-body {
  font-size: 13px;
  line-height: 1.72;
}

.export-document .markdown-body h1 {
  font-size: 22px;
}

.export-document .markdown-body h2 {
  font-size: 17px;
  break-after: avoid;
}

.export-document .markdown-body h3,
.export-document .markdown-body h4 {
  break-after: avoid;
}

.export-document .markdown-body pre {
  overflow: visible;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  break-inside: avoid;
}

.export-document .markdown-body pre code {
  white-space: inherit;
}

.export-document .table-wrap {
  overflow: visible;
}

.export-document .markdown-body table {
  font-size: 11.5px;
}

.export-document .markdown-body th {
  white-space: normal;
}

.export-document .markdown-body tr,
.export-document .markdown-body blockquote,
.export-document .markdown-body img {
  break-inside: avoid;
}

.export-document .mermaid-block {
  overflow: visible;
  break-inside: avoid;
}

.export-document .mermaid-block svg {
  max-width: 100%;
  height: auto;
}
```

**Step 5: 类型检查并提交**

Run: `npm run typecheck`
Expected: 通过

```bash
git add src/renderer/src/components/ExportView.tsx src/renderer/src/main.tsx src/renderer/src/components/MermaidDiagram.tsx src/renderer/src/styles.css
git commit -m "feat: 实现 PDF 导出视图与打印样式"
```

---

## Task 5: 阅读区导出按钮与 App 编排

**Files:**
- Modify: `src/renderer/src/components/icons.tsx`
- Modify: `src/renderer/src/components/ReaderPane.tsx`
- Modify: `src/renderer/src/App.tsx`

**Step 1: 在 `icons.tsx` 末尾新增 `DownloadIcon`**

```tsx
export function DownloadIcon(props: IconProps): React.JSX.Element {
  return (
    <Svg {...props}>
      <path d="M12 4v10" />
      <path d="m8 10.5 4 4 4-4" />
      <path d="M5 19h14" />
    </Svg>
  )
}
```

**Step 2: 修改 `ReaderPane.tsx`**

- `ReaderPaneProps` 新增 `exporting: boolean` 与 `onExportPdf: () => void`。
- `MetaBar` 参数新增 `exporting`、`onExportPdf`。
- 在 `MetaBar` 的 `file` 分支（`只读原文` 之后）与 `interpretation` 分支末尾，统一插入：

```tsx
{(view.kind === 'file' || view.kind === 'interpretation') && !view.loading ? (
  <button
    type="button"
    data-testid="export-pdf-button"
    disabled={exporting}
    onClick={onExportPdf}
    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[12px] font-medium text-slate-600 transition hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700 disabled:cursor-not-allowed disabled:opacity-55"
  >
    {exporting ? (
      <span className="h-3 w-3 animate-spin rounded-full border-2 border-indigo-200 border-t-indigo-600" />
    ) : (
      <DownloadIcon className="h-3.5 w-3.5" />
    )}
    {exporting ? '正在导出…' : '导出 PDF'}
  </button>
) : null}
```

导入 `DownloadIcon`，`ReaderPane` 组件把 `exporting` / `onExportPdf` 透传给 `MetaBar()`。

**Step 3: 修改 `App.tsx`**

- 类型导入新增 `PdfExportTarget`。
- 状态与 ref（放在 `reader` / `readerRef` 附近）：

```ts
const [exporting, setExporting] = useState(false)
const exportingRef = useRef(false)
```

- 在合适位置（`showToast` 定义之后）新增：

```ts
const handleExportPdf = useCallback(async (): Promise<void> => {
  if (exportingRef.current) return
  const view = readerRef.current
  if (view.kind !== 'file' && view.kind !== 'interpretation') return
  if (view.loading) return

  let target: PdfExportTarget
  if (view.kind === 'file') {
    const specId = selectedSpecIdRef.current
    if (!specId) return
    target = { kind: 'specFile', specId, relativePath: view.relativePath }
  } else {
    target = { kind: 'interpretation', interpretationId: view.record.id }
  }

  exportingRef.current = true
  setExporting(true)
  try {
    const result = await window.api.pdf.export(target)
    if (!result.ok) {
      showToast('error', result.error.message)
      return
    }
    if (result.data.canceled) return
    showToast('success', `PDF 已导出到 ${result.data.filePath}`)
  } finally {
    exportingRef.current = false
    setExporting(false)
  }
}, [showToast])
```

- `ReaderPane` 渲染处补充 props：

```tsx
<ReaderPane
  view={reader}
  liveContent={generation?.content ?? ''}
  liveMeta={...}
  exporting={exporting}
  onExportPdf={() => void handleExportPdf()}
/>
```

**Step 4: 类型检查、构建并提交**

Run: `npm run typecheck && npm run build`
Expected: 均通过

```bash
git add src/renderer/src/components/icons.tsx src/renderer/src/components/ReaderPane.tsx src/renderer/src/App.tsx
git commit -m "feat: 阅读区新增导出 PDF 按钮与导出状态"
```

---

## Task 6: E2E 冒烟测试扩展

**Files:**
- Modify: `tests/e2e/smoke.mjs`

**Step 1: 新增导出目录与辅助函数**

在 `const mdFilesDir = join(dataDir, 'interpretations', 'files')` 后新增：

```js
const exportDir = join(tempRoot, 'exports')
```

在 `try` 块中 `mkdirSync(userDataDir, { recursive: true })` 后新增 `mkdirSync(exportDir, { recursive: true })`。

新增辅助函数：

```js
async function stubSaveDialog(filePath) {
  await electronApp.evaluate(
    ({ dialog }, targetPath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: targetPath })
    },
    filePath
  )
}

async function waitForToastIncludes(text, timeoutMs = 20_000) {
  await page.waitForFunction(
    (target) =>
      Array.from(document.querySelectorAll('[role="status"]')).some((node) =>
        node.textContent?.includes(target)
      ),
    text,
    { timeout: timeoutMs }
  )
}

function assertPdfFile(filePath, minBytes) {
  assert.ok(existsSync(filePath), `应生成 PDF 文件：${filePath}`)
  const buffer = readFileSync(filePath)
  assert.equal(buffer.subarray(0, 5).toString(), '%PDF-')
  assert.ok(buffer.length > minBytes, `PDF 大小应大于 ${minBytes} 字节，实际 ${buffer.length}`)
}
```

**Step 2: 空状态不显示导出按钮**

在 `await page.waitForSelector('text=OpenSpec智能解读', { timeout: 15_000 })` 后增加：

```js
assert.equal(await page.$('[data-testid="export-pdf-button"]'), null)
```

**Step 3: 第 2 步后新增「导出当前 Spec 文档」**

在步骤 2 的 `assert.equal(readerFilePath?.trim(), 'specs/access-control/spec.md')` 之后新增：

```js
  console.log('2.1 导出当前 Spec 文档为 PDF')
  const exportedSpecPdf = join(exportDir, 'access-control-spec.pdf')
  await stubSaveDialog(exportedSpecPdf)
  await page.click('[data-testid="export-pdf-button"]')
  await waitForToastIncludes(exportedSpecPdf)
  assertPdfFile(exportedSpecPdf, 500)
  await page.waitForFunction(() => {
    const button = document.querySelector('[data-testid="export-pdf-button"]')
    return button instanceof HTMLButtonElement && !button.disabled
  })
```

**Step 4: 第 5 步截图后新增「导出当前智能解读」**

在步骤 5 的 `await page.screenshot({ path: join(screenshotDir, 'main.png') })` 之后新增：

```js
  console.log('5.1 导出当前智能解读为 PDF')
  const exportedInterpretationPdf = join(exportDir, 'access-control-interpretation.pdf')
  await stubSaveDialog(exportedInterpretationPdf)
  await page.click('[data-testid="export-pdf-button"]')
  await waitForToastIncludes(exportedInterpretationPdf, 25_000)
  assertPdfFile(exportedInterpretationPdf, 1000)
  await page.waitForFunction(() => {
    const button = document.querySelector('[data-testid="export-pdf-button"]')
    return button instanceof HTMLButtonElement && !button.disabled
  })
```

**Step 5: 第 9 步补充空状态断言**

在步骤 9 `assert.deepEqual(snapshotSpecDir(), specSnapshotBefore)` 前补充：

```js
  assert.equal(await page.$('[data-testid="export-pdf-button"]'), null)
```

**Step 6: 运行 E2E 并提交**

Run: `npm run build && npm run test:e2e`
Expected: 全部步骤通过，生成两份合法 PDF，Spec 目录快照未变化，控制台无错误。

```bash
git add tests/e2e/smoke.mjs
git commit -m "test: E2E 覆盖 Spec 与解读导出 PDF"
```

---

## Task 7: 文档更新与最终验证

**Files:**
- Modify: `AGENTS.md`
- Modify: `README.md`

**Step 1: 更新 `AGENTS.md`**

- 第 3 节目录结构 `src/main/services/` 列表补充 `pdfExportService.ts # PDF 导出任务解析、路径校验与原子写入`；`src/renderer/.../components/` 备注补充导出视图或保持泛化描述即可。
- 红线 2「所有写操作只发生在 `userData` 下」追加例外说明：

```md
   - **唯一例外（PDF 导出）**：用户通过系统保存面板明确选择的 PDF 导出路径允许写入；主进程必须校验并拒绝写入任何已登记 Spec 目录及其子目录，且写入采用目标同目录临时文件 + rename，失败时清理临时文件。其余所有写操作仍只发生在 `userData` 下。
```

**Step 2: 更新 `README.md`**

- 「功能特性」新增一条：`- **导出 PDF**：阅读区可将当前正在查看的 Spec 文档或单条智能解读导出为 PDF（系统保存面板选择位置，含页眉元信息与页码，保留表格、代码高亮与 Mermaid 矢量图）。`
- 「使用指南」在「阅读区渲染」后新增小节：

```md
### 导出 PDF

- 阅读区顶部在查看 Spec 文档或历史解读时显示「导出 PDF」按钮；生成中、加载中与空状态不显示。
- 点击后按钮立即显示「正在导出…」并禁用（此时弹出系统保存面板，默认文件名按内容自动生成）；取消保存面板后恢复可用，确认并导出成功后 Toast 提示导出路径。
- 导出的 PDF 沿用阅读区渲染（表格、代码高亮、Mermaid 矢量图、可点击链接），页眉显示文档元信息，页脚显示页码。
- 为保护用户资产，不能将 PDF 保存到任何已登记的 Spec 目录内；除此之外不会向 Spec 目录写入任何内容。
```

- 「测试与校验」与「验证记录」中的测试数量、E2E 步骤说明按最终实际运行结果更新（不虚构数据）。
- 「项目结构」补充 `pdfExportService.ts` 与 `ExportView.tsx`。

**Step 3: 运行全部验证命令**

Run:

```bash
npm run typecheck
npm test
npm run build
npm run test:e2e
```

Expected: 全部通过；如出现失败，先修复再继续，不得跳过或谎报。

**Step 4: 提交**

```bash
git add AGENTS.md README.md
git commit -m "docs: 补充 PDF 导出说明与安全例外"
```

---

## 完成标准

- 阅读区在 Spec 文件与解读视图显示「导出 PDF」，点击可经系统保存面板导出 PDF；空状态/生成中/加载中不显示。
- PDF 经隐藏窗口复用 `MarkdownView`/`MermaidDiagram` 渲染，带页眉元信息与页脚页码。
- 导出不会向任何 Spec 目录写入；目标位于 Spec 目录内时明确拒绝。
- 单活动导出守卫、取消静默、错误 Toast、临时文件清理均生效。
- `npm run typecheck`、`npm test`、`npm run build`、`npm run test:e2e` 全部通过。

---

## 执行结果

- Task 1～6 已按计划完成并分步提交（共享契约与 preload API、`pdfExportService` 及其 15 个单测、主进程隐藏窗口与 IPC 接线、导出视图与打印样式、阅读区导出按钮、E2E 扩展）。
- 最终验证：`npm run typecheck` 通过；`npm test` 11 个测试文件 / 101 个用例全部通过；`npm run build` 构建成功；`npm run test:e2e` 全部步骤通过（含 2.1 导出 Spec 文档、5.1 导出智能解读），耗时约 14 秒。
- 本次未改动打包配置，未重新执行 `npm run dist:mac`。
