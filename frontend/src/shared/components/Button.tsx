import { ButtonHTMLAttributes, ReactNode, forwardRef } from 'react'
import { cn } from '../utils/cn'

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost'
  size?: 'sm' | 'md' | 'lg' | 'icon-sm' | 'icon-md'
  loading?: boolean
  icon?: ReactNode
  children: ReactNode
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      variant = 'primary',
      size = 'md',
      loading = false,
      icon,
      disabled,
      className,
      children,
      ...props
    },
    ref,
  ) => {
    const isDisabled = Boolean(disabled || loading)
    const hasFlexGrow = /\bflex-1\b/.test(className || '')
    const isIconOnly = size === 'icon-sm' || size === 'icon-md'
    const spinnerSizeClass = size === 'sm' || size === 'icon-sm' ? 'h-3.5 w-3.5' : 'h-4 w-4'

    const baseStyles =
      'relative inline-flex items-center justify-center whitespace-nowrap font-medium rounded-[6px] transition-[background-color,border-color,color,opacity,transform] duration-150 ease-[cubic-bezier(0.2,0,0,1)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]/30 focus-visible:ring-offset-1'

    const variants = {
      primary: 'bg-[#14171F] text-white border border-transparent hover:bg-[#262B36] active:bg-[#0B0D12]',
      secondary: 'bg-[#FFFFFF] text-[#101828] border border-[#D0D5DD] hover:bg-[var(--color-bg-row-hover)] hover:border-[#98A2B3] active:bg-[var(--color-bg-hover)] active:border-[#667085]',
      danger: 'bg-[#DC2626] text-white border border-transparent hover:bg-[#B91C1C] active:bg-[#991B1B]',
      ghost: 'text-[#475467] border border-transparent hover:bg-[var(--color-bg-hover)] hover:text-[#101828] active:bg-[#101828]/[0.09]',
    }

    const sizes = {
      sm: 'h-8 px-3 text-[13px] gap-1.5',
      md: 'h-9 px-3.5 text-[14px] gap-2',
      lg: 'h-10 px-4 text-[14px] gap-2',
      'icon-sm': 'h-8 w-8 p-0 text-[13px]',
      'icon-md': 'h-9 w-9 p-0 text-[14px]',
    }

    const spinner = (
      <svg className={cn('animate-spin shrink-0', spinnerSizeClass)} fill="none" viewBox="0 0 24 24" aria-hidden="true">
        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
      </svg>
    )

    const hasIconProp = icon !== undefined && icon !== null && icon !== false

    let content: ReactNode
    if (isIconOnly) {
      content = (
        <>
          <span className={cn('inline-flex items-center justify-center', loading && 'opacity-0')}>
            {children}
          </span>
          {loading && (
            <span className="absolute inset-0 flex items-center justify-center">
              {spinner}
            </span>
          )}
        </>
      )
    } else if (hasIconProp) {
      content = (
        <>
          <span className="relative inline-flex items-center justify-center shrink-0">
            <span className={cn('inline-flex items-center justify-center', loading && 'opacity-0')}>
              {icon}
            </span>
            {loading && (
              <span className="absolute inset-0 flex items-center justify-center">
                {spinner}
              </span>
            )}
          </span>
          {children}
        </>
      )
    } else if (loading) {
      content = (
        <>
          <span className="inline-flex items-center gap-[inherit] opacity-0">
            {children}
          </span>
          <span className="absolute inset-0 flex items-center justify-center">
            {spinner}
          </span>
        </>
      )
    } else {
      content = children
    }

    return (
      <button
        ref={ref}
        className={cn(
          baseStyles,
          !hasFlexGrow && 'shrink-0',
          variants[variant],
          sizes[size],
          !isDisabled && 'active:scale-[0.985]',
          isDisabled && 'opacity-50 cursor-not-allowed',
          className,
        )}
        disabled={isDisabled}
        aria-busy={loading || undefined}
        {...props}
      >
        {content}
      </button>
    )
  },
)

Button.displayName = 'Button'
