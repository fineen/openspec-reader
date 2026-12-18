import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent
} from 'react'
import type {
  InterpretationChunkEvent,
  InterpretationDoneEvent,
  InterpretationErrorEvent,
  InterpretationRecord,
  ModelListResult,
  PdfExportTarget,
  ProviderType,
  Spec,
  SpecFile
} from '@shared/types'
import { ConfirmDialog } from './components/ConfirmDialog'
import { FilesPanel } from './components/FilesPanel'
import { InterpretationsPanel } from './components/InterpretationsPanel'
import { ModelConfigDialog } from './components/ModelConfigDialog'
import { PromptConfigDialog } from './components/PromptConfigDialog'
import { ReaderPane } from './components/ReaderPane'
import { ResizeHandle } from './components/ResizeHandle'
import { SpecFormDialog } from './components/SpecFormDialog'
import { SpecSidebar } from './components/SpecSidebar'
import { ToastStack, type ToastItem, type ToastKind } from './components/Toast'
import { TopBar } from './components/TopBar'
import { resolveAutoOpenTarget } from './lib/autoOpen'
import { clamp, formatDateTime } from './lib/format'
import {
  canSplitReader,
  clearLiveViewsForSpec,
  closePane,
  createReaderState,
  findViewPane,
  getPaneView,
  replaceLiveViewsWithRecord,
  replaceViewEverywhere,
  selectPane,
  setPaneView,
  splitReader,
  targetPane,
  type PaneId,
  type ReaderState,
  type ReaderView
} from './lib/readerPanes'
import {
  clearRecordViewsInWorkspaces,
  getWorkspace,
  hasWorkspace,
  putWorkspace,
  removeWorkspace,
  type WorkspaceMap
} from './lib/readerWorkspaces'
import {
  clearExportToken,
  hasPaneExport,
  migrateExportingOnClose,
  removeSpecExporting,
  setPaneExportToken,
  type ExportingBySpec
} from './lib/exportingPanes'

interface ActiveGeneration {
  requestId: string | null
  specId: string
  modelName: string
  model: string
  provider: ProviderType
  startedAt: string
  content: string
  stopping: boolean
  awaitingStart: boolean
  cancelRequested: boolean
}

interface EarlyEvents {
  content: string
  done?: InterpretationDoneEvent
  error?: InterpretationErrorEvent
}

interface LayoutState {
  leftWidth: number
  midWidth: number
  midSplit: number
}

const LAYOUT_STORAGE_KEY = 'openspec-reader.layout.v1'
const DEFAULT_LAYOUT: LayoutState = { leftWidth: 254, midWidth: 334, midSplit: 42 }

function loadLayout(): LayoutState {
  try {
    const raw = window.localStorage.getItem(LAYOUT_STORAGE_KEY)
    if (!raw) return DEFAULT_LAYOUT
    const parsed = JSON.parse(raw) as Partial<LayoutState>
    if (
      typeof parsed.leftWidth === 'number' &&
      typeof parsed.midWidth === 'number' &&
      typeof parsed.midSplit === 'number'
    ) {
      return {
        leftWidth: Math.round(clamp(parsed.leftWidth, 200, 380)),
        midWidth: Math.round(clamp(parsed.midWidth, 270, 480)),
        midSplit: Math.round(clamp(parsed.midSplit, 20, 76))
      }
    }
  } catch {
    // 布局缓存损坏时使用默认值
  }
  return DEFAULT_LAYOUT
}

export default function App(): React.JSX.Element {
  const [layout, setLayout] = useState<LayoutState>(loadLayout)
  const layoutRef = useRef(layout)
  layoutRef.current = layout

  useEffect(() => {
    try {
      window.localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(layout))
    } catch {
      // 忽略存储失败
    }
  }, [layout])

  const [specs, setSpecs] = useState<Spec[]>([])
  const specsRef = useRef<Spec[]>(specs)
  specsRef.current = specs
  const [selectedSpecId, setSelectedSpecId] = useState<string | null>(null)
  const selectedSpecIdRef = useRef<string | null>(null)
  selectedSpecIdRef.current = selectedSpecId

  const [files, setFiles] = useState<SpecFile[]>([])
  const [filesLoading, setFilesLoading] = useState(false)
  const [filesError, setFilesError] = useState<string | null>(null)

  const [modelState, setModelState] = useState<ModelListResult>({
    models: [],
    selectedModelId: null
  })
  const modelStateRef = useRef(modelState)
  modelStateRef.current = modelState
  const [modelSwitching, setModelSwitching] = useState(false)

  const [records, setRecords] = useState<InterpretationRecord[]>([])
  const [recordsLoading, setRecordsLoading] = useState(false)

  const [reader, setReader] = useState<ReaderState>(createReaderState)
  const readerRef = useRef<ReaderState>(reader)
  readerRef.current = reader
  const workspacesRef = useRef<WorkspaceMap>({})
  const [exportingBySpec, setExportingBySpec] = useState<ExportingBySpec>({})
  const exportingBySpecRef = useRef<ExportingBySpec>(exportingBySpec)
  const exportTokenSeqRef = useRef(0)

  const [generations, setGenerations] = useState<Record<string, ActiveGeneration>>({})
  const generationsRef = useRef<Record<string, ActiveGeneration>>({})
  const [unreadSpecIds, setUnreadSpecIds] = useState<Set<string>>(() => new Set())

  const [specDialog, setSpecDialog] = useState<
    { mode: 'add' } | { mode: 'edit'; spec: Spec } | null
  >(null)
  const [modelDialogOpen, setModelDialogOpen] = useState(false)
  const [promptDialogOpen, setPromptDialogOpen] = useState(false)
  const [specDeleteTarget, setSpecDeleteTarget] = useState<Spec | null>(null)
  const [deleteRelated, setDeleteRelated] = useState(true)
  const [recordDeleteTarget, setRecordDeleteTarget] = useState<InterpretationRecord | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)

  const [toasts, setToasts] = useState<ToastItem[]>([])
  const toastSeqRef = useRef(0)
  const toastTimersRef = useRef<Map<number, ReturnType<typeof setTimeout>>>(new Map())

  const loadSeqRef = useRef(0)
  const middleBodyRef = useRef<HTMLDivElement | null>(null)

  const pendingChunksRef = useRef<Map<string, string>>(new Map())
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const earlyEventsRef = useRef<Map<string, EarlyEvents>>(new Map())
  const streamHandlersRef = useRef<{
    onChunk: (event: InterpretationChunkEvent) => void
    onDone: (event: InterpretationDoneEvent) => void
    onError: (event: InterpretationErrorEvent) => void
  }>({
    onChunk: () => undefined,
    onDone: () => undefined,
    onError: () => undefined
  })

  const applyReader = useCallback((next: ReaderState): void => {
    readerRef.current = next
    setReader(next)
  }, [])

  const updateSpecWorkspace = useCallback(
    (specId: string, updater: (state: ReaderState) => ReaderState): boolean => {
      const map = workspacesRef.current
      const existing = map[specId]
      const isActive = selectedSpecIdRef.current === specId
      const current = existing ?? (isActive ? readerRef.current : null)
      if (!current) return false
      const next = updater(current)
      if (next === current) return false
      workspacesRef.current = putWorkspace(map, specId, next)
      if (isActive) applyReader(next)
      return true
    },
    [applyReader]
  )

  const clearRecordViewsAcrossWorkspaces = useCallback(
    (recordId: string): void => {
      const map = workspacesRef.current
      const next = clearRecordViewsInWorkspaces(map, recordId)
      if (next === map) return
      workspacesRef.current = next
      const activeId = selectedSpecIdRef.current
      if (activeId && next[activeId] && next[activeId] !== map[activeId]) {
        applyReader(next[activeId])
      }
    },
    [applyReader]
  )

  const commitExportingBySpec = useCallback((next: ExportingBySpec): void => {
    if (next === exportingBySpecRef.current) return
    exportingBySpecRef.current = next
    setExportingBySpec(next)
  }, [])

  const applyGenerations = useCallback((next: Record<string, ActiveGeneration>): void => {
    generationsRef.current = next
    setGenerations(next)
  }, [])

  const markSpecUnread = useCallback((specId: string): void => {
    setUnreadSpecIds((prev) => {
      if (prev.has(specId)) return prev
      const next = new Set(prev)
      next.add(specId)
      return next
    })
  }, [])

  const clearSpecUnread = useCallback((specId: string): void => {
    setUnreadSpecIds((prev) => {
      if (!prev.has(specId)) return prev
      const next = new Set(prev)
      next.delete(specId)
      return next
    })
  }, [])

  const dismissToast = useCallback((id: number): void => {
    setToasts((prev) => prev.filter((toast) => toast.id !== id))
    const timer = toastTimersRef.current.get(id)
    if (timer) {
      clearTimeout(timer)
      toastTimersRef.current.delete(id)
    }
  }, [])

  const showToast = useCallback((kind: ToastKind, message: string): void => {
    const id = ++toastSeqRef.current
    setToasts((prev) => [...prev.slice(-3), { id, kind, message }])
    const timer = setTimeout(
      () => {
        setToasts((prev) => prev.filter((toast) => toast.id !== id))
        toastTimersRef.current.delete(id)
      },
      kind === 'error' ? 6500 : 4000
    )
    toastTimersRef.current.set(id, timer)
  }, [])

  const handleExportPdf = useCallback(
    async (pane: PaneId): Promise<void> => {
      const specId = selectedSpecIdRef.current
      if (!specId) return
      const workspace = workspacesRef.current[specId] ?? readerRef.current
      if (hasPaneExport(exportingBySpecRef.current, specId, pane)) return
      const view = getPaneView(workspace, pane)
      if (view.kind !== 'file' && view.kind !== 'interpretation') return
      if (view.loading) return

      let target: PdfExportTarget
      if (view.kind === 'file') {
        target = { kind: 'specFile', specId: view.specId, relativePath: view.relativePath }
      } else {
        target = { kind: 'interpretation', interpretationId: view.record.id }
      }

      const token = ++exportTokenSeqRef.current
      commitExportingBySpec(
        setPaneExportToken(exportingBySpecRef.current, specId, pane, token)
      )
      try {
        const result = await window.api.pdf.export(target)
        if (!result.ok) {
          showToast('error', result.error.message)
          return
        }
        if (result.data.canceled) return
        showToast('success', `PDF 已导出到 ${result.data.filePath}`)
      } catch {
        showToast('error', '导出 PDF 失败，请稍后重试')
      } finally {
        commitExportingBySpec(
          clearExportToken(exportingBySpecRef.current, specId, token)
        )
      }
    },
    [commitExportingBySpec, showToast]
  )

  useEffect(
    () => () => {
      for (const timer of toastTimersRef.current.values()) clearTimeout(timer)
      toastTimersRef.current.clear()
    },
    []
  )

  /* ---------------- 流式增量刷新 ---------------- */

  const clearFlushTimer = (): void => {
    if (flushTimerRef.current) {
      clearTimeout(flushTimerRef.current)
      flushTimerRef.current = null
    }
  }

  const flushChunks = (): void => {
    clearFlushTimer()
    const pending = pendingChunksRef.current
    if (pending.size === 0) return
    const entries = Array.from(pending.entries())
    pending.clear()
    const next = { ...generationsRef.current }
    let changed = false
    for (const [requestId, delta] of entries) {
      if (!delta) continue
      for (const specId of Object.keys(next)) {
        if (next[specId].requestId === requestId) {
          next[specId] = { ...next[specId], content: next[specId].content + delta }
          changed = true
          break
        }
      }
    }
    if (changed) applyGenerations(next)
  }

  const scheduleFlush = (): void => {
    if (flushTimerRef.current) return
    flushTimerRef.current = setTimeout(() => {
      flushTimerRef.current = null
      flushChunks()
    }, 50)
  }

  function handleStreamChunk(event: InterpretationChunkEvent): void {
    const current = generationsRef.current[event.specId]
    if (!current) return
    if (current.requestId !== null) {
      if (current.requestId !== event.requestId) return
      const pending = pendingChunksRef.current
      pending.set(event.requestId, (pending.get(event.requestId) ?? '') + event.delta)
      scheduleFlush()
      return
    }
    const early = earlyEventsRef.current.get(event.requestId) ?? { content: '' }
    early.content += event.delta
    earlyEventsRef.current.set(event.requestId, early)
  }

  function handleStreamDone(event: InterpretationDoneEvent): void {
    const specId = event.record.specId
    const current = generationsRef.current[specId]
    if (!current) return
    if (current.requestId !== event.requestId) {
      if (current.requestId === null) {
        const early = earlyEventsRef.current.get(event.requestId) ?? { content: '' }
        early.done = event
        earlyEventsRef.current.set(event.requestId, early)
      }
      return
    }

    pendingChunksRef.current.delete(event.requestId)
    if (pendingChunksRef.current.size === 0) clearFlushTimer()
    const nextGenerations = { ...generationsRef.current }
    delete nextGenerations[specId]
    applyGenerations(nextGenerations)

    const isSelected = specId === selectedSpecIdRef.current
    if (isSelected) {
      setRecords((prev) => [event.record, ...prev.filter((item) => item.id !== event.record.id)])
    }
    updateSpecWorkspace(specId, (state) =>
      replaceLiveViewsWithRecord(state, specId, event.record, event.content)
    )
    if (isSelected) {
      showToast('success', '智能解读已生成，解读记录已保存到本地')
      return
    }
    markSpecUnread(specId)
  }

  function handleStreamError(event: InterpretationErrorEvent): void {
    const specId = event.specId
    const current = generationsRef.current[specId]
    if (!current) return
    if (current.requestId !== event.requestId) {
      if (current.requestId === null) {
        const early = earlyEventsRef.current.get(event.requestId) ?? { content: '' }
        early.error = event
        earlyEventsRef.current.set(event.requestId, early)
      }
      return
    }

    pendingChunksRef.current.delete(event.requestId)
    if (pendingChunksRef.current.size === 0) clearFlushTimer()
    const nextGenerations = { ...generationsRef.current }
    delete nextGenerations[specId]
    applyGenerations(nextGenerations)

    updateSpecWorkspace(specId, (state) => clearLiveViewsForSpec(state, specId))

    if (specId === selectedSpecIdRef.current) {
      if (event.cancelled) {
        showToast('info', '已停止生成，本次内容未保存')
      } else {
        showToast('error', event.message)
      }
      return
    }
    if (!event.cancelled) {
      const title = specsRef.current.find((spec) => spec.id === specId)?.title ?? 'Spec'
      showToast('error', `「${title}」智能解读生成失败：${event.message}`)
    }
  }

  streamHandlersRef.current = {
    onChunk: handleStreamChunk,
    onDone: handleStreamDone,
    onError: handleStreamError
  }

  useEffect(() => {
    const offChunk = window.api.events.onChunk((event) => streamHandlersRef.current.onChunk(event))
    const offDone = window.api.events.onDone((event) => streamHandlersRef.current.onDone(event))
    const offError = window.api.events.onError((event) => streamHandlersRef.current.onError(event))
    return () => {
      offChunk()
      offDone()
      offError()
    }
  }, [])

  useEffect(
    () => () => {
      if (flushTimerRef.current) clearTimeout(flushTimerRef.current)
    },
    []
  )

  /* ---------------- Spec 与文件 ---------------- */

  const openFile = useCallback(
    async (specId: string, file: SpecFile, pane: PaneId): Promise<void> => {
      const pendingView: ReaderView = {
        kind: 'file',
        specId,
        relativePath: file.relativePath,
        content: '',
        loading: true
      }
      const applied = updateSpecWorkspace(specId, (state) =>
        setPaneView(state, pane, pendingView)
      )
      if (!applied) return
      const result = await window.api.specs.readFile(specId, file.relativePath)
      const workspace = workspacesRef.current[specId]
      if (!workspace || findViewPane(workspace, pendingView) === null) return
      if (!result.ok) {
        showToast('error', result.error.message)
        updateSpecWorkspace(specId, (state) =>
          replaceViewEverywhere(state, pendingView, { kind: 'empty' })
        )
        return
      }
      updateSpecWorkspace(specId, (state) =>
        replaceViewEverywhere(state, pendingView, {
          kind: 'file',
          specId,
          relativePath: result.data.relativePath,
          content: result.data.content,
          loading: false
        })
      )
    },
    [showToast, updateSpecWorkspace]
  )

  const openRecord = useCallback(
    async (
      specId: string,
      record: InterpretationRecord,
      pane: PaneId,
      fallbackFile?: SpecFile | null
    ): Promise<void> => {
      const pendingView: ReaderView = {
        kind: 'interpretation',
        record,
        content: '',
        loading: true
      }
      const applied = updateSpecWorkspace(specId, (state) =>
        setPaneView(state, pane, pendingView)
      )
      if (!applied) return
      const result = await window.api.interpretations.get(record.id)
      const workspace = workspacesRef.current[specId]
      if (!workspace || findViewPane(workspace, pendingView) === null) return
      if (!result.ok) {
        showToast('error', result.error.message)
        updateSpecWorkspace(specId, (state) =>
          replaceViewEverywhere(state, pendingView, { kind: 'empty' })
        )
        if (fallbackFile) {
          await openFile(specId, fallbackFile, pane)
          return
        }
        const listResult = await window.api.interpretations.list(specId)
        if (listResult.ok && selectedSpecIdRef.current === specId) setRecords(listResult.data)
        return
      }
      updateSpecWorkspace(specId, (state) =>
        replaceViewEverywhere(state, pendingView, {
          kind: 'interpretation',
          record: result.data,
          content: result.data.content,
          loading: false
        })
      )
    },
    [openFile, showToast, updateSpecWorkspace]
  )

  const loadSpecContent = useCallback(
    async (specId: string | null): Promise<void> => {
      const seq = ++loadSeqRef.current

      if (!specId) {
        applyReader(createReaderState())
        setFiles([])
        setFilesError(null)
        setFilesLoading(false)
        setRecords([])
        setRecordsLoading(false)
        return
      }

      const existing = getWorkspace(workspacesRef.current, specId)
      applyReader(existing ?? createReaderState())

      setFilesLoading(true)
      setFilesError(null)
      setRecordsLoading(true)
      const [filesResult, recordsResult] = await Promise.all([
        window.api.specs.scanFiles(specId),
        window.api.interpretations.list(specId)
      ])
      if (seq !== loadSeqRef.current || selectedSpecIdRef.current !== specId) return

      let nextFiles: SpecFile[] = []
      if (filesResult.ok) {
        nextFiles = filesResult.data
        setFiles(nextFiles)
      } else {
        setFiles([])
        setFilesError(filesResult.error.message)
      }
      setFilesLoading(false)

      let nextRecords: InterpretationRecord[] = []
      if (recordsResult.ok) {
        nextRecords = recordsResult.data
        setRecords(nextRecords)
      } else {
        setRecords([])
        showToast('error', recordsResult.error.message)
      }
      setRecordsLoading(false)

      if (hasWorkspace(workspacesRef.current, specId)) return

      const target = resolveAutoOpenTarget({
        generating: Boolean(generationsRef.current[specId]),
        records: nextRecords,
        files: nextFiles
      })
      if (target === 'live') {
        updateSpecWorkspace(specId, (state) =>
          setPaneView(state, 'left', { kind: 'live', specId })
        )
      } else if (target === 'latest-record') {
        void openRecord(specId, nextRecords[0], 'left', nextFiles[0] ?? null)
      } else if (target === 'first-file') {
        void openFile(specId, nextFiles[0], 'left')
      } else {
        updateSpecWorkspace(specId, () => createReaderState())
      }
    },
    [applyReader, openFile, openRecord, showToast, updateSpecWorkspace]
  )

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const specsResult = await window.api.specs.list()
      if (cancelled) return
      if (specsResult.ok) {
        setSpecs(specsResult.data)
        if (specsResult.data.length > 0) {
          const first = specsResult.data[0]
          setSelectedSpecId(first.id)
          selectedSpecIdRef.current = first.id
          void loadSpecContent(first.id)
        }
      } else {
        showToast('error', specsResult.error.message)
      }

      const modelsResult = await window.api.models.list()
      if (cancelled) return
      if (modelsResult.ok) setModelState(modelsResult.data)
      else showToast('error', modelsResult.error.message)
    })()
    return () => {
      cancelled = true
    }
  }, [loadSpecContent, showToast])

  async function refreshSpecs(): Promise<Spec[] | null> {
    const result = await window.api.specs.list()
    if (result.ok) {
      setSpecs(result.data)
      return result.data
    }
    showToast('error', result.error.message)
    return null
  }

  function handleSelectSpec(spec: Spec): void {
    if (spec.id === selectedSpecIdRef.current) return
    clearSpecUnread(spec.id)
    setSelectedSpecId(spec.id)
    selectedSpecIdRef.current = spec.id
    void loadSpecContent(spec.id)
  }

  async function handleReloadFiles(): Promise<void> {
    const specId = selectedSpecIdRef.current
    if (!specId) return
    setFilesLoading(true)
    setFilesError(null)
    const result = await window.api.specs.scanFiles(specId)
    if (selectedSpecIdRef.current !== specId) return
    if (result.ok) setFiles(result.data)
    else {
      setFiles([])
      setFilesError(result.error.message)
    }
    setFilesLoading(false)
  }

  function handleSelectFile(file: SpecFile): void {
    const specId = selectedSpecIdRef.current
    if (!specId) return
    const workspace = workspacesRef.current[specId] ?? readerRef.current
    void openFile(specId, file, targetPane(workspace))
  }

  async function handleSpecSaved(saved: Spec, mode: 'add' | 'edit'): Promise<void> {
    setSpecDialog(null)
    await refreshSpecs()
    clearSpecUnread(saved.id)
    workspacesRef.current = removeWorkspace(workspacesRef.current, saved.id)
    commitExportingBySpec(removeSpecExporting(exportingBySpecRef.current, saved.id))
    setSelectedSpecId(saved.id)
    selectedSpecIdRef.current = saved.id
    await loadSpecContent(saved.id)
    showToast('success', mode === 'add' ? '已添加 Spec' : '已保存 Spec 修改')
  }

  function handleRequestDeleteSpec(spec: Spec): void {
    if (generationsRef.current[spec.id]) {
      showToast('error', '该 Spec 正在生成智能解读，请先停止生成后再删除')
      return
    }
    setDeleteRelated(true)
    setSpecDeleteTarget(spec)
  }

  async function handleConfirmDeleteSpec(): Promise<void> {
    const target = specDeleteTarget
    if (!target) return
    setDeleteBusy(true)
    const result = await window.api.specs.remove({
      id: target.id,
      deleteInterpretations: deleteRelated
    })
    setDeleteBusy(false)
    setSpecDeleteTarget(null)
    if (!result.ok) {
      showToast('error', result.error.message)
      return
    }
    workspacesRef.current = removeWorkspace(workspacesRef.current, target.id)
    commitExportingBySpec(removeSpecExporting(exportingBySpecRef.current, target.id))
    clearSpecUnread(target.id)
    const remaining = await refreshSpecs()
    if (selectedSpecIdRef.current === target.id) {
      if (remaining && remaining.length > 0) {
        const next = remaining[0]
        clearSpecUnread(next.id)
        setSelectedSpecId(next.id)
        selectedSpecIdRef.current = next.id
        await loadSpecContent(next.id)
      } else {
        setSelectedSpecId(null)
        selectedSpecIdRef.current = null
        await loadSpecContent(null)
      }
    }
    const removedCount = result.data.removedInterpretationIds.length
    showToast(
      'success',
      removedCount > 0
        ? `已删除 Spec「${target.title}」及关联的 ${removedCount} 条解读记录`
        : `已删除 Spec「${target.title}」`
    )
  }

  /* ---------------- 模型配置 ---------------- */

  async function handleSelectModel(id: string): Promise<void> {
    if (!id || id === modelStateRef.current.selectedModelId) return
    setModelSwitching(true)
    const result = await window.api.models.setSelected(id)
    setModelSwitching(false)
    if (!result.ok) {
      showToast('error', result.error.message)
      return
    }
    setModelState(result.data)
  }

  function handleModelsChanged(next: ModelListResult): void {
    setModelState(next)
  }

  /* ---------------- 解读记录与流式生成 ---------------- */

  function handleSelectLive(): void {
    const specId = selectedSpecIdRef.current
    if (!specId || !generationsRef.current[specId]) return
    const liveView: ReaderView = { kind: 'live', specId }
    updateSpecWorkspace(specId, (state) =>
      setPaneView(state, targetPane(state), liveView)
    )
  }

  async function handleSelectRecord(record: InterpretationRecord): Promise<void> {
    const specId = selectedSpecIdRef.current
    if (!specId) return
    const workspace = workspacesRef.current[specId] ?? readerRef.current
    await openRecord(specId, record, targetPane(workspace))
  }

  function handleRequestDeleteRecord(record: InterpretationRecord): void {
    setRecordDeleteTarget(record)
  }

  async function handleConfirmDeleteRecord(): Promise<void> {
    const target = recordDeleteTarget
    if (!target) return
    setDeleteBusy(true)
    const result = await window.api.interpretations.delete(target.id)
    setDeleteBusy(false)
    setRecordDeleteTarget(null)
    if (!result.ok) {
      showToast('error', result.error.message)
      return
    }
    setRecords((prev) => prev.filter((item) => item.id !== target.id))
    clearRecordViewsAcrossWorkspaces(target.id)
    showToast('success', '已删除解读记录及本地解读文件')
  }

  async function handleGenerate(): Promise<void> {
    const specId = selectedSpecIdRef.current
    if (!specId) {
      showToast('info', '请先在左侧选择或添加一个 Spec')
      return
    }
    const existingGeneration = generationsRef.current[specId]
    if (existingGeneration) return
    const { models, selectedModelId } = modelStateRef.current
    const model = models.find((item) => item.id === selectedModelId) ?? null
    if (!model) {
      showToast('info', '请先点击右上角「模型配置」添加并选择一个大模型')
      return
    }

    const liveView: ReaderView = { kind: 'live', specId }
    const applied = updateSpecWorkspace(specId, (state) =>
      setPaneView(state, targetPane(state), liveView)
    )
    if (!applied) return

    const pending: ActiveGeneration = {
      requestId: null,
      specId,
      modelName: model.name,
      model: model.model,
      provider: model.provider,
      startedAt: new Date().toISOString(),
      content: '',
      stopping: false,
      awaitingStart: true,
      cancelRequested: false
    }
    applyGenerations({ ...generationsRef.current, [specId]: pending })

    const result = await window.api.interpretations.start({
      specId,
      modelConfigId: model.id
    })

    if (!result.ok) {
      const currentEntry = generationsRef.current[specId]
      if (currentEntry && currentEntry.awaitingStart) {
        const next = { ...generationsRef.current }
        delete next[specId]
        applyGenerations(next)
        updateSpecWorkspace(specId, (state) =>
          replaceViewEverywhere(state, liveView, { kind: 'empty' })
        )
      }
      showToast('error', result.error.message)
      return
    }

    const started = result.data
    const currentEntry = generationsRef.current[specId]
    if (!currentEntry || !currentEntry.awaitingStart) {
      void window.api.interpretations.cancel(started.requestId)
      return
    }

    const updated: ActiveGeneration = {
      ...currentEntry,
      requestId: started.requestId,
      awaitingStart: false,
      modelName: started.modelName,
      model: started.model,
      provider: started.provider,
      startedAt: started.startedAt
    }
    applyGenerations({ ...generationsRef.current, [specId]: updated })

    const early = earlyEventsRef.current.get(started.requestId)
    earlyEventsRef.current.delete(started.requestId)
    if (early) {
      if (early.content) {
        const latestBefore = generationsRef.current[specId]
        if (latestBefore && latestBefore.requestId === started.requestId) {
          applyGenerations({
            ...generationsRef.current,
            [specId]: { ...latestBefore, content: `${latestBefore.content}${early.content}` }
          })
        }
      }
      if (early.done) {
        streamHandlersRef.current.onDone(early.done)
        return
      }
      if (early.error) {
        streamHandlersRef.current.onError(early.error)
        return
      }
    }

    const latest = generationsRef.current[specId]
    if (latest && latest.requestId === started.requestId && latest.cancelRequested) {
      applyGenerations({
        ...generationsRef.current,
        [specId]: { ...latest, stopping: true }
      })
      void window.api.interpretations.cancel(started.requestId)
    }
  }

  async function handleStopGeneration(): Promise<void> {
    const specId = selectedSpecIdRef.current
    if (!specId) return
    const current = generationsRef.current[specId]
    if (!current) return
    if (!current.stopping || !current.cancelRequested) {
      applyGenerations({
        ...generationsRef.current,
        [specId]: { ...current, stopping: true, cancelRequested: true }
      })
    }
    if (!current.requestId) return
    const result = await window.api.interpretations.cancel(current.requestId)
    if (!result.ok) {
      showToast('error', result.error.message)
    }
  }

  /* ---------------- 阅读区拆分 ---------------- */

  function handleSelectPane(pane: PaneId): void {
    const specId = selectedSpecIdRef.current
    if (!specId) return
    updateSpecWorkspace(specId, (state) => selectPane(state, pane))
  }

  function handleSplit(): void {
    const specId = selectedSpecIdRef.current
    if (!specId) return
    updateSpecWorkspace(specId, (state) => splitReader(state))
  }

  function handleClosePane(pane: PaneId): void {
    const specId = selectedSpecIdRef.current
    if (!specId) return
    const workspace = workspacesRef.current[specId] ?? readerRef.current
    if (!workspace.split) return
    if (!updateSpecWorkspace(specId, (state) => closePane(state, pane))) return
    commitExportingBySpec(
      migrateExportingOnClose(exportingBySpecRef.current, specId, pane)
    )
  }

  /* ---------------- 布局拖拽 ---------------- */

  function beginColumnDrag(which: 'left' | 'middle', event: ReactPointerEvent<HTMLDivElement>): void {
    if (event.button !== 0) return
    event.preventDefault()
    const startX = event.clientX
    const startValue = which === 'left' ? layoutRef.current.leftWidth : layoutRef.current.midWidth
    const onMove = (moveEvent: PointerEvent): void => {
      const delta = moveEvent.clientX - startX
      if (which === 'left') {
        const maxLeft = Math.max(
          200,
          Math.min(380, window.innerWidth - layoutRef.current.midWidth - 430 - 10)
        )
        setLayout((prev) => ({
          ...prev,
          leftWidth: Math.round(clamp(startValue + delta, 200, maxLeft))
        }))
      } else {
        const maxMid = Math.max(
          270,
          Math.min(480, window.innerWidth - layoutRef.current.leftWidth - 430 - 10)
        )
        setLayout((prev) => ({
          ...prev,
          midWidth: Math.round(clamp(startValue + delta, 270, maxMid))
        }))
      }
    }
    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
    }
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  function beginSplitDrag(event: ReactPointerEvent<HTMLDivElement>): void {
    if (event.button !== 0) return
    event.preventDefault()
    const container = middleBodyRef.current
    if (!container) return
    const rect = container.getBoundingClientRect()
    if (rect.height <= 0) return
    const startY = event.clientY
    const startSplit = layoutRef.current.midSplit
    const onMove = (moveEvent: PointerEvent): void => {
      const deltaPercent = ((moveEvent.clientY - startY) / rect.height) * 100
      setLayout((prev) => ({
        ...prev,
        midSplit: Math.round(clamp(startSplit + deltaPercent, 20, 76))
      }))
    }
    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
    }
    document.body.style.cursor = 'row-resize'
    document.body.style.userSelect = 'none'
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  /* ---------------- 渲染 ---------------- */

  const targetView = getPaneView(reader, targetPane(reader))
  const selectedFilePath =
    targetView.kind === 'file' && targetView.specId === selectedSpecId
      ? targetView.relativePath
      : null
  const selectedRecordId =
    targetView.kind === 'interpretation' && targetView.record.specId === selectedSpecId
      ? targetView.record.id
      : null
  const liveSelected = targetView.kind === 'live' && targetView.specId === selectedSpecId
  const exportingLeft = selectedSpecId
    ? hasPaneExport(exportingBySpec, selectedSpecId, 'left')
    : false
  const exportingRight = selectedSpecId
    ? hasPaneExport(exportingBySpec, selectedSpecId, 'right')
    : false
  const selectedSpec = specs.find((spec) => spec.id === selectedSpecId) ?? null
  const selectedModel =
    modelState.models.find((item) => item.id === modelState.selectedModelId) ?? null
  const selectedGeneration = selectedSpecId ? generations[selectedSpecId] ?? null : null
  const leftLive = reader.left.kind === 'live' ? generations[reader.left.specId] ?? null : null
  const rightLive =
    reader.split && reader.right.kind === 'live' ? generations[reader.right.specId] ?? null : null
  const generateDisabledReason = selectedGeneration
    ? null
    : !selectedSpecId
      ? '请先在左侧选择或添加一个 Spec'
      : !selectedModel
        ? '请先点击右上角「模型配置」添加并选择一个大模型'
        : null
  const canGenerate = Boolean(selectedSpecId && selectedModel && selectedGeneration === null)

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <TopBar
        models={modelState.models}
        selectedModelId={modelState.selectedModelId}
        modelSwitching={modelSwitching}
        onSelectModel={(id) => void handleSelectModel(id)}
        onOpenModelConfig={() => setModelDialogOpen(true)}
        onOpenPromptConfig={() => setPromptDialogOpen(true)}
      />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <SpecSidebar
          specs={specs}
          selectedSpecId={selectedSpecId}
          unreadSpecIds={unreadSpecIds}
          width={layout.leftWidth}
          onSelect={handleSelectSpec}
          onAdd={() => setSpecDialog({ mode: 'add' })}
          onEdit={(spec) => setSpecDialog({ mode: 'edit', spec })}
          onDelete={handleRequestDeleteSpec}
        />

        <ResizeHandle
          orientation="vertical"
          label="调整 Spec 列表宽度"
          onPointerDown={(event) => beginColumnDrag('left', event)}
        />

        <div
          ref={middleBodyRef}
          style={{ width: layout.midWidth }}
          className="flex min-h-0 shrink-0 flex-col"
        >
          <FilesPanel
            hasSpec={Boolean(selectedSpecId)}
            specTitle={selectedSpec?.title ?? null}
            files={files}
            loading={filesLoading}
            error={filesError}
            selectedPath={selectedFilePath}
            heightPercent={layout.midSplit}
            onSelectFile={(file) => void handleSelectFile(file)}
            onRefresh={() => void handleReloadFiles()}
          />
          <ResizeHandle
            orientation="horizontal"
            label="调整文件列表与解读列表高度"
            onPointerDown={beginSplitDrag}
          />
          <InterpretationsPanel
            hasSpec={Boolean(selectedSpecId)}
            selectedSpecId={selectedSpecId}
            records={records}
            loading={recordsLoading}
            generation={selectedGeneration}
            liveSelected={liveSelected}
            selectedRecordId={selectedRecordId}
            canGenerate={canGenerate}
            generateDisabledReason={generateDisabledReason}
            onGenerate={() => void handleGenerate()}
            onStop={() => void handleStopGeneration()}
            onSelectLive={() => void handleSelectLive()}
            onSelectRecord={(record) => void handleSelectRecord(record)}
            onDeleteRecord={handleRequestDeleteRecord}
          />
        </div>

        <ResizeHandle
          orientation="vertical"
          label="调整中栏宽度"
          onPointerDown={(event) => beginColumnDrag('middle', event)}
        />

        <main
          className="flex min-h-0 min-w-0 flex-1 bg-[#f8fafc]"
          aria-label="阅读区"
        >
          <ReaderPane
            pane="left"
            view={reader.left}
            liveContent={leftLive?.content ?? ''}
            liveMeta={
              leftLive
                ? {
                    modelName: leftLive.modelName,
                    startedAt: leftLive.startedAt,
                    stopping: leftLive.stopping
                  }
                : null
            }
            exporting={exportingLeft}
            canSplit={canSplitReader(reader)}
            canClose={reader.split}
            selected={reader.split && reader.activePane === 'left'}
            onSelect={() => handleSelectPane('left')}
            onSplit={handleSplit}
            onClose={() => handleClosePane('left')}
            onExportPdf={() => void handleExportPdf('left')}
          />
          {reader.split ? (
            <>
              <div className="w-px shrink-0 bg-slate-200" aria-hidden="true" />
              <ReaderPane
                pane="right"
                view={reader.right}
                liveContent={rightLive?.content ?? ''}
                liveMeta={
                  rightLive
                    ? {
                        modelName: rightLive.modelName,
                        startedAt: rightLive.startedAt,
                        stopping: rightLive.stopping
                      }
                    : null
                }
                exporting={exportingRight}
                canSplit={false}
                canClose
                selected={reader.split && reader.activePane === 'right'}
                onSelect={() => handleSelectPane('right')}
                onSplit={handleSplit}
                onClose={() => handleClosePane('right')}
                onExportPdf={() => void handleExportPdf('right')}
              />
            </>
          ) : null}
        </main>
      </div>

      {specDialog ? (
        <SpecFormDialog
          mode={specDialog.mode}
          spec={specDialog.mode === 'edit' ? specDialog.spec : undefined}
          onClose={() => setSpecDialog(null)}
          onSaved={(saved, mode) => void handleSpecSaved(saved, mode)}
        />
      ) : null}

      {modelDialogOpen ? (
        <ModelConfigDialog
          onClose={() => setModelDialogOpen(false)}
          onChanged={handleModelsChanged}
          onNotify={showToast}
        />
      ) : null}

      {promptDialogOpen ? (
        <PromptConfigDialog
          onClose={() => setPromptDialogOpen(false)}
          onNotify={showToast}
        />
      ) : null}

      {specDeleteTarget ? (
        <ConfirmDialog
          title="删除 Spec"
          confirmLabel="删除"
          busy={deleteBusy}
          onCancel={() => {
            if (!deleteBusy) setSpecDeleteTarget(null)
          }}
          onConfirm={() => void handleConfirmDeleteSpec()}
          description={
            <div className="space-y-2">
              <p>
                确定要删除 Spec「
                <span className="font-medium text-slate-800">{specDeleteTarget.title}</span>」吗？
              </p>
              <p className="text-xs leading-5 text-slate-500">
                仅移除应用内的 Spec 记录，
                <span className="font-medium text-slate-600">
                  不会删除或修改磁盘上的原始 Spec 目录
                </span>
                。
              </p>
            </div>
          }
        >
          <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5">
            <input
              type="checkbox"
              data-testid="delete-related-records"
              className="mt-0.5 h-4 w-4 accent-indigo-600"
              checked={deleteRelated}
              onChange={(event) => setDeleteRelated(event.target.checked)}
              disabled={deleteBusy}
            />
            <span>
              <span className="block text-[13px] font-medium text-slate-700">
                同时删除关联的解读记录
              </span>
              <span className="mt-0.5 block text-[11.5px] leading-5 text-slate-500">
                勾选后同步清理本机保存的关联解读文件与列表索引；不勾选则保留在本地数据目录，但界面不再显示。
              </span>
            </span>
          </label>
        </ConfirmDialog>
      ) : null}

      {recordDeleteTarget ? (
        <ConfirmDialog
          title="删除解读记录"
          confirmLabel="删除"
          busy={deleteBusy}
          onCancel={() => {
            if (!deleteBusy) setRecordDeleteTarget(null)
          }}
          onConfirm={() => void handleConfirmDeleteRecord()}
          description={
            <>
              <p>
                确定要删除{' '}
                <span className="font-mono text-slate-800">
                  {formatDateTime(recordDeleteTarget.createdAt)}
                </span>{' '}
                由「<span className="font-medium text-slate-800">{recordDeleteTarget.modelName}</span>
                」生成的这条智能解读吗？
              </p>
              <p className="mt-2 text-xs leading-5 text-slate-500">
                删除后将同步移除本机存储的解读 Markdown 文件与列表索引，无法恢复；不会影响原始 Spec 目录。
              </p>
            </>
          }
        />
      ) : null}

      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  )
}
