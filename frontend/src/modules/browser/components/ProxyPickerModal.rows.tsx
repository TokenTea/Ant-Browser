import { Check, Loader2, Pencil, Trash2, Wifi } from 'lucide-react'
import { Tooltip } from '../../../shared/components'
import type { BrowserProxy } from '../types'
import { DIRECT_PROXY_ID, type SpeedResult } from './ProxyPickerModal.helpers'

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
      <span className="text-xs opacity-60 shrink-0">{count}</span>
    </button>
  )
}

interface ProxyRowProps {
  proxy: BrowserProxy
  selected: boolean
  testing: boolean
  speedResult?: SpeedResult
  displayConfig: string
  /** 测速失败的节点已降级，不允许再被选中。 */
  unavailable?: boolean
  onSelect: () => void
  onTest: (e: React.MouseEvent) => void
  onEdit: (e: React.MouseEvent) => void
  onDelete: (e: React.MouseEvent) => void
}

function SpeedBadge({ testing, result }: { testing: boolean; result?: SpeedResult }) {
  if (testing) return <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--color-text-muted)] shrink-0" />
  // 状态列不允许空白：没有结果时明确显示“未测速”。
  if (!result) return <span className="text-xs text-[var(--color-text-muted)] shrink-0 whitespace-nowrap">未测速</span>
  const suffix = result.engine ? ` (${result.engine})` : ''
  if (!result.ok) return <span className="text-xs text-[var(--color-error)] shrink-0 whitespace-nowrap" title={result.error || '测速失败'}>失败{suffix}</span>
  const color = result.latencyMs < 200 ? 'text-[var(--color-success)]' : result.latencyMs < 500 ? 'text-[var(--color-warning)]' : 'text-[var(--color-error)]'
  return <span className={`font-mono-data text-xs font-medium shrink-0 whitespace-nowrap ${color}`}>{result.latencyMs}ms{suffix}</span>
}

export function ProxyRow({ proxy, selected, testing, speedResult, displayConfig, unavailable, onSelect, onTest, onEdit, onDelete }: ProxyRowProps) {
  const isDirect = proxy.proxyId === DIRECT_PROXY_ID
  const disableDelete = isDirect

  return (
    <div
      onClick={onSelect}
      className={`w-full px-4 py-2.5 flex items-center gap-3 cursor-pointer transition-colors border-b border-[var(--color-border-muted)] last:border-0 overflow-hidden ${
        unavailable ? 'opacity-60' : ''
      } ${selected ? 'bg-[#EFF6FF]' : 'hover:bg-[var(--color-bg-row-hover)]'}`}
    >
      <div className="flex-1 min-w-0 overflow-hidden">
        <div className={`text-sm font-medium truncate ${selected ? 'text-[#1D4ED8]' : 'text-[var(--color-text-primary)]'}`}>
          {proxy.proxyName || proxy.proxyId}
          {proxy.groupName && <span className="ml-2 text-xs text-[var(--color-text-muted)] font-normal">[{proxy.groupName}]</span>}
        </div>
        <div className="text-xs text-[var(--color-text-muted)] truncate mt-0.5 w-0 min-w-full">
          {displayConfig}
        </div>
      </div>
      <SpeedBadge testing={testing} result={speedResult} />
      <Tooltip content="测速" side="top">
        <button
          type="button"
          aria-label="测速"
          onClick={onTest}
          disabled={testing}
          className="shrink-0 p-1 rounded-[4px] text-[var(--color-text-muted)] hover:text-[#1D4ED8] hover:bg-[#EFF6FF] disabled:opacity-40 transition-colors"
        >
          <Wifi className="w-3.5 h-3.5" />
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
