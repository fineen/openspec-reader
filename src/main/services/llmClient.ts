import { randomUUID } from 'node:crypto'
import type { ProviderType } from '@shared/types'
import type { ChatMessage } from '@shared/prompt'
import { AppErrorException } from './errors'
import { contentToString, parseSseData, SseParser } from './sse'

export interface LlmConfig {
  baseUrl: string
  apiKey: string
  model: string
  provider?: ProviderType
}

export interface StreamChatOptions {
  config: LlmConfig
  messages: ChatMessage[]
  signal?: AbortSignal
  onDelta: (delta: string) => void
  firstTokenTimeoutMs?: number
  idleTimeoutMs?: number
  fetchImpl?: typeof fetch
  sessionId?: string
}

export interface StreamChatResult {
  content: string
}

export interface TestConnectionOptions {
  fetchImpl?: typeof fetch
  timeoutMs?: number
}

const DEFAULT_FIRST_TOKEN_TIMEOUT_MS = 60_000
const DEFAULT_IDLE_TIMEOUT_MS = 90_000
const TEST_CONNECTION_TIMEOUT_MS = 20_000
const USER_AGENT = 'OpenSpecReader/0.1'

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function normalizeChatEndpoint(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '')
  if (!trimmed) {
    throw new AppErrorException('VALIDATION', '请填写接口地址（Base URL）')
  }
  if (/\/chat\/completions$/i.test(trimmed)) return trimmed
  return `${trimmed}/chat/completions`
}

function buildHeaders(
  config: LlmConfig,
  sessionId: string,
  stream: boolean
): Record<string, string> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${config.apiKey}`,
    'Content-Type': 'application/json',
    'User-Agent': USER_AGENT
  }
  if (stream) headers.Accept = 'text/event-stream'
  if (config.provider === 'opencode-go') {
    headers['x-opencode-session'] = sessionId
  }
  return headers
}

function makeSessionId(): string {
  return `ses_${randomUUID().replace(/-/g, '')}`
}

function extractErrorMessage(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null
  const record = payload as { error?: { message?: unknown } | string; message?: unknown }
  if (typeof record.error === 'string' && record.error) return record.error
  if (record.error && typeof record.error === 'object') {
    const message = (record.error as { message?: unknown }).message
    if (typeof message === 'string' && message) return message
  }
  if (typeof record.message === 'string' && record.message) return record.message
  return null
}

async function readErrorDetail(response: Response): Promise<string> {
  try {
    const text = await response.text()
    if (!text) return ''
    try {
      const parsed: unknown = JSON.parse(text)
      const message = extractErrorMessage(parsed)
      if (message) return message.replace(/\s+/g, ' ').trim().slice(0, 300)
    } catch {
      // 非 JSON 错误体，直接截断展示
    }
    return text.replace(/\s+/g, ' ').trim().slice(0, 300)
  } catch {
    return ''
  }
}

async function throwHttpError(response: Response): Promise<never> {
  const detail = await readErrorDetail(response)
  const suffix = detail ? `：${detail}` : ''
  const status = response.status
  if (status === 401 || status === 403) {
    throw new AppErrorException(
      'UNAUTHORIZED',
      `API Key 无效或没有访问权限（HTTP ${status}）${suffix}。请检查模型配置中的 API Key。`
    )
  }
  if (status === 404) {
    throw new AppErrorException(
      'HTTP_NOT_FOUND',
      `接口地址或模型名称不正确（HTTP 404）${suffix}。请检查 Base URL 与模型名称。`
    )
  }
  if (status === 429) {
    throw new AppErrorException(
      'RATE_LIMITED',
      `请求过于频繁或账户额度不足（HTTP 429）${suffix}。请稍后再试或检查账户余额。`
    )
  }
  if (status >= 500) {
    throw new AppErrorException(
      'HTTP_ERROR',
      `模型服务暂时不可用（HTTP ${status}）${suffix}。请稍后重试。`
    )
  }
  throw new AppErrorException('HTTP_ERROR', `模型请求失败（HTTP ${status}）${suffix}`)
}

function extractNonStreamContent(payload: unknown): string {
  if (!payload || typeof payload !== 'object') return ''
  const record = payload as {
    choices?: Array<{ message?: { content?: unknown }; text?: unknown }>
  }
  const choice = Array.isArray(record.choices) ? record.choices[0] : undefined
  if (!choice) return ''
  const content = contentToString(choice.message?.content)
  if (content) return content
  return typeof choice.text === 'string' ? choice.text : ''
}

export async function streamChat(options: StreamChatOptions): Promise<StreamChatResult> {
  const {
    config,
    messages,
    signal,
    onDelta,
    firstTokenTimeoutMs = DEFAULT_FIRST_TOKEN_TIMEOUT_MS,
    idleTimeoutMs = DEFAULT_IDLE_TIMEOUT_MS,
    fetchImpl = fetch,
    sessionId = makeSessionId()
  } = options

  const endpoint = normalizeChatEndpoint(config.baseUrl)
  const controller = new AbortController()
  const abortState: { kind: 'none' | 'cancelled' | 'timeout' } = { kind: 'none' }
  let timer: ReturnType<typeof setTimeout> | undefined
  let receivedFirstEvent = false

  const abortWith = (kind: 'cancelled' | 'timeout'): void => {
    if (abortState.kind !== 'none') return
    abortState.kind = kind
    controller.abort()
  }
  const resetTimer = (ms: number): void => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => abortWith('timeout'), ms)
  }
  const onExternalAbort = (): void => abortWith('cancelled')

  if (signal) {
    if (signal.aborted) onExternalAbort()
    else signal.addEventListener('abort', onExternalAbort, { once: true })
  }
  resetTimer(firstTokenTimeoutMs)

  let accumulated = ''

  const handlePayload = (payload: string): boolean => {
    if (!receivedFirstEvent) receivedFirstEvent = true
    resetTimer(idleTimeoutMs)
    const parsed = parseSseData(payload)
    if (parsed.errorMessage) {
      throw new AppErrorException('HTTP_ERROR', `模型服务返回错误：${parsed.errorMessage}`)
    }
    if (parsed.done) return true
    if (parsed.content) {
      accumulated += parsed.content
      onDelta(parsed.content)
    }
    return false
  }

  try {
    if (abortState.kind === 'cancelled') {
      throw new AppErrorException('CANCELLED', '已停止生成')
    }

    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: buildHeaders(config, sessionId, true),
      body: JSON.stringify({
        model: config.model,
        messages,
        stream: true
      }),
      signal: controller.signal
    })

    if (!response.ok) {
      await throwHttpError(response)
    }

    const contentType = (response.headers.get('content-type') ?? '').toLowerCase()
    if (!contentType.includes('text/event-stream')) {
      const text = await response.text()
      let parsed: unknown
      try {
        parsed = JSON.parse(text)
      } catch {
        throw new AppErrorException('HTTP_ERROR', '模型服务返回了无法解析的响应内容')
      }
      const errorMsg = extractErrorMessage(parsed)
      if (errorMsg) {
        throw new AppErrorException('HTTP_ERROR', `模型服务返回错误：${errorMsg}`)
      }
      const content = extractNonStreamContent(parsed)
      if (content) {
        accumulated += content
        onDelta(content)
      }
      return { content: accumulated }
    }

    if (!response.body) {
      throw new AppErrorException('HTTP_ERROR', '模型服务未返回响应内容')
    }

    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    const parser = new SseParser()
    let finished = false

    while (!finished) {
      const { value, done } = await reader.read()
      if (done) break
      const text = decoder.decode(value, { stream: true })
      if (!text) continue
      const events = parser.feed(text)
      for (const payload of events) {
        if (handlePayload(payload)) {
          finished = true
          break
        }
      }
    }

    if (!finished) {
      const tail = decoder.decode()
      const remaining = [...(tail ? parser.feed(tail) : []), ...parser.end()]
      for (const payload of remaining) {
        if (handlePayload(payload)) {
          finished = true
          break
        }
      }
    }

    if (finished) {
      try {
        await reader.cancel()
      } catch {
        // 流已结束，取消失败可忽略
      }
    }

    return { content: accumulated }
  } catch (error) {
    if (abortState.kind === 'cancelled') {
      throw new AppErrorException('CANCELLED', '已停止生成')
    }
    if (abortState.kind === 'timeout') {
      if (receivedFirstEvent) {
        throw new AppErrorException(
          'TIMEOUT',
          '模型响应超时（长时间未返回新内容），请稍后重试或更换模型。'
        )
      }
      throw new AppErrorException(
        'TIMEOUT',
        '请求超时（模型在限定时间内未响应），请检查网络连接或稍后重试。'
      )
    }
    if (error instanceof AppErrorException) throw error
    throw new AppErrorException(
      'NETWORK',
      `网络请求失败：${errorMessage(error)}。请检查网络连接与接口地址是否正确。`
    )
  } finally {
    if (timer) clearTimeout(timer)
    signal?.removeEventListener('abort', onExternalAbort)
  }
}

export async function testConnection(
  config: LlmConfig,
  options: TestConnectionOptions = {}
): Promise<{ latencyMs: number; reply: string }> {
  const { fetchImpl = fetch, timeoutMs = TEST_CONNECTION_TIMEOUT_MS } = options
  const endpoint = normalizeChatEndpoint(config.baseUrl)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const startedAt = Date.now()
  const sessionId = makeSessionId()

  try {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: buildHeaders(config, sessionId, false),
      body: JSON.stringify({
        model: config.model,
        messages: [{ role: 'user', content: '请只回复：OK' }],
        stream: false,
        max_tokens: 16
      }),
      signal: controller.signal
    })

    if (!response.ok) {
      await throwHttpError(response)
    }

    const text = await response.text()
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      throw new AppErrorException(
        'HTTP_ERROR',
        '接口返回内容无法解析为 JSON，请检查 Base URL 是否为 OpenAI 兼容接口。'
      )
    }
    const errorMsg = extractErrorMessage(parsed)
    if (errorMsg) {
      throw new AppErrorException('HTTP_ERROR', `模型服务返回错误：${errorMsg}`)
    }
    const record = parsed as { choices?: unknown }
    if (!Array.isArray(record.choices)) {
      throw new AppErrorException(
        'HTTP_ERROR',
        '接口返回格式不符合 OpenAI Chat Completions 规范，请检查 Base URL 是否为 OpenAI 兼容接口。'
      )
    }
    return {
      latencyMs: Date.now() - startedAt,
      reply: extractNonStreamContent(parsed).trim()
    }
  } catch (error) {
    if (error instanceof AppErrorException) throw error
    if (controller.signal.aborted) {
      throw new AppErrorException(
        'TIMEOUT',
        `连接测试超时（${Math.round(timeoutMs / 1000)} 秒），请检查接口地址与网络连接。`
      )
    }
    throw new AppErrorException(
      'NETWORK',
      `网络请求失败：${errorMessage(error)}。请检查网络连接与接口地址是否正确。`
    )
  } finally {
    clearTimeout(timer)
  }
}
