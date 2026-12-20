import { useMemo } from 'react'
import { Select, type SelectOption } from '../../shared/components'
import { formatLatencyLabel, getLatencyToneClass } from '../browser/utils/proxyStatusDisplay'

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

// 节点下拉：统一复用 Radix Portal Select，支持右对齐延迟标记与全站统一 200/500ms 延迟阈值。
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
      options.map((opt) => {
        const hasMeasuredLatency = typeof opt.latencyMs === 'number' && Number.isFinite(opt.latencyMs) && opt.latencyMs > 0
        const latencyArg = hasMeasuredLatency ? opt.latencyMs : undefined
        const okArg = hasMeasuredLatency ? true : undefined
        return {
          value: opt.value,
          label: opt.label,
          rightText: formatLatencyLabel(latencyArg, okArg, false, undefined, true),
          rightClassName: getLatencyToneClass(latencyArg, okArg, false),
        }
      }),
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
