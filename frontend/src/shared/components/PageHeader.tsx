import { ReactNode } from 'react'
import { ArrowLeft } from 'lucide-react'
import { cn } from '../utils/cn'
import { Button } from './Button'
import { Tooltip } from './Tooltip'

interface PageHeaderProps {
  title: ReactNode
  subtitle?: ReactNode
  meta?: ReactNode
  actions?: ReactNode
  toolbar?: ReactNode
  onBack?: () => void
  backLabel?: string
  backDisabled?: boolean
  className?: string
}

export function PageHeader({
  title,
  subtitle,
  meta,
  actions,
  toolbar,
  onBack,
  backLabel,
  backDisabled,
  className,
}: PageHeaderProps) {
  const resolvedBackLabel = backLabel || '返回'

  return (
    <div className={cn('space-y-3', className)}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex flex-wrap items-center gap-x-3 gap-y-1">
          {onBack && (
            <Tooltip content={resolvedBackLabel} side="bottom" disabledWrapper={backDisabled}>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                onClick={onBack}
                disabled={backDisabled}
                aria-label={resolvedBackLabel}
                className="-ml-1.5"
              >
                <ArrowLeft className="h-4 w-4" />
              </Button>
            </Tooltip>
          )}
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
      {toolbar && <div>{toolbar}</div>}
    </div>
  )
}
