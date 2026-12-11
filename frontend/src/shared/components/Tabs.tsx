import { ComponentPropsWithoutRef, ElementRef, createContext, forwardRef, useContext } from 'react'
import * as TabsPrimitive from '@radix-ui/react-tabs'
import { cn } from '../utils/cn'

type TabsSize = 'sm' | 'md'

const TabsSizeContext = createContext<TabsSize>('md')

export const Tabs = TabsPrimitive.Root

export const TabsList = forwardRef<
  ElementRef<typeof TabsPrimitive.List>,
  ComponentPropsWithoutRef<typeof TabsPrimitive.List> & { size?: TabsSize }
>(({ className, size = 'md', ...props }, ref) => (
  <TabsSizeContext.Provider value={size}>
    <TabsPrimitive.List
      ref={ref}
      className={cn(
        'inline-flex items-center gap-1 bg-[#EAECEF]/85 p-1 text-[#667085]',
        size === 'sm' ? 'h-8 rounded-[6px]' : 'h-10 rounded-[8px]',
        className,
      )}
      {...props}
    />
  </TabsSizeContext.Provider>
))
TabsList.displayName = TabsPrimitive.List.displayName

export const TabsTrigger = forwardRef<
  ElementRef<typeof TabsPrimitive.Trigger>,
  ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger> & { size?: TabsSize }
>(({ className, size, ...props }, ref) => {
  const ctxSize = useContext(TabsSizeContext)
  const resolvedSize = size ?? ctxSize

  return (
    <TabsPrimitive.Trigger
      ref={ref}
      className={cn(
        'inline-flex items-center justify-center gap-1.5 whitespace-nowrap font-medium text-[#475467] transition-[background-color,color,box-shadow] duration-150',
        'hover:text-[#101828]',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]/30',
        'disabled:pointer-events-none disabled:opacity-50',
        'data-[state=active]:bg-[#FFFFFF] data-[state=active]:text-[#101828] data-[state=active]:shadow-[0_1px_2px_rgba(16,24,40,0.08)]',
        resolvedSize === 'sm'
          ? 'h-6 rounded-[4px] px-2.5 text-[12px]'
          : 'h-8 rounded-[6px] px-4 text-[14px]',
        className,
      )}
      {...props}
    />
  )
})
TabsTrigger.displayName = TabsPrimitive.Trigger.displayName

export const TabsContent = forwardRef<
  ElementRef<typeof TabsPrimitive.Content>,
  ComponentPropsWithoutRef<typeof TabsPrimitive.Content>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.Content
    ref={ref}
    className={cn('focus-visible:outline-none', className)}
    {...props}
  />
))
TabsContent.displayName = TabsPrimitive.Content.displayName
