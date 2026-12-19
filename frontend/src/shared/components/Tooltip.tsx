import { ReactNode, isValidElement } from 'react'
import * as TooltipPrimitive from '@radix-ui/react-tooltip'
import { cn } from '../utils/cn'

export const TooltipProvider = TooltipPrimitive.Provider

export interface TooltipProps {
  content: ReactNode
  children: ReactNode
  side?: 'top' | 'right' | 'bottom' | 'left'
  align?: 'start' | 'center' | 'end'
  sideOffset?: number
  className?: string
  asChild?: boolean
  disabledWrapper?: boolean
  wrapperClassName?: string
}

interface ChildTriggerProps {
  disabled?: boolean
  loading?: boolean
  'aria-disabled'?: boolean | 'true' | 'false'
  className?: string
}

export function Tooltip({
  content,
  children,
  side = 'top',
  align = 'center',
  sideOffset = 6,
  className,
  asChild = true,
  disabledWrapper,
  wrapperClassName,
}: TooltipProps) {
  if (!content) {
    return <>{children}</>
  }

  const childProps = isValidElement(children) ? (children.props as ChildTriggerProps) : undefined
  const isChildDisabled = Boolean(
    childProps?.disabled
      || childProps?.loading
      || childProps?.['aria-disabled'] === true
      || childProps?.['aria-disabled'] === 'true',
  )
  const shouldWrapDisabled = asChild && (disabledWrapper ?? isChildDisabled)
  const childClassName = childProps?.className || ''
  const hasFullWidth = /\bw-full\b/.test(childClassName)
  const hasFlexGrow = /\bflex-1\b/.test(childClassName)

  const triggerNode = shouldWrapDisabled ? (
    <span
      className={cn(
        'inline-flex cursor-not-allowed [&>*:disabled]:pointer-events-none [&>*[aria-disabled="true"]]:pointer-events-none',
        hasFullWidth && 'w-full',
        hasFlexGrow && 'flex-1 min-w-0',
        wrapperClassName,
      )}
    >
      {children}
    </span>
  ) : (
    children
  )

  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger asChild={asChild}>
        {triggerNode}
      </TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          side={side}
          align={align}
          sideOffset={sideOffset}
          className={cn(
            'z-[9996] max-w-[260px] rounded-[5px] bg-[#14171F]/95 px-2 py-1 text-[11px] font-normal leading-snug text-[#FFFFFF] shadow-[0_4px_12px_-2px_rgba(16,24,40,0.18)] select-none',
            className,
          )}
        >
          {content}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  )
}
