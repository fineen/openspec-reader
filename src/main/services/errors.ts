import type { AppError, ErrorCode } from '@shared/types'

export class AppErrorException extends Error {
  readonly code: ErrorCode

  constructor(code: ErrorCode, message: string) {
    super(message)
    this.name = 'AppErrorException'
    this.code = code
  }
}

export function toAppError(error: unknown): AppError {
  if (error instanceof AppErrorException) {
    return { code: error.code, message: error.message }
  }
  if (error instanceof Error) {
    return { code: 'UNKNOWN', message: `发生未知错误：${error.message}` }
  }
  return { code: 'UNKNOWN', message: '发生未知错误' }
}
