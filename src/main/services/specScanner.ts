import type { Dirent, Stats } from 'node:fs'
import { lstat, readFile, readdir, stat } from 'node:fs/promises'
import { extname, isAbsolute, join, relative, resolve } from 'node:path'
import type { SpecFile, SpecFileContent } from '@shared/types'
import { AppErrorException } from './errors'

const MARKDOWN_EXTENSIONS = new Set(['.md', '.markdown'])
const IGNORED_DIRECTORIES = new Set(['.git', 'node_modules'])

export function isMarkdownFile(name: string): boolean {
  return MARKDOWN_EXTENSIONS.has(extname(name).toLowerCase())
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export async function assertSpecDirectory(directory: string): Promise<string> {
  const target = directory.trim()
  if (!target) {
    throw new AppErrorException('VALIDATION', 'Spec 所在目录不能为空')
  }
  let info: Stats
  try {
    info = await stat(target)
  } catch {
    throw new AppErrorException(
      'SPEC_DIR_NOT_FOUND',
      `Spec 目录不存在或已被移动：${target}。请编辑该 Spec 重新选择目录。`
    )
  }
  if (!info.isDirectory()) {
    throw new AppErrorException(
      'SPEC_DIR_NOT_DIRECTORY',
      `Spec 路径不是一个目录：${target}。请编辑该 Spec 重新选择目录。`
    )
  }
  return resolve(target)
}

function toPosixPath(value: string): string {
  return value.split(/[\\/]+/).join('/')
}

export async function scanSpecDirectory(directory: string): Promise<SpecFile[]> {
  const root = await assertSpecDirectory(directory)
  const results: SpecFile[] = []

  async function walk(current: string): Promise<void> {
    let entries: Dirent[]
    try {
      entries = await readdir(current, { withFileTypes: true })
    } catch (error) {
      throw new AppErrorException(
        'STORAGE',
        `无法读取 Spec 目录：${current}（${errorMessage(error)}）`
      )
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue
      const full = join(current, entry.name)
      if (entry.isDirectory()) {
        if (IGNORED_DIRECTORIES.has(entry.name)) continue
        await walk(full)
        continue
      }
      if (!entry.isFile() || !isMarkdownFile(entry.name)) continue
      try {
        const info = await stat(full)
        results.push({
          relativePath: toPosixPath(relative(root, full)),
          name: entry.name,
          size: info.size,
          modifiedAt: info.mtime.toISOString()
        })
      } catch {
        // 文件在遍历期间被移除或不可读时跳过，避免整次扫描失败
      }
    }
  }

  await walk(root)
  results.sort((a, b) => (a.relativePath < b.relativePath ? -1 : a.relativePath > b.relativePath ? 1 : 0))
  return results
}

export async function readSpecFile(
  directory: string,
  relativePath: string
): Promise<SpecFileContent> {
  const root = await assertSpecDirectory(directory)
  const rawPath = relativePath.trim()
  if (!rawPath) {
    throw new AppErrorException('VALIDATION', '文件路径不能为空')
  }
  if (rawPath.includes('\0')) {
    throw new AppErrorException('PATH_OUTSIDE_SPEC', '文件路径不合法')
  }
  if (isAbsolute(rawPath) || rawPath.startsWith('/') || /^[A-Za-z]:[\\/]/.test(rawPath)) {
    throw new AppErrorException('PATH_OUTSIDE_SPEC', '文件路径必须位于 Spec 目录内')
  }
  const segments = rawPath.split(/[\\/]+/).filter((part) => part.length > 0)
  if (segments.length === 0 || segments.some((part) => part === '..' || part === '.')) {
    throw new AppErrorException('PATH_OUTSIDE_SPEC', '文件路径必须位于 Spec 目录内')
  }
  if (!isMarkdownFile(rawPath)) {
    throw new AppErrorException('FILE_NOT_ALLOWED', '仅支持预览 Markdown 文件（.md / .markdown）')
  }

  const target = resolve(root, ...segments)
  const check = relative(root, target)
  if (!check || check.startsWith('..') || isAbsolute(check)) {
    throw new AppErrorException('PATH_OUTSIDE_SPEC', '文件路径必须位于 Spec 目录内')
  }

  let cursor = root
  for (const part of segments.slice(0, -1)) {
    cursor = join(cursor, part)
    let segmentInfo: Stats
    try {
      segmentInfo = await lstat(cursor)
    } catch {
      throw new AppErrorException('FILE_NOT_FOUND', `文件不存在或已被移除：${rawPath}`)
    }
    if (segmentInfo.isSymbolicLink()) {
      throw new AppErrorException('FILE_NOT_ALLOWED', '不支持读取符号链接指向的文件')
    }
    if (!segmentInfo.isDirectory()) {
      throw new AppErrorException('FILE_NOT_FOUND', `文件不存在或已被移除：${rawPath}`)
    }
  }

  let info: Stats
  try {
    info = await lstat(target)
  } catch {
    throw new AppErrorException('FILE_NOT_FOUND', `文件不存在或已被移除：${rawPath}`)
  }
  if (info.isSymbolicLink()) {
    throw new AppErrorException('FILE_NOT_ALLOWED', '不支持读取符号链接文件')
  }
  if (!info.isFile()) {
    throw new AppErrorException('FILE_NOT_FOUND', `文件不存在或已被移除：${rawPath}`)
  }

  let content: string
  try {
    content = await readFile(target, 'utf8')
  } catch (error) {
    throw new AppErrorException('STORAGE', `读取文件失败：${errorMessage(error)}`)
  }

  return {
    relativePath: segments.join('/'),
    content,
    size: Buffer.byteLength(content, 'utf8'),
    modifiedAt: info.mtime.toISOString()
  }
}
