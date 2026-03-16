import type { HTMLAttributes, TableHTMLAttributes, TdHTMLAttributes, ThHTMLAttributes } from 'react'
import { cn } from '@renderer/lib/utils'

export function Table({ className, ...props }: TableHTMLAttributes<HTMLTableElement>): React.JSX.Element {
  return <table className={cn('min-w-full caption-bottom text-sm', className)} {...props} />
}

export function TableHead({ className, ...props }: HTMLAttributes<HTMLTableSectionElement>): React.JSX.Element {
  return <thead className={cn('[&_tr]:border-b [&_tr]:border-[color:var(--app-border)]', className)} {...props} />
}

export function TableBody({ className, ...props }: HTMLAttributes<HTMLTableSectionElement>): React.JSX.Element {
  return <tbody className={cn('[&_tr:last-child]:border-0', className)} {...props} />
}

export function TableRow({ className, ...props }: HTMLAttributes<HTMLTableRowElement>): React.JSX.Element {
  return (
    <tr
      className={cn(
        'border-b border-[color:var(--app-border)] transition-colors hover:bg-[color:var(--app-row-hover)]',
        className
      )}
      {...props}
    />
  )
}

export function TableHeaderCell({
  className,
  ...props
}: ThHTMLAttributes<HTMLTableCellElement>): React.JSX.Element {
  return (
    <th
      className={cn('h-11 px-4 text-left align-middle font-medium text-[color:var(--app-text-muted)]', className)}
      {...props}
    />
  )
}

export function TableCell({ className, ...props }: TdHTMLAttributes<HTMLTableCellElement>): React.JSX.Element {
  return <td className={cn('p-4 align-middle text-[color:var(--app-text)]', className)} {...props} />
}
