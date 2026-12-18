import type { InterpretationRecord, SpecFile } from '@shared/types'

export type AutoOpenTarget = 'live' | 'latest-record' | 'first-file' | 'empty'

export interface AutoOpenInput {
  generating: boolean
  records: readonly InterpretationRecord[]
  files: readonly SpecFile[]
}

export function resolveAutoOpenTarget(input: AutoOpenInput): AutoOpenTarget {
  if (input.generating) return 'live'
  if (input.records.length > 0) return 'latest-record'
  if (input.files.length > 0) return 'first-file'
  return 'empty'
}
