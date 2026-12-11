import { useMemo } from 'react'
import { Select, type SelectOption } from '../../shared/components'

export interface ProxyNodeOption {
  value: string
  label: string
  latencyMs?: number
}

interface ProxyNodeSelectProps {
  value: string
  options: ProxyNodeOption[]
  onChange: (value: string) => void
  label?: string
  className?: string
  disabled?: boolean
  placeholder?: string
}

// 延迟按区间着色：<100ms 绿、<200ms 黄、其余红；未知延迟用弱化色。
function latencyTone(latencyMs?: number): string {
  if (!latencyMs || latencyMs <= 0) return 'text-[#667085]'
  if (latencyMs < 100) return 'text-[#027A48]'
  if (latencyMs < 200) return 'text-[#B54708]'
  return 'text-[#B42318]'
}

// 节点下拉：统一复用 Radix Portal Select，支持右对齐延迟标记，避免容器 overflow 裁切。
export function ProxyNodeSelect({
  value,
  options,
  onChange,
  label = '代理节点',
  className = '',
  disabled = false,
  placeholder = '请选择节点',
}: ProxyNodeSelectProps) {
  const selectOptions = useMemo<SelectOption[]>(
    () =>
      options.map((opt) => ({
        value: opt.value,
        label: opt.label,
        rightText: opt.latencyMs ? `${opt.latencyMs}ms` : '—',
        rightClassName: latencyTone(opt.latencyMs),
      })),
    [options],
  )

  return (
    <Select
      aria-label={label}
      value={value}
      onValueChange={onChange}
      options={selectOptions}
      placeholder={placeholder}
      disabled={disabled}
      className={className}
    />
  )
}
