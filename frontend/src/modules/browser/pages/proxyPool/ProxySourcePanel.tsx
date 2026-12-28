import { useEffect, useMemo, useState } from 'react'
import { RefreshCw, Trash2 } from 'lucide-react'
import { Badge, Button, Card, Input, Select, Switch, Table } from '../../../../shared/components'
import type { TableColumn } from '../../../../shared/components/Table'
import type { BrowserProxy } from '../../types'
import { normalizeRefreshIntervalM, parseTimestampMs, sourceHostLabel } from './helpers.sources'
import type { URLImportSourceMeta } from './helpers.types'
import { ProxySourceAbnormalModal } from './ProxySourceAbnormalModal'

interface ProxySourcePanelProps {
  sources: URLImportSourceMeta[]
  proxies: BrowserProxy[]
  countryMatchMap?: Record<string, boolean>
  refreshingAll: boolean
  refreshingSourceIds: Set<string>
  cleaningMissing: boolean
  missingCount: number
  fetchProxyOptions: BrowserProxy[]
  onRefreshAll: () => void
  onRefreshOne: (sourceId: string) => void
  onCleanupMissing: () => void
  onSaveSourceConfig: (sourceId: string, autoRefresh: boolean, intervalM: number, fetchProxyId: string, allowCountryMatch: boolean) => Promise<void>
  onReloadProxies: () => Promise<void>
}

interface SourceManagerRow extends URLImportSourceMeta {
  nodeCount: number
  missingCount: number
  lastMs: number
}

interface SourceConfigDraft {
  sourceId: string
  label: string
  autoRefresh: boolean
  intervalM: string
  fetchProxyId: string
  allowCountryMatch: boolean
}

function formatRefreshTime(ms: number): string {
  const date = new Date(ms)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function formatRelativeAge(ms: number): string {
  const diffMin = Math.floor((Date.now() - ms) / 60000)
  if (diffMin < 1) return '刚刚'
  if (diffMin < 60) return `${diffMin} 分钟前`
  const hours = Math.floor(diffMin / 60)
  if (hours < 24) return `${hours} 小时前`
  return `${Math.floor(hours / 24)} 天前`
}

function formatMinutes(m: number): string {
  if (m >= 60 && m % 60 === 0) return `${m / 60} 小时`
  if (m > 60) return `${Math.floor(m / 60)} 小时 ${m % 60} 分`
  return `${m} 分钟`
}

export function ProxySourcePanel({
  sources,
  proxies,
  countryMatchMap = {},
  refreshingAll,
  refreshingSourceIds,
  cleaningMissing,
  missingCount,
  fetchProxyOptions,
  onRefreshAll,
  onRefreshOne,
  onCleanupMissing,
  onSaveSourceConfig,
  onReloadProxies,
}: ProxySourcePanelProps) {
  const [, setNowTick] = useState(0)
  useEffect(() => {
    const timer = window.setInterval(() => setNowTick(value => value + 1), 30_000)
    return () => window.clearInterval(timer)
  }, [])

  const [draft, setDraft] = useState<SourceConfigDraft | null>(null)
  const [savingConfig, setSavingConfig] = useState(false)
  const [abnormalSourceId, setAbnormalSourceId] = useState<string | null>(null)

  useEffect(() => {
    if (draft && !sources.some(item => item.sourceId === draft.sourceId)) {
      setDraft(null)
    }
  }, [sources, draft])

  useEffect(() => {
    if (abnormalSourceId && !sources.some(item => item.sourceId === abnormalSourceId)) {
      setAbnormalSourceId(null)
    }
  }, [sources, abnormalSourceId])

  const rows = useMemo<SourceManagerRow[]>(() => {
    return sources
      .map((meta) => {
        const sourceProxies = proxies.filter(proxy => (proxy.sourceId || '').trim() === meta.sourceId)
        return {
          ...meta,
          nodeCount: sourceProxies.length,
          missingCount: sourceProxies.filter(proxy => proxy.sourceMissing).length,
          lastMs: parseTimestampMs(meta.sourceLastRefreshAt),
        }
      })
      .sort((a, b) => b.lastMs - a.lastMs)
  }, [sources, proxies])

  const abnormalSource = abnormalSourceId
    ? rows.find(row => row.sourceId === abnormalSourceId) || null
    : null

  const columns: TableColumn<SourceManagerRow>[] = [
    {
      key: 'source',
      title: '订阅源',
      render: (_, row) => (
        <div className="w-full min-w-0">
          <div className="truncate text-[13px] font-medium text-[#101828]" title={row.sourceUrl}>
            {sourceHostLabel(row.sourceUrl)}
          </div>
          {(row.sourceGroupName || row.sourceNamePrefix) && (
            <div className="mt-0.5 truncate text-xs text-[#667085]">
              {[
                row.sourceGroupName ? `分组：${row.sourceGroupName}` : '',
                row.sourceNamePrefix ? `前缀：${row.sourceNamePrefix}` : '',
              ].filter(Boolean).join(' · ')}
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'nodeCount',
      title: '节点数',
      width: '120px',
      render: (_, row) => (
        <div className="flex items-center gap-1.5 whitespace-nowrap">
          <span className="text-[13px] text-[#101828]">{row.nodeCount} 个</span>
          {row.missingCount > 0 && (
            <button
              type="button"
              title="点击查看异常节点详情并对齐"
              onClick={() => setAbnormalSourceId(prev => (prev === row.sourceId ? null : row.sourceId))}
              aria-label={`查看异常节点详情（${row.missingCount} 个异常）`}
              className="px-2 py-0.5 text-[12px] rounded-[4px] bg-[#FEF3F2] text-[#B42318] hover:bg-[#FEE4E2] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]/30"
            >
              异常 {row.missingCount}
            </button>
          )}
        </div>
      ),
    },
    {
      key: 'autoRefresh',
      title: '自动刷新',
      width: '200px',
      render: (_, row) => {
        if (!row.sourceAutoRefresh) {
          return <Badge variant="default" size="sm">手动刷新</Badge>
        }
        const intervalM = row.sourceRefreshIntervalM > 0 ? row.sourceRefreshIntervalM : 60
        let nextText = '待首次刷新'
        if (row.lastMs > 0) {
          const dueMs = row.lastMs + intervalM * 60_000
          nextText = dueMs <= Date.now()
            ? '已到期，即将自动刷新'
            : `约 ${formatMinutes(Math.max(1, Math.ceil((dueMs - Date.now()) / 60_000)))}后`
        }
        return (
          <div>
            <div className="flex items-center gap-1.5 whitespace-nowrap">
              <Badge variant="default" size="sm">每 {formatMinutes(intervalM)}</Badge>
            </div>
            <div className="mt-0.5 text-xs text-[#667085] whitespace-nowrap">{nextText}</div>
          </div>
        )
      },
    },
    {
      key: 'lastRefreshAt',
      title: '上次刷新',
      width: '180px',
      render: (_, row) => {
        if (row.sourceLastRefreshError) {
          return (
            <div className="w-full min-w-0">
              <Badge variant="error" size="sm">上次刷新失败</Badge>
              <div className="mt-0.5 truncate text-xs text-[#667085]" title={row.sourceLastRefreshError}>
                {row.sourceLastRefreshError}
              </div>
            </div>
          )
        }
        if (row.lastMs <= 0) {
          return <span className="text-[13px] text-[#667085]">未刷新</span>
        }
        return (
          <div>
            <div className="text-[13px] text-[#101828]">{formatRefreshTime(row.lastMs)}</div>
            <div className="mt-0.5 text-xs text-[#667085]">{formatRelativeAge(row.lastMs)}</div>
          </div>
        )
      },
    },
    {
      key: 'actions',
      title: '操作',
      width: '176px',
      align: 'right',
      render: (_, row) => (
        <div className="inline-flex items-center justify-end gap-1.5">
          <Button
            size="sm"
            variant={draft?.sourceId === row.sourceId ? 'primary' : 'secondary'}
            onClick={() => {
              if (draft?.sourceId === row.sourceId) {
                setDraft(null)
                return
              }
              setDraft({
                sourceId: row.sourceId,
                label: sourceHostLabel(row.sourceUrl),
                autoRefresh: row.sourceAutoRefresh,
                intervalM: String(row.sourceRefreshIntervalM > 0 ? row.sourceRefreshIntervalM : 60),
                fetchProxyId: row.sourceFetchProxyId,
                allowCountryMatch: Boolean(countryMatchMap[row.sourceId]),
              })
            }}
          >
            {draft?.sourceId === row.sourceId ? '编辑中' : '配置'}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            loading={refreshingSourceIds.has(row.sourceId)}
            disabled={refreshingAll}
            onClick={() => onRefreshOne(row.sourceId)}
          >
            立即刷新
          </Button>
        </div>
      ),
    },
  ]

  const handleSaveDraft = async () => {
    if (!draft) return
    const intervalM = draft.autoRefresh ? normalizeRefreshIntervalM(Number(draft.intervalM || 0)) : 0
    setSavingConfig(true)
    try {
      await onSaveSourceConfig(draft.sourceId, draft.autoRefresh, intervalM, draft.fetchProxyId.trim(), draft.allowCountryMatch)
      setDraft(null)
    } finally {
      setSavingConfig(false)
    }
  }

  return (
    <Card
      padding="none"
      title={`订阅来源 (${rows.length})`}
      actions={
        <div className="flex items-center gap-2">
          {missingCount > 0 && (
            <Button
              size="sm"
              variant="secondary"
              loading={cleaningMissing}
              icon={<Trash2 className="h-3.5 w-3.5" />}
              onClick={onCleanupMissing}
            >
              清理异常 ({missingCount})
            </Button>
          )}
          <Button
            size="sm"
            variant="secondary"
            loading={refreshingAll}
            icon={<RefreshCw className="h-3.5 w-3.5" />}
            disabled={rows.length === 0}
            onClick={onRefreshAll}
          >
            全部刷新
          </Button>
        </div>
      }
    >
      <div>
        {draft && (
          <div className="border-b border-[var(--color-border-muted)] bg-[var(--color-bg-primary)] px-5 py-4 space-y-3">
            <div className="flex items-center justify-between gap-2 min-w-0">
              <span className="text-[14px] font-medium text-[#101828] flex items-center gap-1 min-w-0">
                <span className="shrink-0">编辑订阅源：</span>
                <span className="truncate min-w-0" title={draft.sourceId}>{draft.label}</span>
              </span>
              <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>取消编辑</Button>
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-[auto_160px_minmax(220px,1fr)_auto] md:items-end">
              <div className="flex h-9 items-center gap-2.5">
                <span className="text-[13px] font-medium text-[#475467]">自动刷新</span>
                <Switch
                  checked={draft.autoRefresh}
                  onChange={(checked) => setDraft(prev => prev ? { ...prev, autoRefresh: checked } : prev)}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <span className="text-[12px] text-[#667085]">刷新间隔（分钟）</span>
                <Input
                  type="number"
                  min={5}
                  max={1440}
                  disabled={!draft.autoRefresh}
                  value={draft.intervalM}
                  onChange={(event) => setDraft(prev => prev ? { ...prev, intervalM: event.target.value } : prev)}
                  className="w-full"
                />
              </div>
              <div className="flex flex-col gap-1.5 min-w-0">
                <span className="text-[12px] text-[#667085]">拉取代理（直连无法访问订阅时选择）</span>
                <Select
                  value={draft.fetchProxyId}
                  onChange={(event) => setDraft(prev => prev ? { ...prev, fetchProxyId: event.target.value } : prev)}
                  options={[
                    { value: '', label: '直连（不走代理）' },
                    ...fetchProxyOptions.map(proxy => ({
                      value: proxy.proxyId,
                      label: `${proxy.proxyName}${typeof proxy.lastLatencyMs === 'number' && proxy.lastLatencyMs > 0 ? ` · ${proxy.lastLatencyMs}ms` : ''}`,
                    })),
                  ]}
                  className="w-full"
                />
              </div>
              <Button
                size="md"
                onClick={() => void handleSaveDraft()}
                loading={savingConfig}
              >
                保存
              </Button>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="inline-flex items-center gap-2.5 text-[12px] text-[#475467]">
                <Switch
                  checked={draft.allowCountryMatch}
                  aria-label="允许同国家自动替换（名称与地址均不匹配时）"
                  onChange={(checked) => setDraft(prev => prev ? { ...prev, allowCountryMatch: checked } : prev)}
                />
                <span
                  className="cursor-pointer select-none"
                  onClick={() => setDraft(prev => prev ? { ...prev, allowCountryMatch: !prev.allowCountryMatch } : prev)}
                >
                  允许同国家自动替换（名称与地址均不匹配时）
                </span>
              </div>
              <p className="text-[12px] text-[#667085]">
                拉取代理用于本源所有定时/手动刷新请求；所选节点被删除后刷新会失败，请及时回来更换。
              </p>
            </div>
          </div>
        )}
        <Table
          columns={columns}
          data={rows}
          rowKey="sourceId"
          tableLayout="fixed"
          tableMinWidth={920}
          maxHeight="none"
          emptyText="暂无 URL 订阅源，请点击右上角「导入代理」添加订阅"
        />
      </div>
      {abnormalSource && (
        <ProxySourceAbnormalModal
          open={!!abnormalSourceId}
          source={abnormalSource}
          proxies={proxies}
          onClose={() => setAbnormalSourceId(null)}
          onApplied={onReloadProxies}
        />
      )}
    </Card>
  )
}
