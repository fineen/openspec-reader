import { clearPaneViewsForRecord, type ReaderState } from './readerPanes'

export type WorkspaceMap = Record<string, ReaderState>

export function hasWorkspace(map: WorkspaceMap, specId: string): boolean {
  return Object.prototype.hasOwnProperty.call(map, specId)
}

export function getWorkspace(map: WorkspaceMap, specId: string): ReaderState | null {
  return hasWorkspace(map, specId) ? map[specId] : null
}

export function putWorkspace(
  map: WorkspaceMap,
  specId: string,
  state: ReaderState
): WorkspaceMap {
  if (map[specId] === state) return map
  return { ...map, [specId]: state }
}

export function removeWorkspace(map: WorkspaceMap, specId: string): WorkspaceMap {
  if (!hasWorkspace(map, specId)) return map
  const next = { ...map }
  delete next[specId]
  return next
}

export function updateAllWorkspaces(
  map: WorkspaceMap,
  updater: (state: ReaderState, specId: string) => ReaderState
): WorkspaceMap {
  let changed = false
  const next: WorkspaceMap = {}
  for (const [specId, state] of Object.entries(map)) {
    const updated = updater(state, specId)
    next[specId] = updated
    if (updated !== state) changed = true
  }
  return changed ? next : map
}

export function clearRecordViewsInWorkspaces(
  map: WorkspaceMap,
  recordId: string
): WorkspaceMap {
  return updateAllWorkspaces(map, (state) => clearPaneViewsForRecord(state, recordId))
}
