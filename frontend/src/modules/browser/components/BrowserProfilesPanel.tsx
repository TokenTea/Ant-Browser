import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Copy, Download, FolderOpen, Inbox, Key, Loader2, MoreHorizontal, Play, Plus, Puzzle, Repeat2, RotateCcw, Settings, Square, Trash2, Wifi } from 'lucide-react'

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
  Table,
  toast,
} from '../../../shared/components'
import type { TableColumn } from '../../../shared/components/Table'

import type { BrowserCore, BrowserProfile, BrowserProxy, ProxySpeedTestResult } from '../types'
import { testProxyConnectivity } from '../api'
import { useProxySpeedFreshness } from '../proxySpeedFreshness'
import { isProxySpeedResultFresh } from '../pages/proxyPool/storage'
import { useProxySpeedStore } from '../proxySpeedStore'
import { ensureProxySpeedListener, recordProxySpeedResult, testProxySpeedOnce } from '../proxySpeedService'
import { EventsOn } from '../../../wailsjs/runtime/runtime'
import type { BrowserViewMode } from './BrowserListLayout'
import { KeywordInlineRow, LaunchCodeCell } from './BrowserListWidgets'

type ProfileStatusVariant = 'default' | 'success' | 'error' | 'warning' | 'info'

interface ProfileStatus {
  variant: ProfileStatusVariant
  label: string
}

function ProfileStatusIndicator({ status }: { status: ProfileStatus }) {
  const dotColor = status.variant === 'success'
    ? 'bg-[var(--color-success)]'
    : status.variant === 'error'
      ? 'bg-[var(--color-error)]'
      : 'bg-[var(--color-text-muted)]'

  return (
    <span
      className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-[var(--color-bg-muted)]"
      role="img"
      aria-label={status.label}
      title={status.label}
    >
      <span className={`h-2.5 w-2.5 rounded-full ${dotColor}`} />
    </span>
  )
}

function ProfileWindowMarkerCode({ code }: { code: string }) {
  return (
    <span
      className="inline-flex min-h-5 min-w-5 items-center justify-center rounded-[5px] bg-[var(--color-accent)] px-1.5 text-[12px] font-semibold leading-none text-[var(--color-text-inverse)]"
      role="img"
      aria-label={`实例标识：${code}`}
      title={`实例标识：${code}`}
    >
      {code}
    </span>
  )
}

interface BrowserProfilesPanelProps {
  loading: boolean
  viewMode: BrowserViewMode
  profiles: BrowserProfile[]
  proxies: BrowserProxy[]
  selectedIds: Set<string>
  resolveProfileCore: (profile: BrowserProfile) => BrowserCore | null
  getProfileCoreLabel: (profile: BrowserProfile) => string
  getProfileStatus: (profile: BrowserProfile) => ProfileStatus
  isProfileStarting: (profileId: string) => boolean
  isProfileStopping: (profileId: string) => boolean
  isProfileBusy: (profileId: string) => boolean
  onToggleSelect: (profileId: string) => void
  onSelectAll: () => void
  onDeselectAll: () => void
  onRefreshProfiles: () => void
  onStart: (profileId: string) => void
  onStop: (profileId: string) => void
  onRestart: (profileId: string) => void
  onOpenKeywords: (profile: BrowserProfile) => void
  onOpenExtensions: (profile: BrowserProfile) => void
  onOpenDataDir: (profile: BrowserProfile) => void
  onExport: (profile: BrowserProfile) => void
  onOpenCopy: (profile: BrowserProfile) => void
  onOpenProxyPicker: (profile: BrowserProfile) => void
  onDelete: (profileId: string) => void
}

const formatTime = (value?: string) => {
  if (!value) return '-'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '-' : date.toLocaleString('zh-CN')
}

function extractProfileIdentitySummary(fingerprintArgs?: string[]): string {
  if (!Array.isArray(fingerprintArgs) || fingerprintArgs.length === 0) return ''

  let platform = ''
  let language = ''
  let timezone = ''

  for (const rawArg of fingerprintArgs) {
    const arg = String(rawArg || '').trim()
    if (!arg) continue
    const eqIndex = arg.indexOf('=')
    if (eqIndex <= 0) continue
    const key = arg.slice(0, eqIndex).trim().toLowerCase()
    const val = arg.slice(eqIndex + 1).trim()
    if (!val) continue

    if (key === '--fingerprint-platform' && !platform) {
      if (val.toLowerCase().startsWith('win')) platform = 'Win'
      else if (val.toLowerCase().startsWith('mac')) platform = 'macOS'
      else if (val.toLowerCase().startsWith('linux')) platform = 'Linux'
      else platform = val
    } else if ((key === '--fingerprint-language' || key === '--lang') && !language) {
      language = val
    } else if ((key === '--fingerprint-timezone' || key === '--timezone') && !timezone) {
      timezone = val
    }
  }

  return [platform, language, timezone].filter(Boolean).join(' · ')
}

const normalizeProxyKey = (value?: string) => (value || '').trim().toLowerCase()

function isDynamicProfile(profile: BrowserProfile): boolean {
  return normalizeProxyKey(profile.proxyMode) === 'dynamic'
}

function selectDynamicProxyCandidate(
  profile: BrowserProfile,
  proxies: BrowserProxy[],
  now: number,
  speedResultMaxAgeMs: number,
): BrowserProxy | undefined {
  const groupName = (profile.proxyGroupName || '').trim()

  const candidates = proxies.filter(proxy => {
    const proxyId = normalizeProxyKey(proxy.proxyId)
    if (!proxyId || normalizeProxyKey(proxy.proxyConfig) === 'direct://') return false
    if (groupName && normalizeProxyKey(proxy.groupName) !== normalizeProxyKey(groupName)) {
      return false
    }
    return proxy.lastTestOk === true
      && typeof proxy.lastLatencyMs === 'number'
      && proxy.lastLatencyMs >= 0
      && isProxySpeedResultFresh(proxy.lastTestedAt, now, speedResultMaxAgeMs)
  })

  return [...candidates].sort((left, right) => {
    const latencyDelta = (left.lastLatencyMs || 0) - (right.lastLatencyMs || 0)
    if (latencyDelta !== 0) return latencyDelta
    const sortOrderDelta = (left.sortOrder || 0) - (right.sortOrder || 0)
    if (sortOrderDelta !== 0) return sortOrderDelta
    return normalizeProxyKey(left.proxyId).localeCompare(normalizeProxyKey(right.proxyId))
  })[0]
}

function formatProxyLabel(profile: BrowserProfile, proxy?: BrowserProxy): string {
  if (profile.proxyBindError?.trim()) {
    return profile.proxyBindError.trim()
  }
  if (isDynamicProfile(profile)) {
    return profile.proxyGroupName?.trim() ? `动态代理 · ${profile.proxyGroupName.trim()}` : '动态代理'
  }
  if (proxy?.proxyName) {
    return proxy.proxyConfig?.trim().toLowerCase().startsWith('chain://')
      ? `代理链 · ${proxy.proxyName}`
      : proxy.proxyName
  }
  if (profile.proxyId) {
    return profile.proxyId
  }
  const customProxy = (profile.proxyConfig || '').trim()
  if (customProxy) {
    return `自定义: ${customProxy}`
  }
  return '-'
}

function ProxyLatency({ result }: { result?: ProxySpeedTestResult | null }) {
  // 不渲染空白：没有可展示的结果时明确显示“未测速”，
  // 失败显示“失败”，避免“数据凭空消失”的观感。
  if (!result) {
    return <span className="text-[var(--color-text-muted)] text-xs">未测速</span>
  }
  if (!result.ok) return <span className="text-xs text-red-500">失败</span>
  const color = result.latencyMs < 200 ? 'text-[#059669]' : result.latencyMs < 500 ? 'text-[#D97706]' : 'text-[#DC2626]'
  return <span className={`font-mono-data text-xs font-medium ${color}`}>{result.latencyMs}ms</span>
}

function ProxyInlineActions({
  profile,
  proxy,
  proxies,
  isBusy,
  onOpenProxyPicker,
  maxWidthClass = 'max-w-[220px]',
  now,
  speedResultMaxAgeMs,
}: {
  profile: BrowserProfile
  proxy?: BrowserProxy
  proxies: BrowserProxy[]
  isBusy: boolean
  onOpenProxyPicker: (profile: BrowserProfile) => void
  maxWidthClass?: string
  now: number
  speedResultMaxAgeMs: number
}) {
  const [testing, setTesting] = useState(false)
  const speedResults = useProxySpeedStore((state) => state.results)
  const isDynamic = isDynamicProfile(profile)
  const dynamicProxy = useMemo(
    () => isDynamic ? selectDynamicProxyCandidate(profile, proxies, now, speedResultMaxAgeMs) : undefined,
    [isDynamic, now, profile, proxies, speedResultMaxAgeMs],
  )
  const speedTargetProxy = isDynamic ? dynamicProxy : proxy
  const speedTargetProxyId = speedTargetProxy?.proxyId?.trim() || profile.proxyId.trim()
  useEffect(() => {
    useProxySpeedStore.getState().applyBackendResults(proxies, (testedAt) => isProxySpeedResultFresh(testedAt, now, speedResultMaxAgeMs))
  }, [proxies, now, speedResultMaxAgeMs])
  useEffect(() => {
    ensureProxySpeedListener()
  }, [])
  const speedTargetKey = normalizeProxyKey(speedTargetProxyId)
  const displayResult = useMemo(() => {
    if (!speedTargetKey) return null
    const exact = speedResults[speedTargetProxyId]
    const match = exact || Object.values(speedResults).find((result) => normalizeProxyKey(result.proxyId) === speedTargetKey)
    if (!match) return null
    if (!isProxySpeedResultFresh(match.testedAt, now, speedResultMaxAgeMs)) return null
    return match
  }, [speedResults, speedTargetProxyId, speedTargetKey, now, speedResultMaxAgeMs])
  const bindError = (profile.proxyBindError || '').trim()
  const canTest = !bindError && (isDynamic
    ? !!dynamicProxy
    : !!profile.proxyId || !!profile.proxyConfig.trim())

  const handleTest = async () => {
    if (testing || !canTest) return
    setTesting(true)
    try {
      if (isDynamic) {
        await testProxySpeedOnce(dynamicProxy!.proxyId)
      } else if (profile.proxyId) {
        await testProxySpeedOnce(profile.proxyId)
      } else {
        const result = await testProxyConnectivity(profile.profileId, profile.proxyConfig)
        recordProxySpeedResult({ ...result, proxyId: result.proxyId || speedTargetProxyId || profile.profileId })
      }
    } finally {
      setTesting(false)
    }
  }

  return (
    <div className={`inline-flex ${maxWidthClass} items-center gap-1.5 text-xs`} title={formatProxyLabel(profile, proxy)}>
      <span className={`min-w-0 truncate ${bindError ? 'text-red-500' : 'text-[var(--color-text-primary)]'}`}>
        {bindError ? '代理已失效' : formatProxyLabel(profile, proxy)}
      </span>
      <button
        type="button"
        className="shrink-0 rounded p-0.5 text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-bg-muted)] hover:text-[var(--color-accent)] disabled:cursor-not-allowed disabled:opacity-40"
        title={isBusy ? '实例操作中，暂不可切换代理' : '切换代理'}
        disabled={isBusy}
        onClick={() => onOpenProxyPicker(profile)}
      >
        <Repeat2 className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        className="shrink-0 rounded p-0.5 text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-bg-muted)] hover:text-[var(--color-accent)] disabled:cursor-not-allowed disabled:opacity-40"
        title={canTest ? (isDynamic ? '测速当前动态代理候选' : '测速') : (isDynamic ? '暂无有效动态代理候选' : '无可测速代理')}
        disabled={testing || !canTest}
        onClick={handleTest}
      >
        {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wifi className="h-3.5 w-3.5" />}
      </button>
      {bindError
        ? <span className="text-xs text-red-500">需重选</span>
        : <ProxyLatency result={displayResult} />}
    </div>
  )
}

function ProfileMoreActions({
  disabled,
  onRestart,
  onOpenKeywords,
  onOpenExtensions,
  onOpenDataDir,
  onExport,
}: {
  disabled: boolean
  onRestart: () => void
  onOpenKeywords: () => void
  onOpenExtensions: () => void
  onOpenDataDir: () => void
  onExport: () => void
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="icon-sm" variant="ghost" title="更多操作" disabled={disabled}>
          <MoreHorizontal className="w-4 h-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-36">
        <DropdownMenuItem onSelect={onRestart}>
          <RotateCcw className="w-4 h-4 text-[var(--color-text-muted)]" />
          <span>重启</span>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onOpenKeywords}>
          <Key className="w-4 h-4 text-[var(--color-text-muted)]" />
          <span>关键字</span>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onOpenExtensions}>
          <Puzzle className="w-4 h-4 text-[var(--color-text-muted)]" />
          <span>插件</span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onOpenDataDir}>
          <FolderOpen className="w-4 h-4 text-[var(--color-text-muted)]" />
          <span>数据目录</span>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onExport}>
          <Download className="w-4 h-4 text-[var(--color-text-muted)]" />
          <span>导出</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function BrowserProfileCard({
  profile,
  proxy,
  proxies,
  isSelected,
  status,
  coreLabel,
  isStarting,
  isStopping,
  isBusy,
  onToggleSelect,
  onRefreshProfiles,
  onStart,
  onStop,
  onRestart,
  onOpenKeywords,
  onOpenExtensions,
  onOpenCopy,
  onOpenProxyPicker,
  onDelete,
  now,
  speedResultMaxAgeMs,
}: {
  profile: BrowserProfile
  proxy: BrowserProxy | undefined
  proxies: BrowserProxy[]
  isSelected: boolean
  status: ProfileStatus
  coreLabel: string
  isStarting: boolean
  isStopping: boolean
  isBusy: boolean
  onToggleSelect: (profileId: string) => void
  onRefreshProfiles: () => void
  onStart: (profileId: string) => void
  onStop: (profileId: string) => void
  onRestart: (profileId: string) => void
  onOpenKeywords: (profile: BrowserProfile) => void
  onOpenExtensions: (profile: BrowserProfile) => void
  onOpenCopy: (profile: BrowserProfile) => void
  onOpenProxyPicker: (profile: BrowserProfile) => void
  onDelete: (profileId: string) => void
  now: number
  speedResultMaxAgeMs: number
}) {
  const markerCode = profile.running ? (profile.windowMarkerCode || '').trim().toUpperCase() : ''
  const identitySummary = extractProfileIdentitySummary(profile.fingerprintArgs)

  return (
    <div
      className={`relative flex h-full flex-col justify-between border rounded-[10px] bg-[var(--color-bg-surface)] p-4 transition-colors duration-150 overflow-visible
        ${isSelected ? 'border-[#2563EB] ring-1 ring-[#2563EB]/20' : 'border-[var(--color-border-muted)] hover:border-[var(--color-border-default)]'}
      `}
    >
      <div className="flex flex-col gap-3 pb-3 border-b border-[var(--color-border-muted)] shrink-0">
        <div className="flex justify-between items-start gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <Checkbox
                aria-label={`选择实例 ${profile.profileName}`}
                checked={isSelected}
                onChange={() => onToggleSelect(profile.profileId)}
              />
              <Link className="text-[var(--color-text-primary)] font-semibold text-[14px] hover:text-[#2563EB] transition-colors truncate max-w-[240px]" to={`/browser/detail/${profile.profileId}`}>
                {profile.profileName}
              </Link>
              {profile.tags && profile.tags.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {profile.tags.map(tag => <Badge variant="default" key={tag}>{tag}</Badge>)}
                </div>
              )}
            </div>
            {identitySummary && (
              <div className="mt-1 pl-6 font-mono-data text-[12px] text-[var(--color-text-muted)] truncate" title={identitySummary}>
                {identitySummary}
              </div>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <ProfileStatusIndicator status={status} />
            {markerCode && <ProfileWindowMarkerCode code={markerCode} />}
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {profile.running ? (
            <Button size="sm" variant="secondary" onClick={() => onStop(profile.profileId)} title={isStopping ? '停止中' : '停止'} loading={isStopping}>
              {!isStopping && <Square className="w-4 h-4" />}
              {isStopping ? '停止中' : '停止'}
            </Button>
          ) : (
            <Button size="sm" onClick={() => onStart(profile.profileId)} title={isStarting ? '启动中' : '启动'} loading={isStarting}>
              {!isStarting && <Play className="w-4 h-4 fill-current" />}
              {isStarting ? '启动中' : '启动'}
            </Button>
          )}
          <span className="w-px h-4 bg-[var(--color-border-muted)] mx-0.5" />
          <Button size="sm" variant="ghost" onClick={() => onRestart(profile.profileId)} title="重启" disabled={isBusy}><RotateCcw className="w-4 h-4" />重启</Button>
          <Button size="sm" variant="ghost" onClick={() => onOpenKeywords(profile)} title="关键字管理" disabled={isBusy}><Key className="w-4 h-4" />关键字</Button>
          <Button size="sm" variant="ghost" onClick={() => onOpenExtensions(profile)} title="插件配置" disabled={isBusy}><Puzzle className="w-4 h-4" />插件</Button>
          <Link to={`/browser/edit/${profile.profileId}`}><Button size="sm" variant="ghost" title="配置" disabled={isBusy}><Settings className="w-4 h-4" />配置</Button></Link>
          <Button size="sm" variant="ghost" onClick={() => onOpenCopy(profile)} title="复制" disabled={isBusy}><Copy className="w-4 h-4" />复制</Button>
          <Button size="sm" variant="ghost" onClick={() => onDelete(profile.profileId)} title={profile.running ? '请先停止实例再删除' : '删除'} className="text-[#DC2626] hover:text-[#B91C1C] hover:bg-[#FEF2F2]" disabled={isBusy || profile.running}><Trash2 className="w-4 h-4" />删除</Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-x-4 gap-y-3 py-3 shrink-0">
        <div className="flex flex-col gap-1 min-w-0">
          <span className="text-[12px] text-[var(--color-text-muted)] font-medium">内核版本</span>
          <span className="text-[13px] text-[var(--color-text-primary)] truncate">{coreLabel}</span>
        </div>
        <div className="flex flex-col gap-1 min-w-0">
          <span className="text-[12px] text-[var(--color-text-muted)] font-medium">代理配置</span>
          <ProxyInlineActions
            profile={profile}
            proxy={proxy}
            proxies={proxies}
            isBusy={isBusy}
            onOpenProxyPicker={onOpenProxyPicker}
            maxWidthClass="max-w-full"
            now={now}
            speedResultMaxAgeMs={speedResultMaxAgeMs}
          />
        </div>
        <div className="flex flex-col gap-1 min-w-0">
          <span className="text-[12px] text-[var(--color-text-muted)] font-medium">快捷码</span>
          <div><LaunchCodeCell profileId={profile.profileId} code={profile.launchCode || ''} onRefresh={onRefreshProfiles} /></div>
        </div>
        <div className="flex flex-col gap-1 min-w-0">
          <span className="text-[12px] text-[var(--color-text-muted)] font-medium">上次更新时间</span>
          <span className="font-mono-data text-[13px] text-[var(--color-text-primary)] truncate">{formatTime(profile.updatedAt)}</span>
        </div>
      </div>

      <div className="flex items-start gap-2 border-t border-[var(--color-border-muted)]/60 pt-2.5">
        <span className="text-[12px] font-medium text-[var(--color-text-muted)] shrink-0 pt-0.5">系统关键字</span>
        <div className="flex-1 min-w-0">
          <KeywordInlineRow keywords={profile.keywords || []} />
        </div>
      </div>
    </div>
  )
}

export function BrowserProfilesPanel({
  loading,
  viewMode,
  profiles,
  proxies,
  selectedIds,
  resolveProfileCore,
  getProfileCoreLabel,
  getProfileStatus,
  isProfileStarting,
  isProfileStopping,
  isProfileBusy,
  onToggleSelect,
  onSelectAll,
  onDeselectAll,
  onRefreshProfiles,
  onStart,
  onStop,
  onRestart,
  onOpenKeywords,
  onOpenExtensions,
  onOpenDataDir,
  onExport,
  onOpenCopy,
  onOpenProxyPicker,
  onDelete,
}: BrowserProfilesPanelProps) {
  const { now, speedResultMaxAgeMs } = useProxySpeedFreshness()

  // 安全控制：并发启动闸门的排队/放行反馈（事件由后端启动闸门发出）。
  useEffect(() => {
    const nameOf = (profileId?: string) =>
      profiles.find(item => item.profileId === profileId)?.profileName || profileId || ''
    const offQueued = EventsOn('instance:launch:queued', (payload: { profileId?: string; position?: number; limit?: number }) => {
      toast.info(`实例「${nameOf(payload?.profileId)}」已进入启动队列（第 ${payload?.position || '-'} 位），等待空闲名额后自动启动`)
    })
    const offAdmitted = EventsOn('instance:launch:admitted', (payload: { profileId?: string }) => {
      toast.success(`实例「${nameOf(payload?.profileId)}」已获得启动名额，开始启动`)
    })
    return () => {
      offQueued?.()
      offAdmitted?.()
    }
  }, [profiles])
  const allSelected = profiles.length > 0 && selectedIds.size === profiles.length
  const partiallySelected = selectedIds.size > 0 && selectedIds.size < profiles.length

  const columns: TableColumn<BrowserProfile>[] = [
    {
      key: 'selection',
      title: (
        <Checkbox
          aria-label="全选当前实例"
          checked={allSelected}
          indeterminate={partiallySelected}
          onChange={(checked) => {
            if (checked) {
              onSelectAll()
            } else {
              onDeselectAll()
            }
          }}
        />
      ),
      width: 44,
      render: (_, record) => (
        <Checkbox
          aria-label={`选择实例 ${record.profileName}`}
          checked={selectedIds.has(record.profileId)}
          onChange={() => onToggleSelect(record.profileId)}
        />
      ),
    },
    {
      key: 'profileName',
      title: '实例名称',
      render: (value, record) => {
        const identitySummary = extractProfileIdentitySummary(record.fingerprintArgs)
        return (
          <div className="min-w-[200px]">
            <div className="flex items-center gap-2 whitespace-nowrap">
              <Link className="block min-w-0 truncate text-[var(--color-text-primary)] text-[14px] font-medium hover:text-[#2563EB] hover:underline" to={`/browser/detail/${record.profileId}`} title={String(value || '')}>
                {value}
              </Link>
              {record.tags && record.tags.length > 0 && (
                <div className="flex shrink-0 gap-1 overflow-hidden">
                  {record.tags.slice(0, 2).map(tag => <Badge variant="default" key={tag}>{tag}</Badge>)}
                  {record.tags.length > 2 && <Badge variant="default">+{record.tags.length - 2}</Badge>}
                </div>
              )}
            </div>
            {identitySummary && (
              <div className="mt-0.5 font-mono-data text-[12px] text-[var(--color-text-muted)] truncate" title={identitySummary}>
                {identitySummary}
              </div>
            )}
          </div>
        )
      },
    },
    {
      key: 'running',
      title: '状态',
      width: 96,
      render: (_, record) => {
        const status = getProfileStatus(record)
        const markerCode = record.running ? (record.windowMarkerCode || '').trim().toUpperCase() : ''
        return (
          <div className="flex items-center gap-1.5">
            <ProfileStatusIndicator status={status} />
            {markerCode && <ProfileWindowMarkerCode code={markerCode} />}
          </div>
        )
      },
    },
    {
      key: 'coreId',
      title: '内核',
      width: 120,
      render: (_, record) => <span className="text-[13px] truncate">{getProfileCoreLabel(record)}</span>,
    },
    {
      key: 'proxyId',
      title: '代理',
      render: (value, record) => {
        const proxy = proxies.find(item => item.proxyId === value)
        const isBusy = isProfileBusy(record.profileId)
        return <ProxyInlineActions profile={record} proxy={proxy} proxies={proxies} isBusy={isBusy} onOpenProxyPicker={onOpenProxyPicker} now={now} speedResultMaxAgeMs={speedResultMaxAgeMs} />
      },
    },
    {
      key: 'launchCode',
      title: '快捷码',
      width: 112,
      render: (value, record) => <LaunchCodeCell profileId={record.profileId} code={value || ''} onRefresh={onRefreshProfiles} />,
    },
    {
      key: 'keywords',
      title: '关键字',
      width: 150,
      render: (value) => <KeywordInlineRow keywords={value || []} />,
    },
    {
      key: 'updatedAt',
      title: '上次更新',
      width: 156,
      render: (value) => <span className="font-mono-data text-[13px] text-[var(--color-text-secondary)] whitespace-nowrap">{formatTime(value)}</span>,
    },
    {
      key: 'actions',
      title: '操作',
      width: 196,
      align: 'right',
      render: (_, record) => {
        const isStarting = isProfileStarting(record.profileId)
        const isStopping = isProfileStopping(record.profileId)
        const isBusy = isProfileBusy(record.profileId)

        return (
          <div className="inline-flex items-center justify-end gap-1 whitespace-nowrap">
            {record.running ? (
              <Button size="icon-sm" variant="secondary" onClick={() => onStop(record.profileId)} title="停止" loading={isStopping}>
                {!isStopping && <Square className="w-4 h-4" />}
              </Button>
            ) : (
              <Button size="icon-sm" onClick={() => onStart(record.profileId)} title="启动" loading={isStarting}>
                {!isStarting && <Play className="w-4 h-4 fill-current" />}
              </Button>
            )}
            <Link to={`/browser/edit/${record.profileId}`}><Button size="icon-sm" variant="ghost" title="配置" disabled={isBusy}><Settings className="w-4 h-4" /></Button></Link>
            <Button size="icon-sm" variant="ghost" onClick={() => onOpenCopy(record)} title="复制" disabled={isBusy}><Copy className="w-4 h-4" /></Button>
            <ProfileMoreActions
              disabled={isBusy}
              onRestart={() => onRestart(record.profileId)}
              onOpenKeywords={() => onOpenKeywords(record)}
              onOpenExtensions={() => onOpenExtensions(record)}
              onOpenDataDir={() => onOpenDataDir(record)}
              onExport={() => onExport(record)}
            />
            <Button size="icon-sm" variant="ghost" onClick={() => onDelete(record.profileId)} title={record.running ? '请先停止实例再删除' : '删除'} disabled={isBusy || record.running} className="text-[#DC2626] hover:bg-[#FEF2F2]"><Trash2 className="w-4 h-4" /></Button>
          </div>
        )
      },
    },
  ]

  return (
    <Card padding="none">
      {loading ? (
        <div className="flex items-center justify-center gap-2 py-12 text-[14px] text-[var(--color-text-muted)]">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>加载实例列表中...</span>
        </div>
      ) : profiles.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
          <Inbox className="h-10 w-10 stroke-[1.5] text-[#98A2B3]" />
          <div className="text-[15px] font-medium text-[var(--color-text-primary)]">暂无符合条件的浏览器实例</div>
          <div className="text-[13px] text-[var(--color-text-muted)]">可调整筛选条件，或新建一个独立环境实例</div>
          <Link to="/browser/edit/new" className="mt-1">
            <Button>
              <Plus className="w-4 h-4" />新建实例
            </Button>
          </Link>
        </div>
      ) : viewMode === 'table' ? (
        <Table
          columns={columns}
          data={profiles}
          rowKey="profileId"
          tableMinWidth={1020}
          maxHeight="none"
        />
      ) : (
        <div className="grid grid-cols-1 items-stretch gap-4 p-4 xl:grid-cols-2">
          {profiles.map((profile) => (
            <div key={profile.profileId} className="min-w-0">
              <BrowserProfileCard
                profile={profile}
                proxy={proxies.find(item => item.proxyId === profile.proxyId)}
                proxies={proxies}
                isSelected={selectedIds.has(profile.profileId)}
                status={getProfileStatus(profile)}
                coreLabel={resolveProfileCore(profile)?.coreName || getProfileCoreLabel(profile)}
                isStarting={isProfileStarting(profile.profileId)}
                isStopping={isProfileStopping(profile.profileId)}
                isBusy={isProfileBusy(profile.profileId)}
                onToggleSelect={onToggleSelect}
                onRefreshProfiles={onRefreshProfiles}
                onStart={onStart}
                onStop={onStop}
                onRestart={onRestart}
                onOpenKeywords={onOpenKeywords}
                onOpenExtensions={onOpenExtensions}
                onOpenCopy={onOpenCopy}
                onOpenProxyPicker={onOpenProxyPicker}
                onDelete={onDelete}
                now={now}
                speedResultMaxAgeMs={speedResultMaxAgeMs}
              />
            </div>
          ))}
        </div>
      )}
    </Card>
  )
}
