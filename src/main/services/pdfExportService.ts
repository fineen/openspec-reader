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
  renamePdfFile?: (from: string, to: string) => Promise<void>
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
  const writePdfFile =
    deps.writePdfFile ?? ((filePath: string, data: Buffer) => writeFile(filePath, data))
  const renamePdfFile =
    deps.renamePdfFile ?? ((from: string, to: string) => rename(from, to))
  const generateTempSuffix = deps.generateTempSuffix ?? ((): string => randomUUID())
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
          await renamePdfFile(tempPath, filePath)
          tempPath = null
        } catch (error) {
          if (error instanceof AppErrorException) throw error
          throw new AppErrorException('EXPORT_FAILED', `导出 PDF 失败：${errorMessage(error)}`)
        }

        return { canceled: false, filePath, fileName: basename(filePath) }
      } finally {
        exporting = false
        if (tempPath) {
          await unlink(tempPath).catch(() => undefined)
        }
      }
    }
  }
}
