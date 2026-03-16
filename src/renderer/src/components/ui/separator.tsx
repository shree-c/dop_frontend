import type { HTMLAttributes } from 'react'
import { cn } from '@renderer/lib/utils'

export function Separator({ className, ...props }: HTMLAttributes<HTMLDivElement>): React.JSX.Element {
  return <div className={cn('h-px w-full bg-[color:var(--app-border)]', className)} {...props} />
}
