import { AlertCircle, ArrowDownToLine, CheckCircle2, ChevronDown, Download, ExternalLink, FolderOpen, FolderSearch, History, MonitorSmartphone, MoreHorizontal, Power, Puzzle, RefreshCw, RotateCw, Search, Trash2, Users } from 'lucide-react'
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
  LoadingState,
  PageHeader,
  Tooltip,
} from '../../../shared/components'
import type { BrowserExtension, BrowserExtensionLookupResult, BrowserProxy } from '../types'
import { openExternalURL } from '../../../shared/utils/externalUrl'
import { useProxySpeedFreshness } from '../proxySpeedFreshness'
import { useProxySpeedStore } from '../proxySpeedStore'
import { isProxySpeedResultFresh } from './proxyPool/storage'
import { extensionStoreURL, formatExtensionSource, formatExtensionTime, getExtensionManifestMeta } from './extensionManagementUtils'

function ProxyStateSummary({ useProxy, proxy }: { useProxy: boolean; proxy?: BrowserProxy }) {
  const { now, speedResultMaxAgeMs } = useProxySpeedFreshness()
  const speedResults = useProxySpeedStore((state) => state.results)
  if (!useProxy) {
    return (
      <span className="inline-flex items-center gap-1.5 text-[var(--color-text-primary)]">
        <span className="h-1.5 w-1.5 rounded-full bg-[#667085]" />
        直连下载
      </span>
    )
  }
  if (!proxy) {
    return (
      <span className="inline-flex items-center gap-1.5 text-[var(--color-error)]">
        <span className="h-1.5 w-1.5 rounded-full bg-[#DC2626]" />
        代理未选择
      </span>
    )
  }
  const result = speedResults[proxy.proxyId]
  const fresh = result && isProxySpeedResultFresh(result.testedAt, now, speedResultMaxAgeMs)
  const dotClass = !fresh ? 'bg-[#667085]' : result.ok ? 'bg-[#059669]' : 'bg-[#DC2626]'
  const status = fresh ? (result.ok ? `${result.latencyMs}ms` : '不可用') : '未测试'
  return (
    <span className="inline-flex items-center gap-1.5 text-[var(--color-text-primary)]">
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotClass}`} />
      <span className="max-w-[200px] truncate">{proxy.proxyName || proxy.proxyId}</span>
      <span className="font-mono-data text-[var(--color-text-muted)]">· {status}</span>
    </span>
  )
}


export interface ExtensionManagementHeaderProps {
  loading: boolean
  importing: 'none' | 'file' | 'directory'
  downloadDirectoryLoading: boolean
  onOpenHistory: () => void
  onImportFile: () => void
  onImportDirectory: () => void
  onOpenDownloadDirectory: () => void
  onRefresh: () => void
}

export function ExtensionManagementHeader({
  loading,
  importing,
  downloadDirectoryLoading,
  onOpenHistory,
  onImportFile,
  onImportDirectory,
  onOpenDownloadDirectory,
  onRefresh,
}: ExtensionManagementHeaderProps) {
  return (
    <PageHeader
      title="扩展插件"
      actions={(
        <>
          <Button variant="secondary" icon={<RefreshCw className="h-4 w-4" />} onClick={onRefresh} loading={loading}>
            刷新
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="secondary">
                <span>更多</span>
                <ChevronDown className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuItem
                disabled={downloadDirectoryLoading}
                onSelect={onOpenDownloadDirectory}
              >
                <FolderSearch className="h-4 w-4 text-[var(--color-text-muted)]" />
                <span>下载目录安装</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={importing === 'file'}
                onSelect={onImportFile}
              >
                <ArrowDownToLine className="h-4 w-4 text-[var(--color-text-muted)]" />
                <span>导入包</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={importing === 'directory'}
                onSelect={onImportDirectory}
              >
                <FolderOpen className="h-4 w-4 text-[var(--color-text-muted)]" />
                <span>导入目录</span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={onOpenHistory}>
                <History className="h-4 w-4 text-[var(--color-text-muted)]" />
                <span>安装历史</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      )}
    />
  )
}

export interface ExtensionInstallCardProps {
  query: string
  lookup: BrowserExtensionLookupResult | null
  querying: boolean
  installing: boolean
  useProxy: boolean
  selectedProxy?: BrowserProxy
  installedIds: Set<string>
  lastLookupProxyLabel: string
  onQueryChange: (value: string) => void
  onLookup: () => void
  onOpenWebStoreQuery: () => void
  onOpenManualInstall: () => void
  onOpenProxy: () => void
  onInstall: () => void
}

export function ExtensionInstallCard({
  query,
  lookup,
  querying,
  installing,
  useProxy,
  selectedProxy,
  installedIds,
  lastLookupProxyLabel,
  onQueryChange,
  onLookup,
  onOpenWebStoreQuery,
  onOpenManualInstall,
  onOpenProxy,
  onInstall,
}: ExtensionInstallCardProps) {
  const lookupSucceeded = lookup?.installable === true

  return (
    <Card>
      <div className="flex flex-col gap-2.5 md:flex-row md:items-center">
        <Input
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') onLookup()
          }}
          placeholder="Chrome Web Store 链接或 32 位插件 ID"
          className="flex-1 min-w-0"
        />
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button type="button" size="md" icon={<Search className="h-4 w-4" />} onClick={onLookup} loading={querying}>
            查询
          </Button>
          <Button type="button" size="md" variant="secondary" onClick={onOpenWebStoreQuery}>
            <ExternalLink className="h-4 w-4" />
            网页查询
          </Button>
          <Button type="button" size="md" variant="secondary" onClick={onOpenManualInstall}>
            <Download className="h-4 w-4" />
            手动安装
          </Button>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className="text-[12px] text-[var(--color-text-muted)]">下载代理</span>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={onOpenProxy}
          className="h-7 gap-2 px-2.5 text-[12px]"
        >
          <ProxyStateSummary useProxy={useProxy} proxy={selectedProxy} />
          <span className="text-[var(--color-text-muted)]">切换</span>
        </Button>
      </div>

      {lookup ? (
        <div className="mt-3 rounded-lg border border-[var(--color-border-muted)] bg-[var(--color-bg-primary)] p-4">
          <div className="flex items-start gap-3">
            <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${lookupSucceeded ? 'bg-[var(--color-success)]/15 text-[var(--color-success)]' : 'bg-[var(--color-error)]/15 text-[var(--color-error)]'}`}>
              {lookupSucceeded ? <CheckCircle2 className="h-5 w-5" /> : <AlertCircle className="h-5 w-5" />}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-[var(--color-text-primary)]">
                  {lookupSucceeded ? (lookup.name || '已找到插件') : '无法获取可安装信息'}
                </span>
                <Badge variant={lookupSucceeded ? 'success' : 'error'} size="sm" dot>
                  {lookupSucceeded ? '可安装' : '查询失败'}
                </Badge>
                {lookup.version ? <span className="text-xs text-[var(--color-text-muted)]">版本 {lookup.version}</span> : null}
              </div>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--color-text-muted)]">
                <span className="min-w-0 break-all">
                  <span className="mr-1 text-[var(--color-text-secondary)]">插件 ID</span>
                  <span className="font-mono">{lookup.extensionId || '未识别'}</span>
                </span>
                {lastLookupProxyLabel ? <span>查询方式：{lastLookupProxyLabel}</span> : null}
              </div>
            </div>
          </div>

          {lookup.description ? (
            <div className="mt-4 border-t border-[var(--color-border-muted)] pt-3">
              <div className="text-xs font-medium text-[var(--color-text-secondary)]">插件简介</div>
              <div className="mt-1 line-clamp-2 text-sm leading-5 text-[var(--color-text-muted)]">{lookup.description}</div>
            </div>
          ) : null}

          {lookup.message ? (
            <div className={`mt-4 rounded-lg border px-3 py-2.5 ${lookupSucceeded ? 'border-[var(--color-border-default)] bg-[var(--color-bg-muted)]' : 'border-[var(--color-error)]/25 bg-[var(--color-error)]/10'}`}>
              <div className={`text-xs font-medium ${lookupSucceeded ? 'text-[var(--color-text-secondary)]' : 'text-[var(--color-error)]'}`}>
                {lookupSucceeded ? '查询提示' : '失败原因'}
              </div>
              <div className="mt-1 break-all text-xs leading-5 text-[var(--color-text-secondary)]">{lookup.message}</div>
            </div>
          ) : null}

          <div className="mt-4 flex flex-wrap justify-end gap-2 border-t border-[var(--color-border-muted)] pt-3">
            {lookup.storeUrl ? (
              <Button type="button" size="sm" variant="secondary" onClick={() => openExternalURL(lookup.storeUrl)}>
                <ExternalLink className="h-4 w-4" />
                打开商店页
              </Button>
            ) : null}
            {lookupSucceeded ? (
              <Button
                type="button"
                size="sm"
                icon={<Download className="h-4 w-4" />}
                onClick={onInstall}
                loading={installing}
                disabled={installedIds.has(lookup.extensionId)}
              >
                {installedIds.has(lookup.extensionId) ? '已安装' : '安装插件'}
              </Button>
            ) : (
              <Button type="button" size="sm" icon={<RefreshCw className="h-4 w-4" />} onClick={onLookup} loading={querying}>
                重新查询
              </Button>
            )}
          </div>
        </div>
      ) : null}
    </Card>
  )
}

export interface InstalledExtensionsListProps {
  items: BrowserExtension[]
  loading?: boolean
  busyId: string
  busyAction: 'toggle' | 'delete' | 'default' | ''
  updatingId: string
  onRestrictProfiles: (item: BrowserExtension) => void
  onShowProfiles: (item: BrowserExtension) => void
  onDefaultInstallToggle: (item: BrowserExtension) => void
  onUpdate: (item: BrowserExtension) => void
  onToggle: (item: BrowserExtension) => void
  onDelete: (item: BrowserExtension) => void
}

export function InstalledExtensionsList({ items, loading = false, busyId, busyAction, updatingId, onRestrictProfiles, onShowProfiles, onDefaultInstallToggle, onUpdate, onToggle, onDelete }: InstalledExtensionsListProps) {
  return (
    <Card title={loading && items.length === 0 ? '已安装插件' : `已安装插件（${items.length}）`} padding="none">
      {loading && items.length === 0 ? (
        <LoadingState text="正在加载已安装插件..." minHeight="180px" />
      ) : items.length === 0 ? (
        <div className="p-5">
          <div className="rounded-[8px] border border-dashed border-[var(--color-border-default)] bg-[var(--color-bg-primary)] px-4 py-10 text-center text-[14px] text-[var(--color-text-muted)]">
            暂无插件，先通过上方输入插件 ID 或商店链接安装。
          </div>
        </div>
      ) : (
        <div className="divide-y divide-[var(--color-border-muted)]">
          {items.map((item) => (
            <InstalledExtensionCard
              key={item.extensionId}
              item={item}
              busy={busyId === item.extensionId}
              busyAction={busyId === item.extensionId ? busyAction : ''}
              updating={updatingId === item.extensionId}
              onRestrictProfiles={onRestrictProfiles}
              onShowProfiles={onShowProfiles}
              onDefaultInstallToggle={onDefaultInstallToggle}
              onUpdate={onUpdate}
              onToggle={onToggle}
              onDelete={onDelete}
            />
          ))}
        </div>
      )}
    </Card>
  )
}

export interface InstalledExtensionCardProps {
  item: BrowserExtension
  busy: boolean
  busyAction: 'toggle' | 'delete' | 'default' | ''
  updating: boolean
  onRestrictProfiles: (item: BrowserExtension) => void
  onShowProfiles: (item: BrowserExtension) => void
  onDefaultInstallToggle: (item: BrowserExtension) => void
  onUpdate: (item: BrowserExtension) => void
  onToggle: (item: BrowserExtension) => void
  onDelete: (item: BrowserExtension) => void
}

export function InstalledExtensionCard({ item, busy, busyAction, updating, onRestrictProfiles, onShowProfiles, onDefaultInstallToggle, onUpdate, onToggle, onDelete }: InstalledExtensionCardProps) {
  const meta = getExtensionManifestMeta(item)
  const storeUrl = extensionStoreURL(item)
  return (
    <div className="px-5 py-4 transition-colors hover:bg-[var(--color-bg-row-hover)]">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div className="flex min-w-0 flex-1 gap-3.5">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-[8px] border border-[var(--color-border-muted)] bg-[var(--color-bg-primary)]">
            {item.iconDataUrl ? (
              <img src={item.iconDataUrl} alt="" className="h-9 w-9 object-contain" />
            ) : (
              <Puzzle className="h-6 w-6 text-[var(--color-text-muted)]" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-[14px] font-semibold text-[var(--color-text-primary)]">{item.name || item.extensionId}</span>
              <Badge variant={item.enabled ? 'success' : 'stopped'} size="sm" dot>
                {item.enabled ? '已启用' : '已停用'}
              </Badge>
              {item.version ? <span className="font-mono-data text-[12px] text-[var(--color-text-muted)]">v{item.version}</span> : null}
              {meta.manifestVersion ? <span className="font-mono-data text-[12px] text-[var(--color-text-muted)]">MV{meta.manifestVersion}</span> : null}
              <Checkbox
                checked={item.defaultInstall}
                disabled={busy}
                onChange={() => onDefaultInstallToggle(item)}
                label="默认安装"
                className="text-[13px] text-[var(--color-text-secondary)]"
              />
            </div>
            {item.description ? <div className="mt-1 line-clamp-2 text-[13px] text-[var(--color-text-secondary)]">{item.description}</div> : null}
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-[var(--color-text-muted)]">
              <span className="break-all font-mono">{item.extensionId}</span>
              <span>{formatExtensionSource(item.sourceUrl)}</span>
              <span>安装：{formatExtensionTime(item.installedAt)}</span>
              {item.updatedAt ? <span>更新：{formatExtensionTime(item.updatedAt)}</span> : null}
            </div>
            {meta.permissions.length > 0 || meta.hostPermissionCount > 0 ? (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {meta.permissions.map((permission) => (
                  <span key={permission} className="rounded-[4px] bg-[#EEF0F4] px-2 py-0.5 text-[12px] text-[#344054]">{permission}</span>
                ))}
                {meta.hostPermissionCount > 0 ? <span className="rounded-[4px] bg-[#EEF0F4] px-2 py-0.5 text-[12px] text-[#344054]">站点权限 {meta.hostPermissionCount}</span> : null}
              </div>
            ) : null}
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Button type="button" size="sm" variant="secondary" onClick={() => onRestrictProfiles(item)}>
            <Users className="h-4 w-4" />
            设置实例
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            icon={<Power className="h-4 w-4" />}
            onClick={() => onToggle(item)}
            loading={busy && busyAction === 'toggle'}
            disabled={busy}
          >
            {item.enabled ? '停用' : '启用'}
          </Button>
          <DropdownMenu>
            <Tooltip content="更多操作" side="top">
              <DropdownMenuTrigger asChild>
                <Button type="button" size="icon-sm" variant="secondary" aria-label="更多操作">
                  <MoreHorizontal className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
            </Tooltip>
            <DropdownMenuContent align="end" className="w-40">
              <DropdownMenuItem onSelect={() => onShowProfiles(item)}>
                <MonitorSmartphone className="h-4 w-4 text-[var(--color-text-muted)]" />
                <span>查看关联实例</span>
              </DropdownMenuItem>
              <DropdownMenuItem disabled={updating} onSelect={() => onUpdate(item)}>
                <RotateCw className={`h-4 w-4 text-[var(--color-text-muted)] ${updating ? 'animate-spin' : ''}`} />
                <span>更新</span>
              </DropdownMenuItem>
              {storeUrl && (
                <DropdownMenuItem onSelect={() => openExternalURL(storeUrl)}>
                  <ExternalLink className="h-4 w-4 text-[var(--color-text-muted)]" />
                  <span>打开商店页</span>
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem danger disabled={busy} onSelect={() => onDelete(item)}>
                <Trash2 className="h-4 w-4" />
                <span>删除插件</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </div>
  )
}
