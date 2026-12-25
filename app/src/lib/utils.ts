// From cc-switch (MIT), see THIRD_PARTY.md.
import { clsx, type ClassValue } from 'clsx'
import { extendTailwindMerge } from 'tailwind-merge'

// Tell tailwind-merge which font sizes are ours, or `text-body` counts as a colour.
const twMerge = extendTailwindMerge({ extend: { theme: { text: ['caption', 'body'] } } })

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
