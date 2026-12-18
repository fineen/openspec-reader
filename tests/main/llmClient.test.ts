import { createServer, type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { AppErrorException } from '@main/services/errors'
import {
  normalizeChatEndpoint,
  streamChat,
  testConnection,
  type LlmConfig
} from '@main/services/llmClient'

interface RecordedRequest {
  method?: string
  url?: string
  headers: IncomingHttpHeaders
  body: {
    model?: string
    stream?: boolean
    max_tokens?: number
    messages?: Array<{ role: string; content: string }>
  }
}

interface TestServer {
  baseUrl: string
  requests: RecordedRequest[]
  close: () => Promise<void>
}

const servers: TestServer[] = []

async function startServer(
  handler: (req: IncomingMessage, res: ServerResponse, body: string) => void | Promise<void>
): Promise<TestServer> {
  const requests: RecordedRequest[] = []
  const sockets = new Set<Socket>()
  const server = createServer((req, res) => {
    let raw = ''
    req.setEncoding('utf8')
    req.on('data', (chunk: string) => {
      raw += chunk
    })
    req.on('end', () => {
      let parsed: RecordedRequest['body'] = {}
      try {
        parsed = JSON.parse(raw) as RecordedRequest['body']
      } catch {
        parsed = {}
      }
      requests.push({ method: req.method, url: req.url, headers: req.headers, body: parsed })
      Promise.resolve(handler(req, res, raw)).catch((error: unknown) => {
        res.statusCode = 500
        res.end(String(error))
      })
    })
  })
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const { port } = server.address() as AddressInfo
  const handle: TestServer = {
    baseUrl: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy()
        server.close(() => resolve())
      })
  }
  servers.push(handle)
  return handle
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()))
})

async function expectAppError(promise: Promise<unknown>, code: string): Promise<AppErrorException> {
  let caught: unknown
  try {
    await promise
  } catch (error) {
    caught = error
  }
  expect(caught).toBeInstanceOf(AppErrorException)
  expect((caught as AppErrorException).code).toBe(code)
  return caught as AppErrorException
}

const baseConfig = (baseUrl: string, overrides: Partial<LlmConfig> = {}): LlmConfig => ({
  baseUrl,
  apiKey: 'sk-test-key',
  model: 'deepseek-flash',
  provider: 'deepseek',
  ...overrides
})

function sseHeaders(res: ServerResponse): void {
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache' })
}

describe('normalizeChatEndpoint', () => {
  it('规范化各种 Base URL 形态', () => {
    expect(normalizeChatEndpoint('https://api.deepseek.com')).toBe(
      'https://api.deepseek.com/chat/completions'
    )
    expect(normalizeChatEndpoint('https://api.deepseek.com///')).toBe(
      'https://api.deepseek.com/chat/completions'
    )
    expect(normalizeChatEndpoint('https://open.bigmodel.cn/api/paas/v4/')).toBe(
      'https://open.bigmodel.cn/api/paas/v4/chat/completions'
    )
    expect(normalizeChatEndpoint('https://x.test/v1/chat/completions')).toBe(
      'https://x.test/v1/chat/completions'
    )
    expect(normalizeChatEndpoint('https://x.test/v1/chat/completions/')).toBe(
      'https://x.test/v1/chat/completions'
    )
  })

  it('空地址抛出 VALIDATION 错误', () => {
    expect(() => normalizeChatEndpoint('  ')).toThrowError(AppErrorException)
  })
})

describe('streamChat', () => {
  it('解析流式响应、推送增量并忽略 reasoning_content', async () => {
    const server = await startServer((_req, res) => {
      sseHeaders(res)
      res.write(': keep-alive\n\n')
      res.write('data: {"choices":[{"delta":{"content":"你好"}}]}\n\n')
      res.write('data: {"choices":[{"delta":{"reasoning_content":"内部思考"}}]}\n\n')
      res.write('data: {"choices":[{"delta":{"content":"，世界"}}]}\n\n')
      res.write('data: [DONE]\n\n')
      res.end()
    })

    const deltas: string[] = []
    const result = await streamChat({
      config: baseConfig(`${server.baseUrl}/v1`),
      messages: [{ role: 'user', content: 'hi' }],
      onDelta: (delta) => deltas.push(delta)
    })

    expect(result.content).toBe('你好，世界')
    expect(deltas).toEqual(['你好', '，世界'])
    expect(server.requests).toHaveLength(1)
    const request = server.requests[0]
    expect(request.url).toBe('/v1/chat/completions')
    expect(request.headers.authorization).toBe('Bearer sk-test-key')
    expect(request.headers['content-type']).toContain('application/json')
    expect(request.headers['user-agent']).toContain('OpenSpecReader')
    expect(request.headers['x-opencode-session']).toBeUndefined()
    expect(request.body).toMatchObject({
      model: 'deepseek-flash',
      stream: true,
      messages: [{ role: 'user', content: 'hi' }]
    })
  })

  it('多字节字符被拆到多个网络分片时仍能正确解码', async () => {
    const server = await startServer((_req, res) => {
      sseHeaders(res)
      const payload = Buffer.from(
        'data: {"choices":[{"delta":{"content":"中文跨块🎉测试"}}]}\n\ndata: [DONE]\n\n',
        'utf8'
      )
      for (let offset = 0; offset < payload.length; offset += 2) {
        res.write(payload.subarray(offset, offset + 2))
      }
      res.end()
    })

    const deltas: string[] = []
    const result = await streamChat({
      config: baseConfig(server.baseUrl),
      messages: [{ role: 'user', content: 'hi' }],
      onDelta: (delta) => deltas.push(delta)
    })
    expect(result.content).toBe('中文跨块🎉测试')
    expect(deltas.join('')).toBe('中文跨块🎉测试')
  })

  it('OpenCode Go 附加 x-opencode-session 会话头', async () => {
    const server = await startServer((_req, res) => {
      sseHeaders(res)
      res.write('data: {"choices":[{"delta":{"content":"ok"}}]}\n\n')
      res.write('data: [DONE]\n\n')
      res.end()
    })

    await streamChat({
      config: baseConfig(server.baseUrl, { provider: 'opencode-go' }),
      messages: [{ role: 'user', content: 'hi' }],
      onDelta: () => undefined,
      sessionId: 'ses_fixed'
    })
    expect(server.requests[0].headers['x-opencode-session']).toBe('ses_fixed')

    await streamChat({
      config: baseConfig(server.baseUrl, { provider: 'opencode-go' }),
      messages: [{ role: 'user', content: 'hi' }],
      onDelta: () => undefined
    })
    expect(String(server.requests[1].headers['x-opencode-session'])).toMatch(/^ses_/)
  })

  it('服务端忽略 stream 返回普通 JSON 时自动降级', async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ choices: [{ message: { content: '一次性回复' } }] }))
    })

    const deltas: string[] = []
    const result = await streamChat({
      config: baseConfig(server.baseUrl),
      messages: [{ role: 'user', content: 'hi' }],
      onDelta: (delta) => deltas.push(delta)
    })
    expect(result.content).toBe('一次性回复')
    expect(deltas).toEqual(['一次性回复'])
  })

  it('SSE 中出现错误对象时抛出 HTTP_ERROR', async () => {
    const server = await startServer((_req, res) => {
      sseHeaders(res)
      res.write('data: {"error":{"message":"quota exceeded"}}\n\n')
      res.end()
    })
    const error = await expectAppError(
      streamChat({
        config: baseConfig(server.baseUrl),
        messages: [{ role: 'user', content: 'hi' }],
        onDelta: () => undefined
      }),
      'HTTP_ERROR'
    )
    expect(error.message).toContain('quota exceeded')
  })

  it.each([
    [401, 'UNAUTHORIZED', 'API Key 无效'],
    [403, 'UNAUTHORIZED', 'API Key 无效'],
    [404, 'HTTP_NOT_FOUND', '接口地址或模型名称不正确'],
    [429, 'RATE_LIMITED', '请求过于频繁'],
    [500, 'HTTP_ERROR', '模型服务暂时不可用'],
    [400, 'HTTP_ERROR', '模型请求失败']
  ])('HTTP %i 映射为 %s', async (status, code, text) => {
    const server = await startServer((_req, res) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'detail-from-server' } }))
    })
    const error = await expectAppError(
      streamChat({
        config: baseConfig(server.baseUrl),
        messages: [{ role: 'user', content: 'hi' }],
        onDelta: () => undefined
      }),
      code
    )
    expect(error.message).toContain(`HTTP ${status}`)
    expect(error.message).toContain(text)
    expect(error.message).toContain('detail-from-server')
  })

  it('网络失败映射为 NETWORK', async () => {
    const fetchImpl = (async () => {
      throw new TypeError('fetch failed')
    }) as unknown as typeof fetch
    const error = await expectAppError(
      streamChat({
        config: baseConfig('http://127.0.0.1:9'),
        messages: [{ role: 'user', content: 'hi' }],
        onDelta: () => undefined,
        fetchImpl
      }),
      'NETWORK'
    )
    expect(error.message).toContain('网络请求失败')
    expect(error.message).toContain('fetch failed')
  })

  it('首包超时映射为 TIMEOUT', async () => {
    const server = await startServer(() => {
      // 故意不响应
    })
    const error = await expectAppError(
      streamChat({
        config: baseConfig(server.baseUrl),
        messages: [{ role: 'user', content: 'hi' }],
        onDelta: () => undefined,
        firstTokenTimeoutMs: 60
      }),
      'TIMEOUT'
    )
    expect(error.message).toContain('请求超时')
  })

  it('流空闲超时映射为 TIMEOUT', async () => {
    const server = await startServer((_req, res) => {
      sseHeaders(res)
      res.write('data: {"choices":[{"delta":{"content":"先到"}}]}\n\n')
    })
    const deltas: string[] = []
    const error = await expectAppError(
      streamChat({
        config: baseConfig(server.baseUrl),
        messages: [{ role: 'user', content: 'hi' }],
        onDelta: (delta) => deltas.push(delta),
        firstTokenTimeoutMs: 500,
        idleTimeoutMs: 60
      }),
      'TIMEOUT'
    )
    expect(deltas).toEqual(['先到'])
    expect(error.message).toContain('长时间未返回新内容')
  })

  it('外部取消映射为 CANCELLED 并保留已收到的增量', async () => {
    const server = await startServer((_req, res) => {
      sseHeaders(res)
      res.write('data: {"choices":[{"delta":{"content":"开始"}}]}\n\n')
    })
    const controller = new AbortController()
    const deltas: string[] = []
    const error = await expectAppError(
      streamChat({
        config: baseConfig(server.baseUrl),
        messages: [{ role: 'user', content: 'hi' }],
        signal: controller.signal,
        onDelta: (delta) => {
          deltas.push(delta)
          controller.abort()
        }
      }),
      'CANCELLED'
    )
    expect(deltas).toEqual(['开始'])
    expect(error.message).toBe('已停止生成')
  })
})

describe('testConnection', () => {
  it('成功时返回耗时与回复，使用非流式最小请求', async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }))
    })

    const result = await testConnection(
      baseConfig(server.baseUrl, { provider: 'opencode-go' })
    )
    expect(result.reply).toBe('OK')
    expect(result.latencyMs).toBeGreaterThanOrEqual(0)

    const request = server.requests[0]
    expect(request.url).toBe('/chat/completions')
    expect(request.body).toMatchObject({ model: 'deepseek-flash', stream: false, max_tokens: 16 })
    expect(String(request.headers['x-opencode-session'])).toMatch(/^ses_/)
  })

  it('401 映射为 UNAUTHORIZED 并带出服务端信息', async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(401, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'invalid api key' } }))
    })
    const error = await expectAppError(testConnection(baseConfig(server.baseUrl)), 'UNAUTHORIZED')
    expect(error.message).toContain('invalid api key')
  })

  it('返回非 JSON 时给出格式错误', async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html' })
      res.end('<html>not an api</html>')
    })
    const error = await expectAppError(testConnection(baseConfig(server.baseUrl)), 'HTTP_ERROR')
    expect(error.message).toContain('OpenAI 兼容接口')
  })

  it('返回 JSON 但缺少 choices 时给出格式错误', async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ ok: true }))
    })
    const error = await expectAppError(testConnection(baseConfig(server.baseUrl)), 'HTTP_ERROR')
    expect(error.message).toContain('Chat Completions')
  })

  it('超时映射为 TIMEOUT', async () => {
    const server = await startServer(() => {
      // 故意不响应
    })
    const error = await expectAppError(
      testConnection(baseConfig(server.baseUrl), { timeoutMs: 60 }),
      'TIMEOUT'
    )
    expect(error.message).toContain('连接测试超时')
  })

  it('网络失败映射为 NETWORK', async () => {
    const fetchImpl = (async () => {
      throw new TypeError('fetch failed')
    }) as unknown as typeof fetch
    const error = await expectAppError(
      testConnection(baseConfig('http://127.0.0.1:9'), { fetchImpl }),
      'NETWORK'
    )
    expect(error.message).toContain('网络请求失败')
  })
})
