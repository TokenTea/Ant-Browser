import { ReactNode } from 'react'
import { cn } from '../utils/cn'

interface CardProps {
  title?: ReactNode
  subtitle?: string
  children: ReactNode
  className?: string
  bodyClassName?: string
  padding?: 'none' | 'sm' | 'md' | 'lg'
  actions?: ReactNode
  hover?: boolean
}

export function Card({
  title,
  subtitle,
  children,
  className,
  bodyClassName,
  padding = 'md',
  actions,
  hover = false,
}: CardProps) {
  const paddings = {
    none: '',
    sm: 'p-3.5',
    md: 'p-5',
    lg: 'p-6',
  }

  return (
    <div
      className={cn(
        'bg-[var(--color-bg-surface)] rounded-[10px] overflow-hidden flex flex-col',
        'border border-[var(--color-border-muted)]',
        'transition-[border-color,background-color] duration-150',
        hover && 'hover:border-[var(--color-border-default)]',
        className,
      )}
    >
      {(title || actions) && (
        <div className="flex shrink-0 items-center justify-between px-5 py-3.5 border-b border-[var(--color-border-muted)]">
          <div className="min-w-0">
            {title && (
              <h3 className="text-[15px] font-semibold tracking-tight text-[var(--color-text-primary)]">
                {title}
              </h3>
            )}
            {subtitle && (
              <p className="text-[13px] text-[var(--color-text-muted)] mt-0.5">
                {subtitle}
              </p>
            )}
          </div>
          {actions && <div className="flex items-center gap-2.5 shrink-0">{actions}</div>}
        </div>
      )}
      <div className={cn('min-w-0 flex-1 min-h-0', paddings[padding], bodyClassName)}>{children}</div>
    </div>
  )
}
