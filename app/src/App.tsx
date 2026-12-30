import * as React from 'react'

import { DEFAULT_CONFIG } from '../../mod/hooks/generated/contracts.ts'
import { externalAddressOk } from '../../mod/hooks/lib/config.ts'
import { externalBase } from '../../mod/hooks/lib/local-run.ts'
import { mergeExternalListing, remember, type Offered } from '../../mod/hooks/lib/models.ts'
import type { Config } from '../../mod/hooks/lib/types.ts'
import { ActivityTab } from './ActivityTab.tsx'
import { askServer, createWriter, isNewerConfig, toConfig, type Backend, type Outcome, type Plan, type Records } from './api.ts'
import { cn } from './lib/utils'
import { LimitsTab, type ServerState } from './LimitsTab.tsx'
import { FIT } from './Matrix.tsx'
import { gateFrom, usageFrom } from './records.ts'

const BROKEN = 'config.json cannot be read. The last good settings are shown.'
const NEVER_READ = 'config.json cannot be read. The defaults are shown.'
const NEWER = 'These settings were written by a newer version of Pecking Order.'
/** The panel is this wide at least; the page asks for more when the table needs it. */
const MIN_WIDTH = 372
/** Beyond this the models scroll. */
const MAX_WIDTH = 560

const PROBLEM: Partial<Record<'saved' | 'broken' | 'newer' | 'conflict', string>> = {
  broken: 'config.json cannot be read. Nothing changed.',
  newer: NEWER,
  conflict: 'config.json kept changing while it was being saved. Nothing changed.',
}

/** How often the records, and as a safety net the config, are read again. */
const POLL_MS = 1500

/** Opening the panel asks the server again when its last answer is older than this. */
const ANSWER_OLD_MS = 30_000

/** While the panel is in view the server is asked again this often. */
const ASK_AGAIN_MS = 30_000

/** What the page knows about the external provider; the shell reads the key. */
export type ExternalState = {
  status: 'off' | 'asking' | 'badAddress' | 'noKey' | 'ready' | 'refused' | 'down'
  listed: Offered[] | null
  /** What the gate needs to route: the address is allowed and the key there. */
  usable: boolean
  refresh: () => void
}

function useConfig(backend: Backend) {
  // problem: why the file itself is not what is shown
  const [state, setState] = React.useState<{ config: Config; wasRead: boolean; problem: string | null } | null>(null)
  const latest = React.useRef(0)
  const reload = React.useCallback(async () => {
    const mine = ++latest.current
    const text = await backend.readConfig().catch(() => null)
    if (mine !== latest.current) return // a later read is under way
    const config = text === null ? null : toConfig(text)
    const newer = text !== null && config === null && isNewerConfig(text)
    setState((old) => {
      if (config) return { config, wasRead: true, problem: null }
      const wasRead = old?.wasRead ?? false
      return { config: old?.config ?? DEFAULT_CONFIG, wasRead, problem: newer ? NEWER : wasRead ? BROKEN : NEVER_READ }
    })
  }, [backend])
  return { state, reload }
}

function useServer(
  backend: Backend,
  config: Config | undefined,
  keep: (plan: Plan) => Promise<void>,
): ServerState & { refreshIfOld: () => void; askQuietly: () => void } {
  const kind = config?.server.kind ?? 'none'
  const url = config?.server.url ?? ''
  const key = `${kind} ${url}`
  const [answered, setAnswered] = React.useState<{ key: string; listed: Offered[] | 'busy' | null } | null>(null)
  const running = React.useRef<Promise<Offered[] | 'busy' | null>>(Promise.resolve(null))
  const latest = React.useRef(0)
  const current = React.useRef(config)
  current.current = config

  const askedAt = React.useRef(0)

  const ask = React.useCallback((quiet = false) => {
    const mine = ++latest.current
    const asked = current.current
    if (!asked || asked.server.kind === 'none') return
    askedAt.current = Date.now()
    // quiet: the last answer stays on show until the new one is in
    if (!quiet) setAnswered(null)
    running.current = askServer(backend, asked).then((listed) => {
      if (mine !== latest.current) return listed
      setAnswered({ key: `${asked.server.kind} ${asked.server.url}`, listed })
      if (Array.isArray(listed)) {
        // models seen once stay in the file
        void keep((c) => (c.server.kind === asked.server.kind && c.server.url === asked.server.url ? remember(c, listed) : null))
      }
      return listed
    })
  }, [backend, keep])

  // on start and when the provider or the address changes, not in a loop
  React.useEffect(() => ask(), [ask, key])

  const fresh = answered?.key === key ? answered : null
  return {
    status: kind === 'none' ? 'none' : !fresh ? 'asking' : fresh.listed === 'busy' ? 'busy' : fresh.listed ? 'connected' : 'down',
    listed: kind === 'none' || !Array.isArray(fresh?.listed) ? null : fresh.listed,
    answer: () => running.current,
    refresh: () => ask(),
    askQuietly: () => ask(true),
    refreshIfOld: () => {
      if (Date.now() - askedAt.current > ANSWER_OLD_MS) ask(true)
    },
  }
}

// The shell asks the provider for the list; the page never sees the key.
function useExternal(backend: Backend, config: Config | undefined): ExternalState {
  const url = (config?.external?.url ?? '').trim()
  const keyFile = config?.external?.keyFile ?? null
  const key = `${url} ${keyFile}`
  const [bump, setBump] = React.useState(0)
  const [answered, setAnswered] = React.useState<{ key: string; status: ExternalState['status']; listed: Offered[] | null }>({
    key: '',
    status: 'off',
    listed: null,
  })

  React.useEffect(() => {
    let mine = true
    if (url === '') {
      setAnswered({ key, status: 'off', listed: null })
      return
    }
    setAnswered({ key, status: 'asking', listed: null })
    void (async () => {
      if (!externalAddressOk(url)) {
        if (mine) setAnswered({ key, status: 'badAddress', listed: null })
        return
      }
      const keyState = await backend.externalKeyState(keyFile).catch(() => 'missing' as const)
      if (!mine) return
      if (keyState !== 'present') {
        setAnswered({ key, status: 'noKey', listed: null })
        return
      }
      try {
        const body = await backend.externalModels(externalBase(url), keyFile)
        if (!mine) return
        setAnswered({ key, status: 'ready', listed: mergeExternalListing(body) })
      } catch (error) {
        if (!mine) return
        setAnswered({ key, status: String(error).includes('refused') ? 'refused' : 'down', listed: null })
      }
    })()
    return () => {
      mine = false
    }
  }, [backend, key, keyFile, url, bump])

  const current = answered.key === key ? answered : { status: 'asking' as const, listed: null }
  return {
    status: current.status,
    listed: current.listed,
    usable: current.status === 'ready' || current.status === 'down' || current.status === 'refused',
    refresh: () => setBump((b) => b + 1),
  }
}

export function App({ backend }: { backend: Backend }) {
  const { state, reload } = useConfig(backend)
  const write = React.useMemo(() => createWriter(backend), [backend])
  const [problem, setProblem] = React.useState<string | null>(null)
  const [records, setRecords] = React.useState<Records>({ activity: [], usage: null, gate: null })
  const [now, setNow] = React.useState(Date.now)
  const [showAll, setShowAll] = React.useState(false)

  const apply = React.useCallback(
    async (plan: Plan) => {
      const outcome = await write(plan)
      if (typeof outcome === 'object') {
        setProblem(`config.json could not be saved: ${outcome.error}. Nothing changed.`)
      } else if (outcome !== 'refused') {
        setProblem(PROBLEM[outcome] ?? null)
      }
      await reload()
      return outcome
    },
    [write, reload],
  )
  // Saved in passing, not asked for by a click: a failure is not worth a message, the next answer tries again.
  const keep = React.useCallback(
    async (plan: Plan) => {
      await write(plan)
      await reload()
    },
    [write, reload],
  )

  React.useEffect(() => {
    let stop: (() => void) | undefined
    let gone = false
    const poll = () => {
      setNow(Date.now())
      void reload()
      backend.readRecords().then(setRecords, () => {})
    }
    poll()
    const timer = setInterval(poll, POLL_MS)
    void backend.onConfigChanged(() => void reload()).then((off) => (gone ? off() : (stop = off)))
    return () => {
      gone = true
      clearInterval(timer)
      stop?.()
    }
  }, [backend, reload])

  const server = useServer(backend, state?.config, keep)
  const external = useExternal(backend, state?.config)

  // The app stays in the menu bar for days: ask the server again when the panel opens.
  const refresh = React.useRef(server.refreshIfOld)
  refresh.current = server.refreshIfOld
  React.useEffect(() => {
    const onFocus = () => refresh.current()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [])

  // A server can stop or come back while the panel is open. Hidden, nothing is asked:
  // the panel closes when it loses the focus.
  const again = React.useRef(server.askQuietly)
  again.current = server.askQuietly
  React.useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible' && document.hasFocus()) again.current()
    }, ASK_AGAIN_MS)
    return () => clearInterval(timer)
  }, [])

  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (showAll) setShowAll(false)
      else backend.hide()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [backend, showAll])

  // The page says how wide and how tall it is; the panel follows its content.
  const main = React.useRef<HTMLElement | null>(null)
  const observer = React.useRef<ResizeObserver>()
  const report = React.useCallback(() => {
    const element = main.current
    if (!element) return
    const scroller = element.querySelector<HTMLElement>('[data-testid="matrix-scroll"]')
    let width = MIN_WIDTH
    if (scroller) {
      // Its own width, not that of the panel it stretches with: else a wide panel stays wide.
      scroller.style.width = '0'
      width = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, scroller.scrollWidth + 28))
      scroller.style.width = ''
    }
    backend.fit(width, Math.ceil(element.getBoundingClientRect().height))
  }, [backend])
  const content = React.useCallback(
    (element: HTMLElement | null) => {
      main.current = element
      observer.current?.disconnect()
      if (!element) return
      observer.current = new ResizeObserver(report)
      observer.current.observe(element)
      report()
    },
    [report],
  )
  React.useEffect(() => {
    report()
  }, [report, state?.config])

  if (!state) return null
  const notice = problem ?? state.problem

  return (
    // the see-through panel of macOS turns solid when the table has to scroll
    <main ref={content} className={cn(Object.keys(state.config.localModels).length > FIT && 'rounded-xl bg-bg')}>
      {notice && (
        <div role="alert" className="px-3.5 pt-2.5 font-medium text-warn">
          {notice}
        </div>
      )}
      {showAll ? (
        <ActivityTab records={records.activity} now={now} onBack={() => setShowAll(false)} />
      ) : (
        <LimitsTab
          config={state.config}
          server={server}
          external={external}
          usage={usageFrom(records.usage)}
          gate={gateFrom(records.gate)}
          activity={records.activity}
          now={now}
          apply={apply}
          onExternalKey={(key) => {
            void backend.setExternalKey(key).then(() => external.refresh())
          }}
          onForgetExternalKey={() => backend.forgetExternalKey().then(() => external.refresh())}
          onActivity={() => setShowAll(true)}
          onQuit={() => backend.quit()}
        />
      )}
    </main>
  )
}
