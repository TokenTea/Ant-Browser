import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { AppWindow, ArrowUpFromLine, Copy, FolderOpen, HeartPulse, Inbox, Key, Link2, Loader2, MoreHorizontal, Play, Plus, Puzzle, Repeat2, RotateCcw, Settings, Shield, ShieldCheck, Square, Trash2 } from 'lucide-react'
import { extractErrorMessage } from '../../../shared/utils/errors'
import { formatLocalDateTime } from '../../../shared/utils/format'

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
  OverlayScrollArea,
  Table,
  Tooltip,
  toast,
} from '../../../shared/components'
import type { TableColumn } from '../../../shared/components/Table'

import type { BrowserCore, BrowserProfile, BrowserProxy, ProfileConsistencyReport, ProxySpeedTestResult } from '../types'
import { testProxyConnectivity } from '../api'
import { useProxySpeedFreshness } from '../proxySpeedFreshness'
import { isProxySpeedResultFresh } from '../pages/proxyPool/storage'
import { useProxySpeedStore } from '../proxySpeedStore'
import { ensureProxySpeedListener, recordProxySpeedResult, testProxySpeedOnce } from '../proxySpeedService'
import { formatLatencyLabel, getLatencyToneClass, isDirectProxyConfig, maskProxyUriOrConfig } from '../utils/proxyStatusDisplay'
import { EventsOn } from '../../../wailsjs/runtime/runtime'
import type { BrowserViewMode } from './BrowserListLayout'
import type { BrowserSortOption } from './InstanceFilterBar'
import { KeywordInlineRow } from './BrowserListWidgets'

type ProfileStatusVariant = 'default' | 'success' | 'error' | 'warning' | 'info' | 'stopped'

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
      {status.variant === 'info' ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--color-info)]" />
      ) : status.variant === 'warning' ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--color-warning)]" />
      ) : (
        <span className={`h-2.5 w-2.5 rounded-full ${dotColor}`} />
      )}
    </span>
  )
}

function ProfileWindowMarkerCode({ code }: { code: string }) {
  return (
    <span
      className="inline-flex min-h-5 min-w-5 items-center justify-center rounded-[4px] bg-[var(--color-accent)] px-1.5 text-[12px] font-semibold leading-none text-[var(--color-text-inverse)]"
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
  sortBy?: BrowserSortOption
  profiles: BrowserProfile[]
  proxies: BrowserProxy[]
  consistencyMap?: Record<string, ProfileConsistencyReport>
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
  onStart: (profileId: string) => void
  onStop: (profileId: string) => void
  onRestart: (profileId: string) => void
  onBringToFront: (profileId: string) => void
  onOpenKeywords: (profile: BrowserProfile) => void
  onOpenExtensions: (profile: BrowserProfile) => void
  onOpenDataDir: (profile: BrowserProfile) => void
  onExport: (profile: BrowserProfile) => void
  onOpenCopy: (profile: BrowserProfile) => void
  onOpenProxyPicker: (profile: BrowserProfile) => void
  onOpenFingerprintCheck: (profileId: string, mode: 'online' | 'offline') => void
  onDelete: (profileId: string) => void
}

const formatTime = (value?: string) => formatLocalDateTime(value)

const formatCompactTime = (value?: string): string => {
  if (!value) return '-'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '-'
  const pad = (n: number) => String(n).padStart(2, '0')
  const md = `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
  const hm = `${pad(date.getHours())}:${pad(date.getMinutes())}`
  return date.getFullYear() === new Date().getFullYear()
    ? `${md} ${hm}`
    : `${String(date.getFullYear()).slice(-2)}-${md} ${hm}`
}

const formatCompactCoreLabel = (raw: string): string => {
  const trimmed = raw.trim().replace(/^Chrome\s+/i, '')
  if (!trimmed) return '-'
  const fpMatch = trimmed.match(/^fingerprint-chromium-(.+)$/i)
  if (fpMatch) return `FP ${fpMatch[1]}`
  const amMatch = trimmed.match(/^aliasmode-chromium-(.+)$/i)
  if (amMatch) return `Aliasmode ${amMatch[1]}`
  return trimmed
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

function formatProxyLabel(profile: BrowserProfile, proxy?: BrowserProxy): string {
  if (profile.proxyBindError?.trim()) {
    return profile.proxyBindError.trim()
  }
  if (isDynamicProfile(profile)) {
    return profile.proxyGroupName?.trim() ? `动态代理 · ${profile.proxyGroupName.trim()}` : '动态代理'
  }
  if (isDirectProxyConfig(profile.proxyId, profile.proxyConfig)) {
    return '直连（不走代理）'
  }
  if (proxy?.proxyName) {
    return proxy.proxyName
  }
  if (profile.proxyId) {
    return profile.proxyId
  }
  const customProxy = (profile.proxyConfig || '').trim()
  if (customProxy) {
    return `自定义: ${maskProxyUriOrConfig(customProxy)}`
  }
  return '-'
}

function ProxyLatency({ result, isDirect = false }: { result?: ProxySpeedTestResult | null; isDirect?: boolean }) {
  if (isDirect) {
    return <span className="whitespace-nowrap shrink-0 text-[var(--color-text-muted)] text-xs">不适用</span>
  }
  const label = formatLatencyLabel(result?.latencyMs, result?.ok, false, result?.testedAt)
  const toneClass = getLatencyToneClass(result?.latencyMs, result?.ok, false)
  return (
    <span
      className={`font-mono-data whitespace-nowrap shrink-0 text-xs font-medium ${toneClass}`}
      title={result && !result.ok ? (result.error?.trim() || '不可用') : undefined}
    >
      {label}
    </span>
  )
}

const ProxyInlineActions = memo(function ProxyInlineActions({
  profile,
  proxy,
  dynamicProxy,
  isBusy,
  onOpenProxyPicker,
  maxWidthClass = 'max-w-[196px]',
  now,
  speedResultMaxAgeMs,
}: {
  profile: BrowserProfile
  proxy?: BrowserProxy
  dynamicProxy?: BrowserProxy
  isBusy: boolean
  onOpenProxyPicker: (profile: BrowserProfile) => void
  maxWidthClass?: string
  now: number
  speedResultMaxAgeMs: number
}) {
  const [testing, setTesting] = useState(false)
  const isDynamic = isDynamicProfile(profile)
  const isDirect = !isDynamic && isDirectProxyConfig(profile.proxyId, profile.proxyConfig)
  const speedTargetProxy = isDynamic ? dynamicProxy : proxy
  const customSpeedProxyId = !isDynamic && !isDirect && !profile.proxyId && profile.proxyConfig.trim()
    ? `__custom__:${profile.profileId}`
    : ''
  const speedTargetProxyId = isDirect ? '' : (speedTargetProxy?.proxyId || profile.proxyId || customSpeedProxyId).trim()
  const speedTargetKey = normalizeProxyKey(speedTargetProxyId)
  // 细粒度订阅当前实例所绑定代理的测速条目，避免其他节点测速触发全表所有行重渲染。
  const matchedSpeedResult = useProxySpeedStore((state) => {
    if (!speedTargetKey) return undefined
    const exact = state.results[speedTargetProxyId]
    if (exact) return exact
    return Object.values(state.results).find((result) => normalizeProxyKey(result.proxyId) === speedTargetKey)
  })
  const displayResult = useMemo(() => {
    if (isDirect || !matchedSpeedResult) return null
    if (!isProxySpeedResultFresh(matchedSpeedResult.testedAt, now, speedResultMaxAgeMs)) return null
    return matchedSpeedResult
  }, [isDirect, matchedSpeedResult, now, speedResultMaxAgeMs])
  const bindError = (profile.proxyBindError || '').trim()
  const canTest = !bindError && !isDirect && (isDynamic
    ? !!dynamicProxy
    : !!profile.proxyId || !!profile.proxyConfig.trim())

  const handleTest = async () => {
    if (testing || !canTest) return
    setTesting(true)
    try {
      if (isDynamic || profile.proxyId) {
        const targetId = isDynamic ? dynamicProxy!.proxyId : profile.proxyId
        const targetName = speedTargetProxy?.proxyName || profile.profileName || targetId
        const result = await testProxySpeedOnce(targetId)
        if (!result.ok && result.error) {
          toast.error(`${targetName}：${result.error}`, undefined, {
            title: '代理测速失败',
            dedupeKey: `proxy:speed:${targetId}`,
            persistent: false,
          })
        }
      } else {
        try {
          const result = await testProxyConnectivity(profile.profileId, profile.proxyConfig)
          const normalizedResult = { ...result, proxyId: speedTargetProxyId || profile.profileId }
          recordProxySpeedResult(normalizedResult)
          if (!normalizedResult.ok && normalizedResult.error) {
            toast.error(`${profile.profileName || profile.profileId}：${normalizedResult.error}`, undefined, {
              title: '代理测速失败',
              dedupeKey: `proxy:speed:custom:${profile.profileId}`,
              persistent: false,
            })
          }
        } catch (error) {
          const message = extractErrorMessage(error, '测速失败')
          recordProxySpeedResult({
            proxyId: speedTargetProxyId || profile.profileId,
            ok: false,
            latencyMs: -1,
            error: message,
            testedAt: new Date().toISOString(),
          })
          toast.error(`${profile.profileName || profile.profileId}：${message}`, undefined, {
            title: '代理测速失败',
            dedupeKey: `proxy:speed:custom:${profile.profileId}`,
            persistent: false,
          })
        }
      }
    } finally {
      setTesting(false)
    }
  }

  const isChainProxy = !bindError && !isDynamic && Boolean(proxy?.proxyConfig?.trim().toLowerCase().startsWith('chain://'))
  const proxyLabel = formatProxyLabel(profile, proxy)
  const proxyTooltip = isChainProxy ? `代理链 · ${proxyLabel}` : proxyLabel

  return (
    <div className={`inline-flex ${maxWidthClass} items-center gap-1.5 whitespace-nowrap text-xs`}>
      {isChainProxy && <Link2 className="h-3 w-3 shrink-0 text-[var(--color-text-muted)]" aria-hidden="true" />}
      <Tooltip content={proxyTooltip} side="top" className="max-w-[380px] break-words">
        <span className={`min-w-0 truncate ${bindError ? 'text-[var(--color-error)]' : 'text-[var(--color-text-primary)]'}`}>
          {bindError ? '代理已失效' : proxyLabel}
        </span>
      </Tooltip>
      <Tooltip content={isBusy ? '实例操作中，暂不可切换代理' : '切换代理'} side="top">
        <button
          type="button"
          aria-label={isBusy ? '实例操作中，暂不可切换代理' : '切换代理'}
          className="shrink-0 rounded-[4px] p-0.5 text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-bg-muted)] hover:text-[var(--color-accent)] disabled:cursor-not-allowed disabled:opacity-40"
          disabled={isBusy}
          onClick={() => onOpenProxyPicker(profile)}
        >
          <Repeat2 className="h-3.5 w-3.5" />
        </button>
      </Tooltip>
      <Tooltip
        content={
          isDirect
            ? '直连模式无需测速'
            : canTest
              ? (isDynamic ? '测速当前动态代理候选' : '测速')
              : (isDynamic ? '暂无有效动态代理候选' : '无可测速代理')
        }
        side="top"
      >
        <button
          type="button"
          aria-label={
            isDirect
              ? '直连模式无需测速'
              : canTest
                ? (isDynamic ? '测速当前动态代理候选' : '测速')
                : (isDynamic ? '暂无有效动态代理候选' : '无可测速代理')
          }
          className="shrink-0 rounded-[4px] p-0.5 text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-bg-muted)] hover:text-[var(--color-accent)] disabled:cursor-not-allowed disabled:opacity-40"
          disabled={testing || !canTest}
          onClick={handleTest}
        >
          {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <HeartPulse className="h-3.5 w-3.5" />}
        </button>
      </Tooltip>
      {bindError
        ? <span className="text-xs text-[var(--color-error)]">需重选</span>
        : <ProxyLatency result={displayResult} isDirect={isDirect} />}
    </div>
  )
})

function ConsistencyBadge({
  profileId,
  report,
}: {
  profileId: string
  report?: ProfileConsistencyReport
}) {
  if (!report || (report.level !== 'warn' && report.level !== 'error')) {
    return null
  }
  const tooltipText = report.issues?.length ? report.issues.join('；') : (report.summary || '存在防关联风险')
  return (
    <Tooltip content={tooltipText} side="top">
      <Link to={`/browser/edit/${profileId}`} className="inline-flex shrink-0">
        <Badge variant={report.level === 'error' ? 'error' : 'warning'} size="sm">
          {report.issues?.length || 1} 项风险
        </Badge>
      </Link>
    </Tooltip>
  )
}

function ProfileMoreActions({
  disabled,
  onRestart,
  onOpenFingerprintCheck,
  onOpenKeywords,
  onOpenExtensions,
  onOpenDataDir,
  onExport,
}: {
  disabled: boolean
  onRestart: () => void
  onOpenFingerprintCheck: (mode: 'online' | 'offline') => void
  onOpenKeywords: () => void
  onOpenExtensions: () => void
  onOpenDataDir: () => void
  onExport: () => void
}) {
  return (
    <DropdownMenu>
      <Tooltip content="更多操作" side="top" disabledWrapper={disabled}>
        <DropdownMenuTrigger asChild>
          <Button type="button" size="icon-sm" variant="ghost" aria-label="更多操作" disabled={disabled} className="h-7 w-7">
            <MoreHorizontal className="w-4 h-4" />
          </Button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent align="end" className="min-w-[168px]">
        <DropdownMenuItem onSelect={() => onOpenFingerprintCheck('online')}>
          <ShieldCheck className="w-4 h-4 text-[var(--color-text-muted)]" />
          <span>环境体检</span>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onOpenFingerprintCheck('offline')}>
          <Shield className="w-4 h-4 text-[var(--color-text-muted)]" />
          <span>离线隐私体检</span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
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
          <ArrowUpFromLine className="w-4 h-4 text-[var(--color-text-muted)]" />
          <span>导出</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const BrowserProfileCard = memo(function BrowserProfileCard({
  profile,
  proxy,
  dynamicProxy,
  consistencyReport,
  isSelected,
  status,
  coreLabel,
  sortBy = 'created_desc',
  isStarting,
  isStopping,
  isBusy,
  onToggleSelect,
  onStart,
  onStop,
  onRestart,
  onBringToFront,
  onOpenKeywords,
  onOpenExtensions,
  onOpenCopy,
  onOpenProxyPicker,
  onOpenFingerprintCheck,
  onDelete,
  now,
  speedResultMaxAgeMs,
}: {
  profile: BrowserProfile
  proxy: BrowserProxy | undefined
  dynamicProxy?: BrowserProxy
  consistencyReport?: ProfileConsistencyReport
  isSelected: boolean
  status: ProfileStatus
  coreLabel: string
  sortBy?: BrowserSortOption
  isStarting: boolean
  isStopping: boolean
  isBusy: boolean
  onToggleSelect: (profileId: string) => void
  onStart: (profileId: string) => void
  onStop: (profileId: string) => void
  onRestart: (profileId: string) => void
  onBringToFront: (profileId: string) => void
  onOpenKeywords: (profile: BrowserProfile) => void
  onOpenExtensions: (profile: BrowserProfile) => void
  onOpenCopy: (profile: BrowserProfile) => void
  onOpenProxyPicker: (profile: BrowserProfile) => void
  onOpenFingerprintCheck: (profileId: string, mode: 'online' | 'offline') => void
  onDelete: (profileId: string) => void
  now: number
  speedResultMaxAgeMs: number
}) {
  const navigate = useNavigate()
  const markerCode = profile.running ? (profile.windowMarkerCode || '').trim().toUpperCase() : ''
  const identitySummary = extractProfileIdentitySummary(profile.fingerprintArgs)
  const isLastStartSort = sortBy === 'last_start_desc'
  const timeTooltip = `上次启动：${profile.lastStartAt ? formatTime(profile.lastStartAt) : '未启动'}\n上次更新：${formatTime(profile.updatedAt)}`
  const timeDisplay = isLastStartSort
    ? (profile.lastStartAt ? formatTime(profile.lastStartAt) : '未启动')
    : formatTime(profile.updatedAt)
  const isMutedUnstarted = isLastStartSort && !profile.lastStartAt

  return (
    <div
      className={`relative flex h-full flex-col justify-between border rounded-[8px] bg-[var(--color-bg-surface)] p-4 transition-colors duration-150 overflow-visible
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
              <Tooltip content={profile.profileName} side="top" className="max-w-[380px] break-words">
                <Link className="text-[var(--color-text-primary)] font-semibold text-[14px] hover:text-[#2563EB] transition-colors truncate max-w-[240px]" to={`/browser/detail/${profile.profileId}`}>
                  {profile.profileName}
                </Link>
              </Tooltip>
              {profile.tags && profile.tags.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {profile.tags.map(tag => <Badge variant="default" key={tag}>{tag}</Badge>)}
                </div>
              )}
            </div>
            {identitySummary && (
              <Tooltip content={identitySummary} side="top" className="max-w-[380px] break-words">
                <div className="mt-1 pl-6 font-mono-data text-[12px] text-[var(--color-text-muted)] truncate">
                  {identitySummary}
                </div>
              </Tooltip>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <ConsistencyBadge profileId={profile.profileId} report={consistencyReport} />
            <ProfileStatusIndicator status={status} />
            {markerCode && <ProfileWindowMarkerCode code={markerCode} />}
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {profile.running ? (
            <>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => onStop(profile.profileId)}
                title={isStopping ? '停止中' : '停止'}
                icon={<Square className="w-4 h-4" />}
                loading={isStopping}
              >
                停止
              </Button>
              <Button size="sm" variant="ghost" onClick={() => onBringToFront(profile.profileId)} title="切到前台" disabled={isBusy}>
                <AppWindow className="w-4 h-4" />切到前台
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              onClick={() => onStart(profile.profileId)}
              title={isStarting ? '启动中' : '启动'}
              icon={<Play className="w-4 h-4 fill-current" />}
              loading={isStarting}
            >
              启动
            </Button>
          )}
          <span className="w-px h-4 bg-[var(--color-border-muted)] mx-0.5" />
          <Button size="sm" variant="ghost" onClick={() => onRestart(profile.profileId)} title="重启" disabled={isBusy}><RotateCcw className="w-4 h-4" />重启</Button>
          <Button size="sm" variant="ghost" onClick={() => onOpenFingerprintCheck(profile.profileId, 'online')} title="环境体检" disabled={isBusy}><ShieldCheck className="w-4 h-4" />体检</Button>
          <Button size="sm" variant="ghost" onClick={() => onOpenFingerprintCheck(profile.profileId, 'offline')} title="离线隐私体检" disabled={isBusy}><Shield className="w-4 h-4" />离线</Button>
          <Button size="sm" variant="ghost" onClick={() => onOpenKeywords(profile)} title="关键字管理" disabled={isBusy}><Key className="w-4 h-4" />关键字</Button>
          <Button size="sm" variant="ghost" onClick={() => onOpenExtensions(profile)} title="插件配置" disabled={isBusy}><Puzzle className="w-4 h-4" />插件</Button>
          <Button size="sm" variant="ghost" onClick={() => navigate(`/browser/edit/${profile.profileId}`)} title="配置" disabled={isBusy}><Settings className="w-4 h-4" />配置</Button>
          <Button size="sm" variant="ghost" onClick={() => onOpenCopy(profile)} title="复制" disabled={isBusy}><Copy className="w-4 h-4" />复制</Button>
          <Button size="sm" variant="ghost" onClick={() => onDelete(profile.profileId)} title={profile.running ? '请先停止实例再删除' : '删除'} className="text-[#DC2626] hover:text-[#B91C1C] hover:bg-[#FEF2F2]" disabled={isBusy || profile.running}><Trash2 className="w-4 h-4" />删除</Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-x-4 gap-y-3 py-3 shrink-0">
        <div className="flex flex-col gap-1 min-w-0">
          <span className="text-[12px] text-[var(--color-text-muted)] font-medium">内核版本</span>
          <Tooltip content={coreLabel} side="top" className="max-w-[380px] break-words">
            <span className="text-[13px] text-[var(--color-text-primary)] truncate">{coreLabel}</span>
          </Tooltip>
        </div>
        <div className="flex flex-col gap-1 min-w-0">
          <span className="text-[12px] text-[var(--color-text-muted)] font-medium">
            {isLastStartSort ? '最近启动时间' : '上次更新时间'}
          </span>
          <Tooltip content={<span className="whitespace-pre-line">{timeTooltip}</span>} side="top">
            <span
              className={`font-mono-data text-[13px] truncate ${isMutedUnstarted ? 'text-[var(--color-text-muted)]' : 'text-[var(--color-text-primary)]'}`}
            >
              {timeDisplay}
            </span>
          </Tooltip>
        </div>
        <div className="col-span-2 flex flex-col gap-1 min-w-0">
          <span className="text-[12px] text-[var(--color-text-muted)] font-medium">代理配置</span>
          <ProxyInlineActions
            profile={profile}
            proxy={proxy}
            dynamicProxy={dynamicProxy}
            isBusy={isBusy}
            onOpenProxyPicker={onOpenProxyPicker}
            maxWidthClass="max-w-full"
            now={now}
            speedResultMaxAgeMs={speedResultMaxAgeMs}
          />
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
})

export function BrowserProfilesPanel({
  loading,
  viewMode,
  sortBy = 'created_desc',
  profiles,
  proxies,
  consistencyMap = {},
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
  onStart,
  onStop,
  onRestart,
  onBringToFront,
  onOpenKeywords,
  onOpenExtensions,
  onOpenDataDir,
  onExport,
  onOpenCopy,
  onOpenProxyPicker,
  onOpenFingerprintCheck,
  onDelete,
}: BrowserProfilesPanelProps) {
  const navigate = useNavigate()
  const { now, speedResultMaxAgeMs } = useProxySpeedFreshness()
  const profilesRef = useRef(profiles)
  profilesRef.current = profiles

  useEffect(() => {
    ensureProxySpeedListener()
  }, [])

  useEffect(() => {
    useProxySpeedStore
      .getState()
      .applyBackendResults(proxies, (testedAt) => isProxySpeedResultFresh(testedAt, now, speedResultMaxAgeMs))
  }, [proxies, now, speedResultMaxAgeMs])

  const proxyById = useMemo(
    () => new Map(proxies.map((item) => [item.proxyId, item])),
    [proxies],
  )

  const dynamicCandidateByGroup = useMemo(() => {
    const freshSorted = proxies
      .filter((proxy) => {
        const proxyId = normalizeProxyKey(proxy.proxyId)
        if (!proxyId || normalizeProxyKey(proxy.proxyConfig) === 'direct://') return false
        return proxy.lastTestOk === true
          && typeof proxy.lastLatencyMs === 'number'
          && proxy.lastLatencyMs >= 0
          && isProxySpeedResultFresh(proxy.lastTestedAt, now, speedResultMaxAgeMs)
      })
      .sort((left, right) => {
        const latencyDelta = (left.lastLatencyMs || 0) - (right.lastLatencyMs || 0)
        if (latencyDelta !== 0) return latencyDelta
        const sortOrderDelta = (left.sortOrder || 0) - (right.sortOrder || 0)
        if (sortOrderDelta !== 0) return sortOrderDelta
        return normalizeProxyKey(left.proxyId).localeCompare(normalizeProxyKey(right.proxyId))
      })

    const map = new Map<string, BrowserProxy | undefined>()
    map.set('', freshSorted[0])
    for (const candidate of freshSorted) {
      const groupKey = normalizeProxyKey(candidate.groupName)
      if (groupKey && !map.has(groupKey)) {
        map.set(groupKey, candidate)
      }
    }
    return map
  }, [proxies, now, speedResultMaxAgeMs])

  // 安全控制：并发启动闸门的排队/放行反馈（事件由后端启动闸门发出）。
  useEffect(() => {
    const nameOf = (profileId?: string) =>
      profilesRef.current.find(item => item.profileId === profileId)?.profileName || profileId || ''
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
  }, [])
  const visibleSelectedCount = useMemo(
    () => profiles.reduce((count, profile) => count + (selectedIds.has(profile.profileId) ? 1 : 0), 0),
    [profiles, selectedIds],
  )
  const allSelected = profiles.length > 0 && visibleSelectedCount === profiles.length
  const partiallySelected = visibleSelectedCount > 0 && visibleSelectedCount < profiles.length

  const [viewportEl, setViewportEl] = useState<HTMLDivElement | null>(null)
  const restoredModeRef = useRef<BrowserViewMode | null>(null)
  const scrollInitKey = `browser:list:scroll:${viewMode}`

  useEffect(() => {
    restoredModeRef.current = null
  }, [viewMode])

  useEffect(() => {
    if (!viewportEl || loading || profiles.length === 0) return

    const handleScroll = () => {
      if (restoredModeRef.current !== viewMode) return
      try {
        sessionStorage.setItem(scrollInitKey, String(Math.max(0, Math.round(viewportEl.scrollTop))))
      } catch (error) {
        console.warn('保存实例列表滚动位置失败:', error)
      }
    }
    viewportEl.addEventListener('scroll', handleScroll, { passive: true })

    let rafOuter = 0
    let rafInner = 0
    if (restoredModeRef.current !== viewMode) {
      let savedTop = 0
      try {
        const raw = sessionStorage.getItem(scrollInitKey)
        const parsed = raw ? Number(raw) : 0
        savedTop = Number.isFinite(parsed) && parsed > 0 ? parsed : 0
      } catch (error) {
        console.warn('读取实例列表滚动位置失败:', error)
      }
      rafOuter = window.requestAnimationFrame(() => {
        rafInner = window.requestAnimationFrame(() => {
          viewportEl.scrollTop = savedTop
          restoredModeRef.current = viewMode
        })
      })
    }

    return () => {
      viewportEl.removeEventListener('scroll', handleScroll)
      if (rafOuter) window.cancelAnimationFrame(rafOuter)
      if (rafInner) window.cancelAnimationFrame(rafInner)
    }
  }, [viewportEl, viewMode, scrollInitKey, loading, profiles.length])

  const columns = useMemo<TableColumn<BrowserProfile>[]>(() => [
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
        const report = consistencyMap[record.profileId]
        return (
          <div className="min-w-[180px] max-w-[420px]">
            <div className="flex items-center gap-2 whitespace-nowrap">
              <Tooltip content={String(value || '')} side="top" className="max-w-[380px] break-words">
                <Link className="block min-w-0 truncate text-[var(--color-text-primary)] text-[14px] font-medium hover:text-[#2563EB] hover:underline" to={`/browser/detail/${record.profileId}`}>
                  {value}
                </Link>
              </Tooltip>
              <ConsistencyBadge profileId={record.profileId} report={report} />
              {record.tags && record.tags.length > 0 && (
                <div className="flex shrink-0 gap-1 overflow-hidden">
                  {record.tags.slice(0, 2).map(tag => <Badge variant="default" key={tag}>{tag}</Badge>)}
                  {record.tags.length > 2 && <Badge variant="default">+{record.tags.length - 2}</Badge>}
                </div>
              )}
            </div>
            {identitySummary && (
              <Tooltip content={identitySummary} side="top" className="max-w-[380px] break-words">
                <div className="mt-0.5 font-mono-data text-[12px] text-[var(--color-text-muted)] truncate">
                  {identitySummary}
                </div>
              </Tooltip>
            )}
            {record.keywords && record.keywords.length > 0 && (
              <div className="mt-1">
                <KeywordInlineRow keywords={record.keywords} />
              </div>
            )}
          </div>
        )
      },
    },
    {
      key: 'running',
      title: '状态',
      width: 64,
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
      width: 160,
      render: (_, record) => {
        const fullLabel = getProfileCoreLabel(record)
        return (
          <Tooltip content={fullLabel} side="top" className="max-w-[380px] break-words">
            <span className="block max-w-[136px] truncate text-[13px] whitespace-nowrap">
              {formatCompactCoreLabel(fullLabel)}
            </span>
          </Tooltip>
        )
      },
    },
    {
      key: 'proxyId',
      title: '代理',
      render: (value, record) => {
        const proxy = value ? proxyById.get(value) : undefined
        const dynamicProxy = isDynamicProfile(record)
          ? dynamicCandidateByGroup.get(normalizeProxyKey(record.proxyGroupName))
          : undefined
        const isBusy = isProfileBusy(record.profileId)
        return <ProxyInlineActions profile={record} proxy={proxy} dynamicProxy={dynamicProxy} isBusy={isBusy} onOpenProxyPicker={onOpenProxyPicker} now={now} speedResultMaxAgeMs={speedResultMaxAgeMs} />
      },
    },
    {
      key: 'updatedAt',
      title: sortBy === 'last_start_desc' ? '最近启动' : '上次更新',
      width: 104,
      render: (_, record) => {
        const isLastStartSort = sortBy === 'last_start_desc'
        const tooltipText = `上次启动：${record.lastStartAt ? formatTime(record.lastStartAt) : '未启动'}\n上次更新：${formatTime(record.updatedAt)}`
        const displayText = isLastStartSort
          ? (record.lastStartAt ? formatCompactTime(record.lastStartAt) : '未启动')
          : formatCompactTime(record.updatedAt)
        const isMutedUnstarted = isLastStartSort && !record.lastStartAt
        return (
          <Tooltip content={<span className="whitespace-pre-line">{tooltipText}</span>} side="top">
            <span
              className={`font-mono-data text-[13px] whitespace-nowrap ${isMutedUnstarted ? 'text-[var(--color-text-muted)]' : 'text-[var(--color-text-secondary)]'}`}
            >
              {displayText}
            </span>
          </Tooltip>
        )
      },
    },
    {
      key: 'actions',
      title: '操作',
      width: 216,
      align: 'right',
      render: (_, record) => {
        const isStarting = isProfileStarting(record.profileId)
        const isStopping = isProfileStopping(record.profileId)
        const isBusy = isProfileBusy(record.profileId)

        return (
          <div className="inline-flex items-center justify-end gap-0.5 whitespace-nowrap">
            {record.running ? (
              <Tooltip content={isStopping ? '停止中' : '停止'} side="top">
                <Button type="button" size="icon-sm" variant="secondary" aria-label={isStopping ? '停止中' : '停止'} onClick={() => onStop(record.profileId)} loading={isStopping} className="h-7 w-7">
                  <Square className="w-4 h-4" />
                </Button>
              </Tooltip>
            ) : (
              <Tooltip content={isStarting ? '启动中' : '启动'} side="top">
                <Button type="button" size="icon-sm" aria-label={isStarting ? '启动中' : '启动'} onClick={() => onStart(record.profileId)} loading={isStarting} className="h-7 w-7">
                  <Play className="w-4 h-4 fill-current" />
                </Button>
              </Tooltip>
            )}
            {record.running && (
              <Tooltip content="切到前台" side="top">
                <Button type="button" size="icon-sm" variant="ghost" aria-label="切到前台" onClick={() => onBringToFront(record.profileId)} disabled={isBusy} className="h-7 w-7">
                  <AppWindow className="w-4 h-4" />
                </Button>
              </Tooltip>
            )}
            <Tooltip content="配置" side="top">
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label="配置"
                disabled={isBusy}
                onClick={() => navigate(`/browser/edit/${record.profileId}`)}
                className="h-7 w-7"
              >
                <Settings className="w-4 h-4" />
              </Button>
            </Tooltip>
            <Tooltip content="复制" side="top">
              <Button type="button" size="icon-sm" variant="ghost" aria-label="复制" onClick={() => onOpenCopy(record)} disabled={isBusy} className="h-7 w-7"><Copy className="w-4 h-4" /></Button>
            </Tooltip>
            <ProfileMoreActions
              disabled={isBusy}
              onRestart={() => onRestart(record.profileId)}
              onOpenFingerprintCheck={(mode) => onOpenFingerprintCheck(record.profileId, mode)}
              onOpenKeywords={() => onOpenKeywords(record)}
              onOpenExtensions={() => onOpenExtensions(record)}
              onOpenDataDir={() => onOpenDataDir(record)}
              onExport={() => onExport(record)}
            />
            <Tooltip content={record.running ? '请先停止实例再删除' : '删除'} side="top">
              <Button type="button" size="icon-sm" variant="ghost" aria-label={record.running ? '请先停止实例再删除' : '删除'} onClick={() => onDelete(record.profileId)} disabled={isBusy || record.running} className="h-7 w-7 text-[#DC2626] hover:bg-[#FEF2F2]"><Trash2 className="w-4 h-4" /></Button>
            </Tooltip>
          </div>
        )
      },
    },
  ], [
    allSelected,
    consistencyMap,
    dynamicCandidateByGroup,
    getProfileCoreLabel,
    getProfileStatus,
    isProfileBusy,
    isProfileStarting,
    isProfileStopping,
    navigate,
    now,
    onBringToFront,
    onDelete,
    onDeselectAll,
    onOpenCopy,
    onOpenDataDir,
    onOpenExtensions,
    onOpenFingerprintCheck,
    onOpenKeywords,
    onOpenProxyPicker,
    onRestart,
    onSelectAll,
    onStart,
    onStop,
    onToggleSelect,
    partiallySelected,
    proxyById,
    selectedIds,
    sortBy,
    speedResultMaxAgeMs,
  ])

  if (!loading && profiles.length > 0 && viewMode !== 'table') {
    return (
      <OverlayScrollArea
        className="min-h-0 flex-1"
        viewportClassName="py-1 pr-1"
        maxHeight="100%"
        viewportRef={setViewportEl}
      >
        <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-2">
          {profiles.map((profile) => (
            <div key={profile.profileId} className="min-w-0">
              <BrowserProfileCard
                profile={profile}
                proxy={profile.proxyId ? proxyById.get(profile.proxyId) : undefined}
                dynamicProxy={isDynamicProfile(profile) ? dynamicCandidateByGroup.get(normalizeProxyKey(profile.proxyGroupName)) : undefined}
                consistencyReport={consistencyMap[profile.profileId]}
                isSelected={selectedIds.has(profile.profileId)}
                status={getProfileStatus(profile)}
                coreLabel={resolveProfileCore(profile)?.coreName || getProfileCoreLabel(profile)}
                sortBy={sortBy}
                isStarting={isProfileStarting(profile.profileId)}
                isStopping={isProfileStopping(profile.profileId)}
                isBusy={isProfileBusy(profile.profileId)}
                onToggleSelect={onToggleSelect}
                onStart={onStart}
                onStop={onStop}
                onRestart={onRestart}
                onBringToFront={onBringToFront}
                onOpenKeywords={onOpenKeywords}
                onOpenExtensions={onOpenExtensions}
                onOpenCopy={onOpenCopy}
                onOpenProxyPicker={onOpenProxyPicker}
                onOpenFingerprintCheck={onOpenFingerprintCheck}
                onDelete={onDelete}
                now={now}
                speedResultMaxAgeMs={speedResultMaxAgeMs}
              />
            </div>
          ))}
        </div>
      </OverlayScrollArea>
    )
  }

  return (
    <Card padding="none" className="flex-1 min-h-[240px]" bodyClassName="flex min-h-0 flex-1 flex-col">
      {loading ? (
        <div className="flex flex-1 items-center justify-center gap-2 py-12 text-[14px] text-[var(--color-text-muted)]">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>加载实例列表中...</span>
        </div>
      ) : profiles.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 py-16 text-center">
          <Inbox className="h-10 w-10 stroke-[1.5] text-[#98A2B3]" />
          <div className="text-[15px] font-medium text-[var(--color-text-primary)]">暂无符合条件的浏览器实例</div>
          <div className="text-[13px] text-[var(--color-text-muted)]">可调整筛选条件，或新建一个独立环境实例</div>
          <Button className="mt-1" onClick={() => navigate('/browser/edit/new')} icon={<Plus className="w-4 h-4" />}>
            新建实例
          </Button>
        </div>
      ) : (
        <Table
          columns={columns}
          data={profiles}
          rowKey="profileId"
          tableMinWidth={940}
          maxHeight="100%"
          compact
          viewportRef={setViewportEl}
          className="min-h-0 flex-1"
        />
      )}
    </Card>
  )
}
