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
    let releaseFirst: (() => void) | undefined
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
    // 等待首个任务进入保存路径选择（异步读取 Spec 文件之后），确保守卫仍被占用
    await vi.waitFor(() => {
      expect(chooseSavePath).toHaveBeenCalledTimes(1)
    })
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
