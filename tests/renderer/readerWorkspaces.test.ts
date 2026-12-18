import { describe, expect, it } from 'vitest'
import type { InterpretationRecord } from '@shared/types'
import type { ReaderState, ReaderView } from '@renderer/lib/readerPanes'
import {
  clearRecordViewsInWorkspaces,
  getWorkspace,
  hasWorkspace,
  putWorkspace,
  removeWorkspace,
  updateAllWorkspaces,
  type WorkspaceMap
} from '@renderer/lib/readerWorkspaces'

const record: InterpretationRecord = {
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
}

function fileView(specId: string, relativePath: string): ReaderView {
  return { kind: 'file', specId, relativePath, content: '# Design', loading: false }
}

function recordView(recordId: string, specId: string): ReaderView {
  return {
    kind: 'interpretation',
    record: { ...record, id: recordId, specId },
    content: '# Report',
    loading: false
  }
}

function workspace(left: ReaderView, right: ReaderView = { kind: 'empty' }): ReaderState {
  const split = right.kind !== 'empty'
  return { split, activePane: split ? 'right' : 'left', left, right }
}

describe('readerWorkspaces 工作区映射', () => {
  it('判断、读取、更新和删除指定 Spec 工作区互不影响', () => {
    const empty: WorkspaceMap = {}
    expect(hasWorkspace(empty, 's1')).toBe(false)
    expect(getWorkspace(empty, 's1')).toBeNull()
    const stateA = workspace(fileView('s1', 'a.md'))
    const withA = putWorkspace(empty, 's1', stateA)
    expect(withA).not.toBe(empty)
    expect(empty).toEqual({})
    expect(hasWorkspace(withA, 's1')).toBe(true)
    expect(getWorkspace(withA, 's1')).toBe(stateA)
    expect(putWorkspace(withA, 's1', stateA)).toBe(withA)
    const stateB = workspace(fileView('s2', 'b.md'))
    const both = putWorkspace(withA, 's2', stateB)
    expect(getWorkspace(both, 's1')).toBe(stateA)
    expect(getWorkspace(both, 's2')).toBe(stateB)
    const removed = removeWorkspace(both, 's1')
    expect(removed).not.toBe(both)
    expect(hasWorkspace(removed, 's1')).toBe(false)
    expect(getWorkspace(removed, 's2')).toBe(stateB)
    expect(removeWorkspace(both, 'missing')).toBe(both)
    expect(both.s1).toBe(stateA)
  })

  it('updateAllWorkspaces 只在状态变化时返回新映射', () => {
    const map: WorkspaceMap = {
      s1: workspace(fileView('s1', 'a.md'), fileView('s1', 'b.md')),
      s2: workspace(fileView('s2', 'c.md'))
    }
    expect(updateAllWorkspaces(map, (state) => state)).toBe(map)
    const next = updateAllWorkspaces(map, (state, specId) =>
      specId === 's1' ? { ...state, activePane: 'left' } : state
    )
    expect(next).not.toBe(map)
    expect(next.s1.activePane).toBe('left')
    expect(next.s2).toBe(map.s2)
    expect(map.s1.activePane).toBe('right')
  })

  it('跨工作区清理指定解读记录并保留拆分与选中栏', () => {
    const map: WorkspaceMap = {
      s1: {
        split: true,
        activePane: 'left',
        left: recordView('r1', 's1'),
        right: fileView('s1', 'a.md')
      },
      s2: {
        split: false,
        activePane: 'left',
        left: recordView('r1', 's2'),
        right: { kind: 'empty' }
      },
      s3: workspace(fileView('s3', 'c.md'))
    }
    const next = clearRecordViewsInWorkspaces(map, 'r1')
    expect(next).not.toBe(map)
    expect(next.s1.left).toEqual({ kind: 'empty' })
    expect(next.s1.right).toBe(map.s1.right)
    expect(next.s1.split).toBe(true)
    expect(next.s1.activePane).toBe('left')
    expect(next.s2.left).toEqual({ kind: 'empty' })
    expect(next.s2.split).toBe(false)
    expect(next.s3).toBe(map.s3)
    expect(map.s1.left.kind).toBe('interpretation')
    expect(clearRecordViewsInWorkspaces(map, 'missing')).toBe(map)
  })
})
