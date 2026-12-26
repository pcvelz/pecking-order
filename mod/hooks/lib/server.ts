// Asks the local server what it offers. A server that answers an unknown model
// name with whatever it has loaded cannot be trusted, so only its list counts.
import { externalAddressOk } from './config'
import { externalKeyFile } from './files'
import { isOffered, mergeListing, type Offered } from './models'
import type { Config, LocalModel, Server } from './types'

// Together under 5 seconds: a subagent call must not hang on a silent server.
const FIRST_MS = 3000
const SECOND_MS = 1500

// Null when the server is down: refused, too slow, not 200 or not a model list.
async function fetchList($: any, server: Server, path: string, timeoutMs: number): Promise<Offered[] | null> {
  if (server.kind === 'none') return null
  try {
    const answer = await $.http.fetch(`${server.url.replace(/\/+$/, '')}${path}`, { timeoutMs })
    if (answer.status !== 200) return null
    const body = JSON.parse(answer.text)
    return Array.isArray(body?.data) ? mergeListing(server.kind, body) : null
  } catch {
    return null
  }
}

type Found = { state: 'ok' | 'down' | 'missing'; context: number | null }

// As `check`, plus the context size the server reports for the model right now.
export async function look($: any, server: Server, model: LocalModel): Promise<Found> {
  const found = (list: Offered[]): Found | null => {
    const one = list.find((offered) => isOffered(model, [offered]))
    return one ? { state: 'ok', context: one.context } : null
  }
  const offered = await fetchList($, server, '/v1/models', FIRST_MS)
  if (!offered) return { state: 'down', context: null }
  const here = found(offered)
  if (here) return here
  // llama.cpp as a router also lists the models it has not loaded here.
  if (server.kind === 'llamacpp') {
    const routed = await fetchList($, server, '/models', SECOND_MS)
    if (!routed) return { state: 'down', context: null }
    const there = found(routed)
    if (there) return there
  }
  return { state: model.loadsOnDemand ? 'ok' : 'missing', context: null }
}

export async function check($: any, server: Server, model: LocalModel): Promise<'ok' | 'down' | 'missing'> {
  return (await look($, server, model)).state
}

// The external provider is asked nothing before a run: ready means the address
// is allowed and the key file is there and not empty. The key itself is read
// nowhere: only its length is looked at.
export async function externalReady($: any, config: Config): Promise<boolean> {
  if (!externalAddressOk(config.external?.url ?? '')) return false
  let path: string
  try {
    path = await externalKeyFile($, config)
  } catch {
    return false
  }
  try {
    return (await $.fs.read(path)).trim().length > 0
  } catch {
    return false
  }
}

// Returns the keys of config.localModels that can be asked for now, or null when
// the local server had to be asked and cannot be reached and nothing else is
// ready either.
export async function listOffered($: any, config: Config): Promise<string[] | null> {
  const extReady = await externalReady($, config)
  let listed: Offered[] | null = null
  if (config.server.kind !== 'none') {
    listed = await fetchList($, config.server, '/v1/models', FIRST_MS)
    if (listed && config.server.kind === 'llamacpp') {
      const routed = await fetchList($, config.server, '/models', SECOND_MS)
      if (routed) listed.push(...routed)
      else listed = null
    }
    if (listed === null && !extReady) return null
  }
  return Object.entries(config.localModels)
    .filter(([, model]) =>
      model.external === true ? extReady : listed !== null && (model.loadsOnDemand || isOffered(model, listed)),
    )
    .map(([key]) => key)
}
