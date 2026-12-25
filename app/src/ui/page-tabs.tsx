// From cc-switch (MIT), see THIRD_PARTY.md. Changed: a help text per tab; the
// second-level size, the trailing slot and disabled tabs are left out.
import * as React from 'react'

import { cn } from '../lib/utils'
import { HoverTip } from './hover-tip'
import { TabUnderline, useSlidingIndicator } from './sliding-indicator'

export interface PageTabItem<T extends string> {
  value: T
  label: string
  help?: string
}

export interface PageTabsProps<T extends string> {
  items: PageTabItem<T>[]
  value: T
  onValueChange: (value: T) => void
  'aria-label': string
  /** Gives each tab an id, so the panel can point back with aria-labelledby. */
  idPrefix?: string
  controls?: string
}

export function PageTabs<T extends string>({
  items,
  value,
  onValueChange,
  idPrefix,
  controls,
  ...rest
}: PageTabsProps<T>) {
  const refs = React.useRef<Partial<Record<T, HTMLButtonElement | null>>>({})
  const indicator = useSlidingIndicator<HTMLDivElement>('[aria-selected="true"]', value)

  const onKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    const index = items.findIndex((item) => item.value === value)
    let next = -1
    if (event.key === 'ArrowRight') next = (index + 1) % items.length
    else if (event.key === 'ArrowLeft') next = (index - 1 + items.length) % items.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = items.length - 1
    if (next < 0) return
    event.preventDefault()
    const target = items[next]!.value
    onValueChange(target)
    refs.current[target]?.focus()
  }

  return (
    <div className="flex h-9 items-end border-b border-border px-4">
      <div ref={indicator.ref} role="tablist" aria-label={rest['aria-label']} className="relative flex h-full items-end gap-4">
        <TabUnderline rect={indicator.rect} animate={indicator.animate} className="-bottom-px" />
        {items.map((item) => {
          const selected = item.value === value
          return (
            <HoverTip key={item.value} content={item.help}>
              <button
                ref={(element) => {
                  refs.current[item.value] = element
                }}
                type="button"
                role="tab"
                id={idPrefix ? `${idPrefix}-${item.value}` : undefined}
                aria-selected={selected}
                aria-controls={controls}
                tabIndex={selected ? 0 : -1}
                onClick={() => onValueChange(item.value)}
                onKeyDown={onKeyDown}
                className={cn(
                  '-mb-px h-full whitespace-nowrap border-b-2 border-transparent px-0.5 text-body',
                  selected ? 'font-semibold text-fg-1' : 'font-medium text-fg-2 hover:text-fg-1',
                )}
              >
                {item.label}
              </button>
            </HoverTip>
          )
        })}
      </div>
    </div>
  )
}
