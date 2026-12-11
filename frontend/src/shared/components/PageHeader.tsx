import { ReactNode } from 'react'
import { cn } from '../utils/cn'

interface PageHeaderProps {
  title: ReactNode
  subtitle?: ReactNode
  meta?: ReactNode
  actions?: ReactNode
  toolbar?: ReactNode
  className?: string
}

export function PageHeader({
  title,
  subtitle,
  meta,
  actions,
  toolbar,
  className,
}: PageHeaderProps) {
  return (
    <div className={cn('space-y-4', className)}>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0 flex flex-wrap items-center gap-x-3 gap-y-1">
          <h1 className="shrink-0 text-[20px] leading-7 font-semibold tracking-tight text-[var(--color-text-primary)]">
            {title}
          </h1>
          {subtitle && (
            <span className="min-w-0 truncate text-[13px] text-[var(--color-text-muted)]">
              {subtitle}
            </span>
          )}
          {meta && <div className="flex flex-wrap items-center gap-2.5">{meta}</div>}
        </div>
        {actions && (
          <div className="flex shrink-0 flex-wrap items-center gap-2.5 min-w-0 max-w-full">
            {actions}
          </div>
        )}
      </div>
      {toolbar && <div className="pt-0.5">{toolbar}</div>}
    </div>
  )
}
