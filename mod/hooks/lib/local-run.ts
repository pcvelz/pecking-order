import type { LocalInput, LocalResult } from './types'

// Stub: replaced by the local-run task.
export async function prepareLocal($: any, input: LocalInput): Promise<LocalResult> {
  return { kind: 'down' }
}
