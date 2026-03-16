import type { InputHTMLAttributes } from 'react'
import { cn } from '@renderer/lib/utils'

export function Checkbox({
  className,
  ...props
}: InputHTMLAttributes<HTMLInputElement>): React.JSX.Element {
  return (
    <input
      type="checkbox"
      className={cn(
        'h-4 w-4 rounded border border-[color:var(--app-border-strong)] bg-[color:var(--app-card-strong)] text-sky-500 accent-sky-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500',
        className
      )}
      {...props}
    />
  )
}
