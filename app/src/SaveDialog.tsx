// Save needs a local model for a row that has none it can use. The person picks;
// nothing is chosen for them.
import * as React from 'react'

import { FAMILY_LABEL } from '../../mod/hooks/generated/contracts.ts'
import type { Config, Family } from '../../mod/hooks/lib/types.ts'

export type Choice = Partial<Record<Family, string>>

const BUTTON = 'rounded-md border border-border px-3 py-1.5 font-medium disabled:opacity-40'

export function SaveDialog({
  config,
  missing,
  offered,
  externalUsable,
  onCancel,
  onConfirm,
}: {
  config: Config
  missing: Family[]
  offered: string[]
  externalUsable: boolean
  onCancel: () => void
  onConfirm: (choice: Choice) => void
}) {
  const [choice, setChoice] = React.useState<Choice>({})
  const ref = React.useRef<HTMLDivElement>(null)
  const problem =
    config.server.kind === 'none' && !externalUsable
      ? 'Pick a provider first, under Providers.'
      : offered.length === 0
        ? 'No model is offered now.'
        : null
  const complete = !problem && missing.every((family) => choice[family] && offered.includes(choice[family]!))

  React.useEffect(() => {
    ref.current?.querySelector<HTMLElement>('select, button')?.focus()
  }, [])

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.stopPropagation() // it closes the dialog, not the panel
      onCancel()
    }
    if (event.key !== 'Tab') return
    // the focus stays inside
    const stops = [...ref.current!.querySelectorAll<HTMLElement>('select, button:not(:disabled)')]
    const edge = event.shiftKey ? stops[0] : stops.at(-1)
    if (document.activeElement === edge) {
      event.preventDefault()
      ;(event.shiftKey ? stops.at(-1) : stops[0])?.focus()
    }
  }

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-4">
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby="save-dialog-title"
        onKeyDown={onKeyDown}
        className="w-full rounded-xl border border-border bg-surface p-4 shadow-2xl"
      >
        <h2 id="save-dialog-title" className="m-0 text-[15px] font-semibold">
          Save needs a local model
        </h2>
        <p className="mb-3 mt-1.5 text-fg-2">Pick the local model these subagents run on.</p>
        {problem ? (
          <p className="m-0 font-medium">{problem}</p>
        ) : (
          missing.map((family) => (
            <label key={family} className="mb-2 flex items-center gap-3">
              <span className="w-16 font-semibold">{FAMILY_LABEL[family]}</span>
              <select
                tabIndex={0}
                value={choice[family] ?? ''}
                onChange={(event) => setChoice({ ...choice, [family]: event.target.value })}
                className="min-w-0 flex-1 rounded-md border border-border bg-surface px-2 py-1"
              >
                <option value="">Pick a model</option>
                {offered.map((key) => (
                  <option key={key} value={key}>
                    {config.localModels[key]!.title}
                  </option>
                ))}
              </select>
            </label>
          ))
        )}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" tabIndex={0} className={BUTTON} onClick={onCancel}>
            Cancel
          </button>
          {!problem && (
            <button
              type="button"
              tabIndex={0}
              className={`${BUTTON} border-fg-1 bg-fg-1 text-bg`}
              disabled={!complete}
              onClick={() => onConfirm(choice)}
            >
              Turn Save on
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
