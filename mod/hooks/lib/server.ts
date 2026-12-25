import type { Config } from './types'

// Returns the keys of config.localModels the server offers, or null when it cannot be reached.
// Stub: replaced by the local-run task.
export async function listOffered($: any, config: Config): Promise<string[] | null> {
  return null
}
