import type { HTMLAttributes } from 'react'
import { cn } from '@renderer/lib/utils'

export function Badge({ className, ...props }: HTMLAttributes<HTMLSpanElement>): React.JSX.Element {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full border border-[color:var(--app-border)] bg-[color:var(--app-card-muted)] px-2.5 py-0.5 text-xs font-medium text-[color:var(--app-text-muted)]',
        className
      )}
      {...props}
    />
  )
}
