import { memo, useEffect, useRef, useState } from 'react'
import { ArrowUpFromLine, ChevronDown, ChevronUp, Cpu, FolderInput, Globe, Play, Square, Tag, Trash2, X } from 'lucide-react'

import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  toast,
} from '../../../shared/components'

interface BatchToolbarProps {
  selectedCount: number
  totalCount: number
  onSelectAll: () => void
  onDeselectAll: () => void
  onBatchStart: () => void
  onCancelBatchStart?: () => void
  onBatchStop: () => void
  onBatchExport: () => void
  onBatchDelete: () => void
  onOpenBatchSwitchCore: () => void
  onOpenBatchMoveGroup: () => void
  onOpenBatchEditTags: () => void
  onOpenBatchAssignProxy: () => void
  batchStarting: boolean
  batchStopping: boolean
  batchOperating: boolean
  exporting?: boolean
}

export function BatchToolbar({
  selectedCount,
  totalCount,
  onSelectAll,
  onDeselectAll,
  onBatchStart,
  onCancelBatchStart,
  onBatchStop,
  onBatchExport,
  onBatchDelete,
  onOpenBatchSwitchCore,
  onOpenBatchMoveGroup,
  onOpenBatchEditTags,
  onOpenBatchAssignProxy,
  batchStarting,
  batchStopping,
  batchOperating,
  exporting = false,
}: BatchToolbarProps) {
  if (selectedCount === 0) return null

  return (
    <div className="flex shrink-0 items-center gap-2.5 px-4 py-2 bg-[#F8F9FB] border border-[var(--color-border-default)] rounded-lg overflow-x-auto">
      <span className="font-mono-data shrink-0 whitespace-nowrap text-[12px] font-medium text-[var(--color-text-primary)]">
        已选 {selectedCount} / {totalCount}
      </span>
      <div className="flex items-center gap-1.5 ml-auto shrink-0">
        <Button size="sm" variant="ghost" onClick={onSelectAll}>全选</Button>
        <Button size="sm" variant="ghost" onClick={onDeselectAll}>取消</Button>
        {batchStarting && onCancelBatchStart ? (
          <Button size="sm" variant="secondary" onClick={onCancelBatchStart} title="中止后续排队启动">
            <X className="w-3.5 h-3.5" />中止启动
          </Button>
        ) : (
          <Button size="sm" onClick={onBatchStart} loading={batchStarting} disabled={batchOperating} title="批量启动">
            <Play className="w-3.5 h-3.5" />启动
          </Button>
        )}
        <Button size="sm" variant="secondary" onClick={onBatchStop} loading={batchStopping} title="批量停止">
          <Square className="w-3.5 h-3.5" />停止
        </Button>
        <Button size="sm" variant="secondary" onClick={onBatchExport} loading={exporting} disabled={batchOperating} title="导出实例">
          <ArrowUpFromLine className="w-3.5 h-3.5" />导出
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="secondary" disabled={batchOperating}>
              <span>更多批量</span>
              <ChevronDown className="w-3.5 h-3.5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            <DropdownMenuItem onSelect={onOpenBatchAssignProxy}>
              <Globe className="w-4 h-4 text-[var(--color-text-muted)]" />
              <span>1:1 分配空闲代理</span>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onOpenBatchSwitchCore}>
              <Cpu className="w-4 h-4 text-[var(--color-text-muted)]" />
              <span>批量切换内核</span>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onOpenBatchMoveGroup}>
              <FolderInput className="w-4 h-4 text-[var(--color-text-muted)]" />
              <span>批量移动分组</span>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onOpenBatchEditTags}>
              <Tag className="w-4 h-4 text-[var(--color-text-muted)]" />
              <span>批量编辑标签</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button
          size="sm"
          variant="ghost"
          onClick={onBatchDelete}
          disabled={batchOperating || batchStarting || batchStopping}
          title="批量删除"
          className="text-[#DC2626] hover:text-[#B91C1C]"
        >
          <Trash2 className="w-3.5 h-3.5" />删除
        </Button>
      </div>
    </div>
  )
}

interface KeywordInlineRowProps {
  keywords: string[]
}

export const KeywordInlineRow = memo(function KeywordInlineRow({ keywords }: KeywordInlineRowProps) {
  const [expanded, setExpanded] = useState(false)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [isOverflowing, setIsOverflowing] = useState(false)

  const handleCopyKeyword = async (keyword: string) => {
    try {
      await navigator.clipboard.writeText(keyword)
      toast.success('关键字已复制')
    } catch {
      toast.error('复制关键字失败', undefined, { title: '复制失败', persistent: false })
    }
  }

  useEffect(() => {
    if (containerRef.current) {
      setIsOverflowing(containerRef.current.scrollHeight > 36)
    }
  }, [keywords])

  if (!keywords?.length) {
    return <span className="text-xs text-[var(--color-text-muted)]">-</span>
  }

  return (
    <div className="flex items-start gap-3 w-full min-w-0">
      <div
        ref={containerRef}
        className={`flex flex-wrap gap-2 flex-1 min-w-0 transition-all duration-150 ${expanded ? '' : 'overflow-hidden max-h-[32px]'}`}
      >
        {keywords.map((keyword, index) => (
          <button
            type="button"
            key={index}
            className="inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-md border border-[var(--color-border-default)] bg-[var(--color-bg-surface)] px-2.5 py-1 text-left text-xs text-[var(--color-text-secondary)] transition-colors hover:border-[var(--color-accent)] hover:text-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
            title={`点击复制：${keyword}`}
            onClick={() => { void handleCopyKeyword(keyword) }}
          >
            <span className="text-[var(--color-text-muted)] font-mono shrink-0">{index + 1}.</span>
            <span className="truncate">{keyword}</span>
          </button>
        ))}
      </div>
      {isOverflowing && (
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="shrink-0 flex items-center gap-1 text-xs font-medium text-[var(--color-accent)] hover:text-[#2563EB] mt-1 focus:outline-none"
        >
          {expanded ? (
            <>收回 <ChevronUp className="w-3.5 h-3.5" /></>
          ) : (
            <>展开详情 <ChevronDown className="w-3.5 h-3.5" /></>
          )}
        </button>
      )}
    </div>
  )
})
