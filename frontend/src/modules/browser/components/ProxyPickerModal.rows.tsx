import { Check, HeartPulse, Loader2 } from 'lucide-react'
import { Tooltip } from '../../../shared/components'
import type { BrowserProfile, BrowserProxy, ProxyIPHealthResult } from '../types'
import {
  formatOccupancyTooltip,
  parseProxyIPHealthJson,
} from '../pages/proxyPool/helpers'
import {
  getLatencyToneClass,
  isDirectProxyConfig,
} from '../utils/proxyStatusDisplay'
import { type SpeedResult } from './ProxyPickerModal.helpers'

export function GroupItem({
  label,
  active,
  count,
  onClick,
}: {
  label: string
  active: boolean
  count: number
  onClick: () => void
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`w-full text-left px-2.5 py-1.5 rounded-[6px] text-[13px] leading-5 flex items-center justify-between gap-2 border transition-[background-color,border-color,color,box-shadow] duration-150 ease-[cubic-bezier(0.2,0,0,1)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]/30 ${
        active
          ? 'bg-[#FFFFFF] text-[#101828] font-medium border-[var(--color-border-muted)] shadow-[0_1px_2px_rgba(16,24,40,0.05)]'
          : 'text-[#475467] border-transparent hover:bg-white/70 hover:text-[#101828]'
      }`}
    >
      <span className="truncate">{label}</span>
      <span className={`font-mono-data text-[12px] shrink-0 ${active ? 'text-[#475467]' : 'text-[#667085]'}`}>
        {count}
      </span>
    </button>
  )
}

interface ProxyRowProps {
  proxy: BrowserProxy
  selected: boolean
  testing: boolean
  speedResult?: SpeedResult
  displayConfig: string
  boundProfiles?: BrowserProfile[]
  chainRefs?: BrowserProxy[]
  ipHealth?: ProxyIPHealthResult | null
  /** 测速失败的节点已降级，不允许再被选中。 */
  unavailable?: boolean
  onSelect: () => void
  onTest: (e: React.MouseEvent) => void
}

function SpeedBadge({
  isDirect,
  testing,
  result,
}: {
  isDirect: boolean
  testing: boolean
  result?: SpeedResult
}) {
  if (isDirect) {
    return (
      <span className="min-w-[88px] shrink-0 text-right font-mono-data text-[12px] whitespace-nowrap text-[#667085]">
        不适用
      </span>
    )
  }
  if (testing) {
    return (
      <span className="min-w-[88px] shrink-0 inline-flex items-center justify-end whitespace-nowrap">
        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#667085]" />
      </span>
    )
  }
  // 状态列不允许空白：没有结果时明确显示“未测速”。
  if (!result) {
    return (
      <span className="min-w-[88px] shrink-0 text-right font-mono-data text-[12px] whitespace-nowrap text-[#667085]">
        未测速
      </span>
    )
  }
  if (!result.ok) {
    const detail = [result.error || '测速失败', result.engine ? `引擎: ${result.engine}` : '']
      .filter(Boolean)
      .join(' · ')
    return (
      <Tooltip content={detail} side="top">
        <span className="min-w-[88px] shrink-0 text-right font-mono-data text-[12px] font-medium whitespace-nowrap text-[#DC2626]">
          不可用
        </span>
      </Tooltip>
    )
  }
  const color = getLatencyToneClass(result.latencyMs, result.ok, false)
  const label = (
    <span className={`min-w-[88px] shrink-0 text-right font-mono-data text-[12px] font-medium whitespace-nowrap ${color}`}>
      {Math.round(result.latencyMs)}ms
    </span>
  )
  if (result.engine) {
    return (
      <Tooltip content={`测速引擎: ${result.engine}`} side="top">
        {label}
      </Tooltip>
    )
  }
  return label
}

function getFraudScoreTone(score: number): string {
  if (score < 30) return 'text-[#059669]'
  if (score < 70) return 'text-[#D97706]'
  return 'text-[#DC2626]'
}

export function ProxyRow({
  proxy,
  selected,
  testing,
  speedResult,
  displayConfig,
  boundProfiles = [],
  chainRefs = [],
  ipHealth,
  unavailable,
  onSelect,
  onTest,
}: ProxyRowProps) {
  const isDirect = isDirectProxyConfig(proxy.proxyId, proxy.proxyConfig)
  const resolvedHealth = isDirect ? null : (ipHealth ?? parseProxyIPHealthJson(proxy.lastIPHealthJson))
  const occupancyCount = boundProfiles.length
  const occupancyTooltip = formatOccupancyTooltip(boundProfiles, chainRefs)

  const regionText = resolvedHealth?.ok
    ? [resolvedHealth.country, resolvedHealth.region || resolvedHealth.city].filter(Boolean).join(' · ')
    : ''
  const fullLocationText = resolvedHealth?.ok
    ? [resolvedHealth.country, resolvedHealth.region, resolvedHealth.city].filter(Boolean).join(' · ')
    : ''
  const propertyLabel = resolvedHealth?.ok
    ? (resolvedHealth.isResidential ? '住宅' : resolvedHealth.isBroadcast ? '广播' : '机房')
    : ''
  const propertyToneClass = resolvedHealth?.ok
    ? (resolvedHealth.isResidential ? 'text-[#059669]' : resolvedHealth.isBroadcast ? 'text-[#D97706]' : 'text-[#667085]')
    : 'text-[#667085]'

  const statusDotClass = isDirect
    ? 'bg-[#98A2B3]'
    : testing
      ? 'bg-[#2563EB]'
      : speedResult
        ? speedResult.ok
          ? 'bg-[#059669]'
          : 'bg-[#DC2626]'
        : 'bg-[#98A2B3]'

  return (
    <div
      onClick={onSelect}
      className={`w-full px-4 py-2.5 flex items-center gap-3 cursor-pointer border-b border-[var(--color-border-muted)] last:border-b-0 overflow-hidden transition-[background-color,box-shadow,opacity] duration-150 ease-[cubic-bezier(0.2,0,0,1)] ${
        selected
          ? 'bg-[#F8FAFF] ring-1 ring-inset ring-[#2563EB]/25'
          : unavailable
            ? 'bg-[#FAFAFB] hover:bg-[var(--color-bg-row-hover)]'
            : 'bg-[#FFFFFF] hover:bg-[var(--color-bg-row-hover)]'
      } ${unavailable ? 'opacity-65' : ''}`}
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation()
          onSelect()
        }}
        aria-pressed={selected}
        aria-disabled={unavailable || undefined}
        className="flex-1 min-w-0 overflow-hidden text-left rounded-[4px] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]/30"
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${statusDotClass}`} aria-hidden="true" />
          <span className={`text-[14px] leading-5 truncate min-w-0 ${selected ? 'font-semibold text-[#101828]' : 'font-medium text-[#101828]'}`}>
            {proxy.proxyName || proxy.proxyId}
          </span>
          {proxy.groupName && (
            <span className="text-[12px] leading-4 text-[#475467] bg-[#F2F4F7] px-1.5 py-0.5 rounded-[4px] shrink-0 max-w-[120px] truncate">
              {proxy.groupName}
            </span>
          )}
          {!isDirect && (
            <Tooltip content={<span className="whitespace-pre-line">{occupancyTooltip}</span>} side="top">
              <span
                className={`text-[12px] leading-4 shrink-0 whitespace-nowrap ${
                  occupancyCount > 0 ? 'text-[#475467] font-medium' : 'text-[#667085]'
                }`}
              >
                {occupancyCount > 0 ? `已绑 ${occupancyCount}` : '空闲'}
              </span>
            </Tooltip>
          )}
        </div>
        <div className="flex items-center gap-2 mt-1 pl-3 min-w-0">
          <span className="font-mono-data text-[12px] leading-4 text-[#667085] truncate min-w-0 flex-1">
            {displayConfig}
          </span>
          {!isDirect && (
            <div className="inline-flex items-center gap-1 shrink-0 font-mono-data text-[12px] leading-4 whitespace-nowrap">
              {resolvedHealth?.ok ? (
                <Tooltip
                  content={
                    <span className="whitespace-pre-line">
                      {[
                        resolvedHealth.ip ? `IP: ${resolvedHealth.ip}` : '',
                        fullLocationText ? `地区: ${fullLocationText}` : '',
                        resolvedHealth.asOrganization ? `ASN: ${resolvedHealth.asOrganization}` : '',
                        `属性: ${propertyLabel} · 风险 ${resolvedHealth.fraudScore}`,
                      ]
                        .filter(Boolean)
                        .join('\n')}
                    </span>
                  }
                  side="top"
                >
                  <span className="inline-flex items-center gap-1 min-w-0">
                    {regionText && (
                      <>
                        <span className="max-w-[120px] truncate text-[#667085]">{regionText}</span>
                        <span className="text-[#98A2B3]" aria-hidden="true">·</span>
                      </>
                    )}
                    <span className={propertyToneClass}>{propertyLabel}</span>
                    <span className="text-[#98A2B3]" aria-hidden="true">·</span>
                    <span className={`font-medium ${getFraudScoreTone(resolvedHealth.fraudScore)}`}>
                      风险 {resolvedHealth.fraudScore}
                    </span>
                  </span>
                </Tooltip>
              ) : (
                <Tooltip
                  content={resolvedHealth && !resolvedHealth.ok ? (resolvedHealth.error || '出口 IP 检测失败') : '尚未检测出口 IP'}
                  side="top"
                >
                  <span className="text-[#667085]">风险 -</span>
                </Tooltip>
              )}
            </div>
          )}
        </div>
      </button>

      <SpeedBadge isDirect={isDirect} testing={testing} result={speedResult} />

      <span className="inline-flex shrink-0" onClick={(e) => e.stopPropagation()}>
        <Tooltip content={isDirect ? '直连模式无需测速' : unavailable ? '重新测速以恢复可用状态' : '测速'} side="top">
          <button
            type="button"
            aria-label={isDirect ? '直连模式无需测速' : unavailable ? '重新测速' : '测速'}
            onClick={onTest}
            disabled={testing || isDirect}
            className="h-7 w-7 inline-flex items-center justify-center shrink-0 rounded-[4px] text-[#667085] hover:text-[#101828] hover:bg-[var(--color-bg-hover)] disabled:opacity-40 disabled:cursor-not-allowed transition-[background-color,color] duration-150 ease-[cubic-bezier(0.2,0,0,1)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]/30"
          >
            <HeartPulse className="w-3.5 h-3.5" />
          </button>
        </Tooltip>
      </span>

      <span className="inline-flex w-4 shrink-0 items-center justify-center">
        {selected && <Check className="w-4 h-4 text-[#2563EB]" />}
      </span>
    </div>
  )
}
