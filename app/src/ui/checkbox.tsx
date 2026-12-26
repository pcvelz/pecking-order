// From cc-switch (MIT), see THIRD_PARTY.md. Changed: the half-checked state is left out.
import * as React from 'react'

import { cn } from '../lib/utils'

interface CheckboxProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> {
  onCheckedChange?: (checked: boolean) => void
}

const Checkbox = React.forwardRef<HTMLInputElement, CheckboxProps>(
  ({ className, onChange, onCheckedChange, ...props }, ref) => (
    <input
      {...props}
      ref={ref}
      type="checkbox"
      onChange={(event) => {
        onChange?.(event)
        onCheckedChange?.(event.target.checked)
      }}
      className={cn('ui-checkbox', className)}
    />
  ),
)

Checkbox.displayName = 'Checkbox'

export { Checkbox }
export type { CheckboxProps }
