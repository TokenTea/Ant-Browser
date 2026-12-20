import { Check, HeartPulse, Loader2, Pencil, Trash2 } from 'lucide-react'
import { Badge, Tooltip } from '../../../shared/components'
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

export function GroupItem({ label, active, count, onClick }: { label: string; active: boolean; count: number; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`w-full text-left px-3 py-2 text-sm flex items-center justify-between gap-2 transition-colors ${
        active
          ? 'bg-[#EFF6FF] text-[#1D4ED8] font-medium'
          : 'text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-hover)]'
      }`}
    >
      <span className="truncate">{label}</span>
      <span className="text-xs opacity-60 shrink-0 font-mono-data">{count}</span>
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
  onEdit: (e: React.MouseEvent) => void
  onDelete: (e: React.MouseEvent) => void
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
    return <span className="text-xs text-[var(--color-text-muted)] shrink-0 whitespace-nowrap">不适用</span>
  }
  if (testing) return <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--color-text-muted)] shrink-0" />
  // 状态列不允许空白：没有结果时明确显示“未测速”。
  if (!result) return <span className="text-xs text-[var(--color-text-muted)] shrink-0 whitespace-nowrap">未测速</span>
  const suffix = result.engine ? ` (${result.engine})` : ''
  if (!result.ok) {
    return (
      <span
        className="text-xs text-[var(--color-error)] shrink-0 whitespace-nowrap"
        title={result.error || '测速失败'}
      >
        不可用{suffix}
      </span>
    )
  }
  const color = getLatencyToneClass(result.latencyMs, result.ok, false)
  return (
    <span className={`font-mono-data text-xs font-medium shrink-0 whitespace-nowrap ${color}`}>
      {Math.round(result.latencyMs)}ms{suffix}
    </span>
  )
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
  onEdit,
  onDelete,
}: ProxyRowProps) {
  const isDirect = isDirectProxyConfig(proxy.proxyId, proxy.proxyConfig)
  const disableDelete = isDirect
  const resolvedHealth = isDirect ? null : (ipHealth ?? parseProxyIPHealthJson(proxy.lastIPHealthJson))
  const occupancyCount = boundProfiles.length
  const occupancyTooltip = formatOccupancyTooltip(boundProfiles, chainRefs)

  const regionText = resolvedHealth?.ok
    ? [resolvedHealth.country, resolvedHealth.region].filter(Boolean).join(' · ')
    : ''
  const propertyLabel = resolvedHealth?.ok
    ? (resolvedHealth.isResidential ? '住宅' : resolvedHealth.isBroadcast ? '广播' : '机房')
    : ''

  return (
    <div
      onClick={onSelect}
      className={`w-full px-4 py-2.5 flex items-center gap-3 cursor-pointer transition-colors border-b border-[var(--color-border-muted)] last:border-0 overflow-hidden ${
        unavailable ? 'opacity-60' : ''
      } ${selected ? 'bg-[#EFF6FF]' : 'hover:bg-[var(--color-bg-row-hover)]'}`}
    >
      <div className="flex-1 min-w-0 overflow-hidden">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className={`text-sm font-medium truncate min-w-0 ${selected ? 'text-[#1D4ED8]' : 'text-[var(--color-text-primary)]'}`}>
            {proxy.proxyName || proxy.proxyId}
          </span>
          {proxy.groupName && (
            <span className="text-xs text-[var(--color-text-muted)] font-normal shrink-0">
              [{proxy.groupName}]
            </span>
          )}
          {!isDirect && (
            <Tooltip content={<span className="whitespace-pre-line">{occupancyTooltip}</span>} side="top">
              <span className="inline-flex shrink-0" onClick={e => e.stopPropagation()}>
                <Badge variant={occupancyCount > 0 ? 'info' : 'default'} size="sm">
                  {occupancyCount > 0 ? `已绑 ${occupancyCount} 个` : '空闲'}
                </Badge>
              </span>
            </Tooltip>
          )}
        </div>
        <div className="flex items-center gap-2 mt-0.5 min-w-0">
          <span className="font-mono-data text-xs text-[var(--color-text-muted)] truncate min-w-0 flex-1">
            {displayConfig}
          </span>
          {!isDirect && (
            <div className="inline-flex items-center gap-1.5 shrink-0">
              {resolvedHealth?.ok ? (
                <>
                  {regionText && (
                    <Badge variant="default" size="sm" className="max-w-[120px]">
                      <span className="truncate">{regionText}</span>
                    </Badge>
                  )}
                  <Badge
                    variant={resolvedHealth.isResidential ? 'success' : resolvedHealth.isBroadcast ? 'warning' : 'default'}
                    size="sm"
                  >
                    {propertyLabel}
                  </Badge>
                  <span className={`font-mono-data text-[12px] font-medium whitespace-nowrap ${getFraudScoreTone(resolvedHealth.fraudScore)}`}>
                    风险 {resolvedHealth.fraudScore}
                  </span>
                </>
              ) : (
                <span
                  className="font-mono-data text-[12px] text-[var(--color-text-muted)] whitespace-nowrap"
                  title={resolvedHealth && !resolvedHealth.ok ? (resolvedHealth.error || '出口 IP 检测失败') : '尚未检测出口 IP'}
                >
                  风险 -
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      <SpeedBadge isDirect={isDirect} testing={testing} result={speedResult} />

      <Tooltip content={isDirect ? '直连模式无需测速' : '测速'} side="top">
        <button
          type="button"
          aria-label={isDirect ? '直连模式无需测速' : '测速'}
          onClick={onTest}
          disabled={testing || isDirect}
          className="shrink-0 p-1 rounded-[4px] text-[var(--color-text-muted)] hover:text-[#1D4ED8] hover:bg-[#EFF6FF] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        >
          <HeartPulse className="w-3.5 h-3.5" />
        </button>
      </Tooltip>

      <Tooltip content={isDirect ? '直连不可编辑' : '编辑代理'} side="top">
        <button
          type="button"
          aria-label={isDirect ? '直连不可编辑' : '编辑代理'}
          onClick={onEdit}
          disabled={isDirect}
          className="shrink-0 p-1 rounded-[4px] text-[var(--color-text-muted)] hover:text-[#1D4ED8] hover:bg-[#EFF6FF] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        >
          <Pencil className="w-3.5 h-3.5" />
        </button>
      </Tooltip>

      <Tooltip content={isDirect ? '直连不可删除' : '删除代理'} side="top">
        <button
          type="button"
          aria-label={isDirect ? '直连不可删除' : '删除代理'}
          onClick={onDelete}
          disabled={disableDelete}
          className="shrink-0 p-1 rounded-[4px] text-[var(--color-text-muted)] hover:text-[var(--color-error)] hover:bg-[#FEF2F2] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </Tooltip>

      <span className="inline-flex w-4 shrink-0 items-center justify-center">
        {selected && <Check className="w-4 h-4 text-[#2563EB]" />}
      </span>
    </div>
  )
}
