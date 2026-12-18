import type { PaneId } from './readerPanes'

export type ExportingBySpec = Record<string, Partial<Record<PaneId, number>>>

const PANES: readonly PaneId[] = ['left', 'right']

function withSpecState(
  map: ExportingBySpec,
  specId: string,
  nextSpec: Partial<Record<PaneId, number>>
): ExportingBySpec {
  const next = { ...map }
  if (nextSpec.left === undefined && nextSpec.right === undefined) delete next[specId]
  else next[specId] = nextSpec
  return next
}

export function hasPaneExport(map: ExportingBySpec, specId: string, pane: PaneId): boolean {
  return map[specId]?.[pane] !== undefined
}

export function setPaneExportToken(
  map: ExportingBySpec,
  specId: string,
  pane: PaneId,
  token: number
): ExportingBySpec {
  const prev = map[specId] ?? {}
  if (prev[pane] === token) return map
  return withSpecState(map, specId, { ...prev, [pane]: token })
}

export function clearExportToken(
  map: ExportingBySpec,
  specId: string,
  token: number
): ExportingBySpec {
  const prev = map[specId]
  if (!prev) return map
  const nextSpec = { ...prev }
  let changed = false
  for (const pane of PANES) {
    if (nextSpec[pane] === token) {
      delete nextSpec[pane]
      changed = true
    }
  }
  if (!changed) return map
  return withSpecState(map, specId, nextSpec)
}

export function migrateExportingOnClose(
  map: ExportingBySpec,
  specId: string,
  closedPane: PaneId
): ExportingBySpec {
  const prev = map[specId]
  if (!prev) return map
  if (closedPane === 'right') {
    if (prev.right === undefined) return map
    const nextSpec = { ...prev }
    delete nextSpec.right
    return withSpecState(map, specId, nextSpec)
  }
  if (prev.right === undefined) {
    return prev.left === undefined ? map : withSpecState(map, specId, {})
  }
  return withSpecState(map, specId, { left: prev.right })
}

export function removeSpecExporting(map: ExportingBySpec, specId: string): ExportingBySpec {
  if (map[specId] === undefined) return map
  const next = { ...map }
  delete next[specId]
  return next
}
