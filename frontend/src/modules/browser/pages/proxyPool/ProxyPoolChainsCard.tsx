import { AlertTriangle, ArrowRight, HeartPulse, Link2, Pencil, Radar, Trash2 } from 'lucide-react'
import { Badge, Button, Card, Table, Tooltip } from '../../../../shared/components'
import type { TableColumn } from '../../../../shared/components/Table'
import type { ProxyIPHealthResult } from '../../types'
import { formatLatencyLabel, getLatencyToneClass } from '../../utils/proxyStatusDisplay'
import type { ProxyDisplayInfo } from './helpers'

interface ProxyPoolChainsCardProps {
  data: ProxyDisplayInfo[]
  loading: boolean
  latencyMap: Record<string, number>
  latencyErrorMap: Record<string, string>
  ipHealthMap: Record<string, ProxyIPHealthResult>
  checkingIPHealthIds: Set<string>
  onCreateChain?: () => void
  onEditChain: (record: ProxyDisplayInfo) => void
  onDeleteChain: (proxyId: string) => void
  onTestOne: (record: ProxyDisplayInfo) => void
  onCheckOneIPHealth: (record: ProxyDisplayInfo) => void
  onOpenIPHealthDetail: (proxyId: string) => void
}

export function ProxyPoolChainsCard({
  data,
  loading,
  latencyMap,
  latencyErrorMap,
  ipHealthMap,
  checkingIPHealthIds,
  onEditChain,
  onDeleteChain,
  onTestOne,
  onCheckOneIPHealth,
  onOpenIPHealthDetail,
}: ProxyPoolChainsCardProps) {
  const renderLatency = (record: ProxyDisplayInfo) => {
    const value = latencyMap[record.proxyId]
    if (value === undefined) return <span className="text-[12px] text-[#667085]">未测速</span>
    if (value === -1) return <span className="text-[12px] text-[#667085] animate-pulse">测试中...</span>
    const error = latencyErrorMap[record.proxyId] || ''
    if (value === -2) {
      return (
        <Tooltip content={error || '测速超时'} side="top" className="max-w-[360px] break-words">
          <span className="text-[12px] text-[#DC2626]">超时</span>
        </Tooltip>
      )
    }
    if (value === -3) {
      return (
        <Tooltip content={error || '协议不支持'} side="top" className="max-w-[360px] break-words">
          <span className="text-[12px] text-[#667085]">不支持</span>
        </Tooltip>
      )
    }
    if (value === -4) {
      return (
        <Tooltip content={error || '测速失败'} side="top" className="max-w-[360px] break-words">
          <span className="text-[12px] text-[#DC2626]">不可用</span>
        </Tooltip>
      )
    }
    const color = getLatencyToneClass(value, true, false)
    return <span className={`font-mono-data text-[12px] font-medium ${color}`}>{formatLatencyLabel(value, true, false)}</span>
  }

  const renderIPHealth = (record: ProxyDisplayInfo) => {
    if (checkingIPHealthIds.has(record.proxyId)) {
      return <span className="text-[12px] text-[#667085] animate-pulse">检测中...</span>
    }
    const result = ipHealthMap[record.proxyId]
    if (!result) return <span className="text-[12px] text-[#667085]">未检测</span>
    if (!result.ok) {
      return (
        <div className="flex items-center gap-2 w-full min-w-0">
          <Tooltip content={result.error || '检测失败'} side="top" className="max-w-[360px] break-words">
            <span className="flex-1 min-w-0 text-[12px] text-[#DC2626] truncate">失败</span>
          </Tooltip>
          <Button
            size="sm"
            variant="ghost"
            className="h-5 px-1.5 text-xs shrink-0"
            onClick={() => onOpenIPHealthDetail(record.proxyId)}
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
            onClick={() => onOpenIPHealthDetail(record.proxyId)}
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

  const columns: TableColumn<ProxyDisplayInfo>[] = [
    {
      key: 'proxyName',
      title: '代理链名称',
      width: '156px',
      render: (value, record) => (
        <div className="flex items-center gap-1.5 w-full min-w-0">
          <Link2 className="w-4 h-4 text-[#2563EB] shrink-0" />
          <Tooltip content={String(value || '')} side="top" className="max-w-[360px] break-all">
            <span className="font-medium text-[#101828] truncate flex-1 min-w-0">{value}</span>
          </Tooltip>
          {record.chainHasMissingHop && (
            <Badge variant="error" size="sm" className="shrink-0">
              <AlertTriangle className="w-3 h-3" />
              节点缺失
            </Badge>
          )}
        </div>
      ),
    },
    {
      key: 'groupName',
      title: '分组',
      width: '88px',
      render: (value) => value ? (
        <Tooltip content={String(value)} side="top">
          <span className="inline-flex max-w-full">
            <Badge variant="info" size="sm" className="max-w-full">
              <span className="truncate">{value}</span>
            </Badge>
          </span>
        </Tooltip>
      ) : (
        <span className="text-[#667085]">-</span>
      ),
    },
    {
      key: 'hops',
      title: '转发路径',
      render: (_, record) => {
        const hops = record.chainHops || []
        if (hops.length === 0) {
          return <span className="text-[12px] text-[#DC2626]">配置为空</span>
        }
        return (
          <div className="flex flex-wrap items-center gap-1 py-0.5 w-full min-w-0">
            {hops.map((hop, idx) => (
              <span key={`${hop.proxyId}-${idx}`} className="inline-flex items-center gap-1 max-w-full min-w-0">
                {idx > 0 && <ArrowRight className="w-3.5 h-3.5 text-[#98A2B3] shrink-0" />}
                <Tooltip content={hop.proxyName} side="top" className="max-w-[360px] break-all">
                  <span className="inline-flex max-w-[160px] min-w-0">
                    <Badge
                      variant={hop.missing ? 'error' : idx === hops.length - 1 ? 'info' : 'default'}
                      size="sm"
                      className="max-w-full"
                    >
                      <span className="truncate">{hop.proxyName}</span>
                    </Badge>
                  </span>
                </Tooltip>
              </span>
            ))}
          </div>
        )
      },
    },
    {
      key: 'latency',
      title: '链路延迟',
      width: '84px',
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
      width: '172px',
      align: 'right',
      render: (_, record) => (
        <div className="inline-flex items-center justify-end gap-1">
          <Tooltip content={record.chainHasMissingHop ? '存在缺失节点，无法测速' : '测速'} side="top">
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="测速"
              loading={latencyMap[record.proxyId] === -1}
              disabled={record.chainHasMissingHop}
              onClick={() => onTestOne(record)}
            >
              {latencyMap[record.proxyId] !== -1 && <HeartPulse className="w-4 h-4" />}
            </Button>
          </Tooltip>
          <Tooltip content={record.chainHasMissingHop ? '存在缺失节点，无法检测出口 IP' : '检测出口 IP'} side="top">
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="检测出口 IP"
              loading={checkingIPHealthIds.has(record.proxyId)}
              disabled={record.chainHasMissingHop}
              onClick={() => onCheckOneIPHealth(record)}
            >
              {!checkingIPHealthIds.has(record.proxyId) && <Radar className="w-4 h-4" />}
            </Button>
          </Tooltip>
          <Tooltip content="编辑代理链" side="top">
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="编辑代理链"
              onClick={() => onEditChain(record)}
            >
              <Pencil className="w-4 h-4" />
            </Button>
          </Tooltip>
          <Tooltip content="删除代理链" side="top">
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="删除代理链"
              className="text-[#DC2626] hover:bg-[#FEF2F2] hover:text-[#B91C1C]"
              onClick={() => onDeleteChain(record.proxyId)}
            >
              <Trash2 className="w-4 h-4" />
            </Button>
          </Tooltip>
        </div>
      ),
    },
  ]

  return (
    <Card
      padding="none"
      title={`多跳代理链（${data.length}）`}
    >
      <Table
        columns={columns}
        data={data}
        rowKey="proxyId"
        loading={loading}
        compact
        tableLayout="fixed"
        tableMinWidth={900}
        maxHeight="none"
        emptyText="暂无代理链，点击右上角「新建代理链」组合多个单跳节点"
      />
    </Card>
  )
}
