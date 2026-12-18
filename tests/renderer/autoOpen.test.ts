import { describe, expect, it } from 'vitest'
import { resolveAutoOpenTarget } from '@renderer/lib/autoOpen'
import type { InterpretationRecord, SpecFile } from '@shared/types'

const record = {
  id: 'r1',
  specId: 's1',
  modelConfigId: 'm1',
  modelName: 'Mock',
  provider: 'custom',
  model: 'mock-model',
  createdAt: '2026-12-18T00:00:00.000Z',
  durationMs: 1000,
  fileCount: 1,
  charCount: 10
} satisfies InterpretationRecord

const file = {
  relativePath: 'design.md',
  name: 'design.md',
  size: 10,
  modifiedAt: '2026-12-18T00:00:00.000Z'
} satisfies SpecFile

describe('resolveAutoOpenTarget', () => {
  it('正在生成时优先展示实时内容', () => {
    expect(resolveAutoOpenTarget({ generating: true, records: [record], files: [file] })).toBe('live')
    expect(resolveAutoOpenTarget({ generating: true, records: [], files: [] })).toBe('live')
  })

  it('无生成时优先打开最新解读，其次第一个文件，最后空状态', () => {
    expect(
      resolveAutoOpenTarget({ generating: false, records: [record], files: [file] })
    ).toBe('latest-record')
    expect(resolveAutoOpenTarget({ generating: false, records: [], files: [file] })).toBe(
      'first-file'
    )
    expect(resolveAutoOpenTarget({ generating: false, records: [], files: [] })).toBe('empty')
  })
})
