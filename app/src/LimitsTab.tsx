// The panel: a few short sections under each other, as in the other menu bar panels.
import * as React from 'react'

import { DEFAULT_CONFIG, HELP, SERVER_LABEL } from '../../mod/hooks/generated/contracts.ts'
import { FAMILIES, modelExternal, nextBox, pickEffort, pickExternal, pickLocal, pickProfile, setBox, setCallerClaude, setCallerModel } from '../../mod/hooks/lib/config.ts'
import { isReserved, removeModel, addExternalModel, type Offered } from '../../mod/hooks/lib/models.ts'
import { hostOf } from '../../mod/hooks/lib/messages.ts'
import type { Config, Family, ProfileName, Server } from '../../mod/hooks/lib/types.ts'
import type { ExternalState } from './App.tsx'
import { Recent } from './ActivityTab.tsx'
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

const NAME_TAKEN = 'This name is used by the typed phrases. Pick another one.'

export type ServerState = {
  status: 'none' | 'asking' | 'connected' | 'busy' | 'down'
  listed: Offered[] | null
  /** The answer of the question that is running, or of the last one. */
  answer: () => Promise<Offered[] | 'busy' | null>
  refresh: () => void
}

const STATUS = { asking: 'asking', connected: 'connected', busy: 'loading a model', down: 'not responding' }

const FIELD = 'h-6 rounded-md border border-border bg-surface px-1.5'
const LINK = 'rounded text-fg-2 hover:text-fg-1'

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

function Section({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <>
      <div className="hairline" />
      <section className={cn('flex flex-col gap-2 px-3.5 py-2.5', className)}>{children}</section>
    </>
  )
}

/** A line of text with a switch at the end. */
function Rule({ help, checked, onChange, children }: { help: string; checked: boolean; onChange: (v: boolean) => void; children: string }) {
  return (
    <HoverTip content={help}>
      <label className="flex items-center justify-between gap-3">
        <span>{children}</span>
        <Checkbox tabIndex={0} checked={checked} onCheckedChange={onChange} className="switch" />
      </label>
    </HoverTip>
  )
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
          if (event.key === 'Escape' && draft !== null) {
            event.stopPropagation() // the first Escape only drops the typing
            setDraft(null)
          }
        }}
        className={cn(FIELD, 'selectable min-w-0 flex-1')}
      />
    </HoverTip>
  )
}

/** One of the two provider buttons; the dot says whether it can be used. */
function ProviderButton({
  label,
  help,
  dot,
  open,
  onClick,
}: {
  label: string
  help: string
  dot: 'ok' | 'warn' | 'idle'
  open: boolean
  onClick: () => void
}) {
  return (
    <HoverTip content={help}>
      <button
        type="button"
        tabIndex={0}
        aria-pressed={open}
        onClick={onClick}
        className={cn(
          'flex h-6 items-center gap-1.5 rounded-md border px-2.5 text-[12px] font-semibold',
          open ? 'border-fg-1 bg-fg-1 text-bg' : 'border-border bg-surface text-fg-2 hover:text-fg-1',
        )}
      >
        <span aria-hidden="true" className={cn('h-2 w-2 rounded-full', dot === 'ok' ? 'bg-ok' : dot === 'warn' ? 'bg-warn' : 'bg-fg-3')} />
        {label}
      </button>
    </HoverTip>
  )
}

export function LimitsTab({
  config,
  server,
  external,
  usage,
  gate,
  activity,
  now,
  apply,
  onExternalKey,
  onForgetExternalKey,
  onActivity,
  onQuit,
}: {
  config: Config
  server: ServerState
  external: ExternalState
  usage: Usage | null
  gate: Gate | null
  activity: unknown[]
  now: number
  apply: (plan: Plan) => Promise<Outcome>
  onExternalKey: (key: string) => void
  onForgetExternalKey: () => Promise<void>
  onActivity: () => void
  onQuit: () => void
}) {
  const [dialog, setDialog] = React.useState<Family[] | null>(null)
  const [renameNotice, setRenameNotice] = React.useState<string | null>(null)
  const [showAddress, setShowAddress] = React.useState(false)
  const [open, setOpen] = React.useState<'local' | 'external' | null>(null)
  const saveButton = React.useRef<HTMLButtonElement>(null)
  const profile = config.profiles[config.profile]
  const kind = config.server.kind
  // Down: nothing is offered. Still asking: nothing is greyed yet. Loading a model: nothing is greyed.
  const offered =
    server.status === 'asking' ? null : offeredKeys(config, server.status === 'busy' ? 'busy' : server.listed, external.usable)
  const seen = gate !== null && now - gate.seenAt < SEEN_RECENTLY
  const addressOpen = showAddress || server.status === 'down'
  const externalModels = Object.entries(config.localModels)
    .filter(([, model]) => model.external === true)
    .map(([key]) => key)

  // The focus goes back to Save once the panel behind the dialog can take it again.
  const wasOpen = React.useRef(false)
  React.useEffect(() => {
    if (wasOpen.current && !dialog) saveButton.current?.focus()
    wasOpen.current = dialog !== null
  }, [dialog])

  const toggleSave = async () => {
    if (config.profile === 'save') return void apply((c) => pickProfile(c, 'normal', []).config)
    if (kind === 'none' && !external.usable) return setDialog(['sonnet', 'haiku'])
    const listed = await server.answer()
    let missing: Family[] = []
    await apply((c) => {
      const picked = pickProfile(c, 'save', offeredKeys(c, listed, external.usable))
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
      for (const family of asked) {
        const pick = modelExternal(c, choice[family]!) ? pickExternal : pickLocal
        chosen = pick(chosen, family, choice[family]!)
      }
      const picked = pickProfile({ ...chosen, profile: c.profile }, 'save', offeredKeys(c, listed, external.usable))
      missing = picked.missing
      return missing.length === 0 ? picked.config : null
    })
    // something changed meanwhile: ask again rather than doing nothing
    if (missing.length > 0) setDialog(missing)
  }

  const setRule = (rule: 'onlyLowerModels' | 'blockForks' | 'claudeWhenOffline', value: boolean) =>
    void apply((c) => withProfile(c, c.profile, { [rule]: value }))

  const setKind = (next: Server['kind']) =>
    void apply((c) => ({
      ...c,
      server: { kind: next, url: c.server.url || (next === 'none' ? '' : DEFAULT_URL[next]) },
    }))

  const rename = (key: string, title: string) => {
    // A name the typed phrases use would break the switch for every session.
    if (isReserved(title)) return setRenameNotice(NAME_TAKEN)
    setRenameNotice(null)
    void apply((c) =>
      Object.hasOwn(c.localModels, key)
        ? { ...c, localModels: { ...c.localModels, [key]: { ...c.localModels[key]!, title } } }
        : null,
    )
  }

  // Another host than before, or none: the key belongs to the old one, also a key file
  // named in the settings. It is gone before the new address is there to send it to.
  const setExternalUrl = async (url: string) => {
    const next = url.trim()
    const old = (config.external?.url ?? '').trim()
    if (next === old) return
    const moved = old !== '' && hostOf(next) !== hostOf(old)
    if (moved) await onForgetExternalKey()
    await apply((c) => ({ ...c, external: { url: next, keyFile: moved ? null : (c.external?.keyFile ?? null) } }))
  }

  const addModel = (id: string) => {
    const found = external.listed?.find((one) => one.id === id)
    void apply((c) => ((c.external?.url ?? '').trim() !== '' ? addExternalModel(c, id, found?.context ?? 0) : null))
  }

  const dropModel = (key: string) => void apply((c) => removeModel(c, key))

  // The box the person saw decides where the click ends, whatever the file says meanwhile.
  const clickBox = (family: Family, model: string) => {
    const to = nextBox(config, family, model)
    void apply((c) => setBox(c, family, model, to))
  }

  const segment = (selected: boolean) =>
    cn('h-6 rounded-[5px] px-3 font-semibold', selected ? 'bg-fg-1 text-bg' : 'text-fg-2 hover:text-fg-1')

  const percent = (value: number | null | undefined) => (value == null ? '-' : `${Math.round(value)}%`)

  const localDot = kind === 'none' ? 'idle' : server.status === 'connected' ? 'ok' : server.status === 'down' ? 'warn' : 'idle'
  const externalDot =
    (config.external?.url ?? '').trim() === '' ? 'idle' : external.usable ? 'ok' : 'warn'
  const problem =
    external.status === 'badAddress'
      ? 'The address must be https, or http on this machine.'
      : external.status === 'noKey'
        ? 'The key file is missing or empty.'
        : external.status === 'refused'
          ? 'The provider refused the key. Check it in Providers, External.'
          : external.status === 'down'
            ? 'The provider is not responding.'
            : null

  return (
    <>
      <div
        // @ts-expect-error React 18 does not know `inert` yet
        inert={dialog ? '' : undefined}
      >
        <header className="flex items-center justify-between gap-3 px-3.5 py-2.5">
          <div role="group" aria-label="Profile" className="flex gap-0.5 rounded-lg border border-border bg-surface p-0.5">
            <HoverTip content={HELP.profile} align="start">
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
            <HoverTip content={HELP.save} align="start">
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
          <HoverTip content={usage ? `${HELP.usage} Seen ${ago(usage.at, now)}.` : HELP.usage} align="end">
            <div data-testid="usage" tabIndex={0} className="flex gap-2.5 rounded text-caption text-fg-2">
              <span>
                5-hour <b className="font-semibold tabular-nums text-fg-1">{percent(usage?.fiveHour)}</b>
              </span>
              <span>
                week <b className="font-semibold tabular-nums text-fg-1">{percent(usage?.sevenDay)}</b>
              </span>
            </div>
          </HoverTip>
        </header>

        <Section>
          <Matrix
            config={config}
            offered={offered}
            externalReady={external.usable}
            offline={server.status === 'down'}
            onEffort={(family, effort) => void apply((c) => pickEffort(c, family, effort))}
            onLocal={clickBox}
            onExternal={clickBox}
            onRename={rename}
            onCallerClaude={(callerKey, family, allowed) => void apply((c) => setCallerClaude(c, callerKey, family, allowed))}
            onCallerModel={(callerKey, targetKey, allowed) => void apply((c) => setCallerModel(c, callerKey, targetKey, allowed))}
          />
          {renameNotice && (
            <div role="alert" className="font-medium text-warn">
              {renameNotice}
            </div>
          )}
        </Section>

        <Section>
          <Rule help={HELP.onlyLowerModels} checked={profile.onlyLowerModels} onChange={(v) => setRule('onlyLowerModels', v)}>
            Cheaper models only
          </Rule>
          <Rule help={HELP.blockForks} checked={profile.blockForks} onChange={(v) => setRule('blockForks', v)}>
            Block forks
          </Rule>
          <Rule help={HELP.claudeWhenOffline} checked={profile.claudeWhenOffline === true} onChange={(v) => setRule('claudeWhenOffline', v)}>
            Use Claude when local is offline
          </Rule>
        </Section>

        <Section>
          <div className="flex items-center gap-2">
            <span className="flex-1">Providers</span>
            <div role="group" aria-label="Providers" className="flex gap-1">
              <ProviderButton
                label="Local"
                help={HELP.provider}
                dot={localDot}
                open={open === 'local'}
                onClick={() => setOpen(open === 'local' ? null : 'local')}
              />
              <ProviderButton
                label="External"
                help={HELP.externalProvider}
                dot={externalDot}
                open={open === 'external'}
                onClick={() => setOpen(open === 'external' ? null : 'external')}
              />
            </div>
          </div>

          {open === 'local' && (
            <>
              <div className="flex items-center gap-2">
                {server.status !== 'none' && (
                  <button
                    type="button"
                    tabIndex={0}
                    aria-expanded={addressOpen}
                    aria-label={`Server ${STATUS[server.status]}, address`}
                    onClick={() => setShowAddress(!showAddress)}
                    className={cn(
                      'flex items-center gap-1.5 rounded px-1 text-caption',
                      server.status === 'connected' ? 'text-ok' : server.status === 'down' ? 'text-warn' : 'text-fg-3',
                    )}
                  >
                    <span aria-hidden="true" className="h-2 w-2 rounded-full bg-current" />
                    <span role="status">{STATUS[server.status]}</span>
                  </button>
                )}
                <HoverTip content={HELP.provider} align="end">
                  <select
                    id="provider"
                    tabIndex={0}
                    aria-label="Local AI provider"
                    value={kind}
                    onChange={(e) => setKind(e.target.value as Server['kind'])}
                    className={FIELD}
                  >
                    <option value="none">None</option>
                    <option value="splash">{SERVER_LABEL.splash}</option>
                    <option value="llamacpp">{SERVER_LABEL.llamacpp}</option>
                  </select>
                </HoverTip>
              </div>
              {kind !== 'none' && addressOpen && (
                // once in use it stays, also when the server answers meanwhile
                <div className="flex items-center gap-2" onFocus={() => setShowAddress(true)}>
                  <Address url={config.server.url} onChange={(url) => void apply((c) => ({ ...c, server: { ...c.server, url } }))} />
                  <button
                    type="button"
                    tabIndex={0}
                    aria-label="Ask the server again"
                    onClick={server.refresh}
                    className="grid h-6 w-6 shrink-0 place-content-center rounded-md border border-border bg-surface text-fg-2 hover:text-fg-1"
                  >
                    <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M20 11a8 8 0 1 0-.6 4M20 4v7h-7" />
                    </svg>
                  </button>
                </div>
              )}
            </>
          )}

          {open === 'external' && (
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-2">
                <span className="w-12 shrink-0 text-caption text-fg-2">Address</span>
                <HoverTip content={HELP.externalAddress}>
                  <input
                    type="text"
                    tabIndex={0}
                    aria-label="External address"
                    spellCheck={false}
                    autoCapitalize="off"
                    autoCorrect="off"
                    placeholder="https://openrouter.ai/api"
                    defaultValue={config.external?.url ?? ''}
                    onBlur={(event) => void setExternalUrl(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') void setExternalUrl(event.currentTarget.value)
                      if (event.key === 'Escape') event.stopPropagation() // drops the typing, not the panel
                    }}
                    className={cn(FIELD, 'selectable min-w-0 flex-1')}
                  />
                </HoverTip>
              </div>
              <ExternalKeyRow config={config} status={external.status} onExternalKey={onExternalKey} />
              <div className="flex items-start gap-2">
                <span className="mt-0.5 w-12 shrink-0 text-caption text-fg-2">Models</span>
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
                  {externalModels.map((key) => (
                    <span key={key} className="flex items-center gap-1 rounded border border-external-line bg-external px-1.5 text-[11px] font-semibold">
                      {config.localModels[key]!.title}
                      <button
                        type="button"
                        tabIndex={0}
                        aria-label={`Remove ${config.localModels[key]!.title}`}
                        onClick={() => dropModel(key)}
                        className="grid h-3.5 w-3.5 place-content-center rounded text-fg-3 hover:text-warn"
                      >
                        <svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden="true">
                          <path d="M6 6l12 12M18 6L6 18" />
                        </svg>
                      </button>
                    </span>
                  ))}
                  <ExternalModelAdd listed={external.listed} onAdd={addModel} />
                </div>
              </div>
              <p className="m-0 text-caption text-fg-2">Your prompts and code go to this provider.</p>
              {problem && (
                <p role="alert" className="m-0 text-caption font-medium text-warn">
                  {problem}
                </p>
              )}
            </div>
          )}
        </Section>

        {(gate || activity.length > 0) && (
          <Section className="gap-1.5">
            <div className="flex items-center justify-between text-caption">
              <h2 className="m-0 font-semibold text-fg-2">Lately</h2>
              {activity.length > 0 && (
                <HoverTip content={HELP.activity} side="top" align="end">
                  <button type="button" tabIndex={0} onClick={onActivity} className={LINK}>
                    Show all
                  </button>
                </HoverTip>
              )}
            </div>
            <Recent records={activity} now={now} />
          </Section>
        )}
        {!gate && (
          <Section className="gap-1">
            <div>To install the gate, type this in Claude Code:</div>
            <pre className="selectable m-0 whitespace-pre-wrap break-all font-mono text-[11px] leading-4 text-fg-2">
              {INSTALL.map((line) => (
                <div key={line}>{line}</div>
              ))}
            </pre>
          </Section>
        )}

        <div className="hairline" />
        <footer className="flex items-center gap-3 px-3.5 py-2 text-caption">
          <HoverTip
            content={gate ? `${HELP.gateStatus} Version ${gate.version}, seen ${ago(gate.seenAt, now)}.` : HELP.gateStatus}
            side="top"
            align="start"
          >
            <div data-testid="gate" tabIndex={0} className="flex flex-1 items-center gap-1.5 rounded text-fg-2">
              <span aria-hidden="true" className={cn('h-2 w-2 rounded-full', seen ? 'bg-ok' : 'bg-warn')} />
              {!gate ? 'Gate not installed' : seen ? 'Gate active' : `Gate not seen for ${span(now - gate.seenAt)}`}
            </div>
          </HoverTip>
          <HoverTip content={HELP.phrases} side="top" align="end">
            <span tabIndex={0} className={LINK}>
              Phrases
            </span>
          </HoverTip>
          <HoverTip content={HELP.reset} side="top" align="end">
            <button type="button" tabIndex={0} onClick={() => void apply(reset)} className={LINK}>
              Reset
            </button>
          </HoverTip>
          <button type="button" tabIndex={0} onClick={onQuit} className={LINK}>
            Quit
          </button>
        </footer>
      </div>

      {dialog && (
        <SaveDialog
          config={config}
          missing={dialog}
          offered={offered ?? []}
          externalUsable={external.usable}
          onCancel={() => setDialog(null)}
          onConfirm={(choice) => void confirm(choice)}
        />
      )}
    </>
  )
}

/** The key field: a password written by the shell, never read back. */
function ExternalKeyRow({
  config,
  status,
  onExternalKey,
}: {
  config: Config
  status: ExternalState['status']
  onExternalKey: (key: string) => void
}) {
  const [draft, setDraft] = React.useState('')
  const keyFile = config.external?.keyFile ?? null
  const saved = status === 'ready' || status === 'down' || status === 'refused'
  const commit = () => {
    const key = draft.trim()
    setDraft('')
    if (key) onExternalKey(key)
  }
  return (
    <div className="flex items-center gap-2">
      <span className="w-12 shrink-0 text-caption text-fg-2">Key</span>
      {keyFile !== null ? (
        <span className="min-w-0 flex-1 truncate text-caption text-fg-2">from {keyFile}</span>
      ) : (
        <HoverTip content={HELP.externalKey}>
          <input
            type="password"
            tabIndex={0}
            aria-label="External key"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commit}
            onKeyDown={(event) => {
              if (event.key === 'Enter') commit()
              if (event.key === 'Escape') {
                event.stopPropagation() // drops the typing, not the panel
                setDraft('')
              }
            }}
            placeholder="the provider's key"
            className={cn(FIELD, 'min-w-0 flex-1')}
          />
        </HoverTip>
      )}
      {keyFile === null && saved && <span className="shrink-0 text-caption text-ok">saved</span>}
    </div>
  )
}

/** One field to type an id or pick it from the provider's suggestions. */
function ExternalModelAdd({ listed, onAdd }: { listed: Offered[] | null; onAdd: (id: string) => void }) {
  const [draft, setDraft] = React.useState('')
  const suggestions = (listed ?? []).slice(0, 200) // never the whole list
  return (
    <>
      <input
        type="text"
        tabIndex={0}
        aria-label="Add an external model"
        list="external-model-suggestions"
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            const id = draft.trim()
            if (id) onAdd(id)
            setDraft('')
          }
          if (event.key === 'Escape') {
            event.stopPropagation() // drops the typing, not the panel
            setDraft('')
          }
        }}
        placeholder="+ type or pick a model"
        className={cn(FIELD, 'h-[22px] min-w-0 flex-1 text-[11px]')}
      />
      <datalist id="external-model-suggestions">
        {suggestions.map((one) => (
          <option key={one.id} value={one.id} />
        ))}
      </datalist>
    </>
  )
}
