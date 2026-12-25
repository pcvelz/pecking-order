// From cc-switch (MIT), see THIRD_PARTY.md. Only what the tabs use: the sliding underline.
import * as React from 'react'

import { cn } from '../lib/utils'

interface IndicatorRect {
  x: number
  width: number
}

/**
 * Measures the selected child (the one the selector hits) so a bar can slide to it.
 * The container needs position: relative. No transition before the first measure,
 * or the bar flies in from the left when the window opens.
 */
export function useSlidingIndicator<T extends HTMLElement>(selector: string, value: unknown) {
  const ref = React.useRef<T>(null)
  const [rect, setRect] = React.useState<IndicatorRect | null>(null)
  const [animate, setAnimate] = React.useState(false)

  React.useLayoutEffect(() => {
    const container = ref.current
    if (!container) return
    const measure = () => {
      const target = container.querySelector<HTMLElement>(selector)
      const next = target ? { x: target.offsetLeft, width: target.offsetWidth } : null
      setRect((prev) => (prev && next && prev.x === next.x && prev.width === next.width ? prev : next))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(container)
    for (const child of Array.from(container.children)) observer.observe(child)
    return () => observer.disconnect()
  }, [selector, value])

  React.useEffect(() => {
    if (!rect || animate) return
    const frame = requestAnimationFrame(() => setAnimate(true))
    return () => cancelAnimationFrame(frame)
  }, [rect, animate])

  return { ref, rect, animate }
}

/** The underline of the tabs: along the bottom edge, only position and width move. */
export function TabUnderline({
  rect,
  animate,
  className,
}: {
  rect: IndicatorRect | null
  animate: boolean
  className?: string
}) {
  if (!rect) return null
  return (
    <span
      aria-hidden="true"
      className={cn(
        'pointer-events-none absolute bottom-0 left-0 h-0.5 rounded-full bg-fg-1',
        animate && 'transition-[transform,width] duration-200 ease-out motion-reduce:transition-none',
        className,
      )}
      style={{ transform: `translateX(${rect.x}px)`, width: rect.width }}
    />
  )
}
