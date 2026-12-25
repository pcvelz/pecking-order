// The files the gate writes and the window only reads (mod/hooks/lib/activity.ts).
// Any of them can be missing or half-written: what does not fit is left out.
export type Entry = {
  at: number
  project: string
  family: string | null
  effort: string | null
  verdict: 'allow' | 'block' | 'local'
  text: string
}
export type Usage = { fiveHour: number | null; sevenDay: number | null; at: number }
export type Gate = { version: string; seenAt: number }

const object = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null

const text = (value: unknown) => (typeof value === 'string' ? value : null)
const number = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null)

/** Newest first, over all sessions. */
export function entries(records: unknown[]): Entry[] {
  return records
    .flatMap((record) => {
      const one = object(record)
      const at = number(one?.at)
      const verdict = one?.verdict
      if (!one || at === null || (verdict !== 'allow' && verdict !== 'block' && verdict !== 'local')) return []
      return [
        {
          at,
          verdict,
          project: text(one.project) ?? '',
          family: text(one.family),
          effort: text(one.effort),
          text: text(one.text) ?? '',
        } satisfies Entry,
      ]
    })
    .sort((a, b) => b.at - a.at)
}

export function usageFrom(record: unknown): Usage | null {
  const one = object(record)
  const at = number(one?.at)
  if (!one || at === null) return null
  return { at, fiveHour: number(one.fiveHour), sevenDay: number(one.sevenDay) }
}

export function gateFrom(record: unknown): Gate | null {
  const one = object(record)
  const seenAt = number(one?.seenAt)
  const version = text(one?.version)
  return seenAt === null || version === null ? null : { seenAt, version }
}

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

export function span(ms: number): string {
  if (ms < HOUR) return `${Math.floor(ms / MINUTE)} min`
  if (ms < DAY) return `${Math.floor(ms / HOUR)} h`
  const days = Math.floor(ms / DAY)
  return days === 1 ? '1 day' : `${days} days`
}

export const ago = (at: number, now: number) => (now - at < MINUTE ? 'just now' : `${span(now - at)} ago`)

export const SEEN_RECENTLY = DAY
