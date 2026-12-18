export class SseParser {
  private buffer = ''
  private dataLines: string[] = []

  feed(chunk: string): string[] {
    this.buffer += chunk
    const events: string[] = []
    let newlineIndex = this.buffer.indexOf('\n')
    while (newlineIndex >= 0) {
      let line = this.buffer.slice(0, newlineIndex)
      this.buffer = this.buffer.slice(newlineIndex + 1)
      if (line.endsWith('\r')) line = line.slice(0, -1)
      this.processLine(line, events)
      newlineIndex = this.buffer.indexOf('\n')
    }
    return events
  }

  end(): string[] {
    const events: string[] = []
    if (this.buffer.length > 0) {
      let line = this.buffer
      this.buffer = ''
      if (line.endsWith('\r')) line = line.slice(0, -1)
      this.processLine(line, events)
    }
    if (this.dataLines.length > 0) {
      events.push(this.dataLines.join('\n'))
      this.dataLines = []
    }
    return events
  }

  private processLine(line: string, events: string[]): void {
    if (line === '') {
      if (this.dataLines.length > 0) {
        events.push(this.dataLines.join('\n'))
        this.dataLines = []
      }
      return
    }
    if (line.startsWith(':')) return
    const colonIndex = line.indexOf(':')
    const field = colonIndex < 0 ? line : line.slice(0, colonIndex)
    let value = colonIndex < 0 ? '' : line.slice(colonIndex + 1)
    if (value.startsWith(' ')) value = value.slice(1)
    if (field === 'data') {
      this.dataLines.push(value)
    }
  }
}

export interface ParsedSseData {
  done: boolean
  content: string
  errorMessage?: string
}

export function contentToString(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part
        if (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string') {
          return (part as { text: string }).text
        }
        return ''
      })
      .join('')
  }
  return ''
}

export function parseSseData(payload: string): ParsedSseData {
  const trimmed = payload.trim()
  if (!trimmed) return { done: false, content: '' }
  if (trimmed === '[DONE]') return { done: true, content: '' }

  let json: unknown
  try {
    json = JSON.parse(trimmed)
  } catch {
    return { done: false, content: '' }
  }

  const record = json as {
    error?: { message?: string } | string
    choices?: Array<{
      delta?: { content?: unknown }
      message?: { content?: unknown }
    }>
  }

  if (record.error) {
    const message =
      typeof record.error === 'string'
        ? record.error
        : typeof record.error.message === 'string' && record.error.message
          ? record.error.message
          : '未知错误'
    return { done: false, content: '', errorMessage: message }
  }

  const choice = Array.isArray(record.choices) ? record.choices[0] : undefined
  const content =
    contentToString(choice?.delta?.content) || contentToString(choice?.message?.content)

  return { done: false, content }
}
