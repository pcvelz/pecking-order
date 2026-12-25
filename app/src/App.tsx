import * as React from 'react'

import { DEFAULT_CONFIG } from '../../mod/hooks/generated/contracts.ts'
import { remember, type Offered } from '../../mod/hooks/lib/models.ts'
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

const PROBLEM: Partial<Record<'saved' | 'broken' | 'newer' | 'conflict', string>> = {
  broken: 'config.json cannot be read. Nothing changed.',
  newer: NEWER,
  conflict: 'config.json kept changing while it was being saved. Nothing changed.',
}

/** How often the records, and as a safety net the config, are read again. */
const POLL_MS = 1500

/** Opening the panel asks the server again when its last answer is older than this. */
const ANSWER_OLD_MS = 30_000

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
  apply: (plan: Plan) => Promise<Outcome>,
): ServerState & { refreshIfOld: () => void } {
  const kind = config?.server.kind ?? 'none'
  const url = config?.server.url ?? ''
  const key = `${kind} ${url}`
  const [answered, setAnswered] = React.useState<{ key: string; listed: Offered[] | null } | null>(null)
  const running = React.useRef<Promise<Offered[] | null>>(Promise.resolve(null))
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
      if (listed) {
        // models seen once stay in the file
        void apply((c) => (c.server.kind === asked.server.kind && c.server.url === asked.server.url ? remember(c, listed) : null))
      }
      return listed
    })
  }, [backend, apply])

  // on start and when the provider or the address changes, not in a loop
  React.useEffect(() => ask(), [ask, key])

  const fresh = answered?.key === key ? answered : null
  return {
    status: kind === 'none' ? 'none' : !fresh ? 'asking' : fresh.listed ? 'connected' : 'down',
    listed: kind === 'none' ? null : (fresh?.listed ?? null),
    answer: () => running.current,
    refresh: () => ask(),
    refreshIfOld: () => {
      if (Date.now() - askedAt.current > ANSWER_OLD_MS) ask(true)
    },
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

  const server = useServer(backend, state?.config, apply)

  // The app stays in the menu bar for days: ask the server again when the panel opens.
  const refresh = React.useRef(server.refreshIfOld)
  refresh.current = server.refreshIfOld
  React.useEffect(() => {
    const onFocus = () => refresh.current()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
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

  const observer = React.useRef<ResizeObserver>()
  const content = React.useCallback(
    (element: HTMLElement | null) => {
      observer.current?.disconnect()
      if (!element) return
      observer.current = new ResizeObserver(() => backend.fit(Math.ceil(element.getBoundingClientRect().height)))
      observer.current.observe(element)
    },
    [backend],
  )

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
          usage={usageFrom(records.usage)}
          gate={gateFrom(records.gate)}
          activity={records.activity}
          now={now}
          apply={apply}
          onActivity={() => setShowAll(true)}
          onQuit={() => backend.quit()}
        />
      )}
    </main>
  )
}
