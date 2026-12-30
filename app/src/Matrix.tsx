// The table of the design: one row per Claude model, one active box per row.
import * as React from 'react'

import { FAMILY_LABEL, HELP } from '../../mod/hooks/generated/contracts.ts'
import { EFFORTS, FAMILIES, callerRowFor, externalOn } from '../../mod/hooks/lib/config.ts'
import type { Config, Effort, Family, LocalModel } from '../../mod/hooks/lib/types.ts'
import { cn } from './lib/utils'
import { HoverTip } from './ui/hover-tip'

const ROWS = [...FAMILIES].reverse() // the highest first

const LABEL = 'w-[52px] shrink-0'
const EFFORT_CELL = 'flex-1 basis-0'
// No width of its own: a long name must not make its column wider than the boxes below it.
const LOCAL_CELL = 'w-0 min-w-[54px] flex-1 basis-0'
const COLUMN = 59
// The fixed part: label, six effort cells and the gap to the model half.
const FIXED = 'sticky left-0 z-10 flex shrink-0'
/** The panel grows with the models up to this many. With more they scroll under the fixed part, which
 * then needs a background. */
export const FIT = 5

const SHORT: Record<Effort, string> = { none: 'none', low: 'low', medium: 'med', high: 'high', xhigh: 'xhi', max: 'max' }

// waiting: the row's model, ticked but not in use: its server is down and Claude stands in.
type BoxState = 'active' | 'waiting' | 'remembered' | 'off' | 'blocked'
type Half = 'claude' | 'local' | 'external'

const MARK = {
  check: <path d="M20 6 9 17l-5-5" />,
  dash: <path d="M6 12h12" />,
  cross: <path d="M6 6l12 12M18 6L6 18" />,
}

function Box({
  half,
  state,
  missing,
  label,
  help,
  onPick,
  role = 'radio',
  tabIndex,
}: {
  half: Half
  state: BoxState
  missing?: boolean
  label: string
  help: string
  onPick: () => void
  /** checkboxes: the caller rows below the separator; radios: the Claude rows above */
  role?: 'radio' | 'checkbox'
  /** caller boxes are all tab stops; a radio row keeps one stop on its active box */
  tabIndex?: number
}) {
  const active = state === 'active'
  const line = { claude: 'border-claude-line', local: 'border-local-line', external: 'border-external-line' }[half]
  return (
    <HoverTip content={help} side="top">
      <button
        type="button"
        role={role}
        aria-label={label}
        aria-checked={active}
        data-state={state}
        data-missing={missing || undefined}
        tabIndex={tabIndex ?? (active ? 0 : -1)}
        onClick={onPick}
        className="group flex h-full w-full items-center justify-center focus-visible:outline-none"
      >
        <span
          aria-hidden="true"
          className={cn(
            'grid h-[18px] w-[18px] place-content-center rounded-[5px] border-[1.5px]',
            'group-focus-visible:outline group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-ring',
            state === 'off' && cn('bg-surface group-hover:border-2', line),
            state === 'off' && missing && 'border-dashed border-fg-3 bg-transparent opacity-60',
            active && half === 'claude' && 'border-claude-solid bg-claude-solid text-on-solid',
            active && half === 'local' && 'border-local-solid bg-local-solid text-on-solid',
            active && half === 'external' && 'border-external-solid bg-external-solid text-on-solid',
            state === 'blocked' && 'border-blocked-solid bg-blocked-solid text-on-blocked',
            (state === 'remembered' || state === 'waiting' || (active && missing)) && 'border-grey bg-grey text-on-grey',
          )}
        >
          {state !== 'off' && (
            <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round">
              {active || state === 'waiting' ? MARK.check : state === 'blocked' ? MARK.cross : MARK.dash}
            </svg>
          )}
        </span>
      </button>
    </HoverTip>
  )
}

/** Arrows move the focus along a row; space, enter or a click picks. */
function moveFocus(event: React.KeyboardEvent<HTMLElement>) {
  const radios = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"], [role="checkbox"]')]
  const at = radios.indexOf(event.target as HTMLElement)
  if (at < 0) return
  const next = {
    ArrowRight: at + 1,
    ArrowDown: at + 1,
    ArrowLeft: at - 1,
    ArrowUp: at - 1,
    Home: 0,
    End: radios.length - 1,
  }[event.key]
  if (next === undefined) return
  event.preventDefault()
  radios[(next + radios.length) % radios.length]!.focus()
}

// The panel is for all projects: it does not say whether the folder rule
// applies here. It shows that something was set, and the hover text says what.
const onlyInTip = (model: LocalModel) =>
  `${model.id} - runs only in: ${model.onlyIn!.join(', ')}. In other folders the greyed box is used, ` +
  `unless you type "agents on ${model.title}" there. Set in config.json.`

// The caller rows below the separator keep their help strings here.
const callerClaudeLabel = (caller: string, family: string) => `${caller} call ${family}`
const callerClaudeHelp = (caller: string, family: string, allowed: boolean) =>
  allowed
    ? `${caller} may call Claude ${family}. Click to block it.`
    : `${caller} may not call Claude ${family}. Click to allow it.`
const callerModelLabel = (caller: string, target: string) => `${caller} use ${target}`
const callerModelHelp = (caller: string, target: string, allowed: boolean) =>
  allowed
    ? `${caller} may use ${target}. Click to block it.`
    : `${caller} may not use ${target}. Click to allow it.`

function Title({
  name,
  model,
  missing,
  offline = false,
  onRename,
}: {
  name: string
  model: LocalModel | null // null: the model is gone from the list
  missing: boolean
  /** the model's server does not respond */
  offline?: boolean
  onRename: (title: string) => void
}) {
  const [draft, setDraft] = React.useState<string | null>(null)
  const done = React.useRef(false)
  const title = model?.title ?? name
  const fullName = model?.id ?? name
  const why = offline && model ? 'server not responding' : 'not offered now'

  const finish = (keep: boolean) => {
    if (done.current) return
    done.current = true
    const next = draft?.trim()
    setDraft(null)
    if (keep && next && next !== title) onRename(next)
  }

  return (
    <div data-model={name} className={cn(LOCAL_CELL, 'flex h-6 flex-col items-center justify-center px-0.5 text-[11px]')}>
      {draft === null ? (
        <HoverTip content={model?.onlyIn ? onlyInTip(model) : missing ? `${fullName} (${why})` : fullName} side="top">
          <button
            type="button"
            tabIndex={0}
            onClick={() => {
              done.current = false
              setDraft(title)
            }}
            className={cn('flex max-w-full items-center gap-px truncate rounded font-semibold', missing ? 'text-fg-3 line-through' : 'text-fg-1')}
          >
            {model?.onlyIn !== undefined && (
              <svg data-testid="only-in" aria-hidden="true" viewBox="0 0 24 24" width="8" height="8" className="shrink-0 text-fg-3" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinejoin="round">
                <path d="M3 6h6l2 3h10v10H3z" />
              </svg>
            )}
            <span className="truncate">{title}</span>
          </button>
        </HoverTip>
      ) : (
        <input
          aria-label="Short name"
          tabIndex={0}
          autoFocus
          value={draft}
          onFocus={(event) => event.target.select()}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => finish(true)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') finish(true)
            if (event.key === 'Escape') {
              event.stopPropagation() // it ends the typing, not the panel
              finish(false)
            }
          }}
          className="w-full min-w-0 rounded border border-local-line bg-surface px-1 text-center font-semibold"
        />
      )}
      {missing && <span className="sr-only">{why}</span>}
    </div>
  )
}

export function Matrix({
  config,
  offered,
  externalReady,
  offline = false,
  onEffort,
  onLocal,
  onExternal,
  onRename,
  onCallerClaude,
  onCallerModel,
}: {
  config: Config
  /** keys of the models the local server offers; null while that is not known */
  offered: string[] | null
  /** whether the external provider can be used: address allowed and key there */
  externalReady: boolean
  /** the local server does not respond */
  offline?: boolean
  onEffort: (family: Family, effort: Effort) => void
  onLocal: (family: Family, model: string) => void
  onExternal: (family: Family, model: string) => void
  onRename: (model: string, title: string) => void
  /** may this non-Claude model call that Claude family */
  onCallerClaude: (callerKey: string, family: Family, allowed: boolean) => void
  /** may this non-Claude model route to that localModels target */
  onCallerModel: (callerKey: string, targetKey: string, allowed: boolean) => void
}) {
  const local = config.server.kind !== 'none'
  const external = externalOn(config)
  const rows = config.profiles[config.profile].rows
  // A row can name a model that is no longer in the list: it still gets its column.
  const named = ROWS.flatMap((family) => [rows[family].local, rows[family].external ?? null]).filter(
    (key): key is string => key !== null,
  )
  const isExternal = (key: string) => config.localModels[key]?.external === true
  const models = (externalOne: boolean) =>
    local || external
      ? [...new Set([...Object.keys(config.localModels).filter((key) => isExternal(key) === externalOne), ...named.filter((key) => isExternal(key) === externalOne)])]
      : []
  const localModels = models(false)
  const externalModels = external ? models(true) : []
  const modelOf = (key: string) => (Object.hasOwn(config.localModels, key) ? config.localModels[key]! : null)
  const isMissing = (key: string) =>
    modelOf(key) === null || (isExternal(key) ? !externalReady : offered !== null && !offered.includes(key))

  const anyHalf = local || external
  const count = localModels.length + externalModels.length
  const fixed = cn(FIXED, anyHalf && 'pr-1.5', count > FIT && 'bg-bg')
  const claude = cn('bg-claude', anyHalf ? 'w-[168px]' : 'w-[292px]')
  // Each half is as wide as its columns, in every line of the table alike.
  const half = (columns: number) => {
    const wide = Math.max(1, columns)
    return { flex: `${wide} 1 0px`, minWidth: columns === 0 ? 100 : wide * COLUMN }
  }
  const localHalf = half(localModels.length)
  const externalHalf = half(externalModels.length)
  const gap = local && 'ml-1.5'
  // One row per non-Claude caller, local ones first, below the separator.
  const callers = [...(local ? localModels : []), ...(external ? externalModels : [])]
  // A column of one is too narrow for both words; several have room.
  const down = (
    <>
      <span className={cn(localModels.length === 1 && 'sr-only')}>Local{localModels.length !== 1 && ' · '}</span>
      <span className="text-warn">offline</span>
    </>
  )
  const halfHeader = (name: 'Local' | 'External') => (
    <div
      style={name === 'Local' ? localHalf : externalHalf}
      className={cn('flex justify-center rounded-t-lg pt-1 font-semibold', name === 'Local' ? 'bg-local' : cn('bg-external', gap))}
    >
      {/* stays in view when the models run past the panel */}
      <span className={cn('sticky left-[234px] right-2 whitespace-nowrap', name === 'Local' && offline ? 'px-0.5' : 'px-2')}>
        {name === 'Local' && offline ? down : name}
      </span>
    </div>
  )

  return (
    <div data-testid="matrix-scroll" className={cn('scroll-pl-[226px]', count > FIT ? 'overflow-x-auto' : 'overflow-hidden')}>
      <div className={cn('flex flex-col', anyHalf ? 'min-w-full w-max' : 'w-max')}>
        <div className="flex text-[11px]">
          <div className={fixed}>
            <div className={LABEL} />
            <div className={cn(claude, 'rounded-t-lg pt-1 text-center font-semibold')}>Claude</div>
          </div>
          {local && halfHeader('Local')}
          {external && halfHeader('External')}
        </div>

        <div className="flex">
          <div className={fixed}>
            <div className={LABEL} />
            <div className={cn(claude, 'flex')}>
              {EFFORTS.map((effort) => (
                <div key={effort} className={cn(EFFORT_CELL, 'flex h-6 items-center justify-center text-[10.5px] text-fg-2')}>
                  {SHORT[effort]}
                </div>
              ))}
            </div>
          </div>
          {local && (
            <div style={localHalf} className="flex bg-local">
              {localModels.map((key) => (
                <Title key={key} name={key} model={modelOf(key)} missing={isMissing(key)} offline={offline} onRename={(title) => onRename(key, title)} />
              ))}
              {localModels.length === 0 && (
                <div className="flex h-6 min-w-[100px] flex-1 items-center justify-center text-[11px] text-fg-2">No models yet</div>
              )}
            </div>
          )}
          {external && (
            <div style={externalHalf} className={cn('flex bg-external', gap)}>
              {externalModels.map((key) => (
                <Title key={key} name={key} model={modelOf(key)} missing={isMissing(key)} onRename={(title) => onRename(key, title)} />
              ))}
              {externalModels.length === 0 && (
                <div className="flex h-6 min-w-[100px] flex-1 items-center justify-center text-[11px] text-fg-2">No models yet</div>
              )}
            </div>
          )}
        </div>

        {ROWS.map((family, index) => {
          const row = rows[family]
          const extKey = row.external ?? null
          const extApplies = external && extKey !== null && modelOf(extKey)?.external === true
          const localApplies = !extApplies && row.local !== null
          const standInOn = config.profiles[config.profile].claudeWhenOffline === true
          // The server is down and the gate lets Claude stand in for this row's local model.
          const standIn =
            offline &&
            standInOn &&
            local &&
            !extApplies &&
            row.local !== null &&
            modelOf(row.local) !== null &&
            !isExternal(row.local) &&
            !(row.blocked ?? []).includes(row.local)
          const routed = extApplies || (local && localApplies && !standIn)
          const last = index === ROWS.length - 1
          return (
            <div key={family} role="radiogroup" aria-label={FAMILY_LABEL[family]} onKeyDown={moveFocus} className="flex h-[27px]">
              <div className={fixed}>
                <div className={cn(LABEL, 'flex items-center font-semibold')}>{FAMILY_LABEL[family]}</div>
                <div className={cn(claude, 'flex', last && 'rounded-b-lg')}>
                  {EFFORTS.map((effort) => {
                    const state: BoxState = row.effort !== effort ? 'off' : routed ? 'remembered' : 'active'
                    const help =
                      state === 'remembered' ? HELP.claudeBoxGrey : effort === 'none' ? HELP.effortNone : HELP.claudeBox
                    return (
                      <div key={effort} className={EFFORT_CELL}>
                        <Box half="claude" state={state} label={effort} help={help} onPick={() => onEffort(family, effort)} />
                      </div>
                    )
                  })}
                </div>
              </div>
              {local && (
                <div style={localHalf} className={cn('flex bg-local', last && 'rounded-b-lg')}>
                  {localModels.map((key) => {
                    const missing = isMissing(key)
                    const blockedNow = (row.blocked ?? []).includes(key)
                    const state: BoxState = blockedNow
                      ? 'blocked'
                      : row.local === key
                        ? extApplies
                          ? 'remembered'
                          : standIn
                            ? 'waiting'
                            : 'active'
                        : 'off'
                    const title = modelOf(key)?.title ?? key
                    const help = blockedNow
                      ? HELP.localBoxBlocked
                      : offline && modelOf(key) !== null
                        ? standInOn
                          ? HELP.localOfflineClaude
                          : HELP.localOffline
                        : missing
                          ? HELP.localMissing
                          : state === 'active'
                            ? HELP.localBoxOn
                            : HELP.localBox
                    return (
                      <div key={key} className={LOCAL_CELL}>
                        <Box
                          half="local"
                          state={state}
                          missing={missing}
                          label={blockedNow ? `${title} blocked` : title}
                          help={help}
                          onPick={() => onLocal(family, key)}
                        />
                      </div>
                    )
                  })}
                </div>
              )}
              {external && (
                <div style={externalHalf} className={cn('flex bg-external', gap, last && 'rounded-b-lg')}>
                  {externalModels.map((key) => {
                    const missing = isMissing(key)
                    const blockedNow = (row.blocked ?? []).includes(key)
                    const state: BoxState = blockedNow
                      ? 'blocked'
                      : extApplies && row.external === key
                        ? 'active'
                        : row.external === key
                          ? 'remembered'
                          : 'off'
                    const title = modelOf(key)?.title ?? key
                    return (
                      <div key={key} className={LOCAL_CELL}>
                        <Box
                          half="external"
                          state={state}
                          missing={missing}
                          label={blockedNow ? `${title} blocked` : title}
                          help={blockedNow ? HELP.externalBoxBlocked : missing ? HELP.externalMissing : state === 'active' ? HELP.externalBoxOn : HELP.externalBox}
                          onPick={() => onExternal(family, key)}
                        />
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )
        })}

        {callers.length > 0 && (
          <>
            <div className="hairline my-1.5" />

            <div className="flex h-[24px] items-center text-[10px] text-fg-2">
              <div className={fixed}>
                <div className={LABEL} />
                <div className={cn(claude, 'flex rounded-t-lg pt-0.5 font-medium')}>
                  {FAMILIES.map((family) => (
                    <div key={family} className="flex-1 basis-0 text-center">
                      {FAMILY_LABEL[family]}
                    </div>
                  ))}
                </div>
              </div>
              {local && (
                <div style={localHalf} className="flex rounded-t-lg bg-local pt-0.5 font-medium">
                  {localModels.map((key) => (
                    <div key={key} className={cn(LOCAL_CELL, 'flex h-6 items-center justify-center truncate text-[11px] font-semibold')}>
                      {modelOf(key)?.title ?? key}
                    </div>
                  ))}
                </div>
              )}
              {external && (
                <div style={externalHalf} className={cn('flex rounded-t-lg bg-external pt-0.5 font-medium', gap)}>
                  {externalModels.map((key) => (
                    <div key={key} className={cn(LOCAL_CELL, 'flex h-6 items-center justify-center truncate text-[11px] font-semibold')}>
                      {modelOf(key)?.title ?? key}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {callers.map((callerKey, index) => {
              const callerModel = modelOf(callerKey)
              const callerTitle = callerModel?.title ?? callerKey
              const callerExternal = isExternal(callerKey)
              const allowed = callerRowFor(config, callerKey)
              const last = index === callers.length - 1
              return (
                <div
                  key={callerKey}
                  data-testid={`caller-${callerKey}`}
                  role="group"
                  aria-label={callerTitle}
                  onKeyDown={moveFocus}
                  className="flex h-[29px]"
                >
                  <div className={fixed}>
                    <div className={LABEL}>
                      <span
                        className="whitespace-nowrap text-[11px] font-semibold tracking-tight"
                        style={{ color: callerExternal ? 'var(--external-line)' : 'var(--local-line)' }}
                      >
                        {callerTitle}
                      </span>
                    </div>
                    <div className={cn(claude, 'flex', last && 'rounded-b-lg')}>
                      {FAMILIES.map((family) => {
                        const on = allowed.claude.includes(family)
                        const name = FAMILY_LABEL[family]
                        return (
                          <div key={family} className="flex flex-1 basis-0">
                            <Box
                              half="claude"
                              role="checkbox"
                              tabIndex={0}
                              state={on ? 'active' : 'blocked'}
                              label={callerClaudeLabel(callerTitle, name)}
                              help={callerClaudeHelp(callerTitle, name, on)}
                              onPick={() => onCallerClaude(callerKey, family, !on)}
                            />
                          </div>
                        )
                      })}
                    </div>
                  </div>
                  {local && (
                    <div style={localHalf} className={cn('flex bg-local', last && 'rounded-b-lg')}>
                      {localModels.map((targetKey) => {
                        const on = allowed.models.includes(targetKey)
                        const targetTitle = modelOf(targetKey)?.title ?? targetKey
                        return (
                          <div key={targetKey} className={LOCAL_CELL}>
                            <Box
                              half="local"
                              role="checkbox"
                              tabIndex={0}
                              state={on ? 'active' : 'blocked'}
                              label={callerModelLabel(callerTitle, targetTitle)}
                              help={callerModelHelp(callerTitle, targetTitle, on)}
                              onPick={() => onCallerModel(callerKey, targetKey, !on)}
                            />
                          </div>
                        )
                      })}
                    </div>
                  )}
                  {external && (
                    <div style={externalHalf} className={cn('flex bg-external', gap, last && 'rounded-b-lg')}>
                      {externalModels.map((targetKey) => {
                        const on = allowed.models.includes(targetKey)
                        const targetTitle = modelOf(targetKey)?.title ?? targetKey
                        return (
                          <div key={targetKey} className={LOCAL_CELL}>
                            <Box
                              half="external"
                              role="checkbox"
                              tabIndex={0}
                              state={on ? 'active' : 'blocked'}
                              label={callerModelLabel(callerTitle, targetTitle)}
                              help={callerModelHelp(callerTitle, targetTitle, on)}
                              onPick={() => onCallerModel(callerKey, targetKey, !on)}
                            />
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            })}
          </>
        )}
      </div>
    </div>
  )
}
