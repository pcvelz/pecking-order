import * as React from 'react'

import { DEFAULT_CONFIG, HELP } from '../../mod/hooks/generated/contracts.ts'
import { remember, type Offered } from '../../mod/hooks/lib/models.ts'
import type { Config } from '../../mod/hooks/lib/types.ts'
import { ActivityTab } from './ActivityTab.tsx'
import { askServer, createWriter, isNewerConfig, toConfig, type Backend, type Outcome, type Plan, type Records } from './api.ts'
import { LimitsTab, type ServerState } from './LimitsTab.tsx'
import { gateFrom, usageFrom } from './records.ts'
import { PageTabs } from './ui/page-tabs'

const BROKEN = 'config.json cannot be read. The last good settings are shown.'
const NEWER = 'These settings were written by a newer version of Pecking Order.'

const PROBLEM: Partial<Record<'saved' | 'broken' | 'newer' | 'conflict', string>> = {
  broken: 'config.json cannot be read. Nothing changed.',
  newer: NEWER,
  conflict: 'config.json kept changing while it was being saved. Nothing changed.',
}

/** How often the records, and as a safety net the config, are read again. */
const POLL_MS = 1500

function useConfig(backend: Backend) {
  const [state, setState] = React.useState<{ config: Config; broken: boolean; newer: boolean } | null>(null)
  const latest = React.useRef(0)
  const reload = React.useCallback(async () => {
    const mine = ++latest.current
    const text = await backend.readConfig().catch(() => null)
    if (mine !== latest.current) return // a later read is under way
    const config = text === null ? null : toConfig(text)
    const newer = text !== null && config === null && isNewerConfig(text)
    setState((old) =>
      config ? { config, broken: false, newer: false } : { config: old?.config ?? DEFAULT_CONFIG, broken: true, newer },
    )
  }, [backend])
  return { state, reload }
}

function useServer(backend: Backend, config: Config | undefined, apply: (plan: Plan) => Promise<Outcome>): ServerState {
  const kind = config?.server.kind ?? 'none'
  const url = config?.server.url ?? ''
  const key = `${kind} ${url}`
  const [answered, setAnswered] = React.useState<{ key: string; listed: Offered[] | null } | null>(null)
  const running = React.useRef<Promise<Offered[] | null>>(Promise.resolve(null))
  const latest = React.useRef(0)
  const current = React.useRef(config)
  current.current = config

  const ask = React.useCallback(() => {
    const mine = ++latest.current
    const asked = current.current
    if (!asked || asked.server.kind === 'none') return
    setAnswered(null)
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
  React.useEffect(ask, [ask, key])

  const fresh = answered?.key === key ? answered : null
  return {
    status: kind === 'none' ? 'none' : !fresh ? 'asking' : fresh.listed ? 'connected' : 'down',
    listed: kind === 'none' ? null : (fresh?.listed ?? null),
    answer: () => running.current,
    refresh: ask,
  }
}

export function App({ backend }: { backend: Backend }) {
  const { state, reload } = useConfig(backend)
  const write = React.useMemo(() => createWriter(backend), [backend])
  const [problem, setProblem] = React.useState<string | null>(null)
  const [records, setRecords] = React.useState<Records>({ activity: [], usage: null, gate: null })
  const [now, setNow] = React.useState(Date.now)
  const [tab, setTab] = React.useState<'limits' | 'activity'>('limits')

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

  if (!state) return null
  const notice = problem ?? (state.newer ? NEWER : state.broken ? BROKEN : null)

  return (
    <div className="flex h-full flex-col">
      <PageTabs
        aria-label="Views"
        idPrefix="tab"
        controls="panel"
        value={tab}
        onValueChange={setTab}
        items={[
          { value: 'limits', label: 'Limits' },
          { value: 'activity', label: 'Activity', help: HELP.activity },
        ]}
      />
      {notice && (
        <div role="alert" className="border-b border-border bg-surface px-4 py-2 font-medium text-warn">
          {notice}
        </div>
      )}
      <main id="panel" role="tabpanel" aria-labelledby={`tab-${tab}`} className="min-h-0 flex-1 overflow-y-auto">
        {tab === 'limits' ? (
          <LimitsTab
            config={state.config}
            server={server}
            usage={usageFrom(records.usage)}
            gate={gateFrom(records.gate)}
            now={now}
            apply={apply}
          />
        ) : (
          <ActivityTab records={records.activity} />
        )}
      </main>
    </div>
  )
}
