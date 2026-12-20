import {
  CSSProperties,
  Children,
  InputHTMLAttributes,
  MouseEventHandler,
  ReactElement,
  ReactNode,
  TextareaHTMLAttributes,
  cloneElement,
  forwardRef,
  isValidElement,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'
import * as PopoverPrimitive from '@radix-ui/react-popover'
import * as SelectPrimitive from '@radix-ui/react-select'
import * as SwitchPrimitive from '@radix-ui/react-switch'
import { Check, ChevronDown, HelpCircle, Minus, X } from 'lucide-react'
import { cn } from '../utils/cn'
import { Tooltip } from './Tooltip'

const RADIX_EMPTY_VALUE = '__RADIX_EMPTY_VALUE__'

function toRadixValue(val: string): string {
  return val === '' ? RADIX_EMPTY_VALUE : val
}

function fromRadixValue(val: string): string {
  return val === RADIX_EMPTY_VALUE ? '' : val
}

function hasFlexGrowClass(className?: string): boolean {
  return /\bflex-1\b/.test(className || '')
}

function hasWidthClass(className?: string): boolean {
  return /(^|\s)(?:[a-z0-9-]+:)*w-/.test(className || '')
}

// 表单项容器
interface FormItemProps {
  label?: ReactNode
  hint?: string
  required?: boolean
  error?: string
  htmlFor?: string
  children: ReactNode
  className?: string
}

function isDirectFormControl(element: ReactElement): boolean {
  return (
    element.type === Input
    || element.type === Select
    || element.type === Combobox
    || element.type === Textarea
    || element.type === Switch
    || element.type === 'input'
    || element.type === 'select'
    || element.type === 'textarea'
  )
}

export function FormItem({ label, hint, required, error, htmlFor, children, className }: FormItemProps) {
  const generatedId = useId()
  const directControl = isValidElement<{ id?: string }>(children) && isDirectFormControl(children)
    ? children
    : null
  const childExplicitId = directControl?.props?.id
  const effectiveId = htmlFor || childExplicitId || (directControl ? generatedId : undefined)
  const renderedChildren = directControl && !childExplicitId && effectiveId
    ? cloneElement(directControl, { id: effectiveId })
    : children

  return (
    <div className={cn('space-y-2', className)}>
      {label && (
        <div className="flex items-center gap-1 text-[14px] font-medium text-[#101828]">
          <label
            htmlFor={effectiveId}
            className="inline-flex min-w-0 items-center gap-1.5"
          >
            <span className={typeof label === 'string' ? 'min-w-0' : 'flex-1 min-w-0'}>{label}</span>
            {required && <span className="text-[#DC2626]">*</span>}
          </label>
          {hint && (
            <Tooltip content={hint} side="top">
              <button
                type="button"
                className="inline-flex shrink-0 items-center rounded-[4px] text-[#667085] hover:text-[#101828] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]/30"
                aria-label={hint}
              >
                <HelpCircle className="w-4 h-4" />
              </button>
            </Tooltip>
          )}
        </div>
      )}
      {renderedChildren}
      {error && <p className="text-[12px] text-[#DC2626]">{error}</p>}
    </div>
  )
}

// 输入框
interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  error?: boolean
  leftIcon?: ReactNode
  onClear?: () => void
  clearLabel?: string
  inputClassName?: string
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { error, leftIcon, onClear, clearLabel = '清除搜索', inputClassName, className, ...props },
  ref,
) {
  const flexGrow = hasFlexGrowClass(className) && !hasWidthClass(className)
  const explicitWidth = hasWidthClass(className)
  const hasValue = String(props.value ?? props.defaultValue ?? '').length > 0
  const showClear = Boolean(onClear && !props.disabled && !props.readOnly && hasValue)

  const baseInputClasses = cn(
    'h-9 text-[14px] rounded-[6px] border transition-colors duration-150',
    'bg-[#FFFFFF] text-[#101828] placeholder-[#98A2B3]',
    'focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20',
    error
      ? 'border-[#DC2626] focus:border-[#DC2626]'
      : 'border-[#D0D5DD] hover:border-[#98A2B3] focus:border-[#2563EB]',
    props.disabled && 'bg-[#F5F6F8] text-[#667085] cursor-not-allowed',
  )

  if (!leftIcon && !onClear) {
    return (
      <input
        ref={ref}
        className={cn(
          !flexGrow && !explicitWidth && 'w-full',
          flexGrow && 'min-w-0',
          'px-3',
          baseInputClasses,
          className,
          inputClassName,
        )}
        {...props}
      />
    )
  }

  return (
    <div className={cn('relative', !flexGrow && !explicitWidth && 'w-full', flexGrow && 'min-w-0', className)}>
      {leftIcon && (
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#667085]">
          {leftIcon}
        </span>
      )}
      <input
        ref={ref}
        className={cn(
          'w-full',
          leftIcon ? 'pl-9' : 'pl-3',
          onClear ? 'pr-8' : 'pr-3',
          baseInputClasses,
          inputClassName,
        )}
        {...props}
      />
      {showClear && (
        <button
          type="button"
          tabIndex={-1}
          aria-label={clearLabel}
          onMouseDown={(event) => event.preventDefault()}
          onClick={onClear}
          className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-6 w-6 items-center justify-center rounded-[4px] text-[#667085] hover:bg-[var(--color-bg-hover)] hover:text-[#101828] transition-colors"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  )
})

// Radix UI 下拉选择框
export interface SelectOption {
  value: string
  label: string
  disabled?: boolean
  description?: string
  rightText?: string
  rightClassName?: string
}

interface SelectProps {
  options?: SelectOption[]
  children?: ReactNode
  value?: string | number
  defaultValue?: string | number
  onValueChange?: (value: string) => void
  onChange?: (event: { target: { value: string }; currentTarget: { value: string } }) => void
  placeholder?: string
  disabled?: boolean
  error?: boolean
  className?: string
  style?: CSSProperties
  id?: string
  name?: string
  'aria-label'?: string
  title?: string
}

function extractNodeText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node)
  }
  if (Array.isArray(node)) {
    return node.map(extractNodeText).join('')
  }
  if (isValidElement(node)) {
    const props = node.props as { children?: ReactNode }
    return extractNodeText(props.children)
  }
  return ''
}

function extractOptionsFromChildren(children: ReactNode): SelectOption[] {
  const result: SelectOption[] = []
  Children.forEach(children, (child) => {
    if (!isValidElement(child)) return
    const element = child as ReactElement<{
      value?: string | number
      disabled?: boolean
      children?: ReactNode
    }>
    if (element.type === 'option') {
      const rawValue = element.props.value !== undefined ? String(element.props.value) : extractNodeText(element.props.children)
      const label = extractNodeText(element.props.children) || rawValue
      result.push({
        value: rawValue,
        label,
        disabled: Boolean(element.props.disabled),
      })
      return
    }
    if (element.type === 'optgroup' && element.props.children) {
      result.push(...extractOptionsFromChildren(element.props.children))
    }
  })
  return result
}

export function Select({
  options,
  children,
  value,
  defaultValue,
  onValueChange,
  onChange,
  placeholder = '请选择',
  disabled = false,
  error = false,
  className,
  style,
  id,
  name,
  'aria-label': ariaLabel,
  title,
}: SelectProps) {
  const resolvedOptions = options ?? extractOptionsFromChildren(children)
  const normalizedValue = value !== undefined ? toRadixValue(String(value)) : undefined
  const normalizedDefaultValue =
    defaultValue !== undefined ? toRadixValue(String(defaultValue)) : undefined

  const flexGrow = hasFlexGrowClass(className)
  const explicitWidth = hasWidthClass(className) || Boolean(style?.width)

  const handleValueChange = (nextRadixVal: string) => {
    const realValue = fromRadixValue(nextRadixVal)
    onValueChange?.(realValue)
    onChange?.({
      target: { value: realValue },
      currentTarget: { value: realValue },
    })
  }

  return (
    <SelectPrimitive.Root
      value={normalizedValue}
      defaultValue={normalizedDefaultValue}
      onValueChange={handleValueChange}
      disabled={disabled}
      name={name}
    >
      <SelectPrimitive.Trigger
        id={id}
        style={style}
        aria-label={ariaLabel}
        title={title}
        className={cn(
          'inline-flex h-9 items-center justify-between gap-2 px-3 text-[14px] rounded-[6px] border transition-colors duration-150',
          !flexGrow && 'shrink-0',
          !flexGrow && !explicitWidth && 'w-full',
          flexGrow && 'min-w-0',
          'bg-[#FFFFFF] text-[#101828] text-left',
          'focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20',
          'data-[placeholder]:text-[#98A2B3]',
          error
            ? 'border-[#DC2626] focus:border-[#DC2626]'
            : 'border-[#D0D5DD] hover:border-[#98A2B3] focus:border-[#2563EB]',
          disabled && 'bg-[#F5F6F8] text-[#667085] cursor-not-allowed opacity-75',
          className,
        )}
      >
        <span className="truncate flex-1 min-w-0">
          <SelectPrimitive.Value placeholder={placeholder} />
        </span>
        <SelectPrimitive.Icon asChild>
          <ChevronDown className="w-4 h-4 text-[#667085] shrink-0" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>

      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          position="popper"
          sideOffset={4}
          className="z-[9995] min-w-[var(--radix-select-trigger-width)] max-w-[440px] max-h-[280px] overflow-hidden rounded-[6px] border border-[#E4E7EC] bg-[#FFFFFF] text-[#101828] shadow-[0_10px_25px_-5px_rgba(16,24,40,0.12),0_4px_10px_-3px_rgba(16,24,40,0.06)]"
        >
          <SelectPrimitive.Viewport className="p-1 max-h-[272px] overflow-y-auto">
            {resolvedOptions.map((opt) => (
              <SelectPrimitive.Item
                key={opt.value === '' ? RADIX_EMPTY_VALUE : opt.value}
                value={toRadixValue(opt.value)}
                disabled={opt.disabled}
                className={cn(
                  'relative flex w-full cursor-pointer select-none items-center justify-between gap-2 rounded-[4px] py-2 pl-8 pr-3 text-[14px] outline-none transition-colors duration-100',
                  'text-[#101828] focus:bg-[var(--color-bg-hover)] focus:text-[#101828]',
                  'data-[state=checked]:font-medium data-[state=checked]:text-[#1D4ED8]',
                  'data-[disabled]:pointer-events-none data-[disabled]:opacity-45',
                )}
              >
                <span className="absolute left-2.5 flex h-4 w-4 items-center justify-center">
                  <SelectPrimitive.ItemIndicator>
                    <Check className="w-4 h-4 text-[#2563EB]" />
                  </SelectPrimitive.ItemIndicator>
                </span>
                <span className="min-w-0 flex-1 truncate">
                  <SelectPrimitive.ItemText>{opt.label}</SelectPrimitive.ItemText>
                  {opt.description && (
                    <span className="block truncate text-[12px] font-normal text-[#667085]">
                      {opt.description}
                    </span>
                  )}
                </span>
                {opt.rightText && (
                  <span className={cn('shrink-0 font-mono-data text-[12px] text-[#667085]', opt.rightClassName)}>
                    {opt.rightText}
                  </span>
                )}
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  )
}

// 可输入且带 Portal 下拉建议的组合输入框（替代原生 datalist 与非 Portal 下拉）
export interface ComboboxOption {
  value: string
  label?: string
  description?: string
}

interface ComboboxProps {
  value: string
  onChange: (value: string) => void
  options: Array<string | ComboboxOption>
  placeholder?: string
  disabled?: boolean
  error?: boolean
  className?: string
  id?: string
  'aria-label'?: string
}

export function Combobox({
  value,
  onChange,
  options,
  placeholder = '请输入或选择',
  disabled = false,
  error = false,
  className,
  id,
  'aria-label': ariaLabel,
}: ComboboxProps) {
  const [open, setOpen] = useState(false)
  const [highlightedIndex, setHighlightedIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  const normalizedOptions = useMemo<ComboboxOption[]>(
    () =>
      options.map((opt) =>
        typeof opt === 'string'
          ? { value: opt, label: opt }
          : { ...opt, label: opt.label ?? opt.value },
      ),
    [options],
  )

  const filteredOptions = useMemo(() => {
    const keyword = value.trim().toLowerCase()
    if (!keyword) return normalizedOptions
    const matches = normalizedOptions.filter(
      (opt) =>
        opt.value.toLowerCase().includes(keyword) ||
        (opt.label && opt.label.toLowerCase().includes(keyword)) ||
        (opt.description && opt.description.toLowerCase().includes(keyword)),
    )
    return matches.length > 0 ? matches : normalizedOptions
  }, [normalizedOptions, value])

  useEffect(() => {
    setHighlightedIndex(0)
  }, [filteredOptions.length, open])

  const flexGrow = hasFlexGrowClass(className) && !hasWidthClass(className)

  const selectOption = (optValue: string) => {
    onChange(optValue)
    setOpen(false)
  }

  return (
    <PopoverPrimitive.Root open={open && !disabled} onOpenChange={setOpen}>
      <PopoverPrimitive.Anchor asChild>
        <div className={cn('relative', !flexGrow && 'w-full', flexGrow && 'flex-1 min-w-0', className)}>
          <input
            ref={inputRef}
            id={id}
            type="text"
            value={value}
            disabled={disabled}
            aria-label={ariaLabel}
            aria-expanded={open}
            aria-autocomplete="list"
            placeholder={placeholder}
            onFocus={() => {
              if (!disabled && normalizedOptions.length > 0) setOpen(true)
            }}
            onChange={(event) => {
              onChange(event.target.value)
              if (!open && normalizedOptions.length > 0) setOpen(true)
            }}
            onKeyDown={(event) => {
              if (!open) {
                if (event.key === 'ArrowDown' && normalizedOptions.length > 0) {
                  event.preventDefault()
                  setOpen(true)
                }
                return
              }
              if (event.key === 'ArrowDown') {
                event.preventDefault()
                setHighlightedIndex((prev) =>
                  filteredOptions.length > 0 ? (prev + 1) % filteredOptions.length : 0,
                )
              } else if (event.key === 'ArrowUp') {
                event.preventDefault()
                setHighlightedIndex((prev) =>
                  filteredOptions.length > 0
                    ? (prev - 1 + filteredOptions.length) % filteredOptions.length
                    : 0,
                )
              } else if (event.key === 'Enter' && filteredOptions[highlightedIndex]) {
                event.preventDefault()
                selectOption(filteredOptions[highlightedIndex].value)
              } else if (event.key === 'Escape') {
                event.preventDefault()
                setOpen(false)
              }
            }}
            className={cn(
              'w-full h-9 pl-3 pr-8 text-[14px] rounded-[6px] border transition-colors duration-150',
              'bg-[#FFFFFF] text-[#101828] placeholder-[#98A2B3]',
              'focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20',
              error
                ? 'border-[#DC2626] focus:border-[#DC2626]'
                : 'border-[#D0D5DD] hover:border-[#98A2B3] focus:border-[#2563EB]',
              disabled && 'bg-[#F5F6F8] text-[#667085] cursor-not-allowed',
            )}
          />
          <button
            type="button"
            tabIndex={-1}
            disabled={disabled || normalizedOptions.length === 0}
            aria-label="展开备选项"
            onClick={() => {
              if (disabled || normalizedOptions.length === 0) return
              setOpen((prev) => !prev)
              inputRef.current?.focus()
            }}
            className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-6 w-6 items-center justify-center rounded-[4px] text-[#667085] hover:bg-[var(--color-bg-hover)] hover:text-[#101828] disabled:opacity-40"
          >
            <ChevronDown className={cn('w-4 h-4 transition-transform duration-150', open && 'rotate-180')} />
          </button>
        </div>
      </PopoverPrimitive.Anchor>

      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align="start"
          sideOffset={4}
          onOpenAutoFocus={(event) => event.preventDefault()}
          className="z-[9995] w-[var(--radix-popover-trigger-width)] max-h-[240px] overflow-y-auto rounded-[6px] border border-[#E4E7EC] bg-[#FFFFFF] p-1 text-[#101828] shadow-[0_10px_25px_-5px_rgba(16,24,40,0.12),0_4px_10px_-3px_rgba(16,24,40,0.06)] outline-none"
        >
          {filteredOptions.length === 0 ? (
            <div className="px-3 py-2 text-[13px] text-[#667085]">暂无备选项</div>
          ) : (
            filteredOptions.map((opt, idx) => {
              const selected = opt.value === value
              const highlighted = idx === highlightedIndex
              return (
                <button
                  key={opt.value}
                  type="button"
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => setHighlightedIndex(idx)}
                  onClick={() => selectOption(opt.value)}
                  className={cn(
                    'flex w-full items-center justify-between gap-2 rounded-[4px] px-2.5 py-1.5 text-left text-[13px] transition-colors',
                    highlighted ? 'bg-[var(--color-bg-hover)] text-[#101828]' : 'text-[#101828]',
                    selected && 'font-medium text-[#1D4ED8]',
                  )}
                >
                  <span className="min-w-0 flex-1 truncate">
                    <span className="block truncate">{opt.label}</span>
                    {opt.description && (
                      <span className="block truncate text-[12px] font-normal text-[#667085]">
                        {opt.description}
                      </span>
                    )}
                  </span>
                  {selected && <Check className="w-3.5 h-3.5 shrink-0 text-[#2563EB]" />}
                </button>
              )
            })
          )}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  )
}

// 文本域
interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  error?: boolean
}

export function Textarea({ error, className, ...props }: TextareaProps) {
  const flexGrow = hasFlexGrowClass(className) && !hasWidthClass(className)
  return (
    <textarea
      className={cn(
        !flexGrow && 'w-full',
        flexGrow && 'min-w-0',
        'px-3 py-2.5 text-[14px] rounded-[6px] border transition-colors duration-150',
        'bg-[#FFFFFF] text-[#101828] placeholder-[#98A2B3]',
        'focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20',
        error
          ? 'border-[#DC2626] focus:border-[#DC2626]'
          : 'border-[#D0D5DD] hover:border-[#98A2B3] focus:border-[#2563EB]',
        className,
      )}
      {...props}
    />
  )
}

// 统一复选框原语
interface CheckboxProps {
  checked: boolean
  indeterminate?: boolean
  onChange: (checked: boolean) => void
  onClick?: MouseEventHandler<HTMLElement>
  disabled?: boolean
  label?: ReactNode
  'aria-label'?: string
  title?: string
  className?: string
}

export function Checkbox({
  checked,
  indeterminate = false,
  onChange,
  onClick,
  disabled = false,
  label,
  'aria-label': ariaLabel,
  title,
  className,
}: CheckboxProps) {
  const box = (
    <button
      type="button"
      role="checkbox"
      aria-checked={indeterminate ? 'mixed' : checked}
      aria-label={ariaLabel}
      title={title}
      disabled={disabled}
      onClick={(event) => {
        onClick?.(event)
        if (!disabled) {
          onChange(!checked)
        }
      }}
      className={cn(
        'inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border transition-colors duration-150',
        'focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]/30 focus-visible:ring-offset-1',
        checked || indeterminate
          ? 'border-[#14171F] bg-[#14171F] text-white'
          : 'border-[#D0D5DD] bg-[#FFFFFF] text-transparent hover:border-[#98A2B3]',
        disabled && 'opacity-45 cursor-not-allowed',
      )}
    >
      {indeterminate ? (
        <Minus className="h-3 w-3 stroke-[2.5]" />
      ) : checked ? (
        <Check className="h-3 w-3 stroke-[2.5]" />
      ) : null}
    </button>
  )

  if (!label) {
    return className ? <span className={cn('inline-flex items-center', className)}>{box}</span> : box
  }

  return (
    <label
      onClick={onClick}
      className={cn(
        'inline-flex items-center gap-2 whitespace-nowrap text-[14px] text-[#475467] select-none',
        disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer',
        className,
      )}
    >
      {box}
      <span>{label}</span>
    </label>
  )
}

// Radix UI 开关
interface SwitchProps {
  id?: string
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
  label?: string
  'aria-label'?: string
  className?: string
}

export function Switch({
  id,
  checked,
  onChange,
  disabled,
  label,
  'aria-label': ariaLabel,
  className,
}: SwitchProps) {
  return (
    <div className={cn('inline-flex items-center gap-2', className)}>
      <SwitchPrimitive.Root
        id={id}
        checked={checked}
        onCheckedChange={onChange}
        disabled={disabled}
        aria-label={ariaLabel || label}
        className={cn(
          'relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border border-transparent transition-colors duration-150',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]/30 focus-visible:ring-offset-1',
          checked ? 'bg-[#2563EB]' : 'bg-[#D0D5DD]',
          disabled && 'opacity-50 cursor-not-allowed',
        )}
      >
        <SwitchPrimitive.Thumb
          className={cn(
            'pointer-events-none block h-5 w-5 rounded-full bg-[#FFFFFF] shadow-sm transition-transform duration-150',
            checked ? 'translate-x-5' : 'translate-x-0.5',
          )}
        />
      </SwitchPrimitive.Root>
      {label && (
        <span
          className={cn(
            'text-[14px] text-[#101828] select-none',
            disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer',
          )}
          onClick={() => !disabled && onChange(!checked)}
        >
          {label}
        </span>
      )}
    </div>
  )
}
