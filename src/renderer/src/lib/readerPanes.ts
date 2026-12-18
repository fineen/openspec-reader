import type { InterpretationRecord } from '@shared/types'

export type PaneId = 'left' | 'right'

export type ReaderView =
  | { kind: 'empty' }
  | { kind: 'file'; specId: string; relativePath: string; content: string; loading: boolean }
  | { kind: 'interpretation'; record: InterpretationRecord; content: string; loading: boolean }
  | { kind: 'live'; specId: string }

export interface ReaderState {
  split: boolean
  activePane: PaneId
  left: ReaderView
  right: ReaderView
}

export function emptyView(): ReaderView {
  return { kind: 'empty' }
}

export function createReaderState(): ReaderState {
  return { split: false, activePane: 'left', left: emptyView(), right: emptyView() }
}

export function canSplitReader(state: ReaderState): boolean {
  return !state.split && state.left.kind !== 'empty'
}

export function splitReader(state: ReaderState): ReaderState {
  if (!canSplitReader(state)) return state
  return { split: true, activePane: 'right', left: state.left, right: emptyView() }
}

export function selectPane(state: ReaderState, pane: PaneId): ReaderState {
  if (!state.split || state.activePane === pane) return state
  return { ...state, activePane: pane }
}

export function targetPane(state: ReaderState): PaneId {
  return state.split ? state.activePane : 'left'
}

export function getPaneView(state: ReaderState, pane: PaneId): ReaderView {
  return pane === 'left' ? state.left : state.right
}

export function setPaneView(state: ReaderState, pane: PaneId, view: ReaderView): ReaderState {
  if (!state.split && pane === 'right') return state
  return pane === 'left' ? { ...state, left: view } : { ...state, right: view }
}

export function closePane(state: ReaderState, pane: PaneId): ReaderState {
  if (!state.split) return state
  if (pane === 'right') {
    return { split: false, activePane: 'left', left: state.left, right: emptyView() }
  }
  return { split: false, activePane: 'left', left: state.right, right: emptyView() }
}

export function findViewPane(state: ReaderState, view: ReaderView): PaneId | null {
  if (state.left === view) return 'left'
  if (state.split && state.right === view) return 'right'
  return null
}

export function replaceViewEverywhere(
  state: ReaderState,
  target: ReaderView,
  replacement: ReaderView
): ReaderState {
  let changed = false
  let left = state.left
  let right = state.right
  if (left === target) {
    left = replacement
    changed = true
  }
  if (state.split && right === target) {
    right = replacement
    changed = true
  }
  return changed ? { ...state, left, right } : state
}

function replaceMatchingView(
  state: ReaderState,
  predicate: (view: ReaderView) => boolean,
  replacement: () => ReaderView
): ReaderState {
  const nextLeft = predicate(state.left) ? replacement() : state.left
  const nextRight = state.split && predicate(state.right) ? replacement() : state.right
  if (nextLeft === state.left && nextRight === state.right) return state
  return { ...state, left: nextLeft, right: nextRight }
}

export function clearPaneViewsForRecord(state: ReaderState, recordId: string): ReaderState {
  return replaceMatchingView(
    state,
    (view) => view.kind === 'interpretation' && view.record.id === recordId,
    emptyView
  )
}

export function clearPaneViewsForSpec(state: ReaderState, specId: string): ReaderState {
  return replaceMatchingView(
    state,
    (view) =>
      (view.kind === 'file' && view.specId === specId) ||
      (view.kind === 'interpretation' && view.record.specId === specId) ||
      (view.kind === 'live' && view.specId === specId),
    emptyView
  )
}

export function clearLiveViewsForSpec(state: ReaderState, specId: string): ReaderState {
  return replaceMatchingView(
    state,
    (view) => view.kind === 'live' && view.specId === specId,
    emptyView
  )
}

export function replaceLiveViewsWithRecord(
  state: ReaderState,
  specId: string,
  record: InterpretationRecord,
  content: string
): ReaderState {
  return replaceMatchingView(
    state,
    (view) => view.kind === 'live' && view.specId === specId,
    () => ({ kind: 'interpretation', record, content, loading: false })
  )
}
