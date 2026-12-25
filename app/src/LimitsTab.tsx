import * as React from 'react'

import { DEFAULT_CONFIG, HELP, SERVER_LABEL } from '../../mod/hooks/generated/contracts.ts'
import { FAMILIES, pickEffort, pickLocal, pickProfile } from '../../mod/hooks/lib/config.ts'
import { isReserved, type Offered } from '../../mod/hooks/lib/models.ts'
import type { Config, Family, ProfileName, Server } from '../../mod/hooks/lib/types.ts'
import { offeredKeys, type Outcome, type Plan } from './api.ts'
import { cn } from './lib/utils'
import { Matrix } from './Matrix.tsx'
import { ago, SEEN_RECENTLY, span, type Gate, type Usage } from './records.ts'
import { SaveDialog, type Choice } from './SaveDialog.tsx'
import { Checkbox } from './ui/checkbox'
import { HoverTip } from './ui/hover-tip'

/** Filled in when a provider is picked and no address is set yet. */
const DEFAULT_URL = { splash: 'http://127.0.0.1:8000', llamacpp: 'http://127.0.0.1:9931' }

const INSTALL = ['/plugin marketplace add pcvelz/pecking-order', '/plugin install pecking-order@pecking-order']

export type ServerState = {
  status: 'none' | 'asking' | 'connected' | 'down'
  listed: Offered[] | null
  /** The answer of the question that is running, or of the last one. */
  answer: () => Promise<Offered[] | null>
  refresh: () => void
}

const STATUS = { asking: 'asking', connected: 'connected', down: 'not responding' }

const FIELD = 'h-7 rounded-md border border-border bg-surface px-2'

function withProfile(config: Config, name: ProfileName, change: Partial<Config['profiles'][ProfileName]>): Config {
  return { ...config, profiles: { ...config.profiles, [name]: { ...config.profiles[name], ...change } } }
}

/** The limits of the profile in use go back to their defaults; the models and what was remembered stay. */
function reset(config: Config): Config {
  const name = config.profile
  const rows = structuredClone(DEFAULT_CONFIG.profiles[name].rows)
  for (const family of FAMILIES) rows[family].lastLocal = config.profiles[name].rows[family].lastLocal
  const next = withProfile(config, name, { ...DEFAULT_CONFIG.profiles[name], rows })
  if (name !== 'save') return next
  // Save without its local models would not be Save: put the remembered ones back.
  const restored = pickProfile({ ...next, profile: 'normal' }, 'save', Object.keys(next.localModels))
  return restored.missing.length === 0 ? restored.config : next
}

function Address({ url, onChange }: { url: string; onChange: (url: string) => void }) {
  const [draft, setDraft] = React.useState<string | null>(null)
  const commit = () => {
    const next = draft?.trim()
    setDraft(null)
    if (next !== undefined && next !== url) onChange(next)
  }
  return (
    <HoverTip content={HELP.serverUrl}>
      <input
        type="text"
        tabIndex={0}
        aria-label="Server address"
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        value={draft ?? url}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit()
          if (event.key === 'Escape') setDraft(null)
        }}
        className={cn(FIELD, 'selectable w-[210px] min-w-0')}
      />
    </HoverTip>
  )
}

export function LimitsTab({
  config,
  server,
  usage,
  gate,
  now,
  apply,
}: {
  config: Config
  server: ServerState
  usage: Usage | null
  gate: Gate | null
  now: number
  apply: (plan: Plan) => Promise<Outcome>
}) {
  const [dialog, setDialog] = React.useState<Family[] | null>(null)
  const [renameNotice, setRenameNotice] = React.useState<string | null>(null)
  const saveButton = React.useRef<HTMLButtonElement>(null)
  const profile = config.profiles[config.profile]
  const kind = config.server.kind
  // Down: nothing is offered. Still asking: nothing is greyed yet.
  const offered = server.status === 'asking' ? null : offeredKeys(config, server.listed)

  // The focus goes back to Save once the page behind the dialog can take it again.
  const wasOpen = React.useRef(false)
  React.useEffect(() => {
    if (wasOpen.current && !dialog) saveButton.current?.focus()
    wasOpen.current = dialog !== null
  }, [dialog])

  const toggleSave = async () => {
    if (config.profile === 'save') return void apply((c) => pickProfile(c, 'normal', []).config)
    if (kind === 'none') return setDialog(['sonnet', 'haiku'])
    const listed = await server.answer()
    let missing: Family[] = []
    await apply((c) => {
      const picked = pickProfile(c, 'save', offeredKeys(c, listed))
      missing = picked.missing
      return missing.length === 0 ? picked.config : null
    })
    if (missing.length > 0) setDialog(missing)
  }

  const confirm = async (choice: Choice) => {
    const asked = dialog ?? []
    const listed = await server.answer()
    setDialog(null)
    let missing: Family[] = []
    await apply((c) => {
      let chosen: Config = { ...c, profile: 'save' }
      for (const family of asked) chosen = pickLocal(chosen, family, choice[family]!)
      const picked = pickProfile({ ...chosen, profile: c.profile }, 'save', offeredKeys(c, listed))
      missing = picked.missing
      return missing.length === 0 ? picked.config : null
    })
    // something changed meanwhile: ask again rather than doing nothing
    if (missing.length > 0) setDialog(missing)
  }

  const setRule = (rule: 'onlyLowerModels' | 'blockForks', value: boolean) =>
    void apply((c) => withProfile(c, config.profile, { [rule]: value }))

  const setKind = (next: Server['kind']) =>
    void apply((c) => ({
      ...c,
      server: { kind: next, url: c.server.url || (next === 'none' ? '' : DEFAULT_URL[next]) },
    }))

  const segment = (selected: boolean) =>
    cn('h-7 rounded-[5px] px-4 font-semibold', selected ? 'bg-fg-1 text-bg' : 'text-fg-2 hover:text-fg-1')

  const percent = (value: number | null | undefined) => (value == null ? '-' : `${Math.round(value)}%`)

  return (
    <>
      <div
        // @ts-expect-error React 18 does not know `inert` yet
        inert={dialog ? '' : undefined}
        className="flex min-h-full flex-col gap-3 px-4 pt-3"
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <HoverTip content={HELP.profile}>
            <span className="font-medium">Profile</span>
          </HoverTip>
          <div role="group" aria-label="Profile" className="flex gap-0.5 rounded-lg border border-border bg-surface p-0.5">
            <HoverTip content={HELP.profile}>
              <button
                type="button"
                tabIndex={0}
                aria-pressed={config.profile === 'normal'}
                onClick={() => void apply((c) => pickProfile(c, 'normal', []).config)}
                className={segment(config.profile === 'normal')}
              >
                Normal
              </button>
            </HoverTip>
            <HoverTip content={HELP.save}>
              <button
                ref={saveButton}
                type="button"
                tabIndex={0}
                aria-pressed={config.profile === 'save'}
                onClick={() => void toggleSave()}
                className={segment(config.profile === 'save')}
              >
                Save
              </button>
            </HoverTip>
          </div>
          <div className="flex-1" />
          <HoverTip content={HELP.usage} align="end">
            <div data-testid="usage" tabIndex={0} className="flex gap-3 rounded text-fg-2">
              <span>
                5-hour <b className="font-semibold tabular-nums text-fg-1">{percent(usage?.fiveHour)}</b>
              </span>
              <span>
                week <b className="font-semibold tabular-nums text-fg-1">{percent(usage?.sevenDay)}</b>
              </span>
              {usage && <span className="text-fg-3">{ago(usage.at, now)}</span>}
            </div>
          </HoverTip>
        </div>

        <div className="flex flex-col items-start gap-1.5">
          <HoverTip content={HELP.onlyLowerModels} align="start">
            <label className="flex items-center gap-2">
              <Checkbox tabIndex={0} checked={profile.onlyLowerModels} onCheckedChange={(v) => setRule('onlyLowerModels', v)} />
              Subagents must be a lower model than the caller
            </label>
          </HoverTip>
          <HoverTip content={HELP.blockForks} align="start">
            <label className="flex items-center gap-2">
              <Checkbox tabIndex={0} checked={profile.blockForks} onCheckedChange={(v) => setRule('blockForks', v)} />
              Block forks
            </label>
          </HoverTip>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <label htmlFor="provider" className="font-medium">
            Local AI provider
          </label>
          <HoverTip content={HELP.provider} align="start">
            <select id="provider" tabIndex={0} value={kind} onChange={(e) => setKind(e.target.value as Server['kind'])} className={FIELD}>
              <option value="none">None</option>
              <option value="splash">{SERVER_LABEL.splash}</option>
              <option value="llamacpp">{SERVER_LABEL.llamacpp}</option>
            </select>
          </HoverTip>
          {kind !== 'none' && (
            <>
              <Address url={config.server.url} onChange={(url) => void apply((c) => ({ ...c, server: { ...c.server, url } }))} />
              <button
                type="button"
                tabIndex={0}
                aria-label="Ask the server again"
                onClick={server.refresh}
                className="grid h-7 w-7 place-content-center rounded-md border border-border bg-surface text-fg-2 hover:text-fg-1"
              >
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M20 11a8 8 0 1 0-.6 4M20 4v7h-7" />
                </svg>
              </button>
              {server.status !== 'none' && (
                <span
                  role="status"
                  className={cn(
                    'flex items-center gap-1.5 font-medium',
                    server.status === 'connected' ? 'text-ok' : server.status === 'down' ? 'text-warn' : 'text-fg-3',
                  )}
                >
                  <span aria-hidden="true" className="h-2 w-2 rounded-full bg-current" />
                  {STATUS[server.status]}
                </span>
              )}
            </>
          )}
        </div>

        <Matrix
          config={config}
          offered={offered}
          onEffort={(family, effort) => void apply((c) => pickEffort(c, family, effort))}
          onLocal={(family, model) => void apply((c) => pickLocal(c, family, model))}
          onRename={(key, title) => {
            // A name the typed phrases use would break the switch for every session.
            if (isReserved(title)) {
              setRenameNotice('This name is used by the typed phrases. Pick another one.')
              return
            }
            setRenameNotice(null)
            void apply((c) =>
              Object.hasOwn(c.localModels, key)
                ? { ...c, localModels: { ...c.localModels, [key]: { ...c.localModels[key]!, title } } }
                : null,
            )
          }}
        />
        {renameNotice && (
          <div role="alert" className="rounded-lg border border-border bg-surface px-3 py-1.5 font-medium text-warn">
            {renameNotice}
          </div>
        )}

        {!gate && (
          <div className="mt-auto rounded-lg border border-border bg-surface px-3 py-1.5">
            <div className="text-fg-2">To install the gate, type these two lines in Claude Code:</div>
            <pre className="selectable m-0 mt-1 whitespace-pre-wrap font-mono text-caption">
              {INSTALL.map((line) => (
                <div key={line}>{line}</div>
              ))}
            </pre>
          </div>
        )}

        <footer className={cn(gate && 'mt-auto', '-mx-4 flex items-center gap-4 border-t border-border px-4 py-2')}>
          <HoverTip content={HELP.gateStatus} side="top" align="start">
            <div data-testid="gate" tabIndex={0} className="flex items-center gap-1.5 rounded text-fg-2">
              <span
                aria-hidden="true"
                className={cn('h-2 w-2 rounded-full', gate && now - gate.seenAt < SEEN_RECENTLY ? 'bg-ok' : 'bg-warn')}
              />
              {!gate
                ? 'Gate: Not installed'
                : now - gate.seenAt < SEEN_RECENTLY
                  ? `Gate ${gate.version}, seen ${ago(gate.seenAt, now)}`
                  : `Gate ${gate.version}, not seen for ${span(now - gate.seenAt)}`}
            </div>
          </HoverTip>
          <div className="flex-1" />
          <HoverTip content={HELP.phrases} side="top" align="end">
            <span tabIndex={0} className="rounded text-fg-2 underline decoration-dotted underline-offset-4">
              Typed phrases
            </span>
          </HoverTip>
          <HoverTip content={HELP.reset} side="top" align="end">
            <button type="button" tabIndex={0} onClick={() => void apply(reset)} className={cn(FIELD, 'px-3 font-medium')}>
              Reset
            </button>
          </HoverTip>
        </footer>
      </div>

      {dialog && (
        <SaveDialog
          config={config}
          missing={dialog}
          offered={offered ?? []}
          onCancel={() => setDialog(null)}
          onConfirm={(choice) => void confirm(choice)}
        />
      )}
    </>
  )
}
