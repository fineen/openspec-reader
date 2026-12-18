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
import { ReaderPane, type ReaderView } from './components/ReaderPane'
import { ResizeHandle } from './components/ResizeHandle'
import { SpecFormDialog } from './components/SpecFormDialog'
import { SpecSidebar } from './components/SpecSidebar'
import { ToastStack, type ToastItem, type ToastKind } from './components/Toast'
import { TopBar } from './components/TopBar'
import { clamp, formatDateTime } from './lib/format'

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

function readGeneration(ref: { current: ActiveGeneration | null }): ActiveGeneration | null {
  return ref.current
}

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

  const [reader, setReader] = useState<ReaderView>({ kind: 'empty' })
  const readerRef = useRef<ReaderView>(reader)
  readerRef.current = reader
  const [exporting, setExporting] = useState(false)
  const exportingRef = useRef(false)
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null)
  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(null)
  const selectedRecordIdRef = useRef<string | null>(null)
  selectedRecordIdRef.current = selectedRecordId

  const [generation, setGeneration] = useState<ActiveGeneration | null>(null)
  const generationRef = useRef<ActiveGeneration | null>(null)
  const activeRequestIdRef = useRef<string | null>(null)

  const [specDialog, setSpecDialog] = useState<
    { mode: 'add' } | { mode: 'edit'; spec: Spec } | null
  >(null)
  const [modelDialogOpen, setModelDialogOpen] = useState(false)
  const [specDeleteTarget, setSpecDeleteTarget] = useState<Spec | null>(null)
  const [deleteRelated, setDeleteRelated] = useState(true)
  const [recordDeleteTarget, setRecordDeleteTarget] = useState<InterpretationRecord | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)

  const [toasts, setToasts] = useState<ToastItem[]>([])
  const toastSeqRef = useRef(0)
  const toastTimersRef = useRef<Map<number, ReturnType<typeof setTimeout>>>(new Map())

  const loadSeqRef = useRef(0)
  const fileSeqRef = useRef(0)
  const recordSeqRef = useRef(0)
  const middleBodyRef = useRef<HTMLDivElement | null>(null)

  const pendingChunkRef = useRef('')
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const earlyEventsRef = useRef<Map<string, EarlyEvents>>(new Map())
  const cancelRequestedRef = useRef(false)
  const streamHandlersRef = useRef<{
    onChunk: (event: InterpretationChunkEvent) => void
    onDone: (event: InterpretationDoneEvent) => void
    onError: (event: InterpretationErrorEvent) => void
  }>({
    onChunk: () => undefined,
    onDone: () => undefined,
    onError: () => undefined
  })

  const applyReader = useCallback((next: ReaderView): void => {
    readerRef.current = next
    setReader(next)
  }, [])

  const applyGeneration = useCallback((next: ActiveGeneration | null): void => {
    generationRef.current = next
    setGeneration(next)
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

  const handleExportPdf = useCallback(async (): Promise<void> => {
    if (exportingRef.current) return
    const view = readerRef.current
    if (view.kind !== 'file' && view.kind !== 'interpretation') return
    if (view.loading) return

    let target: PdfExportTarget
    if (view.kind === 'file') {
      const specId = selectedSpecIdRef.current
      if (!specId) return
      target = { kind: 'specFile', specId, relativePath: view.relativePath }
    } else {
      target = { kind: 'interpretation', interpretationId: view.record.id }
    }

    exportingRef.current = true
    setExporting(true)
    try {
      const result = await window.api.pdf.export(target)
      if (!result.ok) {
        showToast('error', result.error.message)
        return
      }
      if (result.data.canceled) return
      showToast('success', `PDF 已导出到 ${result.data.filePath}`)
    } catch (error) {
      showToast('error', error instanceof Error ? error.message : '导出 PDF 失败，请稍后重试')
    } finally {
      exportingRef.current = false
      setExporting(false)
    }
  }, [showToast])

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
    const delta = pendingChunkRef.current
    if (!delta) return
    pendingChunkRef.current = ''
    const current = generationRef.current
    if (!current) return
    const next = { ...current, content: current.content + delta }
    generationRef.current = next
    setGeneration(next)
  }

  const scheduleFlush = (): void => {
    if (flushTimerRef.current) return
    flushTimerRef.current = setTimeout(() => {
      flushTimerRef.current = null
      flushChunks()
    }, 50)
  }

  function handleStreamChunk(event: InterpretationChunkEvent): void {
    if (activeRequestIdRef.current !== null) {
      if (event.requestId !== activeRequestIdRef.current) return
      pendingChunkRef.current += event.delta
      scheduleFlush()
      return
    }
    const early = earlyEventsRef.current.get(event.requestId) ?? { content: '' }
    early.content += event.delta
    earlyEventsRef.current.set(event.requestId, early)
  }

  function handleStreamDone(event: InterpretationDoneEvent): void {
    const current = generationRef.current
    if (!current || event.requestId !== activeRequestIdRef.current) {
      if (activeRequestIdRef.current === null) {
        const early = earlyEventsRef.current.get(event.requestId) ?? { content: '' }
        early.done = event
        earlyEventsRef.current.set(event.requestId, early)
      }
      return
    }

    clearFlushTimer()
    pendingChunkRef.current = ''
    activeRequestIdRef.current = null
    cancelRequestedRef.current = false
    applyGeneration(null)

    const selected = selectedSpecIdRef.current
    if (event.record.specId === selected) {
      setRecords((prev) => [event.record, ...prev.filter((item) => item.id !== event.record.id)])
    }
    if (readerRef.current.kind === 'live' && current.specId === selected) {
      setSelectedFilePath(null)
      setSelectedRecordId(event.record.id)
      applyReader({
        kind: 'interpretation',
        record: event.record,
        content: event.content,
        loading: false
      })
    }
    showToast('success', '智能解读已生成，解读记录已保存到本地')
  }

  function handleStreamError(event: InterpretationErrorEvent): void {
    const current = generationRef.current
    if (!current || event.requestId !== activeRequestIdRef.current) {
      if (activeRequestIdRef.current === null) {
        const early = earlyEventsRef.current.get(event.requestId) ?? { content: '' }
        early.error = event
        earlyEventsRef.current.set(event.requestId, early)
      }
      return
    }

    clearFlushTimer()
    pendingChunkRef.current = ''
    activeRequestIdRef.current = null
    cancelRequestedRef.current = false
    applyGeneration(null)
    if (readerRef.current.kind === 'live') {
      applyReader({ kind: 'empty' })
    }
    if (event.cancelled) {
      showToast('info', '已停止生成，本次内容未保存')
    } else {
      showToast('error', event.message)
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

  const loadSpecContent = useCallback(
    async (specId: string | null): Promise<void> => {
      const seq = ++loadSeqRef.current
      fileSeqRef.current += 1
      recordSeqRef.current += 1
      setSelectedFilePath(null)
      setSelectedRecordId(null)
      applyReader({ kind: 'empty' })

      if (!specId) {
        setFiles([])
        setFilesError(null)
        setFilesLoading(false)
        setRecords([])
        setRecordsLoading(false)
        return
      }

      setFilesLoading(true)
      setFilesError(null)
      setRecordsLoading(true)
      const [filesResult, recordsResult] = await Promise.all([
        window.api.specs.scanFiles(specId),
        window.api.interpretations.list(specId)
      ])
      if (seq !== loadSeqRef.current) return

      if (filesResult.ok) {
        setFiles(filesResult.data)
      } else {
        setFiles([])
        setFilesError(filesResult.error.message)
      }
      setFilesLoading(false)

      if (recordsResult.ok) {
        setRecords(recordsResult.data)
      } else {
        setRecords([])
        showToast('error', recordsResult.error.message)
      }
      setRecordsLoading(false)
    },
    [applyReader, showToast]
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

  async function handleSelectFile(file: SpecFile): Promise<void> {
    const specId = selectedSpecIdRef.current
    if (!specId) return
    const seq = ++fileSeqRef.current
    recordSeqRef.current += 1
    setSelectedFilePath(file.relativePath)
    setSelectedRecordId(null)
    applyReader({ kind: 'file', relativePath: file.relativePath, content: '', loading: true })
    const result = await window.api.specs.readFile(specId, file.relativePath)
    if (seq !== fileSeqRef.current || selectedSpecIdRef.current !== specId) return
    if (!result.ok) {
      showToast('error', result.error.message)
      setSelectedFilePath(null)
      applyReader({ kind: 'empty' })
      return
    }
    applyReader({
      kind: 'file',
      relativePath: result.data.relativePath,
      content: result.data.content,
      loading: false
    })
  }

  async function handleSpecSaved(saved: Spec, mode: 'add' | 'edit'): Promise<void> {
    setSpecDialog(null)
    await refreshSpecs()
    setSelectedSpecId(saved.id)
    selectedSpecIdRef.current = saved.id
    await loadSpecContent(saved.id)
    showToast('success', mode === 'add' ? '已添加 Spec' : '已保存 Spec 修改')
  }

  function handleRequestDeleteSpec(spec: Spec): void {
    if (generationRef.current && generationRef.current.specId === spec.id) {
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
    const remaining = await refreshSpecs()
    if (selectedSpecIdRef.current === target.id) {
      if (remaining && remaining.length > 0) {
        const next = remaining[0]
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

  async function handleSelectLive(): Promise<void> {
    if (!generationRef.current) return
    fileSeqRef.current += 1
    recordSeqRef.current += 1
    setSelectedFilePath(null)
    setSelectedRecordId(null)
    applyReader({ kind: 'live' })
  }

  async function handleSelectRecord(record: InterpretationRecord): Promise<void> {
    fileSeqRef.current += 1
    const seq = ++recordSeqRef.current
    setSelectedFilePath(null)
    setSelectedRecordId(record.id)
    applyReader({ kind: 'interpretation', record, content: '', loading: true })
    const result = await window.api.interpretations.get(record.id)
    if (seq !== recordSeqRef.current) return
    if (!result.ok) {
      showToast('error', result.error.message)
      setSelectedRecordId(null)
      applyReader({ kind: 'empty' })
      const specId = selectedSpecIdRef.current
      if (specId) {
        const listResult = await window.api.interpretations.list(specId)
        if (listResult.ok && seq === recordSeqRef.current) setRecords(listResult.data)
      }
      return
    }
    applyReader({
      kind: 'interpretation',
      record: result.data,
      content: result.data.content,
      loading: false
    })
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
    const viewing = readerRef.current
    if (
      (viewing.kind === 'interpretation' && viewing.record.id === target.id) ||
      selectedRecordIdRef.current === target.id
    ) {
      recordSeqRef.current += 1
      setSelectedRecordId(null)
      applyReader({ kind: 'empty' })
    }
    showToast('success', '已删除解读记录及本地解读文件')
  }

  async function handleGenerate(): Promise<void> {
    if (generationRef.current) return
    const specId = selectedSpecIdRef.current
    if (!specId) {
      showToast('info', '请先在左侧选择或添加一个 Spec')
      return
    }
    const { models, selectedModelId } = modelStateRef.current
    const model = models.find((item) => item.id === selectedModelId) ?? null
    if (!model) {
      showToast('info', '请先点击右上角「模型配置」添加并选择一个大模型')
      return
    }

    cancelRequestedRef.current = false
    pendingChunkRef.current = ''
    clearFlushTimer()
    fileSeqRef.current += 1
    recordSeqRef.current += 1
    setSelectedFilePath(null)
    setSelectedRecordId(null)
    applyReader({ kind: 'live' })

    const pending: ActiveGeneration = {
      requestId: null,
      specId,
      modelName: model.name,
      model: model.model,
      provider: model.provider,
      startedAt: new Date().toISOString(),
      content: '',
      stopping: false,
      awaitingStart: true
    }
    activeRequestIdRef.current = null
    applyGeneration(pending)

    const result = await window.api.interpretations.start({
      specId,
      modelConfigId: model.id
    })

    if (!result.ok) {
      cancelRequestedRef.current = false
      const current = readGeneration(generationRef)
      if (current && current.awaitingStart) {
        applyGeneration(null)
        if (readerRef.current.kind === 'live') applyReader({ kind: 'empty' })
        showToast('error', result.error.message)
      }
      return
    }

    const started = result.data
    const current = readGeneration(generationRef)
    if (!current || !current.awaitingStart) {
      void window.api.interpretations.cancel(started.requestId)
      return
    }

    activeRequestIdRef.current = started.requestId
    const updated: ActiveGeneration = {
      ...current,
      requestId: started.requestId,
      awaitingStart: false,
      modelName: started.modelName,
      model: started.model,
      provider: started.provider,
      startedAt: started.startedAt
    }
    generationRef.current = updated
    setGeneration(updated)

    const early = earlyEventsRef.current.get(started.requestId)
    earlyEventsRef.current.delete(started.requestId)
    if (early) {
      if (early.content) {
        const withContent: ActiveGeneration = {
          ...updated,
          content: `${updated.content}${early.content}`
        }
        generationRef.current = withContent
        setGeneration(withContent)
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

    if (cancelRequestedRef.current) {
      cancelRequestedRef.current = false
      const target = generationRef.current
      if (target) {
        const stopping: ActiveGeneration = { ...target, stopping: true }
        generationRef.current = stopping
        setGeneration(stopping)
      }
      void window.api.interpretations.cancel(started.requestId)
    }
  }

  async function handleStopGeneration(): Promise<void> {
    const current = generationRef.current
    if (!current) return
    cancelRequestedRef.current = true
    if (!current.stopping) {
      const stopping: ActiveGeneration = { ...current, stopping: true }
      generationRef.current = stopping
      setGeneration(stopping)
    }
    if (!current.requestId) return
    const result = await window.api.interpretations.cancel(current.requestId)
    if (!result.ok) {
      showToast('error', result.error.message)
    }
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

  const selectedSpec = specs.find((spec) => spec.id === selectedSpecId) ?? null
  const selectedModel = modelState.models.find((item) => item.id === modelState.selectedModelId) ?? null
  const generateDisabledReason = !selectedSpecId
    ? '请先在左侧选择或添加一个 Spec'
    : !selectedModel
      ? '请先点击右上角「模型配置」添加并选择一个大模型'
      : null
  const canGenerate = Boolean(selectedSpecId && selectedModel && generation === null)
  const liveSelected = reader.kind === 'live'

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <TopBar
        models={modelState.models}
        selectedModelId={modelState.selectedModelId}
        modelSwitching={modelSwitching}
        onSelectModel={(id) => void handleSelectModel(id)}
        onOpenModelConfig={() => setModelDialogOpen(true)}
      />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <SpecSidebar
          specs={specs}
          selectedSpecId={selectedSpecId}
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
            generation={generation}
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

        <ReaderPane
          view={reader}
          liveContent={generation?.content ?? ''}
          liveMeta={
            generation
              ? {
                  modelName: generation.modelName,
                  startedAt: generation.startedAt,
                  stopping: generation.stopping
                }
              : null
          }
          exporting={exporting}
          onExportPdf={() => void handleExportPdf()}
        />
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
