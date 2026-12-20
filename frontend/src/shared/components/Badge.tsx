import { ReactNode } from 'react'
import { cn } from '../utils/cn'

type BadgeVariant = 'default' | 'success' | 'error' | 'warning' | 'info' | 'stopped'
type BadgeSize = 'sm' | 'md' | 'lg'

interface BadgeProps {
  children: ReactNode
  variant?: BadgeVariant
  size?: BadgeSize
  dot?: boolean
  dotClassName?: string
  className?: string
}

const variantStyles: Record<BadgeVariant, string> = {
  default: 'bg-[#EEF0F4] text-[#344054]',
  success: 'bg-[#ECFDF3] text-[#027A48]',
  warning: 'bg-[#FFFAEB] text-[#B54708]',
  error: 'bg-[#FEF3F2] text-[#B42318]',
  info: 'bg-[#EFF8FF] text-[#175CD3]',
  stopped: 'bg-[var(--color-status-stopped-bg)] text-[var(--color-status-stopped-text)] ring-1 ring-inset ring-[var(--color-status-stopped-border)]',
}

const sizeStyles: Record<BadgeSize, string> = {
  sm: 'px-2 py-0.5 text-[12px]',
  md: 'px-2.5 py-0.5 text-[12px]',
  lg: 'px-3 py-1 text-[13px]',
}

const dotStyles: Record<BadgeVariant, string> = {
  default: 'bg-[#667085]',
  success: 'bg-[#059669]',
  error: 'bg-[#DC2626]',
  warning: 'bg-[#D97706]',
  info: 'bg-[#2563EB]',
  stopped: 'bg-[var(--color-status-stopped-text)]',
}

export function Badge({
  children,
  variant = 'default',
  size = 'md',
  dot = false,
  dotClassName = 'w-1.5 h-1.5',
  className,
}: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-[4px] font-medium leading-tight',
        variantStyles[variant],
        sizeStyles[size],
        className,
      )}
    >
      {dot && (
        <span className={cn('rounded-full shrink-0', dotClassName, dotStyles[variant])} />
      )}
      {children}
    </span>
  )
}
