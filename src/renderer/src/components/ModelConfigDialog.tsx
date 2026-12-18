import { useEffect, useState, type KeyboardEvent } from 'react'
import { getProviderPreset, PROVIDER_PRESETS } from '@shared/providers'
import type {
  ModelConfigInput,
  ModelListResult,
  ProviderType,
  PublicModelConfig
} from '@shared/types'
import { ConfirmDialog } from './ConfirmDialog'
import { Modal } from './Modal'
import type { ToastKind } from './Toast'
import {
  AlertCircleIcon,
  CheckCircleIcon,
  EyeIcon,
  EyeOffIcon,
  PlusIcon,
  TrashIcon
} from './icons'

interface FormState {
  name: string
  provider: ProviderType
  baseUrl: string
  model: string
  apiKey: string
}

type EditingMode = { kind: 'new' } | { kind: 'edit'; id: string }

interface ModelConfigDialogProps {
  onClose: () => void
  onChanged: (result: ModelListResult) => void
  onNotify: (kind: ToastKind, message: string) => void
}

function newForm(provider: ProviderType = 'deepseek'): FormState {
  const preset = getProviderPreset(provider)
  return {
    name: '',
    provider,
    baseUrl: preset.baseUrl,
    model: preset.defaultModel,
    apiKey: ''
  }
}

function formFromConfig(config: PublicModelConfig): FormState {
  return {
    name: config.name,
    provider: config.provider,
    baseUrl: config.baseUrl,
    model: config.model,
    apiKey: ''
  }
}

export function ModelConfigDialog({
  onClose,
  onChanged,
  onNotify
}: ModelConfigDialogProps): React.JSX.Element {
  const [listResult, setListResult] = useState<ModelListResult>({
    models: [],
    selectedModelId: null
  })
  const [loading, setLoading] = useState(true)
  const [mode, setMode] = useState<EditingMode>({ kind: 'new' })
  const [form, setForm] = useState<FormState>(() => newForm())
  const [showKey, setShowKey] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<PublicModelConfig | null>(null)
  const [deleting, setDeleting] = useState(false)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const result = await window.api.models.list()
      if (cancelled) return
      setLoading(false)
      if (!result.ok) {
        setFormError(result.error.message)
        return
      }
      setListResult(result.data)
      if (result.data.models.length > 0) {
        const first = result.data.models[0]
        setMode({ kind: 'edit', id: first.id })
        setForm(formFromConfig(first))
      } else {
        setMode({ kind: 'new' })
        setForm(newForm())
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const editingConfig =
    mode.kind === 'edit' ? (listResult.models.find((item) => item.id === mode.id) ?? null) : null

  function beginNew(): void {
    setMode({ kind: 'new' })
    setForm(newForm())
    setFormError(null)
    setTestResult(null)
    setShowKey(false)
  }

  function beginEdit(config: PublicModelConfig): void {
    setMode({ kind: 'edit', id: config.id })
    setForm(formFromConfig(config))
    setFormError(null)
    setTestResult(null)
    setShowKey(false)
  }

  function updateField<K extends keyof FormState>(key: K, value: FormState[K]): void {
    setForm((prev) => ({ ...prev, [key]: value }))
    setTestResult(null)
  }

  function handleProviderChange(provider: ProviderType): void {
    const preset = getProviderPreset(provider)
    setForm((prev) => ({
      ...prev,
      provider,
      baseUrl: preset.baseUrl,
      model: preset.defaultModel
    }))
    setFormError(null)
    setTestResult(null)
  }

  function validate(requireKey: boolean): string | null {
    if (!form.name.trim()) return '请填写配置名称'
    const baseUrl = form.baseUrl.trim()
    if (!baseUrl) return '请填写接口地址（Base URL）'
    try {
      const parsed = new URL(baseUrl)
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return '接口地址需以 http:// 或 https:// 开头'
      }
    } catch {
      return '接口地址格式不正确，请输入完整的 http(s) 地址'
    }
    if (!form.model.trim()) return '请填写模型名称'
    if (requireKey && !form.apiKey.trim()) return '请填写 API Key'
    return null
  }

  function buildPayload(): ModelConfigInput {
    const payload: ModelConfigInput = {
      name: form.name.trim(),
      provider: form.provider,
      baseUrl: form.baseUrl.trim(),
      model: form.model.trim(),
      apiKey: form.apiKey.trim() || undefined
    }
    if (mode.kind === 'edit') payload.id = mode.id
    return payload
  }

  async function handleTest(): Promise<void> {
    const requireKey = mode.kind === 'new' || !editingConfig?.hasApiKey
    const validation = validate(requireKey)
    if (validation) {
      setTestResult({ ok: false, message: validation })
      return
    }
    setTesting(true)
    setTestResult(null)
    setFormError(null)
    const result = await window.api.models.test(buildPayload())
    setTesting(false)
    if (result.ok) {
      const reply = result.data.reply ? ` · 模型回复：${result.data.reply.slice(0, 30)}` : ''
      setTestResult({
        ok: true,
        message: `连接成功（${result.data.latencyMs} ms）${reply}`
      })
    } else {
      setTestResult({ ok: false, message: result.error.message })
    }
  }

  async function handleSave(): Promise<void> {
    const validation = validate(mode.kind === 'new')
    if (validation) {
      setFormError(validation)
      return
    }
    setSaving(true)
    setFormError(null)
    const result = await window.api.models.save(buildPayload())
    setSaving(false)
    if (!result.ok) {
      setFormError(result.error.message)
      return
    }
    onChanged(result.data)
    onNotify('success', mode.kind === 'new' ? '已添加模型配置' : '已保存模型配置')
    onClose()
  }

  async function handleConfirmDelete(): Promise<void> {
    const target = deleteTarget
    if (!target) return
    setDeleting(true)
    const result = await window.api.models.remove(target.id)
    setDeleting(false)
    setDeleteTarget(null)
    if (!result.ok) {
      onNotify('error', result.error.message)
      return
    }
    setListResult(result.data)
    onChanged(result.data)
    onNotify('success', `已删除模型配置「${target.name}」`)
    if (mode.kind === 'edit' && mode.id === target.id) {
      if (result.data.models.length > 0) beginEdit(result.data.models[0])
      else beginNew()
    }
  }

  function handleListItemKeyDown(
    event: KeyboardEvent<HTMLDivElement>,
    config: PublicModelConfig
  ): void {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      beginEdit(config)
    }
  }

  const busy = saving || testing || deleting || loading

  return (
    <>
      <Modal
        title="模型配置"
        subtitle="管理用于生成智能解读的大模型配置。API Key 仅保存在本机，优先使用系统密钥链加密，不会写入 Spec 目录。"
        widthClass="max-w-4xl"
        onClose={onClose}
        dismissable={!saving && !deleting}
        footer={
          <>
            <button
              type="button"
              data-testid="test-connection"
              className="btn-secondary mr-auto h-9 px-4 text-[13px]"
              onClick={() => void handleTest()}
              disabled={busy}
            >
              {testing ? '测试中…' : '测试连接'}
            </button>
            <button
              type="button"
              className="btn-secondary h-9 px-4 text-[13px]"
              onClick={onClose}
              disabled={saving || deleting}
            >
              取消
            </button>
            <button
              type="button"
              data-testid="save-model"
              className="btn-primary h-9 px-4 text-[13px]"
              onClick={() => void handleSave()}
              disabled={busy}
            >
              {saving ? '保存中…' : '保存'}
            </button>
          </>
        }
      >
        {loading ? (
          <div className="flex items-center justify-center gap-3 py-24 text-[13px] text-slate-500">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-200 border-t-indigo-500" />
            正在加载模型配置…
          </div>
        ) : (
          <div className="flex min-h-[400px] gap-4">
            <div className="flex w-[236px] shrink-0 flex-col rounded-xl border border-slate-200 bg-slate-50/70 p-2">
              <button
                type="button"
                data-testid="new-model"
                className="btn-secondary h-8 w-full text-xs"
                onClick={beginNew}
                disabled={saving}
              >
                <PlusIcon className="h-3.5 w-3.5" />
                新增配置
              </button>
              <div className="scroll-area mt-2 min-h-0 flex-1 space-y-1 overflow-y-auto">
                {listResult.models.length === 0 ? (
                  <p className="px-2 py-6 text-center text-xs leading-5 text-slate-400">
                    暂无配置，请在右侧填写并保存第一个模型配置。
                  </p>
                ) : (
                  listResult.models.map((config) => {
                    const active = mode.kind === 'edit' && mode.id === config.id
                    return (
                      <div
                        key={config.id}
                        role="button"
                        tabIndex={0}
                        data-testid="model-item"
                        data-model-id={config.id}
                        onClick={() => beginEdit(config)}
                        onKeyDown={(event) => handleListItemKeyDown(event, config)}
                        className={`group flex cursor-pointer items-start gap-1 rounded-lg border px-2.5 py-2 outline-none transition ${
                          active
                            ? 'border-indigo-200 bg-white shadow-sm'
                            : 'border-transparent hover:bg-white/80 focus-visible:border-slate-200'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`truncate text-[12.5px] font-medium ${
                                active ? 'text-indigo-700' : 'text-slate-700'
                              }`}
                            >
                              {config.name}
                            </span>
                            {config.id === listResult.selectedModelId ? (
                              <span className="shrink-0 rounded bg-emerald-50 px-1 py-px text-[10px] font-medium text-emerald-600">
                                当前
                              </span>
                            ) : null}
                          </div>
                          <p className="mt-0.5 truncate text-[11px] text-slate-400">
                            {getProviderPreset(config.provider).label} · {config.model}
                          </p>
                        </div>
                        <button
                          type="button"
                          data-testid="delete-model"
                          className="icon-btn icon-btn-danger h-6 w-6 shrink-0 opacity-0 transition group-focus-within:opacity-100 group-hover:opacity-100"
                          title="删除配置"
                          aria-label={`删除 ${config.name}`}
                          onClick={(event) => {
                            event.stopPropagation()
                            setDeleteTarget(config)
                          }}
                        >
                          <TrashIcon className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )
                  })
                )}
              </div>
            </div>

            <div className="min-w-0 flex-1">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h4 className="truncate text-[13.5px] font-semibold text-slate-800">
                  {mode.kind === 'new' ? '新增模型配置' : `编辑：${editingConfig?.name ?? ''}`}
                </h4>
                {mode.kind === 'edit' && editingConfig ? (
                  <span className="shrink-0 text-[11px] text-slate-400">
                    {editingConfig.hasApiKey ? '已保存 API Key' : '尚未保存 API Key'}
                  </span>
                ) : null}
              </div>

              <div className="grid grid-cols-2 gap-x-3 gap-y-3.5">
                <div>
                  <label className="field-label" htmlFor="model-config-name">
                    配置名称 <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="model-config-name"
                    data-testid="model-name-input"
                    className="field-input"
                    value={form.name}
                    onChange={(event) => updateField('name', event.target.value)}
                    placeholder="例如：DeepSeek 主力"
                    maxLength={80}
                    disabled={saving}
                  />
                </div>

                <div>
                  <label className="field-label" htmlFor="model-config-provider">
                    Provider 类型
                  </label>
                  <select
                    id="model-config-provider"
                    data-testid="model-provider-select"
                    className="field-input cursor-pointer"
                    value={form.provider}
                    onChange={(event) => handleProviderChange(event.target.value as ProviderType)}
                    disabled={saving}
                  >
                    {PROVIDER_PRESETS.map((preset) => (
                      <option key={preset.type} value={preset.type}>
                        {preset.label}
                      </option>
                    ))}
                  </select>
                  <p className="mt-1 text-[11px] leading-4 text-slate-400">
                    {getProviderPreset(form.provider).hint}
                  </p>
                </div>

                <div className="col-span-2">
                  <label className="field-label" htmlFor="model-config-base-url">
                    接口地址（Base URL） <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="model-config-base-url"
                    data-testid="model-baseurl-input"
                    className="field-input font-mono text-[12.5px]"
                    value={form.baseUrl}
                    onChange={(event) => updateField('baseUrl', event.target.value)}
                    placeholder="https://api.example.com/v1"
                    spellCheck={false}
                    disabled={saving}
                  />
                </div>

                <div>
                  <label className="field-label" htmlFor="model-config-api-key">
                    API Key{' '}
                    {mode.kind === 'new' || !editingConfig?.hasApiKey ? (
                      <span className="text-rose-500">*</span>
                    ) : null}
                  </label>
                  <div className="relative">
                    <input
                      id="model-config-api-key"
                      data-testid="model-apikey-input"
                      type={showKey ? 'text' : 'password'}
                      className="field-input pr-9"
                      value={form.apiKey}
                      onChange={(event) => updateField('apiKey', event.target.value)}
                      placeholder={
                        mode.kind === 'edit' && editingConfig?.hasApiKey
                          ? '留空表示保持已保存的 API Key'
                          : '请输入 API Key'
                      }
                      autoComplete="off"
                      spellCheck={false}
                      disabled={saving}
                    />
                    <button
                      type="button"
                      className="icon-btn absolute top-1/2 right-1.5 h-7 w-7 -translate-y-1/2"
                      aria-label={showKey ? '隐藏 API Key' : '显示 API Key'}
                      title={showKey ? '隐藏 API Key' : '显示 API Key'}
                      onClick={() => setShowKey((value) => !value)}
                    >
                      {showKey ? (
                        <EyeOffIcon className="h-4 w-4" />
                      ) : (
                        <EyeIcon className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                  <p className="mt-1 text-[11px] leading-4 text-slate-400">
                    {mode.kind === 'edit'
                      ? '出于安全考虑不回显已保存密钥；留空沿用原密钥，填写则替换。'
                      : '仅保存在本机，不会写入 Spec 目录或上传到其他位置。'}
                  </p>
                </div>

                <div>
                  <label className="field-label" htmlFor="model-config-model">
                    模型名称 <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="model-config-model"
                    data-testid="model-id-input"
                    className="field-input font-mono text-[12.5px]"
                    value={form.model}
                    onChange={(event) => updateField('model', event.target.value)}
                    placeholder="例如：deepseek-flash"
                    spellCheck={false}
                    disabled={saving}
                  />
                </div>
              </div>

              {formError ? (
                <div
                  role="alert"
                  data-testid="model-form-error"
                  className="mt-3 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50/80 px-3 py-2.5 text-xs leading-5 text-rose-700"
                >
                  <AlertCircleIcon className="mt-0.5 h-4 w-4 shrink-0" />
                  <span className="break-words">{formError}</span>
                </div>
              ) : null}

              {testResult ? (
                <div
                  role="status"
                  data-testid="test-result"
                  className={`mt-3 flex items-start gap-2 rounded-xl border px-3 py-2.5 text-xs leading-5 ${
                    testResult.ok
                      ? 'border-emerald-200 bg-emerald-50/80 text-emerald-700'
                      : 'border-rose-200 bg-rose-50/80 text-rose-700'
                  }`}
                >
                  {testResult.ok ? (
                    <CheckCircleIcon className="mt-0.5 h-4 w-4 shrink-0" />
                  ) : (
                    <AlertCircleIcon className="mt-0.5 h-4 w-4 shrink-0" />
                  )}
                  <span className="break-words">
                    {testResult.ok ? testResult.message : `连接失败：${testResult.message}`}
                  </span>
                </div>
              ) : null}
            </div>
          </div>
        )}
      </Modal>

      {deleteTarget ? (
        <ConfirmDialog
          title="删除模型配置"
          description={
            <>
              确定要删除模型配置「
              <span className="font-medium text-slate-800">{deleteTarget.name}</span>
              」吗？删除后若它是当前选中模型，将自动回退到第一个可用配置。
            </>
          }
          confirmLabel="删除"
          busy={deleting}
          onCancel={() => {
            if (!deleting) setDeleteTarget(null)
          }}
          onConfirm={() => void handleConfirmDelete()}
        />
      ) : null}
    </>
  )
}
