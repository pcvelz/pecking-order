// The table of the design: one row per Claude model, one active box per row.
import * as React from 'react'

import { FAMILY_LABEL, HELP } from '../../mod/hooks/generated/contracts.ts'
import { EFFORTS, FAMILIES } from '../../mod/hooks/lib/config.ts'
import type { Config, Effort, Family } from '../../mod/hooks/lib/types.ts'
import { cn } from './lib/utils'
import { HoverTip } from './ui/hover-tip'

const ROWS = [...FAMILIES].reverse() // the highest first

const LABEL = 'w-[52px] shrink-0'
const EFFORT_CELL = 'flex-1 basis-0'
const LOCAL_CELL = 'min-w-[54px] flex-1 basis-0'
// The fixed part: label, six effort cells and the gap to the local half.
const FIXED = 'sticky left-0 z-10 flex shrink-0'
/** With more models than this the local half scrolls under the fixed part, which then needs a background. */
export const FIT = 2

const SHORT: Record<Effort, string> = { none: 'none', low: 'low', medium: 'med', high: 'high', xhigh: 'xhi', max: 'max' }

type BoxState = 'active' | 'remembered' | 'off'

const MARK = {
  check: <path d="M20 6 9 17l-5-5" />,
  dash: <path d="M6 12h12" />,
}

function Box({
  half,
  state,
  missing,
  label,
  help,
  onPick,
}: {
  half: 'claude' | 'local'
  state: BoxState
  missing?: boolean
  label: string
  help: string
  onPick: () => void
}) {
  const active = state === 'active'
  return (
    <HoverTip content={help} side="top">
      <button
        type="button"
        role="radio"
        aria-label={label}
        aria-checked={active}
        data-state={state}
        data-missing={missing || undefined}
        tabIndex={active ? 0 : -1}
        onClick={onPick}
        className="group flex h-full w-full items-center justify-center focus-visible:outline-none"
      >
        <span
          aria-hidden="true"
          className={cn(
            'grid h-[18px] w-[18px] place-content-center rounded-[5px] border-[1.5px]',
            'group-focus-visible:outline group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-ring',
            state === 'off' &&
              cn('bg-surface group-hover:border-2', half === 'claude' ? 'border-claude-line' : 'border-local-line'),
            state === 'off' && missing && 'border-dashed border-fg-3 bg-transparent opacity-60',
            active && half === 'claude' && 'border-claude-solid bg-claude-solid text-on-solid',
            active && half === 'local' && 'border-local-solid bg-local-solid text-on-solid',
            (state === 'remembered' || (active && missing)) && 'border-grey bg-grey text-on-grey',
          )}
        >
          {state !== 'off' && (
            <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round">
              {active ? MARK.check : MARK.dash}
            </svg>
          )}
        </span>
      </button>
    </HoverTip>
  )
}

/** Arrows move the focus along a row; space, enter or a click picks. */
function moveFocus(event: React.KeyboardEvent<HTMLElement>) {
  const radios = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')]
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

function Title({
  name,
  title,
  fullName,
  missing,
  onRename,
}: {
  name: string
  title: string
  fullName: string
  missing: boolean
  onRename: (title: string) => void
}) {
  const [draft, setDraft] = React.useState<string | null>(null)
  const done = React.useRef(false)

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
        <HoverTip content={missing ? `${fullName} (not offered now)` : fullName} side="top">
          <button
            type="button"
            tabIndex={0}
            onClick={() => {
              done.current = false
              setDraft(title)
            }}
            className={cn('max-w-full truncate rounded px-0.5 font-semibold', missing ? 'text-fg-3 line-through' : 'text-fg-1')}
          >
            {title}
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
      {missing && <span className="sr-only">not offered now</span>}
    </div>
  )
}

export function Matrix({
  config,
  offered,
  onEffort,
  onLocal,
  onRename,
}: {
  config: Config
  /** keys of the models the server offers; null while that is not known */
  offered: string[] | null
  onEffort: (family: Family, effort: Effort) => void
  onLocal: (family: Family, model: string) => void
  onRename: (model: string, title: string) => void
}) {
  const local = config.server.kind !== 'none'
  const rows = config.profiles[config.profile].rows
  // A row can name a model that is no longer in the list: it still gets its column.
  const named = ROWS.map((family) => rows[family].local).filter((key): key is string => key !== null)
  const models = local ? [...new Set([...Object.keys(config.localModels), ...named])] : []
  const titleOf = (key: string) => (Object.hasOwn(config.localModels, key) ? config.localModels[key]!.title : key)
  const isMissing = (key: string) => !Object.hasOwn(config.localModels, key) || (offered !== null && !offered.includes(key))

  const fixed = cn(FIXED, local && 'pr-1.5', models.length > FIT && 'bg-bg')
  const claude = cn('bg-claude', local ? 'w-[168px]' : 'w-[292px]')

  return (
    <div data-testid="matrix-scroll" className="overflow-x-auto scroll-pl-[226px]">
      <div className={cn('flex flex-col', local ? 'min-w-full w-max' : 'w-max')}>
        <div className="flex text-[11px]">
          <div className={fixed}>
            <div className={LABEL} />
            <div className={cn(claude, 'rounded-t-lg pt-1 text-center font-semibold')}>Claude</div>
          </div>
          {local && (
            <div className="flex flex-1 justify-center rounded-t-lg bg-local pt-1 font-semibold">
              {/* stays in view when the models run past the panel */}
              <span className="sticky left-[234px] right-2 px-2">Local</span>
            </div>
          )}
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
            <div className="flex flex-1 bg-local">
              {models.map((key) => (
                <Title
                  key={key}
                  name={key}
                  title={titleOf(key)}
                  fullName={Object.hasOwn(config.localModels, key) ? config.localModels[key]!.id : key}
                  missing={isMissing(key)}
                  onRename={(title) => onRename(key, title)}
                />
              ))}
              {models.length === 0 && (
                <div className="flex h-6 min-w-[100px] flex-1 items-center justify-center text-[11px] text-fg-2">No models yet</div>
              )}
            </div>
          )}
        </div>

        {ROWS.map((family, index) => {
          const row = rows[family]
          const routed = local && row.local !== null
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
                <div className={cn('flex flex-1 bg-local', last && 'rounded-b-lg')}>
                  {models.map((key) => {
                    const missing = isMissing(key)
                    return (
                      <div key={key} className={LOCAL_CELL}>
                        <Box
                          half="local"
                          state={row.local === key ? 'active' : 'off'}
                          missing={missing}
                          label={titleOf(key)}
                          help={missing ? HELP.localMissing : HELP.localBox}
                          onPick={() => onLocal(family, key)}
                        />
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
