const color = (name) => `var(--${name})`

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.tsx'],
  theme: {
    extend: {
      colors: {
        bg: color('bg'),
        surface: color('surface'),
        border: color('border'),
        'fg-1': color('fg-1'),
        'fg-2': color('fg-2'),
        'fg-3': color('fg-3'),
        inverse: color('inverse'),
        'inverse-fg': color('inverse-fg'),
        ring: color('ring'),
        claude: color('claude-bg'),
        'claude-line': color('claude-line'),
        'claude-solid': color('claude-solid'),
        local: color('local-bg'),
        'local-line': color('local-line'),
        'local-solid': color('local-solid'),
        external: color('external-bg'),
        'external-line': color('external-line'),
        'external-solid': color('external-solid'),
        'blocked-line': color('blocked-line'),
        'blocked-solid': color('blocked-solid'),
        'on-blocked': color('on-blocked'),
        'on-solid': color('on-solid'),
        grey: color('grey'),
        'on-grey': color('on-grey'),
        warn: color('warn'),
        ok: color('ok'),
      },
      fontSize: {
        caption: ['12px', '16px'],
        body: ['13px', '18px'],
      },
    },
  },
}
