import type { SelectHTMLAttributes } from 'react'
import { cn } from '@renderer/lib/utils'

export function Select({ className, ...props }: SelectHTMLAttributes<HTMLSelectElement>): React.JSX.Element {
  return (
    <select
      className={cn(
        'flex h-10 rounded-md border border-[color:var(--app-border)] bg-[color:var(--app-card-strong)] px-3 py-2 text-sm text-[color:var(--app-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 disabled:cursor-not-allowed disabled:opacity-50',
        className
      )}
      {...props}
    />
  )
}
