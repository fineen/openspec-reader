import { describe, expect, it } from 'vitest'
import {
  clearExportToken,
  hasPaneExport,
  migrateExportingOnClose,
  removeSpecExporting,
  setPaneExportToken,
  type ExportingBySpec
} from '@renderer/lib/exportingPanes'

describe('exportingPanes 导出忙碌状态', () => {
  it('按 Spec 与栏位记录 token，互不干扰', () => {
    const empty: ExportingBySpec = {}
    expect(hasPaneExport(empty, 's1', 'left')).toBe(false)
    const leftBusy = setPaneExportToken(empty, 's1', 'left', 1)
    expect(leftBusy).not.toBe(empty)
    expect(hasPaneExport(leftBusy, 's1', 'left')).toBe(true)
    expect(hasPaneExport(leftBusy, 's1', 'right')).toBe(false)
    expect(hasPaneExport(leftBusy, 's2', 'left')).toBe(false)
    const otherSpec = setPaneExportToken(leftBusy, 's2', 'left', 2)
    expect(otherSpec).not.toBe(leftBusy)
    expect(otherSpec.s1.left).toBe(1)
    expect(otherSpec.s2.left).toBe(2)
    const rightBusy = setPaneExportToken(otherSpec, 's1', 'right', 3)
    expect(rightBusy.s1).toEqual({ left: 1, right: 3 })
    expect(setPaneExportToken(rightBusy, 's1', 'right', 3)).toBe(rightBusy)
  })

  it('按 token 清理任意栏位，最后一个 token 清理后移除 Spec 键', () => {
    const busy = setPaneExportToken(setPaneExportToken({}, 's1', 'right', 7), 's2', 'left', 8)
    const migrated = migrateExportingOnClose(busy, 's1', 'left')
    expect(migrated.s1).toEqual({ left: 7 })
    const cleared = clearExportToken(migrated, 's1', 7)
    expect(cleared.s1).toBeUndefined()
    expect(cleared.s2).toEqual({ left: 8 })
    expect(clearExportToken(cleared, 's1', 7)).toBe(cleared)
    expect(clearExportToken(cleared, 's2', 999)).toBe(cleared)
  })

  it('关闭右栏只移除右栏 token；关闭左栏把右栏 token 迁移到左栏', () => {
    const both: ExportingBySpec = { s1: { left: 1, right: 2 } }
    expect(migrateExportingOnClose(both, 's1', 'right')).toEqual({ s1: { left: 1 } })
    expect(migrateExportingOnClose(both, 's1', 'left')).toEqual({ s1: { left: 2 } })
    const onlyLeft: ExportingBySpec = { s1: { left: 1 } }
    const afterCloseLeft = migrateExportingOnClose(onlyLeft, 's1', 'left')
    expect(afterCloseLeft).toEqual({})
    const onlyRight: ExportingBySpec = { s1: { right: 2 } }
    expect(migrateExportingOnClose(onlyRight, 's1', 'right')).toEqual({})
    expect(migrateExportingOnClose(both, 'missing', 'left')).toBe(both)
    expect(migrateExportingOnClose(both, 's1', 'right')).not.toBe(both)
  })

  it('removeSpecExporting 移除该 Spec 全部栏位且不改动入参', () => {
    const busy: ExportingBySpec = { s1: { left: 1, right: 2 }, s2: { left: 3 } }
    const next = removeSpecExporting(busy, 's1')
    expect(next).toEqual({ s2: { left: 3 } })
    expect(busy).toEqual({ s1: { left: 1, right: 2 }, s2: { left: 3 } })
    expect(removeSpecExporting(busy, 'missing')).toBe(busy)
  })
})
