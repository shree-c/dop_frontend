import type { InputHTMLAttributes } from 'react'
import { cn } from '@renderer/lib/utils'

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>): React.JSX.Element {
  return (
    <input
      className={cn(
        'flex h-10 w-full rounded-md border border-[color:var(--app-border)] bg-[color:var(--app-card-strong)] px-3 py-2 text-sm text-[color:var(--app-text)] placeholder:text-[color:var(--app-text-soft)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 disabled:cursor-not-allowed disabled:opacity-50',
        className
      )}
      {...props}
    />
  )
}
