// From cc-switch (MIT), see THIRD_PARTY.md.

/**
 * Remembers whether the keyboard or the pointer was used last: keys that move
 * focus set data-keyboard on <html>, a mouse or touch press removes it.
 */
const NAVIGATION_KEYS = new Set([
  'Tab',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
])

export function initializeInputModality() {
  const root = document.documentElement
  window.addEventListener(
    'keydown',
    (event) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      if (NAVIGATION_KEYS.has(event.key)) root.dataset.keyboard = ''
    },
    true,
  )
  window.addEventListener(
    'pointerdown',
    () => {
      delete root.dataset.keyboard
    },
    true,
  )
}

/** Was the last action a keyboard one? */
export function isKeyboardModality() {
  return document.documentElement.hasAttribute('data-keyboard')
}
