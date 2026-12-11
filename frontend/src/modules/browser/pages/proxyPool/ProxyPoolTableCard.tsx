import { useMemo } from 'react'
import { MoreHorizontal, Pencil, Wifi } from 'lucide-react'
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
  Select,
  Table,
} from '../../../../shared/components'
import type { SortOrder, TableColumn } from '../../../../shared/components/Table'
import type { ProxyIPHealthResult } from '../../types'
import { BUILTIN_PROXY_IDS, isSelectableProxyDisplay, sourceHostLabel, type ProxyDisplayInfo } from './helpers'

interface ProxyPoolTableCardProps {
  allFilteredSelected: boolean
  checkingIPHealthIds: Set<string>
  data: ProxyDisplayInfo[]
  filterGroup: string
  filterKeyword: string
  filterProtocol: string
  filterAvailableOnly: boolean
  globalCustomDns: string
  groups: string[]
  ipHealthMap: Record<string, ProxyIPHealthResult>
  loading: boolean
  onCheckOneIPHealth: (record: ProxyDisplayInfo) => void
  onClearFilters: () => void
  onDelete: (proxyId: string) => void
  onEdit: (record: ProxyDisplayInfo) => void
  onFilterGroupChange: (nextValue: string) => void
  onFilterKeywordChange: (nextValue: string) => void
  onFilterProtocolChange: (nextValue: string) => void
  onFilterAvailableOnlyChange: (checked: boolean) => void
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
  globalCustomDns,
  groups,
  ipHealthMap,
  loading,
  onCheckOneIPHealth,
  onClearFilters,
  onDelete,
  onEdit,
  onFilterGroupChange,
  onFilterKeywordChange,
  onFilterProtocolChange,
  onFilterAvailableOnlyChange,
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
  const hasActiveFilters =
    filterProtocol !== 'all' || !!filterKeyword || filterGroup !== 'all' || filterAvailableOnly

  const renderLatency = (record: ProxyDisplayInfo) => {
    const engine = latencyEngineMap[record.proxyId]
    const engineSuffix = engine ? `（${engine}）` : ''
    if (record.proxyConfig === 'direct://') {
      return <span className="text-[#667085] text-[13px]">不适用</span>
    }
    const value = latencyMap[record.proxyId]
    if (value === undefined) return <span className="text-[#667085] text-[13px]">未测速</span>
    if (value === -1) return <span className="text-[#667085] text-[13px] animate-pulse">测试中...</span>
    const error = latencyErrorMap[record.proxyId] || ''
    if (value === -2) return <span className="text-[#DC2626] text-[13px]" title={(error || '测速超时') + engineSuffix}>超时</span>
    if (value === -3) return <span className="text-[#667085] text-[13px]" title={(error || '协议不支持') + engineSuffix}>不支持</span>
    if (value === -4) return <span className="text-[#DC2626] text-[13px]" title={(error || '测速失败') + engineSuffix}>失败</span>
    const color = value < 200 ? 'text-[#059669]' : value < 500 ? 'text-[#D97706]' : 'text-[#DC2626]'
    return (
      <span
        className={`font-mono-data text-[13px] font-medium ${color}`}
        title={engine ? `测速方式：${engine}` : undefined}
      >
        {value} ms
      </span>
    )
  }

  const renderIPHealth = (record: ProxyDisplayInfo) => {
    if (record.proxyConfig === 'direct://') {
      return <span className="text-[#667085] text-[13px]">不适用</span>
    }
    if (checkingIPHealthIds.has(record.proxyId)) {
      return <span className="text-[#667085] text-[13px] animate-pulse">检测中...</span>
    }

    const result = ipHealthMap[record.proxyId]
    if (!result) return <span className="text-[#667085] text-[13px]">未检测</span>
    if (!result.ok) {
      return (
        <div className="flex items-center gap-2">
          <span className="text-[13px] text-[#DC2626] truncate max-w-[120px]" title={result.error || '检测失败'}>失败</span>
          <Button size="sm" variant="ghost" onClick={(event) => { event.stopPropagation(); onOpenIPHealthDetail(record.proxyId) }}>原始</Button>
        </div>
      )
    }

    const location = [result.country, result.region, result.city].filter(Boolean).join(' / ')
    return (
      <div className="flex items-center gap-2 min-w-0">
        <div className="min-w-0">
          <div className="font-mono-data text-[13px] text-[#101828] truncate">{result.ip || '-'}</div>
          <div className="font-mono-data text-[12px] text-[#667085] truncate">
            {`fraud ${result.fraudScore} | ${result.isResidential ? '住宅' : '机房'}${location ? ` | ${location}` : ''}`}
          </div>
        </div>
        <Button size="sm" variant="ghost" onClick={(event) => { event.stopPropagation(); onOpenIPHealthDetail(record.proxyId) }}>原始</Button>
      </div>
    )
  }

  const columns = useMemo<TableColumn<ProxyDisplayInfo>[]>(() => [
    {
      key: 'checkbox',
      title: '',
      width: '44px',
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
      render: (value, record) => (
        <div className="flex flex-wrap items-center gap-1.5 min-w-[180px]">
          <span className="font-medium text-[#101828] truncate max-w-[260px]" title={value}>{value}</span>
          {record.type && record.type !== '-' && (
            <Badge variant="default" size="sm">{record.type.toUpperCase()}</Badge>
          )}
          {record.sourceMissing && (
            <Badge variant="error" size="sm">异常</Badge>
          )}
          {globalCustomDns.trim() ? (
            <Badge variant="info" size="sm">自定义DNS</Badge>
          ) : record.dnsServers?.trim() ? (
            <Badge variant="default" size="sm">节点DNS</Badge>
          ) : null}
        </div>
      ),
    },
    {
      key: 'server',
      title: '服务器地址',
      width: '210px',
      sortable: true,
      render: (_, record) => {
        if (!record.server) return <span className="text-[#667085]">-</span>
        const address = record.port > 0 ? `${record.server}:${record.port}` : record.server
        return <span className="font-mono-data text-[13px] text-[#475467]">{address}</span>
      },
    },
    {
      key: 'groupName',
      title: '分组 / 来源',
      width: '160px',
      sortable: true,
      render: (value, record) => {
        const hasGroup = Boolean(value)
        const hasSource = Boolean(record.sourceUrl)
        if (!hasGroup && !hasSource) return <span className="text-[#667085]">-</span>
        const host = hasSource ? sourceHostLabel(record.sourceUrl) : ''
        const intervalM = record.sourceRefreshIntervalM > 0 ? record.sourceRefreshIntervalM : 60
        return (
          <div className="flex flex-col gap-1 min-w-0">
            {hasGroup && <Badge variant="info" size="sm" className="self-start">{value}</Badge>}
            {hasSource && (
              <span
                className="text-[12px] text-[#667085] truncate"
                title={`${record.sourceUrl} · ${record.sourceAutoRefresh ? `自动刷新 ${intervalM} 分钟` : '手动刷新'}`}
              >
                {host}
              </span>
            )}
          </div>
        )
      },
    },
    {
      key: 'latency',
      title: '连接延迟',
      width: '116px',
      sortable: true,
      render: (_, record) => renderLatency(record),
    },
    {
      key: 'ipHealth',
      title: '出口 IP 健康',
      width: '220px',
      render: (_, record) => renderIPHealth(record),
    },
    {
      key: 'actions',
      title: '操作',
      width: '124px',
      align: 'right',
      render: (_, record) => {
        const isBuiltin = BUILTIN_PROXY_IDS.has(record.proxyId)
        const sourceId = record.sourceId || ''
        const hasSource = !!sourceId && !!record.sourceUrl
        return (
          <div className="inline-flex items-center justify-end gap-1" onClick={(event) => event.stopPropagation()}>
            <Button
              size="icon-sm"
              variant="ghost"
              title="测速"
              onClick={() => onTestOne(record)}
              loading={latencyMap[record.proxyId] === -1}
              disabled={record.proxyConfig === 'direct://'}
            >
              {latencyMap[record.proxyId] !== -1 && <Wifi className="w-4 h-4" />}
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              disabled={isBuiltin}
              title={isBuiltin ? '内置代理不可编辑' : '编辑'}
              onClick={() => { if (!isBuiltin) onEdit(record) }}
            >
              <Pencil className="w-4 h-4" />
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="icon-sm" variant="ghost" title="更多">
                  <MoreHorizontal className="w-4 h-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-36">
                {hasSource && (
                  <DropdownMenuItem
                    disabled={refreshingSourceIds.has(sourceId)}
                    onSelect={() => onRefreshSingleSource(sourceId)}
                  >
                    刷新订阅
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  disabled={record.proxyConfig === 'direct://' || checkingIPHealthIds.has(record.proxyId)}
                  onSelect={() => onCheckOneIPHealth(record)}
                >
                  IP健康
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
    checkingIPHealthIds,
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
    onToggleOne,
    refreshingSourceIds,
    selectedIds,
  ])

  return (
    <Card className="w-full min-w-0 max-w-full">
      <div className="flex flex-wrap items-center gap-3 mb-5 min-w-0">
        <Input
          value={filterKeyword}
          onChange={event => onFilterKeywordChange(event.target.value)}
          placeholder="搜索名称或服务器..."
          className="w-[220px]"
        />
        <Select
          aria-label="代理协议筛选"
          value={filterProtocol}
          onValueChange={onFilterProtocolChange}
          className="w-[136px]"
          options={protocolOptions.map(protocol => ({
            value: protocol,
            label: protocol === 'all' ? '全部协议' : protocol.toUpperCase(),
          }))}
        />
        <Select
          aria-label="代理分组筛选"
          value={filterGroup}
          onValueChange={onFilterGroupChange}
          className="w-[148px]"
          options={[
            { value: 'all', label: '全部分组' },
            ...groups.map(group => ({ value: group, label: group })),
          ]}
        />
        {hasActiveFilters && (
          <Button size="md" variant="ghost" onClick={onClearFilters}>清除筛选</Button>
        )}
        <Checkbox
          checked={filterAvailableOnly}
          onChange={onFilterAvailableOnlyChange}
          label="只展示可用"
        />
        <div className="ml-auto flex items-center gap-3 shrink-0">
          {data.some(isSelectableProxyDisplay) && (
            <Checkbox
              checked={allFilteredSelected}
              indeterminate={someFilteredSelected && !allFilteredSelected}
              onChange={() => onToggleAll()}
              label="全选"
              className="text-[#667085]"
            />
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
        data={data}
        rowKey="proxyId"
        loading={loading}
        tableMinWidth={900}
        maxHeight="none"
        emptyText="暂无节点配置，点击上方「导入代理」添加"
        sortColumn={sortColumn}
        sortOrder={sortOrder}
        onSort={onSort}
      />
    </Card>
  )
}
