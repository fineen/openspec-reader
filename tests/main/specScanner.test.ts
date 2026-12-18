import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  assertSpecDirectory,
  readSpecFile,
  scanSpecDirectory
} from '@main/services/specScanner'
import { AppErrorException } from '@main/services/errors'

let root: string
let specDir: string
let outsideDir: string

function writeFile(relativePath: string, content: string): void {
  const full = join(specDir, relativePath)
  mkdirSync(join(full, '..'), { recursive: true })
  writeFileSync(full, content, 'utf8')
}

async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  let caught: unknown
  try {
    await promise
  } catch (error) {
    caught = error
  }
  expect(caught).toBeInstanceOf(AppErrorException)
  expect((caught as AppErrorException).code).toBe(code)
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'openspec-scan-'))
  specDir = join(root, 'spec')
  outsideDir = join(root, 'outside')
  mkdirSync(specDir, { recursive: true })
  mkdirSync(outsideDir, { recursive: true })

  writeFile('proposal.md', '# Proposal')
  writeFile('specs/access-control/spec.md', '# Access Control')
  writeFile('design.markdown', '# Design')
  writeFile('tasks.md', '# Tasks')
  writeFile('notes.txt', 'ignored')
  writeFile('node_modules/pkg/readme.md', 'ignored')
  writeFile('.git/HEAD.md', 'ignored')
  writeFile('.hidden/secret.md', '# kept')
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('Spec 目录扫描', () => {
  it('递归扫描 md / markdown 并按相对路径排序，忽略非文档与依赖目录', async () => {
    const files = await scanSpecDirectory(specDir)
    expect(files.map((file) => file.relativePath)).toEqual([
      '.hidden/secret.md',
      'design.markdown',
      'proposal.md',
      'specs/access-control/spec.md',
      'tasks.md'
    ])
    const nested = files.find((file) => file.relativePath === 'specs/access-control/spec.md')
    expect(nested).toMatchObject({ name: 'spec.md' })
    expect(nested?.size).toBeGreaterThan(0)
    expect(Number.isNaN(Date.parse(nested?.modifiedAt ?? ''))).toBe(false)
  })

  it('空目录返回空数组', async () => {
    const emptyDir = join(root, 'empty')
    mkdirSync(emptyDir)
    expect(await scanSpecDirectory(emptyDir)).toEqual([])
  })

  it('目录不存在与路径不是目录时给出明确错误', async () => {
    await expectCode(scanSpecDirectory(join(root, 'missing')), 'SPEC_DIR_NOT_FOUND')
    await expectCode(scanSpecDirectory(join(specDir, 'proposal.md')), 'SPEC_DIR_NOT_DIRECTORY')
    await expectCode(assertSpecDirectory(''), 'VALIDATION')
  })

  it('跳过符号链接文件与符号链接目录', async () => {
    const outsideFile = join(outsideDir, 'linked.md')
    writeFileSync(outsideFile, '# outside')
    symlinkSync(outsideFile, join(specDir, 'link.md'))
    symlinkSync(outsideDir, join(specDir, 'linked-dir'))

    const files = await scanSpecDirectory(specDir)
    expect(files.map((file) => file.relativePath)).not.toContain('link.md')
    expect(files.map((file) => file.relativePath)).not.toContain('linked-dir/linked.md')
  })
})

describe('Spec 文件安全读取', () => {
  it('读取位于目录内的 Markdown 文件', async () => {
    const file = await readSpecFile(specDir, 'specs/access-control/spec.md')
    expect(file).toMatchObject({
      relativePath: 'specs/access-control/spec.md',
      content: '# Access Control'
    })
    expect(file.size).toBe(Buffer.byteLength('# Access Control', 'utf8'))
  })

  it('拒绝路径穿越与绝对路径', async () => {
    await expectCode(readSpecFile(specDir, '../outside/x.md'), 'PATH_OUTSIDE_SPEC')
    await expectCode(readSpecFile(specDir, 'specs/../../outside/x.md'), 'PATH_OUTSIDE_SPEC')
    await expectCode(readSpecFile(specDir, '/etc/passwd.md'), 'PATH_OUTSIDE_SPEC')
    await expectCode(readSpecFile(specDir, '..'), 'PATH_OUTSIDE_SPEC')
  })

  it('拒绝非 Markdown 文件', async () => {
    await expectCode(readSpecFile(specDir, 'notes.txt'), 'FILE_NOT_ALLOWED')
  })

  it('不存在的文件返回 FILE_NOT_FOUND', async () => {
    await expectCode(readSpecFile(specDir, 'missing.md'), 'FILE_NOT_FOUND')
  })

  it('拒绝读取符号链接文件与符号链接目录中的文件', async () => {
    const outsideFile = join(outsideDir, 'secret.md')
    writeFileSync(outsideFile, '# top secret')
    symlinkSync(outsideFile, join(specDir, 'link.md'))
    symlinkSync(outsideDir, join(specDir, 'linked-dir'))

    await expectCode(readSpecFile(specDir, 'link.md'), 'FILE_NOT_ALLOWED')
    await expectCode(readSpecFile(specDir, 'linked-dir/secret.md'), 'FILE_NOT_ALLOWED')
  })
})
