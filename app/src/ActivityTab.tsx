// What the gate did lately: three lines in the panel, all of it behind "Activity".
import { FAMILY_LABEL } from '../../mod/hooks/generated/contracts.ts'
import type { Family } from '../../mod/hooks/lib/types.ts'
import { cn } from './lib/utils'
import { ago, entries, type Entry } from './records.ts'
import { HoverTip } from './ui/hover-tip'

const VERDICT = { allow: 'allowed', block: 'blocked', local: 'local' }
const DOT = { allow: 'bg-fg-3', block: 'bg-warn', local: 'bg-local-solid' }

const familyName = (family: string | null) =>
  family && Object.hasOwn(FAMILY_LABEL, family) ? FAMILY_LABEL[family as Family] : family

/** "Fable subagents are off." or "Haiku sent to Qwen4." */
const what = (entry: Entry) => {
  const text = entry.text.replace(/^Blocked: /, '')
  const name = familyName(entry.family)
  return entry.verdict === 'local' && name ? text.replace(/^Sent /, `${name} sent `) : text
}

/** The newest few, one line each. */
export function Recent({ records, now, count = 3 }: { records: unknown[]; now: number; count?: number }) {
  const list = entries(records).slice(0, count)
  if (list.length === 0) return <p className="m-0 text-fg-3">No subagent has been blocked yet.</p>
  return (
    <ul className="m-0 flex list-none flex-col gap-1 p-0">
      {list.map((entry, index) => (
        <HoverTip key={`${entry.at}-${index}`} content={`${entry.project}: ${entry.text}`} side="top">
          <li tabIndex={0} className="flex items-center gap-2 rounded">
            <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', DOT[entry.verdict])} />
            <span className="sr-only">{VERDICT[entry.verdict]}</span>
            <span className="min-w-0 flex-1 truncate">{what(entry)}</span>
            <span className="shrink-0 tabular-nums text-fg-3">{ago(entry.at, now)}</span>
          </li>
        </HoverTip>
      ))}
    </ul>
  )
}

export function ActivityTab({ records, now, onBack }: { records: unknown[]; now: number; onBack: () => void }) {
  return (
    <>
      <header className="flex items-center gap-2 px-3.5 py-2.5">
        <button type="button" tabIndex={0} autoFocus aria-label="Back" onClick={onBack} className="grid h-6 w-6 place-content-center rounded-md text-fg-2 hover:text-fg-1">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m15 18-6-6 6-6" />
          </svg>
        </button>
        <h2 className="m-0 text-body font-semibold">Activity</h2>
      </header>
      <div className="hairline" />
      <All records={records} now={now} />
    </>
  )
}

function All({ records, now }: { records: unknown[]; now: number }) {
  const list = entries(records)
  if (list.length === 0) return <p className="m-0 px-3.5 py-8 text-center text-fg-2">No subagent has been blocked yet.</p>
  return (
    <ul className="selectable m-0 flex max-h-[380px] list-none flex-col gap-2.5 overflow-y-auto px-3.5 py-3">
      {list.map((entry, index) => (
        <li key={`${entry.at}-${index}`} className="flex gap-2">
          <span className={cn('mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full', DOT[entry.verdict])} />
          <div className="min-w-0 flex-1">
            <div>{what(entry)}</div>
            <div className="truncate text-caption text-fg-3">
              {[VERDICT[entry.verdict], familyName(entry.family), entry.effort, entry.project, ago(entry.at, now)]
                .filter(Boolean)
                .join(' · ')}
            </div>
          </div>
        </li>
      ))}
    </ul>
  )
}
