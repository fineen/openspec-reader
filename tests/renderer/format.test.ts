import { describe, expect, it } from 'vitest'
import { clamp, formatDateTime, formatDuration } from '@renderer/lib/format'

describe('格式化工具', () => {
  it('formatDateTime 输出本地 YYYY-MM-DD HH:mm:ss', () => {
    const local = new Date(2026, 11, 18, 10, 22, 22)
    expect(formatDateTime(local.toISOString())).toBe('2026-12-18 10:22:22')
    const morning = new Date(2026, 0, 5, 3, 4, 5)
    expect(formatDateTime(morning.toISOString())).toBe('2026-01-05 03:04:05')
  })

  it('formatDateTime 对无效输入原样返回', () => {
    expect(formatDateTime('not-a-date')).toBe('not-a-date')
  })

  it('formatDuration 按毫秒/秒/分钟展示', () => {
    expect(formatDuration(520)).toBe('520ms')
    expect(formatDuration(1500)).toBe('1.5s')
    expect(formatDuration(65_000)).toBe('1m5s')
    expect(formatDuration(-1)).toBe('-')
  })

  it('clamp 限制在区间内', () => {
    expect(clamp(5, 0, 10)).toBe(5)
    expect(clamp(-3, 0, 10)).toBe(0)
    expect(clamp(99, 0, 10)).toBe(10)
  })
})
