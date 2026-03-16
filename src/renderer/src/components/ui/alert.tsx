import type { HTMLAttributes } from 'react'
import { cn } from '@renderer/lib/utils'

export function Alert({ className, ...props }: HTMLAttributes<HTMLDivElement>): React.JSX.Element {
  return (
    <div
      className={cn(
        'relative w-full rounded-lg border border-[color:var(--app-border)] bg-[color:var(--app-card-muted)] px-4 py-3 text-sm text-[color:var(--app-text-muted)]',
        className
      )}
      {...props}
    />
  )
}
