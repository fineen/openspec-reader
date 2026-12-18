import { describe, expect, it } from 'vitest'
import type { InterpretationRecord } from '@shared/types'
import {
  canSplitReader,
  clearLiveViewsForSpec,
  clearPaneViewsForRecord,
  clearPaneViewsForSpec,
  closePane,
  createReaderState,
  emptyView,
  findViewPane,
  getPaneView,
  replaceLiveViewsWithRecord,
  replaceViewEverywhere,
  setPaneView,
  splitReader,
  targetPane,
  type ReaderState,
  type ReaderView
} from '@renderer/lib/readerPanes'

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

function fileView(specId = 's1', relativePath = 'design.md'): ReaderView {
  return { kind: 'file', specId, relativePath, content: '# Design', loading: false }
}

function recordView(id = 'r1', specId = 's1'): ReaderView {
  return {
    kind: 'interpretation',
    record: { ...record, id, specId },
    content: '# Report',
    loading: false
  }
}

function liveView(specId = 's1'): ReaderView {
  return { kind: 'live', specId }
}

function singleWith(view: ReaderView): ReaderState {
  return { split: false, left: view, right: emptyView() }
}

function splitWith(left: ReaderView, right: ReaderView): ReaderState {
  return { split: true, left, right }
}

describe('readerPanes 状态模型', () => {
  it('仅单栏且视图非空时允许拆分', () => {
    expect(canSplitReader(createReaderState())).toBe(false)
    expect(canSplitReader(singleWith(fileView()))).toBe(true)
    expect(canSplitReader(singleWith(recordView()))).toBe(true)
    expect(canSplitReader(singleWith(liveView()))).toBe(true)
    expect(canSplitReader(splitWith(fileView(), emptyView()))).toBe(false)
  })

  it('拆分保留左栏并清空右栏', () => {
    const state = singleWith(fileView())
    const next = splitReader(state)
    expect(next.split).toBe(true)
    expect(next.left).toBe(state.left)
    expect(next.right).toEqual({ kind: 'empty' })
    expect(splitReader(next)).toBe(next)
    const emptyState = createReaderState()
    expect(splitReader(emptyState)).toBe(emptyState)
  })

  it('单栏写入左栏，拆分写入右栏', () => {
    const single = singleWith(fileView())
    expect(targetPane(single)).toBe('left')
    const opened = setPaneView(single, 'left', recordView())
    expect(getPaneView(opened, 'left').kind).toBe('interpretation')
    expect(setPaneView(single, 'right', recordView())).toBe(single)

    const split = splitReader(single)
    expect(targetPane(split)).toBe('right')
    const updated = setPaneView(split, 'right', recordView())
    expect(getPaneView(updated, 'left')).toBe(split.left)
    expect(getPaneView(updated, 'right').kind).toBe('interpretation')
    const leftUpdated = setPaneView(updated, 'left', liveView())
    expect(getPaneView(leftUpdated, 'left').kind).toBe('live')
    expect(getPaneView(leftUpdated, 'right').kind).toBe('interpretation')
  })

  it('关闭右栏或左栏后剩余视图占满并回到单栏', () => {
    const viewA = fileView('s1', 'a.md')
    const viewB = recordView('r1', 's2')
    const state = splitWith(viewA, viewB)

    const closedRight = closePane(state, 'right')
    expect(closedRight).toEqual({ split: false, left: viewA, right: { kind: 'empty' } })

    const closedLeft = closePane(state, 'left')
    expect(closedLeft.split).toBe(false)
    expect(closedLeft.left).toBe(viewB)
    expect(closedLeft.right).toEqual({ kind: 'empty' })

    const single = singleWith(viewA)
    expect(closePane(single, 'left')).toBe(single)
    expect(closePane(single, 'right')).toBe(single)
  })

  it('按视图引用定位与替换，支持关闭左栏后的视图迁移', () => {
    const pending = fileView('s1', 'loading.md')
    const base = splitReader(singleWith(fileView('s1', 'a.md')))
    const withPending = setPaneView(base, 'right', pending)
    expect(findViewPane(withPending, pending)).toBe('right')
    const moved = closePane(withPending, 'left')
    expect(findViewPane(moved, pending)).toBe('left')
    const replacement = recordView()
    const replaced = replaceViewEverywhere(moved, pending, replacement)
    expect(replaced.left).toBe(replacement)
    expect(replaceViewEverywhere(moved, fileView('s9'), replacement)).toBe(moved)
  })

  it('删除记录、删除 Spec 只清理匹配的栏位并保留拆分结构', () => {
    const left = recordView('r1', 's1')
    const right = fileView('s1', 'design.md')
    const state = splitWith(left, right)

    const afterRecord = clearPaneViewsForRecord(state, 'r1')
    expect(afterRecord.split).toBe(true)
    expect(afterRecord.left).toEqual({ kind: 'empty' })
    expect(afterRecord.right).toBe(right)
    expect(clearPaneViewsForRecord(state, 'missing')).toBe(state)

    const afterSpec = clearPaneViewsForSpec(state, 's1')
    expect(afterSpec.split).toBe(true)
    expect(afterSpec.left).toEqual({ kind: 'empty' })
    expect(afterSpec.right).toEqual({ kind: 'empty' })
    expect(clearPaneViewsForSpec(state, 's2')).toBe(state)
  })

  it('实时失败/完成只命中对应 Spec 的 live 栏位', () => {
    const liveA = liveView('s1')
    const liveB = liveView('s2')
    const state = splitWith(liveA, liveB)

    const cleared = clearLiveViewsForSpec(state, 's1')
    expect(cleared.left).toEqual({ kind: 'empty' })
    expect(cleared.right).toBe(liveB)
    expect(clearLiveViewsForSpec(state, 's3')).toBe(state)

    const replaced = replaceLiveViewsWithRecord(state, 's2', record, 'report content')
    expect(replaced.left).toBe(liveA)
    expect(replaced.right.kind).toBe('interpretation')
    if (replaced.right.kind === 'interpretation') {
      expect(replaced.right.record).toBe(record)
      expect(replaced.right.content).toBe('report content')
      expect(replaced.right.loading).toBe(false)
    }
  })
})
