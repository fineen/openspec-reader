import { describe, expect, it } from 'vitest'
import { parseSseData, SseParser } from '@main/services/sse'

describe('SseParser', () => {
  it('处理跨 chunk 拆行与多行 data 合并', () => {
    const parser = new SseParser()
    const events: string[] = []
    events.push(...parser.feed('data: {"a":'))
    events.push(...parser.feed('1}\n\ndata: first\ndata: second\n'))
    events.push(...parser.feed('\ndata: tail'))
    events.push(...parser.end())
    expect(events).toEqual(['{"a":1}', 'first\nsecond', 'tail'])
  })

  it('处理 CRLF、注释行与其他字段', () => {
    const parser = new SseParser()
    const events = parser.feed(': keep-alive\r\nevent: message\r\ndata: hello\r\n\r\nid: 1\r\n\r\n')
    expect(events).toEqual(['hello'])
  })

  it('空事件与空 data 不产生内容', () => {
    const parser = new SseParser()
    expect(parser.feed('\n\n:\n\n')).toEqual([])
    expect(parser.end()).toEqual([])
  })
})

describe('parseSseData', () => {
  it('解析 [DONE]、字符串内容、分段数组内容', () => {
    expect(parseSseData('[DONE]')).toEqual({ done: true, content: '' })
    expect(parseSseData('{"choices":[{"delta":{"content":"你好"}}]}')).toEqual({
      done: false,
      content: '你好'
    })
    expect(
      parseSseData(
        '{"choices":[{"delta":{"content":[{"type":"text","text":"分段"},{"type":"text","text":"内容"}]}}]}'
      )
    ).toEqual({ done: false, content: '分段内容' })
  })

  it('忽略 reasoning_content 与空 delta', () => {
    expect(
      parseSseData('{"choices":[{"delta":{"reasoning_content":"思考中"}}]}')
    ).toEqual({ done: false, content: '' })
    expect(parseSseData('{"choices":[{"delta":{}}]}')).toEqual({ done: false, content: '' })
  })

  it('支持 message.content 与空负载', () => {
    expect(parseSseData('{"choices":[{"message":{"content":"完整消息"}}]}')).toEqual({
      done: false,
      content: '完整消息'
    })
    expect(parseSseData('   ')).toEqual({ done: false, content: '' })
    expect(parseSseData('not-json')).toEqual({ done: false, content: '' })
  })

  it('提取错误对象信息', () => {
    const parsed = parseSseData('{"error":{"message":"quota exceeded"}}')
    expect(parsed).toEqual({ done: false, content: '', errorMessage: 'quota exceeded' })
    expect(parseSseData('{"error":"bad request"}')).toEqual({
      done: false,
      content: '',
      errorMessage: 'bad request'
    })
  })
})
