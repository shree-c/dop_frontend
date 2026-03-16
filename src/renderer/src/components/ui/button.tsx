import type { ButtonHTMLAttributes } from 'react'
import { cn } from '@renderer/lib/utils'

type ButtonVariant = 'default' | 'secondary' | 'outline' | 'destructive' | 'ghost'
type ButtonSize = 'default' | 'sm' | 'lg'

const variantClasses: Record<ButtonVariant, string> = {
  default:
    'bg-[color:var(--app-primary)] text-[color:var(--app-primary-contrast)] hover:bg-[color:var(--app-primary-hover)]',
  secondary:
    'bg-[color:var(--app-secondary)] text-[color:var(--app-secondary-text)] hover:bg-[color:var(--app-secondary-hover)]',
  outline:
    'border border-[color:var(--app-border)] bg-[color:var(--app-card-soft)] text-[color:var(--app-text)] hover:bg-[color:var(--app-outline-hover)]',
  destructive: 'bg-[color:var(--app-danger)] text-white hover:bg-[color:var(--app-danger-hover)]',
  ghost: 'text-[color:var(--app-text-muted)] hover:bg-[color:var(--app-ghost-hover)]'
}

const sizeClasses: Record<ButtonSize, string> = {
  default: 'h-10 px-4 py-2',
  sm: 'h-8 rounded-md px-3 text-xs',
  lg: 'h-11 rounded-md px-6'
}

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant
  size?: ButtonSize
}

export function Button({
  className,
  variant = 'default',
  size = 'default',
  ...props
}: Props): React.JSX.Element {
  return (
    <button
      className={cn(
        'inline-flex items-center justify-center rounded-lg font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 disabled:pointer-events-none disabled:opacity-50',
        variantClasses[variant],
        sizeClasses[size],
        className
      )}
      {...props}
    />
  )
}
