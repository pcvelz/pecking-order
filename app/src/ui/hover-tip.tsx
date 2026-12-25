// From cc-switch (MIT), see THIRD_PARTY.md. Changed: a short delay, so a tip does
// not pop up over the grid while the pointer crosses it.
import * as React from 'react'

import { isKeyboardModality } from '../lib/inputModality'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './tooltip'

export interface HoverTipProps {
  /** The tip. When empty the child is rendered as it is. */
  content?: React.ReactNode
  /** One focusable element that takes a ref. */
  children: React.ReactElement
  side?: 'top' | 'bottom' | 'left' | 'right'
  align?: 'start' | 'center' | 'end'
}

/** Radix skips opening on focus when the event is defaultPrevented. */
function keepClosedUnlessKeyboard(event: React.FocusEvent) {
  if (!isKeyboardModality()) event.preventDefault()
}

/**
 * A tip on hover, and on focus when it came from the keyboard: a dialog that
 * hands focus back to its button must not leave the tip standing there.
 */
export function HoverTip({ content, children, side = 'bottom', align = 'center' }: HoverTipProps) {
  if (content === undefined || content === null || content === '') return children
  return (
    <TooltipProvider delayDuration={450} skipDelayDuration={0}>
      <Tooltip disableHoverableContent>
        <TooltipTrigger asChild onFocus={keepClosedUnlessKeyboard}>
          {children}
        </TooltipTrigger>
        <TooltipContent side={side} align={align} className="pointer-events-none">
          {content}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}
