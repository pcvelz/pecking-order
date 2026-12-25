import { FAMILY_LABEL } from '../../mod/hooks/generated/contracts.ts'
import type { Family } from '../../mod/hooks/lib/types.ts'
import { cn } from './lib/utils'
import { entries } from './records.ts'

const VERDICT = { allow: 'allowed', block: 'blocked', local: 'local' }

const time = (at: number) =>
  new Date(at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

const familyName = (family: string | null) =>
  family && Object.hasOwn(FAMILY_LABEL, family) ? FAMILY_LABEL[family as Family] : family

export function ActivityTab({ records }: { records: unknown[] }) {
  const list = entries(records)
  if (list.length === 0) return <p className="m-0 p-8 text-center text-fg-2">No subagent has been blocked yet.</p>
  return (
    <table className="selectable w-full border-collapse text-left">
      <thead className="sticky top-0 bg-bg">
        <tr className="border-b border-border text-fg-2">
          {['Time', 'Project', 'Asked', 'Result', 'Reason'].map((head) => (
            <th key={head} className="whitespace-nowrap px-2 py-2 font-medium first:pl-4">
              {head}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {list.map((entry, index) => (
          <tr key={`${entry.at}-${index}`} className="border-b border-border align-top">
            <td className="whitespace-nowrap py-2 pl-4 pr-2 tabular-nums text-fg-2">{time(entry.at)}</td>
            <td className="max-w-[120px] truncate px-2 py-2">{entry.project}</td>
            <td className="whitespace-nowrap px-2 py-2">
              {[familyName(entry.family), entry.effort].filter(Boolean).join(', ')}
            </td>
            <td
              className={cn(
                'px-2 py-2 font-semibold',
                entry.verdict === 'block' && 'text-warn',
                entry.verdict === 'local' && 'text-local-solid',
              )}
            >
              {VERDICT[entry.verdict]}
            </td>
            <td className="w-full py-2 pl-2 pr-4">{entry.text}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
