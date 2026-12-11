import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import * as PopoverPrimitive from '@radix-ui/react-popover'
import { Check, ChevronDown, ChevronRight } from 'lucide-react'
import { cn } from '../../../shared/utils/cn'

export interface BrowserEditSelectOption {
  value: string
  label: string
  disabled?: boolean
  /** 只读子项：默认折叠，展开后仅作展示，不可选中 */
  children?: BrowserEditSelectOption[]
}

interface BrowserEditSelectProps {
  label: string
  value: string
  options: BrowserEditSelectOption[]
  onChange: (value: string) => void
  className?: string
  disabled?: boolean
}

interface FlatOption {
  option: BrowserEditSelectOption
  depth: number
  parentValue?: string
}

function flattenOptions(options: BrowserEditSelectOption[], expanded: Set<string>): FlatOption[] {
  const flat: FlatOption[] = []
  options.forEach(option => {
    flat.push({ option, depth: 0 })
    if (option.children?.length && expanded.has(option.value)) {
      option.children.forEach(child => {
        flat.push({ option: child, depth: 1, parentValue: option.value })
      })
    }
  })
  return flat
}

function findEnabledIndex(entries: FlatOption[], start: number, direction: 1 | -1) {
  if (entries.length === 0) return -1
  const normalizedStart = ((start % entries.length) + entries.length) % entries.length
  for (let offset = 0; offset < entries.length; offset += 1) {
    const index = (normalizedStart + offset * direction + entries.length * 2) % entries.length
    if (!entries[index]?.option.disabled) return index
  }
  return -1
}

export function BrowserEditSelect({ label, value, options, onChange, className = '', disabled = false }: BrowserEditSelectProps) {
  const id = `browser-edit-select-${useId()}`
  const [open, setOpen] = useState(false)
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set())
  const entries = useMemo(() => flattenOptions(options, expanded), [options, expanded])
  const selectedIndex = Math.max(0, entries.findIndex(entry => entry.option.value === value))
  const [active, setActive] = useState(() => findEnabledIndex(entries, selectedIndex, 1))
  const triggerRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const selectedLabel = options.find(option => option.value === value)?.label || ''

  useEffect(() => {
    if (!open) setActive(findEnabledIndex(entries, selectedIndex, 1))
  }, [open, entries, selectedIndex])

  useEffect(() => {
    if (!open || active < 0) return
    const item = listRef.current?.children[active]
    if (item instanceof HTMLElement) item.scrollIntoView({ block: 'nearest' })
  }, [open, active])

  const toggleExpand = (optionValue: string) => {
    setExpanded(current => {
      const next = new Set(current)
      if (next.has(optionValue)) next.delete(optionValue)
      else next.add(optionValue)
      return next
    })
  }

  const choose = (index: number) => {
    const entry = entries[index]
    if (!entry || entry.option.disabled || disabled) return
    setActive(index)
    onChange(entry.option.value)
    setOpen(false)
    triggerRef.current?.focus()
  }

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled || entries.length === 0) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const delta = event.key === 'ArrowDown' ? 1 : -1
      setActive(open
        ? findEnabledIndex(entries, active + delta, delta)
        : findEnabledIndex(entries, selectedIndex, 1))
      setOpen(true)
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      setActive(event.key === 'Home'
        ? findEnabledIndex(entries, 0, 1)
        : findEnabledIndex(entries, entries.length - 1, -1))
      setOpen(true)
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      if (open) choose(active)
      else {
        setActive(selectedIndex)
        setOpen(true)
      }
    } else if (event.key === 'Escape' && open) {
      event.preventDefault()
      setOpen(false)
      triggerRef.current?.focus()
    } else if (event.key === 'Tab' && open) {
      setOpen(false)
    }
  }

  return (
    <PopoverPrimitive.Root open={open && !disabled} onOpenChange={(nextOpen) => {
      if (nextOpen) setActive(findEnabledIndex(entries, selectedIndex, 1))
      setOpen(nextOpen)
    }}>
      <PopoverPrimitive.Trigger asChild>
        <button
          ref={triggerRef}
          type="button"
          role="combobox"
          aria-label={label}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={id}
          aria-activedescendant={open && active >= 0 ? `${id}-${active}` : undefined}
          disabled={disabled}
          onKeyDown={onKeyDown}
          className={cn(
            'flex h-9 w-full items-center justify-between rounded-[6px] border border-[#D0D5DD] bg-[#FFFFFF] px-3 text-left text-[14px] text-[#101828] transition-colors duration-150',
            'hover:border-[#98A2B3] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB]',
            'disabled:cursor-not-allowed disabled:bg-[#F5F6F8] disabled:text-[#667085] disabled:opacity-75',
            className,
          )}
        >
          <span className="truncate">{selectedLabel}</span>
          <ChevronDown aria-hidden="true" className={cn('ml-2 h-4 w-4 shrink-0 text-[#667085] transition-transform duration-150', open && 'rotate-180')} />
        </button>
      </PopoverPrimitive.Trigger>

      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          id={id}
          ref={listRef}
          role="listbox"
          aria-label={label}
          align="start"
          sideOffset={4}
          onOpenAutoFocus={(event) => event.preventDefault()}
          className="z-[9995] w-[var(--radix-popover-trigger-width)] max-h-[280px] overflow-y-auto rounded-[6px] border border-[#E4E7EC] bg-[#FFFFFF] p-1 shadow-[0_10px_25px_-5px_rgba(16,24,40,0.12),0_4px_10px_-3px_rgba(16,24,40,0.06)] outline-none"
        >
          {entries.map((entry, index) => {
            const { option, depth } = entry
            const hasChildren = Boolean(option.children?.length)
            const isExpanded = hasChildren && expanded.has(option.value)
            const isSelected = option.value === value
            return (
              <div key={`${entry.parentValue || 'root'}-${option.value}-${index}`} className="flex w-full items-center">
                <button
                  id={`${id}-${index}`}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  aria-disabled={option.disabled || undefined}
                  disabled={option.disabled}
                  tabIndex={-1}
                  onMouseEnter={() => { if (!option.disabled) setActive(index) }}
                  onMouseDown={event => event.preventDefault()}
                  onClick={() => choose(index)}
                  className={cn(
                    'flex min-w-0 flex-1 items-center justify-between rounded-[5px] px-2.5 py-2 text-left text-[13px] transition-colors',
                    option.disabled ? 'cursor-not-allowed opacity-60' : active === index ? 'bg-[#F5F6F8]' : 'bg-transparent hover:bg-[#F5F6F8]',
                    isSelected && 'font-medium text-[#1D4ED8]',
                    depth > 0 && 'pl-8 text-[12px]',
                  )}
                >
                  <span className={cn('truncate', depth > 0 ? 'text-[#667085]' : isSelected ? 'text-[#1D4ED8]' : 'text-[#101828]')}>
                    {option.label}
                  </span>
                  {isSelected && <Check aria-hidden="true" className="ml-2 h-4 w-4 shrink-0 text-[#2563EB]" />}
                </button>
                {hasChildren && (
                  <button
                    type="button"
                    aria-label={isExpanded ? '收起成员' : '展开成员'}
                    title={isExpanded ? '收起成员' : '展开成员'}
                    onMouseDown={event => event.preventDefault()}
                    onClick={event => { event.stopPropagation(); event.preventDefault(); toggleExpand(option.value) }}
                    className="mr-1.5 shrink-0 rounded-[4px] p-1 text-[#667085] hover:bg-[#F5F6F8] hover:text-[#101828]"
                  >
                    <ChevronRight aria-hidden="true" className={cn('h-3.5 w-3.5 transition-transform', isExpanded && 'rotate-90')} />
                  </button>
                )}
              </div>
            )
          })}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  )
}
