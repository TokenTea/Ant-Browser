import { ButtonHTMLAttributes, ReactNode, forwardRef } from 'react'
import { cn } from '../utils/cn'

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost'
  size?: 'sm' | 'md' | 'lg' | 'icon-sm' | 'icon-md'
  loading?: boolean
  children: ReactNode
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      variant = 'primary',
      size = 'md',
      loading = false,
      disabled,
      className,
      children,
      ...props
    },
    ref,
  ) => {
    const hasFlexGrow = /\bflex-1\b/.test(className || '')

    const baseStyles =
      'inline-flex items-center justify-center whitespace-nowrap font-medium rounded-[6px] transition-[background-color,border-color,color,opacity] duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]/30 focus-visible:ring-offset-1'

    const variants = {
      primary: 'bg-[#14171F] text-white border border-transparent hover:bg-[#262B36] active:bg-[#0B0D12]',
      secondary: 'bg-[#FFFFFF] text-[#101828] border border-[#D0D5DD] hover:bg-[#F5F6F8] hover:border-[#98A2B3]',
      danger: 'bg-[#DC2626] text-white border border-transparent hover:bg-[#B91C1C]',
      ghost: 'text-[#475467] border border-transparent hover:bg-[#EAECEF] hover:text-[#101828]',
    }

    const sizes = {
      sm: 'h-8 px-3 text-[13px] gap-1.5',
      md: 'h-9 px-3.5 text-[14px] gap-2',
      lg: 'h-10 px-4 text-[14px] gap-2',
      'icon-sm': 'h-8 w-8 p-0 text-[13px]',
      'icon-md': 'h-9 w-9 p-0 text-[14px]',
    }

    return (
      <button
        ref={ref}
        className={cn(
          baseStyles,
          !hasFlexGrow && 'shrink-0',
          variants[variant],
          sizes[size],
          (disabled || loading) && 'opacity-50 cursor-not-allowed',
          className,
        )}
        disabled={disabled || loading}
        {...props}
      >
        {loading && (
          <svg className="animate-spin h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
          </svg>
        )}
        {children}
      </button>
    )
  },
)

Button.displayName = 'Button'
