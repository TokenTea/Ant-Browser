import { useEffect, useMemo, useState } from 'react'
import { HeartPulse, MoreHorizontal, Pencil, Radar } from 'lucide-react'
import {
  Badge,
  Button,
  Card,
  Checkbox,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
  Pagination,
  Select,
  Table,
  Tooltip,
} from '../../../../shared/components'
import type { SortOrder, TableColumn } from '../../../../shared/components/Table'
import type { BrowserProfile, BrowserProxy, ProxyIPHealthResult } from '../../types'
import { formatLatencyLabel, getLatencyToneClass, isDirectProxyConfig } from '../../utils/proxyStatusDisplay'
import {
  BUILTIN_PROXY_IDS,
  formatOccupancyTooltip,
  isSelectableProxyDisplay,
  sourceHostLabel,
  type ProxyDisplayInfo,
} from './helpers'

interface ProxyPoolTableCardProps {
  allFilteredSelected: boolean
  checkingIPHealthIds: Set<string>
  data: ProxyDisplayInfo[]
  filterGroup: string
  filterKeyword: string
  filterProtocol: string
  filterAvailableOnly: boolean
  filterUnoccupiedOnly: boolean
  globalCustomDns: string
  groups: string[]
  ipHealthMap: Record<string, ProxyIPHealthResult>
  loading: boolean
  proxyUsageMap: Map<string, BrowserProfile[]>
  proxyChainRefMap: Map<string, BrowserProxy[]>
  onCheckOneIPHealth: (record: ProxyDisplayInfo) => void
  onClearFilters: () => void
  onDelete: (proxyId: string) => void
  onEdit: (record: ProxyDisplayInfo) => void
  onFilterGroupChange: (nextValue: string) => void
  onFilterKeywordChange: (nextValue: string) => void
  onFilterProtocolChange: (nextValue: string) => void
  onFilterAvailableOnlyChange: (checked: boolean) => void
  onFilterUnoccupiedOnlyChange: (checked: boolean) => void
  onOpenBatchDelete: () => void
  onOpenIPHealthDetail: (proxyId: string) => void
  onRefreshSingleSource: (sourceId: string) => void
  onSort: (next: { column: string; order: SortOrder }) => void
  onTestOne: (record: ProxyDisplayInfo) => void
  onToggleAll: () => void
  onToggleOne: (proxyId: string) => void
  protocolOptions: string[]
  refreshingSourceIds: Set<string>
  selectedCount: number
  selectedIds: Set<string>
  someFilteredSelected: boolean
  sortColumn: string
  sortOrder: SortOrder
  latencyMap: Record<string, number>
  latencyEngineMap: Record<string, string>
  latencyErrorMap: Record<string, string>
}

export function ProxyPoolTableCard({
  allFilteredSelected,
  checkingIPHealthIds,
  data,
  filterGroup,
  filterKeyword,
  filterProtocol,
  filterAvailableOnly,
  filterUnoccupiedOnly,
  globalCustomDns,
  groups,
  ipHealthMap,
  loading,
  proxyUsageMap,
  proxyChainRefMap,
  onCheckOneIPHealth,
  onClearFilters,
  onDelete,
  onEdit,
  onFilterGroupChange,
  onFilterKeywordChange,
  onFilterProtocolChange,
  onFilterAvailableOnlyChange,
  onFilterUnoccupiedOnlyChange,
  onOpenBatchDelete,
  onOpenIPHealthDetail,
  onRefreshSingleSource,
  onSort,
  onTestOne,
  onToggleAll,
  onToggleOne,
  protocolOptions,
  refreshingSourceIds,
  selectedCount,
  selectedIds,
  someFilteredSelected,
  sortColumn,
  sortOrder,
  latencyMap,
  latencyEngineMap,
  latencyErrorMap,
}: ProxyPoolTableCardProps) {
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(50)

  useEffect(() => {
    setPage(1)
  }, [filterKeyword, filterProtocol, filterGroup, filterAvailableOnly, filterUnoccupiedOnly, sortColumn, sortOrder])

  const totalPages = Math.max(1, Math.ceil(data.length / pageSize))
  const safePage = Math.min(Math.max(1, page), totalPages)
  const pagedData = useMemo(
    () => data.slice((safePage - 1) * pageSize, safePage * pageSize),
    [data, safePage, pageSize],
  )

  const hasActiveFilters =
    filterProtocol !== 'all'
    || !!filterKeyword.trim()
    || filterGroup !== 'all'
    || filterAvailableOnly
    || filterUnoccupiedOnly

  const renderLatency = (record: ProxyDisplayInfo) => {
    const isDirect = isDirectProxyConfig(record.proxyId, record.proxyConfig)
    if (isDirect) {
      return <span className="text-[#667085] text-[13px]">不适用</span>
    }
    const engine = latencyEngineMap[record.proxyId]
    const engineSuffix = engine ? `（${engine}）` : ''
    const value = latencyMap[record.proxyId]
    if (value === undefined) return <span className="text-[#667085] text-[13px]">未测速</span>
    if (value === -1) return <span className="text-[#667085] text-[13px] animate-pulse">测试中...</span>
    const error = latencyErrorMap[record.proxyId] || ''
    if (value === -2) {
      return (
        <Tooltip content={(error || '测速超时') + engineSuffix} side="top" className="max-w-[360px] break-words">
          <span className="text-[#DC2626] text-[13px]">超时</span>
        </Tooltip>
      )
    }
    if (value === -3) {
      return (
        <Tooltip content={(error || '协议不支持') + engineSuffix} side="top" className="max-w-[360px] break-words">
          <span className="text-[#667085] text-[13px]">不支持</span>
        </Tooltip>
      )
    }
    if (value === -4) {
      return (
        <Tooltip content={(error || '测速失败') + engineSuffix} side="top" className="max-w-[360px] break-words">
          <span className="text-[#DC2626] text-[13px]">不可用</span>
        </Tooltip>
      )
    }
    const color = getLatencyToneClass(value, true, false)
    const latencyNode = (
      <span className={`font-mono-data text-[13px] font-medium ${color}`}>
        {formatLatencyLabel(value, true, false)}
      </span>
    )
    return engine ? (
      <Tooltip content={`测速方式：${engine}`} side="top">
        {latencyNode}
      </Tooltip>
    ) : latencyNode
  }

  const renderIPHealth = (record: ProxyDisplayInfo) => {
    if (isDirectProxyConfig(record.proxyId, record.proxyConfig)) {
      return <span className="text-[#667085] text-[13px]">不适用</span>
    }
    if (checkingIPHealthIds.has(record.proxyId)) {
      return <span className="text-[#667085] text-[13px] animate-pulse">检测中...</span>
    }

    const result = ipHealthMap[record.proxyId]
    if (!result) return <span className="text-[#667085] text-[13px]">未检测</span>
    if (!result.ok) {
      return (
        <div className="flex items-center gap-2 w-full min-w-0">
          <Tooltip content={result.error || '检测失败'} side="top" className="max-w-[360px] break-words">
            <span className="flex-1 min-w-0 text-[13px] text-[#DC2626] truncate">失败</span>
          </Tooltip>
          <Button
            size="sm"
            variant="ghost"
            className="h-5 px-1.5 text-xs shrink-0"
            onClick={(event) => { event.stopPropagation(); onOpenIPHealthDetail(record.proxyId) }}
          >
            详情
          </Button>
        </div>
      )
    }

    const fullLocation = [result.country, result.region, result.city].filter(Boolean).join(' / ')
    const shortLocation = result.country && result.city
      ? `${result.country} · ${result.city}`
      : result.country && result.region
        ? `${result.country} · ${result.region}`
        : fullLocation
    const typeLabel = result.isResidential ? '住宅' : result.isBroadcast ? '广播' : '机房'
    const summaryText = `${shortLocation ? `${shortLocation} · ` : ''}${typeLabel} · 风险 ${result.fraudScore}`
    const fullSummaryText = `${fullLocation ? `${fullLocation} · ` : ''}${typeLabel} · 风险分 ${result.fraudScore}`
    return (
      <div className="w-full min-w-0">
        <div className="flex items-center gap-1.5 w-full min-w-0">
          <Tooltip content={result.ip || '-'} side="top">
            <span className="flex-1 min-w-0 font-mono-data text-[13px] text-[var(--color-text-primary)] truncate">
              {result.ip || '-'}
            </span>
          </Tooltip>
          <Button
            size="sm"
            variant="ghost"
            className="h-5 px-1.5 text-xs shrink-0"
            onClick={(event) => { event.stopPropagation(); onOpenIPHealthDetail(record.proxyId) }}
          >
            详情
          </Button>
        </div>
        <Tooltip content={fullSummaryText} side="top" className="max-w-[380px] break-words">
          <div className="font-mono-data text-[12px] text-[var(--color-text-muted)] truncate">{summaryText}</div>
        </Tooltip>
      </div>
    )
  }

  const columns = useMemo<TableColumn<ProxyDisplayInfo>[]>(() => [
    {
      key: 'checkbox',
      title: (
        <Checkbox
          aria-label="全选当前筛选"
          title="全选当前筛选"
          checked={allFilteredSelected}
          indeterminate={someFilteredSelected && !allFilteredSelected}
          disabled={!data.some(isSelectableProxyDisplay)}
          onChange={() => onToggleAll()}
        />
      ),
      width: '42px',
      render: (_, record) => (
        <Checkbox
          aria-label={`选择节点 ${record.proxyName || record.proxyId}`}
          checked={selectedIds.has(record.proxyId)}
          disabled={!isSelectableProxyDisplay(record)}
          onChange={() => onToggleOne(record.proxyId)}
          onClick={event => event.stopPropagation()}
        />
      ),
    },
    {
      key: 'proxyName',
      title: '节点名称',
      sortable: true,
      render: (value, record) => {
        const server = record.server?.trim() || ''
        const address = server && server !== '-'
          ? (record.port > 0 ? `${server}:${record.port}` : server)
          : ''
        return (
          <div className="w-full min-w-0">
            <div className="flex items-center gap-1.5 w-full min-w-0">
              <Tooltip content={String(value || '')} side="top" className="max-w-[360px] break-all">
                <span className="font-medium text-[#101828] truncate min-w-0">{value}</span>
              </Tooltip>
              {record.type && record.type !== '-' && (
                <Badge variant="default" size="sm" className="shrink-0">{record.type.toUpperCase()}</Badge>
              )}
              {record.sourceMissing && (
                <Badge variant="error" size="sm" className="shrink-0">异常</Badge>
              )}
              {!globalCustomDns.trim() && record.dnsServers?.trim() ? (
                <Badge variant="default" size="sm" className="shrink-0">节点 DNS</Badge>
              ) : null}
            </div>
            {address && (
              <Tooltip content={address} side="top" className="max-w-[360px] break-all">
                <span className="mt-0.5 block w-full font-mono-data text-[12px] text-[var(--color-text-muted)] truncate">
                  {address}
                </span>
              </Tooltip>
            )}
          </div>
        )
      },
    },
    {
      key: 'groupName',
      title: '分组 / 来源',
      width: '96px',
      sortable: true,
      render: (value, record) => {
        const hasGroup = Boolean(value)
        const hasSource = Boolean(record.sourceUrl)
        if (!hasGroup && !hasSource) return <span className="text-[#667085]">-</span>
        const host = hasSource ? sourceHostLabel(record.sourceUrl) : ''
        const intervalM = record.sourceRefreshIntervalM > 0 ? record.sourceRefreshIntervalM : 60
        const sourceTip = `${record.sourceUrl} · ${record.sourceAutoRefresh ? `自动刷新 ${intervalM} 分钟` : '手动刷新'}`
        return (
          <div className="flex flex-col gap-1 w-full min-w-0">
            {hasGroup && (
              <Tooltip content={String(value)} side="top">
                <span className="inline-flex max-w-full self-start">
                  <Badge variant="info" size="sm" className="max-w-full">
                    <span className="truncate">{value}</span>
                  </Badge>
                </span>
              </Tooltip>
            )}
            {hasSource && (
              <Tooltip content={sourceTip} side="top" className="max-w-[380px] break-all">
                <span className="block w-full text-[12px] text-[#667085] truncate">{host}</span>
              </Tooltip>
            )}
          </div>
        )
      },
    },
    {
      key: 'occupancy',
      title: '占用情况',
      width: '88px',
      render: (_, record) => {
        if (isDirectProxyConfig(record.proxyId, record.proxyConfig)) {
          return <span className="text-[#667085] text-[13px]">不适用</span>
        }
        const boundProfiles = proxyUsageMap.get(record.proxyId) || []
        const chainRefs = proxyChainRefMap.get(record.proxyId) || []
        const count = boundProfiles.length
        const tooltipText = formatOccupancyTooltip(boundProfiles, chainRefs)
        return (
          <Tooltip content={<span className="whitespace-pre-line">{tooltipText}</span>} side="top">
            <span className="inline-flex">
              <Badge variant={count > 0 ? 'info' : 'default'} size="sm">
                {count > 0 ? `已绑 ${count}` : '空闲'}
              </Badge>
            </span>
          </Tooltip>
        )
      },
    },
    {
      key: 'latency',
      title: '连接延迟',
      width: '80px',
      sortable: true,
      render: (_, record) => renderLatency(record),
    },
    {
      key: 'ipHealth',
      title: '出口 IP 健康',
      render: (_, record) => renderIPHealth(record),
    },
    {
      key: 'actions',
      title: '操作',
      width: '116px',
      align: 'right',
      render: (_, record) => {
        const isBuiltin = BUILTIN_PROXY_IDS.has(record.proxyId)
        const isDirect = isDirectProxyConfig(record.proxyId, record.proxyConfig)
        const sourceId = record.sourceId || ''
        const hasSource = !!sourceId && !!record.sourceUrl
        return (
          <div className="inline-flex items-center justify-end gap-0.5" onClick={(event) => event.stopPropagation()}>
            <Tooltip content={isDirect ? '直连模式无需测速' : '测速'} side="top">
              <Button
                size="icon-sm"
                variant="ghost"
                className="h-7 w-7"
                aria-label={isDirect ? '直连模式无需测速' : '测速'}
                onClick={() => onTestOne(record)}
                loading={latencyMap[record.proxyId] === -1}
                disabled={isDirect}
              >
                {latencyMap[record.proxyId] !== -1 && <HeartPulse className="w-4 h-4" />}
              </Button>
            </Tooltip>
            <Tooltip content={isBuiltin ? '内置代理不可编辑' : '编辑代理'} side="top">
              <Button
                size="icon-sm"
                variant="ghost"
                className="h-7 w-7"
                disabled={isBuiltin}
                aria-label={isBuiltin ? '内置代理不可编辑' : '编辑代理'}
                onClick={() => { if (!isBuiltin) onEdit(record) }}
              >
                <Pencil className="w-4 h-4" />
              </Button>
            </Tooltip>
            <DropdownMenu>
              <Tooltip content="更多操作" side="top">
                <DropdownMenuTrigger asChild>
                  <Button size="icon-sm" variant="ghost" className="h-7 w-7" aria-label="更多操作">
                    <MoreHorizontal className="w-4 h-4" />
                  </Button>
                </DropdownMenuTrigger>
              </Tooltip>
              <DropdownMenuContent align="end" className="min-w-[144px]">
                {hasSource && (
                  <DropdownMenuItem
                    disabled={refreshingSourceIds.has(sourceId)}
                    onSelect={() => onRefreshSingleSource(sourceId)}
                  >
                    刷新订阅
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  disabled={isDirect || checkingIPHealthIds.has(record.proxyId)}
                  onSelect={() => onCheckOneIPHealth(record)}
                >
                  <Radar className="w-4 h-4 text-[#667085]" />
                  <span>{isDirect ? '直连无需检测' : 'IP 健康'}</span>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  danger
                  disabled={isBuiltin}
                  onSelect={() => { if (!isBuiltin) onDelete(record.proxyId) }}
                >
                  删除
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )
      },
    },
  ], [
    allFilteredSelected,
    checkingIPHealthIds,
    data,
    globalCustomDns,
    ipHealthMap,
    latencyMap,
    latencyEngineMap,
    latencyErrorMap,
    onCheckOneIPHealth,
    onDelete,
    onEdit,
    onOpenIPHealthDetail,
    onRefreshSingleSource,
    onTestOne,
    onToggleAll,
    onToggleOne,
    proxyUsageMap,
    proxyChainRefMap,
    refreshingSourceIds,
    selectedIds,
    someFilteredSelected,
  ])

  return (
    <Card padding="none" className="w-full min-w-0 max-w-full">
      <div className="flex flex-wrap items-center gap-3 border-b border-[var(--color-border-muted)] px-5 py-4 min-w-0">
        <Input
          value={filterKeyword}
          onChange={event => onFilterKeywordChange(event.target.value)}
          onClear={() => onFilterKeywordChange('')}
          placeholder="搜索名称或服务器..."
          className="w-[200px]"
        />
        <Select
          aria-label="代理协议筛选"
          value={filterProtocol}
          onValueChange={onFilterProtocolChange}
          className="w-[128px]"
          options={protocolOptions.map(protocol => ({
            value: protocol,
            label: protocol === 'all' ? '全部协议' : protocol.toUpperCase(),
          }))}
        />
        <Select
          aria-label="代理分组筛选"
          value={filterGroup}
          onValueChange={onFilterGroupChange}
          className="w-[140px]"
          options={[
            { value: 'all', label: '全部分组' },
            ...groups.map(group => ({ value: group, label: group })),
          ]}
        />
        <Checkbox
          checked={filterAvailableOnly}
          onChange={onFilterAvailableOnlyChange}
          label="仅显示可用"
        />
        <Checkbox
          checked={filterUnoccupiedOnly}
          onChange={onFilterUnoccupiedOnlyChange}
          label="仅看未占用节点"
        />
        {hasActiveFilters && (
          <Button size="md" variant="ghost" onClick={onClearFilters}>重置筛选</Button>
        )}
        <div className="ml-auto flex items-center gap-3 shrink-0">
          {globalCustomDns.trim() && (
            <Tooltip
              content={<span className="whitespace-pre-line font-mono-data">{globalCustomDns.trim()}</span>}
              side="top"
            >
              <span className="inline-flex">
                <Badge variant="info" size="sm">已启用全局自定义 DNS</Badge>
              </span>
            </Tooltip>
          )}
          {selectedCount > 0 && (
            <Button size="md" variant="danger" onClick={onOpenBatchDelete}>
              删除所选 ({selectedCount})
            </Button>
          )}
        </div>
      </div>
      <Table
        columns={columns}
        data={pagedData}
        rowKey="proxyId"
        loading={loading}
        compact
        tableLayout="fixed"
        tableMinWidth={860}
        maxHeight="none"
        emptyText="暂无节点配置，点击上方「导入代理」添加"
        sortColumn={sortColumn}
        sortOrder={sortOrder}
        onSort={onSort}
      />
      <Pagination
        total={data.length}
        page={safePage}
        pageSize={pageSize}
        onPageChange={setPage}
        onPageSizeChange={(nextSize) => {
          setPageSize(nextSize)
          setPage(1)
        }}
        className="border-t border-[var(--color-border-muted)] px-5 py-3"
      />
    </Card>
  )
}
