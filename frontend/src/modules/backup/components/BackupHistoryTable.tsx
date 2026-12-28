import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Download, ExternalLink, FolderOpen, RefreshCw } from 'lucide-react'

import { Button, Card, ConfirmModal, Table, Tabs, TabsContent, TabsList, TabsTrigger, Tooltip, toast } from '../../../shared/components'
import type { TableColumn } from '../../../shared/components'
import { extractErrorMessage } from '../../../shared/utils/errors'
import { formatFileSize, formatLocalDateTime } from '../../../shared/utils/format'
import { BrowserOpenURL } from '../../../wailsjs/runtime/runtime'
import {
  fetchLocalBackupSettings,
  listLocalBackups,
  openBackupPath,
  restoreLocalSystemConfig,
  saveLocalBackupDirectory,
  type BackupLocalHistoryItem,
} from '../api'
import {
  downloadOpenListBackup,
  listOpenListBackups,
} from '../channels/openlist/api'
import type { OpenListBackupFile, OpenListConnection } from '../channels/openlist/api'
import {
  downloadS3Backup,
  listS3Backups,
} from '../channels/s3/api'
import type { S3BackupFile, S3Connection } from '../channels/s3/api'
import { normalizeBackupPackageInfo, type BackupPackageInfo } from '../packageInfo'
import { ProfilePackageConflictModal } from './ProfilePackageConflictModal'
import { importBrowserProfilePackageWithOptions } from '../../browser/api/profiles'
import type { BrowserProfilePackageImportAction, BrowserProfilePackageImportPreview } from '../../browser/types'

type BackupHistorySource = 'local' | 'openlist' | 's3'
type BackupHistoryFilter = BackupHistorySource
type RemoteBackupSource = Exclude<BackupHistorySource, 'local'>
type RemoteBackupFile = OpenListBackupFile | S3BackupFile

interface BackupHistoryItem extends BackupPackageInfo {
  id: string
  name: string
  source: BackupHistorySource
  size: number
  modifiedAt: string
  location: string
  localPath?: string
  remoteFile?: RemoteBackupFile
  metadataAvailable?: boolean
  metadataError?: string
  metadataOrphan?: boolean
  appName?: string
  appVersion?: string
}

interface BackupHistoryTableProps {
  actions?: ReactNode
  configuredConnection?: OpenListConnection | null
  configuredS3Connection?: S3Connection | null
  configuredLocalDirectory?: string
  localSettingsLoading?: boolean
  refreshToken?: number
  onBusyChange?: (busy: boolean) => void
  onLocalDirectoryChange?: (directory: string) => void
}

export function resolveEffectiveLocalDirectory(
  localDirectory: string,
  configuredLocalDirectory?: string,
): string {
  return (localDirectory || configuredLocalDirectory || '').trim()
}

export function isBackupTableLoading(params: {
  filter: BackupHistoryFilter
  busy: 'none' | 'list' | 'restore-merge' | 'download'
  filteredCount: number
  isLocalSettingsPending: boolean
}): boolean {
  const { filter, busy, filteredCount, isLocalSettingsPending } = params
  return (busy === 'list' || (filter === 'local' && isLocalSettingsPending)) && filteredCount === 0
}

export function resolveBackupTableEmptyText(params: {
  filter: BackupHistoryFilter
  isLocalSettingsPending: boolean
  localSettingsError: boolean
  error: string
  effectiveLocalDirectory: string
  hasOpenListConnection: boolean
  hasS3Connection: boolean
}): string {
  const {
    filter,
    isLocalSettingsPending,
    localSettingsError,
    error,
    effectiveLocalDirectory,
    hasOpenListConnection,
    hasS3Connection,
  } = params

  if (filter === 'local') {
    if (isLocalSettingsPending) return '正在读取本地备份...'
    if (localSettingsError || Boolean(error)) return '本地备份读取失败'
    return effectiveLocalDirectory ? '暂无本地备份' : '请先配置本地备份目录'
  }
  if (filter === 'openlist') {
    return hasOpenListConnection ? '暂无 OpenList 备份' : '请先配置 OpenList'
  }
  return hasS3Connection ? '暂无 S3 备份' : '请先配置 S3'
}

function buildOpenListLocation(connection: OpenListConnection) {
  const baseURL = connection.baseURL.trim().replace(/\/$/, '')
  const remotePath = connection.remotePath.trim().replace(/^\/+/, '')
  return remotePath ? `${baseURL}/${remotePath}` : baseURL
}

function buildS3Location(connection: S3Connection) {
  const endpoint = connection.endpoint.trim().replace(/\/$/, '')
  const bucket = connection.bucket.trim()
  const prefix = connection.prefix.trim().replace(/^\/+|\/+$/g, '')
  const root = endpoint ? `${endpoint}/${bucket}` : `s3://${bucket}`
  return prefix ? `${root}/${prefix}` : root
}

function localItemsFromEntries(entries: BackupLocalHistoryItem[]): BackupHistoryItem[] {
  return sortHistoryItems(entries.map(item => ({
    id: `local:${item.path || item.name}`,
    name: item.name || item.path,
    source: 'local' as const,
    size: item.size,
    modifiedAt: item.modifiedAt,
    location: item.path || '本地文件',
    localPath: item.path,
    metadataAvailable: item.metadataAvailable,
    metadataError: item.metadataError,
    metadataOrphan: item.metadataOrphan,
    appName: item.appName,
    appVersion: item.appVersion,
    ...(item.metadataAvailable
      ? {
        packageType: item.packageType,
        profileCount: item.profileCount,
        profileNames: item.profileNames,
      }
      : {}),
  })))
}

function historyItemIdentity(item: BackupHistoryItem) {
  const rawName = item.source === 'local'
    ? (item.name || item.localPath || item.location)
    : item.name
  const normalizedName = rawName.trim().replace(/\.json$/i, '.zip').toLocaleLowerCase()
  return `${item.source}:${normalizedName}`
}

function historyItemPriority(item: BackupHistoryItem) {
  let priority = 0
  if (item.source === 'local' && /\.zip$/i.test(item.name.trim())) priority += 4
  if (item.metadataAvailable) priority += 2
  if (!item.metadataOrphan) priority += 1
  return priority
}

function sortHistoryItems(items: BackupHistoryItem[]) {
  const unique = new Map<string, BackupHistoryItem>()
  for (const item of items) {
    const key = historyItemIdentity(item)
    const current = unique.get(key)
    if (!current || historyItemPriority(item) > historyItemPriority(current)) {
      unique.set(key, item)
    }
  }
  return [...unique.values()].sort((left, right) => {
    const leftTime = Date.parse(left.modifiedAt)
    const rightTime = Date.parse(right.modifiedAt)
    if (Number.isFinite(leftTime) && Number.isFinite(rightTime)) return rightTime - leftTime
    if (Number.isFinite(rightTime)) return 1
    if (Number.isFinite(leftTime)) return -1
    return left.name.localeCompare(right.name)
  })
}

function connectionKey(connection?: OpenListConnection | S3Connection | null) {
  if (!connection) return ''
  return JSON.stringify(connection)
}

const LEGACY_LOCAL_HISTORY_KEY = 'ant_chrome_local_backup_history'

function legacyLocalBackupDirectories() {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(LEGACY_LOCAL_HISTORY_KEY)
    const parsed = raw ? JSON.parse(raw) : null
    if (!Array.isArray(parsed)) return []

    const directories = new Map<string, number>()
    for (const entry of parsed) {
      if (!entry || typeof entry !== 'object') continue
      const record = entry as Record<string, unknown>
      const rawPath = record.path
      const path = typeof rawPath === 'string'
        ? rawPath.trim()
        : ''
      if (!path || !/\.zip$/i.test(path)) continue
      const separatorIndex = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'))
      if (separatorIndex < 0) continue
      const directory = path.slice(0, separatorIndex) || path.slice(0, separatorIndex + 1)
      if (!directory) continue
      directories.set(directory, (directories.get(directory) || 0) + 1)
    }

    return [...directories.entries()]
      .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
      .map(([directory]) => directory)
  } catch {
    return []
  }
}

function clearLegacyLocalBackupHistory() {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.removeItem(LEGACY_LOCAL_HISTORY_KEY)
  } catch {
    return
  }
}

function sourceLabel(source: BackupHistorySource) {
  if (source === 'local') return '本地'
  if (source === 'openlist') return 'OpenList'
  return 'S3'
}

function formatCompactBackupDateTime(value?: string) {
  const trimmed = (value || '').trim()
  if (!trimmed) return '—'
  const timestamp = Date.parse(trimmed)
  if (!Number.isFinite(timestamp)) return '—'
  const date = new Date(timestamp)
  const pad = (part: number) => String(part).padStart(2, '0')
  const monthDay = `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`
  if (date.getFullYear() !== new Date().getFullYear()) {
    return `${String(date.getFullYear()).slice(-2)}-${monthDay} ${time}`
  }
  return `${monthDay} ${time}`
}

function backupPackageTypeLabel(item: BackupPackageInfo) {
  if (item.packageType === 'full') return '全量备份'
  if (item.packageType === 'profile') {
    const count = item.profileCount || item.profileNames?.length || 0
    if (count === 1) return '单实例备份'
    if (count > 1) return '多实例备份'
    return '实例备份'
  }
  return '备份类型未识别'
}

function renderBackupPackageType(item: BackupHistoryItem) {
  if (item.source === 'local' && item.metadataOrphan) {
    const tip = item.metadataError || '同名 JSON 存在，但 ZIP 文件不存在'
    return (
      <Tooltip content={tip} side="top" className="max-w-[380px] break-words">
        <span className="block truncate text-[13px] text-[var(--color-error)]">
          备份文件缺失
        </span>
      </Tooltip>
    )
  }
  if (item.source === 'local' && item.metadataAvailable !== true) {
    const tip = item.metadataError || '同名 JSON 元数据不存在或不可用'
    return (
      <Tooltip content={tip} side="top" className="max-w-[380px] break-words">
        <span className="block truncate text-[13px] text-[var(--color-text-muted)]">
          信息不可用
        </span>
      </Tooltip>
    )
  }
  return <span className="block truncate text-[13px] text-[var(--color-text-secondary)]">{backupPackageTypeLabel(item)}</span>
}

function renderBackupNameSubline(item: BackupHistoryItem) {
  if (item.source === 'local' && item.metadataOrphan) {
    const tip = item.metadataError || '同名 JSON 存在，但 ZIP 文件不存在'
    return (
      <Tooltip content={tip} side="top" className="max-w-[380px] break-words">
        <span className="block truncate text-[12px] text-[var(--color-error)]">压缩包缺失</span>
      </Tooltip>
    )
  }
  if (item.source === 'local' && item.metadataAvailable !== true) return null
  if (item.packageType !== 'profile') return null

  const names = item.profileNames || []
  if (names.length === 0) {
    const count = item.profileCount || 0
    return (
      <span className="block truncate text-[12px] text-[var(--color-text-muted)]">
        {count > 0 ? `共 ${count} 个实例` : '名称未记录'}
      </span>
    )
  }
  const summary = names.join('、')
  return (
    <Tooltip content={summary} side="top" className="max-w-[380px] break-words">
      <span className="block w-full truncate text-[12px] text-[var(--color-text-muted)]">
        {summary}
      </span>
    </Tooltip>
  )
}

export function BackupHistoryTable({
  actions,
  configuredConnection,
  configuredS3Connection,
  configuredLocalDirectory,
  localSettingsLoading,
  refreshToken = 0,
  onBusyChange,
  onLocalDirectoryChange,
}: BackupHistoryTableProps) {
  const [items, setItems] = useState<BackupHistoryItem[]>([])
  const [filter, setFilter] = useState<BackupHistoryFilter>('local')
  const [busy, setBusy] = useState<'none' | 'list' | 'restore-merge' | 'download'>('none')
  const [restoringItemId, setRestoringItemId] = useState('')
  const [downloadingItemId, setDownloadingItemId] = useState('')
  const [pendingRestoreItem, setPendingRestoreItem] = useState<BackupHistoryItem | null>(null)
  const [restoreConfirming, setRestoreConfirming] = useState(false)
  const [profileImportPreview, setProfileImportPreview] = useState<BrowserProfilePackageImportPreview | null>(null)
  const [profileImportItem, setProfileImportItem] = useState<BackupHistoryItem | null>(null)
  const [profileImportBusy, setProfileImportBusy] = useState(false)
  const [openingLocation, setOpeningLocation] = useState(false)
  const [error, setError] = useState('')
  const [localDirectory, setLocalDirectory] = useState('')
  const [localSettingsReady, setLocalSettingsReady] = useState(false)
  const [localSettingsError, setLocalSettingsError] = useState(false)
  const [activeConnection, setActiveConnection] = useState<OpenListConnection | null>(configuredConnection || null)
  const [activeS3Connection, setActiveS3Connection] = useState<S3Connection | null>(configuredS3Connection || null)
  const configuredOpenListKeyRef = useRef<string | null>(null)
  const configuredS3KeyRef = useRef<string | null>(null)
  const remoteLoadVersionRef = useRef(0)
  const localLoadVersionRef = useRef(0)
  const busyListCountRef = useRef(0)
  const localItemsRef = useRef<BackupHistoryItem[]>([])

  const effectiveLocalDirectory = resolveEffectiveLocalDirectory(localDirectory, configuredLocalDirectory)
  const isLocalSettingsPending = Boolean(localSettingsLoading) || !localSettingsReady

  const beginBusyList = () => {
    busyListCountRef.current += 1
    setBusy('list')
  }

  const endBusyList = () => {
    busyListCountRef.current = Math.max(0, busyListCountRef.current - 1)
    if (busyListCountRef.current === 0) {
      setBusy(current => (current === 'list' ? 'none' : current))
    }
  }

  useEffect(() => {
    onBusyChange?.(busy === 'restore-merge' || busy === 'download' || pendingRestoreItem !== null || restoreConfirming || profileImportPreview !== null || profileImportBusy)
  }, [busy, onBusyChange, pendingRestoreItem, profileImportBusy, profileImportPreview, restoreConfirming])

  const mergeHistoryItems = (
    openListFiles: OpenListBackupFile[],
    openListConnection: OpenListConnection | null,
    s3Files: S3BackupFile[],
    s3Connection: S3Connection | null,
    replaceSources: RemoteBackupSource[] = ['openlist', 's3'],
  ) => {
    const localItems = localItemsRef.current
    setItems(previous => {
      const preservedItems = previous.filter(item => {
        if (item.source === 'local') return false
        return !replaceSources.includes(item.source)
      })
      const openListItems = replaceSources.includes('openlist') && openListConnection
        ? openListFiles.map(file => ({
          id: `openlist:${file.name}`,
          name: file.name,
          source: 'openlist' as const,
          size: file.size,
          modifiedAt: file.modifiedAt,
          location: buildOpenListLocation(openListConnection),
          remoteFile: file,
          ...normalizeBackupPackageInfo(file),
        }))
        : []
      const s3Items = replaceSources.includes('s3') && s3Connection
        ? s3Files.map(file => ({
          id: `s3:${file.name}`,
          name: file.name,
          source: 's3' as const,
          size: file.size,
          modifiedAt: file.modifiedAt,
          location: buildS3Location(s3Connection),
          remoteFile: file,
          ...normalizeBackupPackageInfo(file),
        }))
        : []
      return sortHistoryItems([...localItems, ...preservedItems, ...openListItems, ...s3Items])
    })
  }

  const loadLocalHistory = async (
    directory: string,
    showToast = false,
    manageBusy = false,
  ): Promise<boolean> => {
    const loadVersion = ++localLoadVersionRef.current
    if (manageBusy) beginBusyList()
    try {
      const entries = await listLocalBackups(directory)
      if (loadVersion !== localLoadVersionRef.current) return false
      const nextLocalItems = localItemsFromEntries(entries)
      localItemsRef.current = nextLocalItems
      setItems(previous => sortHistoryItems([
        ...nextLocalItems,
        ...previous.filter(item => item.source !== 'local'),
      ]))
      if (showToast) {
        toast.success(`已刷新本地历史，共 ${nextLocalItems.length} 个备份`)
      }
      return true
    } catch (localError) {
      if (loadVersion !== localLoadVersionRef.current) return false
      localItemsRef.current = []
      setItems(previous => previous.filter(item => item.source !== 'local'))
      const message = extractErrorMessage(localError, '本地备份目录扫描失败')
      setError(message)
      if (showToast) toast.error(message)
      return false
    } finally {
      if (manageBusy) {
        endBusyList()
      }
    }
  }

  const loadRemoteHistory = async (
    openListConnection: OpenListConnection | null,
    s3Connection: S3Connection | null,
    showToast: boolean,
    manageBusy = true,
    source: RemoteBackupSource | 'all' = 'all',
  ): Promise<boolean> => {
    const loadVersion = ++remoteLoadVersionRef.current
    if (manageBusy) beginBusyList()
    setError('')
    const openListPromise = source !== 's3' && openListConnection
      ? listOpenListBackups(openListConnection)
      : Promise.resolve<OpenListBackupFile[] | null>(null)
    const s3Promise = source !== 'openlist' && s3Connection
      ? listS3Backups(s3Connection)
      : Promise.resolve<S3BackupFile[] | null>(null)
    try {
      const [openListResult, s3Result] = await Promise.allSettled([openListPromise, s3Promise])
      if (loadVersion !== remoteLoadVersionRef.current) return false
      const errors: string[] = []
      let openListFiles: OpenListBackupFile[] = []
      let s3Files: S3BackupFile[] = []
      if (openListResult.status === 'fulfilled') {
        openListFiles = openListResult.value || []
      } else {
        errors.push(extractErrorMessage(openListResult.reason, 'OpenList 历史读取失败'))
      }
      if (s3Result.status === 'fulfilled') {
        s3Files = s3Result.value || []
      } else {
        errors.push(extractErrorMessage(s3Result.reason, 'S3 历史读取失败'))
      }
      const replaceSources: RemoteBackupSource[] = source === 'all' ? ['openlist', 's3'] : [source]
      mergeHistoryItems(
        openListFiles,
        source === 's3' ? null : openListConnection,
        s3Files,
        source === 'openlist' ? null : s3Connection,
        replaceSources,
      )
      if (errors.length > 0) {
        const message = errors.join('; ')
        setError(message)
        if (showToast) toast.error(message)
        return false
      }
      if (showToast) {
        toast.success(`已刷新${source === 'all' ? '远程' : sourceLabel(source)}历史，共 ${openListFiles.length + s3Files.length} 个备份`)
      }
      return true
    } finally {
      if (manageBusy) {
        endBusyList()
      }
    }
  }

  const recoverLegacyLocalDirectory = async () => {
    for (const directory of legacyLocalBackupDirectories()) {
      try {
        const entries = await listLocalBackups(directory)
        if (entries.length === 0) continue
        const settings = await saveLocalBackupDirectory(directory)
        if (!settings.localDirectory) continue
        clearLegacyLocalBackupHistory()
        return settings.localDirectory
      } catch {
        continue
      }
    }
    return ''
  }

  useEffect(() => {
    const normalizedConfigured = (configuredLocalDirectory || '').trim()
    if (!normalizedConfigured) return
    setLocalDirectory(previous => (previous.trim() === normalizedConfigured ? previous : normalizedConfigured))
    setLocalSettingsError(false)
    setLocalSettingsReady(true)
  }, [configuredLocalDirectory])

  const syncLocalSettingsAndHistory = async (
    showToast = false,
    manageBusy = true,
    isActive?: () => boolean,
  ): Promise<boolean> => {
    if (manageBusy) beginBusyList()
    try {
      const settings = await fetchLocalBackupSettings()
      if (isActive && !isActive()) return false
      let directory = settings.localDirectory
      if (!directory) {
        directory = await recoverLegacyLocalDirectory()
      } else {
        clearLegacyLocalBackupHistory()
      }
      if (isActive && !isActive()) return false
      setLocalDirectory(directory)
      onLocalDirectoryChange?.(directory)
      setLocalSettingsError(false)
      setLocalSettingsReady(true)
      return await loadLocalHistory(directory, showToast, false)
    } catch (localError) {
      if (isActive && !isActive()) return false
      setLocalSettingsError(true)
      setLocalSettingsReady(true)
      const message = extractErrorMessage(localError, '读取本地备份目录设置失败')
      setError(message)
      if (showToast) toast.error(message)
      return false
    } finally {
      if (manageBusy) {
        endBusyList()
      }
    }
  }

  useEffect(() => {
    let active = true
    void syncLocalSettingsAndHistory(false, true, () => active)
    return () => {
      active = false
    }
  }, [onLocalDirectoryChange, refreshToken])

  useEffect(() => {
    const nextOpenListKey = connectionKey(configuredConnection)
    const nextS3Key = connectionKey(configuredS3Connection)
    const configurationChanged = configuredOpenListKeyRef.current !== nextOpenListKey
      || configuredS3KeyRef.current !== nextS3Key
    configuredOpenListKeyRef.current = nextOpenListKey
    configuredS3KeyRef.current = nextS3Key

    const nextOpenListConnection = configurationChanged
      ? configuredConnection || null
      : activeConnection
    const nextS3Connection = configurationChanged
      ? configuredS3Connection || null
      : activeS3Connection
    if (configurationChanged) {
      setActiveConnection(nextOpenListConnection)
      setActiveS3Connection(nextS3Connection)
    }
    if (filter === 'local') {
      setItems(sortHistoryItems([
        ...localItemsRef.current,
      ]))
      return
    }
    if (filter === 'openlist') {
      if (!nextOpenListConnection) {
        setItems(previous => sortHistoryItems([
          ...localItemsRef.current,
          ...previous.filter(item => item.source !== 'openlist'),
        ]))
        return
      }
      void loadRemoteHistory(nextOpenListConnection, nextS3Connection, false, true, 'openlist')
      return
    }
    if (!nextS3Connection) {
      setItems(previous => sortHistoryItems([
        ...localItemsRef.current,
        ...previous.filter(item => item.source !== 's3'),
      ]))
      return
    }
    void loadRemoteHistory(nextOpenListConnection, nextS3Connection, false, true, 's3')
  }, [configuredConnection, configuredS3Connection, refreshToken])

  const handleFilterChange = (nextFilter: BackupHistoryFilter) => {
    if (busy !== 'none' || pendingRestoreItem !== null || restoreConfirming || profileImportPreview !== null || profileImportBusy || openingLocation) return
    setFilter(nextFilter)
    setError('')
    if (nextFilter === 'local') {
      if (!localSettingsReady || localSettingsError) {
        void syncLocalSettingsAndHistory(false, true)
        return
      }
      void loadLocalHistory(effectiveLocalDirectory, false, true)
      return
    }

    if (nextFilter === 'openlist' && !activeConnection) {
      setItems(previous => sortHistoryItems([
        ...localItemsRef.current,
        ...previous.filter(item => item.source !== nextFilter),
      ]))
      return
    }
    if (nextFilter === 's3' && !activeS3Connection) {
      setItems(previous => sortHistoryItems([
        ...localItemsRef.current,
        ...previous.filter(item => item.source !== nextFilter),
      ]))
      return
    }

    void loadRemoteHistory(
      activeConnection,
      activeS3Connection,
      false,
      true,
      nextFilter,
    )
  }

  const handleRefresh = async () => {
    setError('')
    if (filter === 'local' && (!localSettingsReady || localSettingsError)) {
      await syncLocalSettingsAndHistory(true, true)
      return
    }
    let directory = effectiveLocalDirectory
    if (!directory) {
      directory = await recoverLegacyLocalDirectory()
      if (directory) {
        setLocalDirectory(directory)
        onLocalDirectoryChange?.(directory)
      }
    }
    if (filter === 'local') {
      await loadLocalHistory(directory, true, true)
      return
    }

    if (filter === 'openlist' && !activeConnection) {
      setItems(previous => sortHistoryItems([
        ...localItemsRef.current,
        ...previous.filter(item => item.source !== filter),
      ]))
      const message = `请先配置 ${sourceLabel(filter)}`
      setError(message)
      toast.error(message)
      return
    }
    if (filter === 's3' && !activeS3Connection) {
      setItems(previous => sortHistoryItems([
        ...localItemsRef.current,
        ...previous.filter(item => item.source !== filter),
      ]))
      const message = `请先配置 ${sourceLabel(filter)}`
      setError(message)
      toast.error(message)
      return
    }
    await loadRemoteHistory(
      activeConnection,
      activeS3Connection,
      true,
      true,
      filter,
    )
  }

  const handleDownload = async (item: BackupHistoryItem) => {
    if (!item.remoteFile || item.source === 'local') return
    setBusy('download')
    setDownloadingItemId(item.id)
    setError('')
    try {
      const result = item.source === 'openlist'
        ? await downloadOpenListBackup(item.remoteFile.name, activeConnection || undefined)
        : await downloadS3Backup(item.remoteFile.name, activeS3Connection || undefined)
      if (result.cancelled) {
        toast.info('已取消下载')
        return
      }
      if (!result.zipPath) {
        throw new Error('下载完成但未返回本地文件路径')
      }
      const downloadedDirectory = result.localDirectory?.trim() || localDirectory
      if (downloadedDirectory && downloadedDirectory !== localDirectory) {
        setLocalDirectory(downloadedDirectory)
        onLocalDirectoryChange?.(downloadedDirectory)
      }
      await loadLocalHistory(downloadedDirectory)
      toast.success(`${result.message || `已从${sourceLabel(item.source)}下载备份`}：${result.zipPath}`)
    } catch (downloadError) {
      const message = extractErrorMessage(downloadError, `${sourceLabel(item.source)}备份下载失败`)
      setError(message)
      toast.error(message)
    } finally {
      setBusy('none')
      setDownloadingItemId('')
    }
  }

  const requestDownload = (item: BackupHistoryItem) => {
    if (item.source === 'local') return
    if (!item.remoteFile) {
      setError(`${sourceLabel(item.source)} 备份文件信息不可用，请先刷新历史`)
      return
    }
    if (item.source === 'openlist' && !activeConnection) {
      setError('请先扫描或配置 OpenList')
      return
    }
    if (item.source === 's3' && !activeS3Connection) {
      setError('请先扫描或配置 S3')
      return
    }
    void handleDownload(item)
  }

  const showProfileImportResult = (item: BackupHistoryItem, result: {
    imported?: number
    importedCount?: number
    profileCount?: number
    createdCount?: number
    overwrittenCount?: number
    renamedCount?: number
    warnings?: string[]
  }) => {
    const importedCount = Number(result.importedCount ?? result.profileCount ?? result.imported ?? 0)
    const overwrittenCount = Number(result.overwrittenCount ?? 0)
    const createdCount = Number(result.createdCount ?? Math.max(0, importedCount - overwrittenCount))
    const renamedCount = Number(result.renamedCount ?? 0)
    const summary = `已从${sourceLabel(item.source)}恢复：新建 ${createdCount} 个，覆盖 ${overwrittenCount} 个，重命名 ${renamedCount} 个`
    const warnings = result.warnings || []
    if (warnings.length > 0) {
      toast.warning(`${summary}；${warnings[0]}`)
    } else {
      toast.success(summary)
    }
  }

  const executeProfileImport = async (
    item: BackupHistoryItem,
    preview: BrowserProfilePackageImportPreview,
    actions: BrowserProfilePackageImportAction[],
  ) => {
    setProfileImportPreview(null)
    setProfileImportItem(null)
    setProfileImportBusy(true)
    setBusy('restore-merge')
    setRestoringItemId(item.id)
    setError('')
    try {
      const result = await importBrowserProfilePackageWithOptions(preview.zipPath, 'new', true, actions)
      if (!result.cancelled) {
        showProfileImportResult(item, result)
      }
    } catch (importError) {
      const message = extractErrorMessage(importError, `${sourceLabel(item.source)}实例恢复失败`)
      setError(message)
      toast.error(message)
    } finally {
      setProfileImportBusy(false)
      setBusy('none')
      setRestoringItemId('')
    }
  }

  const handleRestore = async (item: BackupHistoryItem) => {
    setBusy('restore-merge')
    setRestoringItemId(item.id)
    setError('')
    try {
      let result
      let restorePath = ''

      if (item.source === 'local') {
        if (item.metadataOrphan) {
          throw new Error(item.metadataError || '同名 JSON 存在，但 ZIP 文件不存在')
        }
        const localPath = item.localPath?.trim()
        if (!localPath) {
          throw new Error('本地备份路径不可用，请重新导入该 ZIP 文件')
        }
        restorePath = localPath
      } else if (item.source === 'openlist') {
        if (!item.remoteFile) {
          throw new Error('OpenList 备份文件信息不可用，请先刷新历史')
        }
        if (!activeConnection) {
          throw new Error('请先点击“配置”连接 OpenList')
        }
        const downloaded = await downloadOpenListBackup(item.remoteFile.name, activeConnection)
        if (downloaded.cancelled) return
        restorePath = downloaded.zipPath?.trim() || ''
        if (!restorePath) {
          throw new Error('下载备份完成但未返回本地文件路径')
        }
        const downloadedDirectory = downloaded.localDirectory?.trim() || localDirectory
        if (downloadedDirectory && downloadedDirectory !== localDirectory) {
          setLocalDirectory(downloadedDirectory)
          onLocalDirectoryChange?.(downloadedDirectory)
        }
        await loadLocalHistory(downloadedDirectory)
      } else if (item.source === 's3') {
        if (!item.remoteFile) {
          throw new Error('S3 备份文件信息不可用，请先刷新历史')
        }
        if (!activeS3Connection) {
          throw new Error('请先配置 S3')
        }
        const downloaded = await downloadS3Backup(item.remoteFile.name, activeS3Connection)
        if (downloaded.cancelled) return
        restorePath = downloaded.zipPath?.trim() || ''
        if (!restorePath) {
          throw new Error('下载备份完成但未返回本地文件路径')
        }
        const downloadedDirectory = downloaded.localDirectory?.trim() || localDirectory
        if (downloadedDirectory && downloadedDirectory !== localDirectory) {
          setLocalDirectory(downloadedDirectory)
          onLocalDirectoryChange?.(downloadedDirectory)
        }
        await loadLocalHistory(downloadedDirectory)
      } else {
        throw new Error('未知备份来源')
      }

      result = await restoreLocalSystemConfig(restorePath)
      if (result.requiresProfileImportConfirmation && result.profileImportPreview) {
        setProfileImportItem(item)
        setProfileImportPreview(result.profileImportPreview)
        return
      }
      if (result.rolledBack) {
        const failedModules = Array.isArray(result.failedComponents)
          ? result.failedComponents
              .map(component => (component?.componentName || component?.componentId || '').trim())
              .filter(Boolean)
          : []
        const moduleHint = failedModules.length > 0
          ? `：${failedModules.slice(0, 3).join('、')}${failedModules.length > 3 ? ` 等 ${failedModules.length} 个模块` : ''}`
          : ''
        const message = result.message?.trim() || `导入失败，已回滚到导入前状态${moduleHint}`
        setError(message)
        toast.error(message)
      } else if (result.packageType === 'profile') {
        showProfileImportResult(item, result)
      } else if (result.partial || Number(result.componentFailed || 0) > 0) {
        toast.warning(result.message?.trim() || '备份已恢复，但有部分模块失败，请查看导入结果')
      } else {
        toast.success(`已从${sourceLabel(item.source)}合并恢复`)
      }
    } catch (restoreError) {
      const message = extractErrorMessage(restoreError, `${sourceLabel(item.source)}备份恢复失败`)
      setError(message)
      toast.error(message)
    } finally {
      setBusy('none')
      setRestoringItemId('')
      setRestoreConfirming(false)
    }
  }

  const requestRestore = (item: BackupHistoryItem) => {
    if (item.source === 'local' && item.metadataOrphan) {
      setError(item.metadataError || '同名 JSON 存在，但 ZIP 文件不存在')
      return
    }
    if (item.source === 'local' && !item.localPath?.trim()) {
      setError('本地备份路径不可用，请重新导入该 ZIP 文件')
      return
    }
    if (item.source === 'openlist' && !item.remoteFile) {
      setError('OpenList 备份文件信息不可用，请先刷新历史')
      return
    }
    if (item.source === 'openlist' && !activeConnection) {
      setError('请先点击“配置”连接 OpenList')
      return
    }
    if (item.source === 's3') {
      if (!item.remoteFile) {
        setError('S3 备份文件信息不可用，请先刷新历史')
        return
      }
      if (!activeS3Connection) {
        setError('请先配置 S3')
        return
      }
    }
    setError('')
    setPendingRestoreItem(item)
  }

  const handleOpenActiveLocation = async () => {
    setOpeningLocation(true)
    setError('')
    try {
      if (filter === 'local') {
        const targetDir = effectiveLocalDirectory
        if (!targetDir) {
          throw new Error('本地备份目录未配置')
        }
        await openBackupPath(targetDir)
        return
      }
      if (filter === 'openlist') {
        if (!activeConnection) {
          throw new Error('请先配置 OpenList')
        }
        const location = buildOpenListLocation(activeConnection).trim()
        const parsed = new URL(location)
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          throw new Error('OpenList 备份地址必须使用 http 或 https')
        }
        BrowserOpenURL(location)
        return
      }
      throw new Error('S3 备份地址需要使用带凭据的客户端访问')
    } catch (openError) {
      const message = extractErrorMessage(openError, '打开备份地址失败')
      setError(message)
      toast.error(message)
    } finally {
      setOpeningLocation(false)
    }
  }

  const filteredItems = items.filter(item => item.source === filter)
  const filterItems: Array<{ key: BackupHistoryFilter; label: string }> = [
    { key: 'local', label: '本地' },
    { key: 'openlist', label: 'OpenList' },
    { key: 's3', label: 'S3' },
  ]
  const activeLocationInfo = filter === 'local'
    ? (effectiveLocalDirectory ? { label: '目录：', value: effectiveLocalDirectory, actionLabel: '打开目录', canOpen: true } : null)
    : filter === 'openlist'
      ? (activeConnection ? { label: '远端：', value: buildOpenListLocation(activeConnection), actionLabel: '打开地址', canOpen: true } : null)
      : (activeS3Connection ? { label: '存储桶：', value: buildS3Location(activeS3Connection), actionLabel: '', canOpen: false } : null)

  const tableColumns: TableColumn<BackupHistoryItem>[] = [
    {
      key: 'name',
      title: '备份文件',
      render: (value, item) => {
        const name = String(value || '').trim()
        const subline = renderBackupNameSubline(item)
        return (
          <div className="w-full min-w-0">
            {name ? (
              <Tooltip content={name} side="top" className="max-w-[420px] break-all">
                <span className="block w-full truncate text-[13px] font-medium text-[var(--color-text-primary)]">
                  {name}
                </span>
              </Tooltip>
            ) : (
              <span className="block w-full truncate text-[13px] text-[var(--color-text-primary)]">-</span>
            )}
            {subline && <div className="mt-0.5 min-w-0">{subline}</div>}
          </div>
        )
      },
    },
    {
      key: 'packageType',
      title: '类型',
      width: '104px',
      render: (_value, item) => renderBackupPackageType(item),
    },
    {
      key: 'modifiedAt',
      title: '备份时间',
      width: '134px',
      render: value => {
        const raw = String(value || '')
        const fullTime = formatLocalDateTime(raw, { fallback: '—', hour12: false, preserveInvalid: true })
        return (
          <Tooltip content={fullTime !== '—' ? fullTime : undefined} side="top">
            <span className="block truncate font-mono-data text-[12px] text-[#475467] whitespace-nowrap">
              {formatCompactBackupDateTime(raw)}
            </span>
          </Tooltip>
        )
      },
    },
    {
      key: 'size',
      title: '大小',
      width: '84px',
      align: 'right',
      render: value => <span className="font-mono-data text-[12px] text-[#475467] whitespace-nowrap">{formatFileSize(Number(value) || 0, { zeroLabel: '—' })}</span>,
    },
    {
      key: 'actions',
      title: '操作',
      width: '152px',
      align: 'right',
      render: (_value, item) => (
        <div className="inline-flex items-center justify-end gap-1">
          {item.source !== 'local' && (
            <Button
              size="sm"
              variant="secondary"
              className="h-7 px-1.5 text-[12px] gap-1"
              icon={<Download className="h-3.5 w-3.5" />}
              onClick={() => requestDownload(item)}
              loading={downloadingItemId === item.id}
              disabled={busy !== 'none' || pendingRestoreItem !== null || restoreConfirming || profileImportPreview !== null || profileImportBusy}
              title="下载到本地"
            >
              下载
            </Button>
          )}
          <Button
            size="sm"
            variant="secondary"
            className="h-7 px-1.5 text-[12px]"
            onClick={() => requestRestore(item)}
            loading={restoringItemId === item.id}
            disabled={busy !== 'none' || pendingRestoreItem !== null || restoreConfirming || profileImportPreview !== null || profileImportBusy || downloadingItemId !== '' || item.metadataOrphan === true}
          >
            合并恢复
          </Button>
        </div>
      ),
    },
  ]

  const tableContent = (
    <div>
      {activeLocationInfo && (
        <div className="flex items-center gap-2 border-b border-[var(--color-border-muted)] bg-[var(--color-bg-elevated)] px-5 py-2 text-[12px] text-[var(--color-text-secondary)]">
          {filter === 'local' && <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[var(--color-text-muted)]" />}
          <span className="shrink-0 text-[var(--color-text-muted)]">{activeLocationInfo.label}</span>
          <Tooltip content={activeLocationInfo.value} side="top" className="max-w-[440px] break-all">
            <span className="min-w-0 flex-1 truncate font-mono-data text-[12px] text-[var(--color-text-secondary)]">
              {activeLocationInfo.value}
            </span>
          </Tooltip>
          {activeLocationInfo.canOpen && (
            <Button
              size="sm"
              variant="ghost"
              className="h-6 shrink-0 px-2 text-[12px] text-[var(--color-accent)]"
              icon={filter === 'openlist' ? <ExternalLink className="h-3 w-3" /> : undefined}
              loading={openingLocation}
              disabled={busy !== 'none' || pendingRestoreItem !== null || restoreConfirming || profileImportPreview !== null || profileImportBusy}
              onClick={() => { void handleOpenActiveLocation() }}
            >
              {activeLocationInfo.actionLabel}
            </Button>
          )}
        </div>
      )}
      {error && <p role="alert" className="border-b border-[var(--color-border-muted)] px-5 py-3 text-sm text-[var(--color-error)] break-words">{error}</p>}
      <Table
        columns={tableColumns}
        data={filteredItems}
        rowKey="id"
        loading={isBackupTableLoading({
          filter,
          busy,
          filteredCount: filteredItems.length,
          isLocalSettingsPending,
        })}
        emptyText={resolveBackupTableEmptyText({
          filter,
          isLocalSettingsPending,
          localSettingsError,
          error,
          effectiveLocalDirectory,
          hasOpenListConnection: Boolean(activeConnection),
          hasS3Connection: Boolean(activeS3Connection),
        })}
        className="w-full"
        tableLayout="fixed"
        tableMinWidth={760}
        compact
        maxHeight="none"
      />
    </div>
  )

  return (
    <Card padding="none">
      <Tabs value={filter} onValueChange={(value) => handleFilterChange(value as BackupHistoryFilter)}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--color-border-muted)] px-5 py-3">
          <TabsList size="sm" aria-label="备份来源">
            {filterItems.map(filterItem => (
              <TabsTrigger
                key={filterItem.key}
                value={filterItem.key}
                disabled={busy !== 'none' || pendingRestoreItem !== null || restoreConfirming || profileImportPreview !== null || profileImportBusy || openingLocation}
              >
                {filterItem.label}
              </TabsTrigger>
            ))}
          </TabsList>
          <div className="flex max-w-full flex-wrap items-center justify-end gap-2">
            {actions}
            <Button size="sm" variant="secondary" icon={<RefreshCw className="h-3.5 w-3.5" />} onClick={handleRefresh} loading={busy === 'list'} disabled={busy !== 'none' || pendingRestoreItem !== null || restoreConfirming || profileImportPreview !== null || profileImportBusy || openingLocation}>
              刷新
            </Button>
          </div>
        </div>
        {filterItems.map(filterItem => (
          <TabsContent key={filterItem.key} value={filterItem.key}>
            {filterItem.key === filter ? tableContent : null}
          </TabsContent>
        ))}
      </Tabs>
      <ConfirmModal
        open={pendingRestoreItem !== null}
        onClose={() => setPendingRestoreItem(null)}
        onConfirmStart={() => setRestoreConfirming(true)}
        onConfirm={() => {
          if (pendingRestoreItem) {
            void handleRestore(pendingRestoreItem)
          }
        }}
        title="确认合并恢复"
        content={(
          <div className="space-y-2 text-sm leading-5">
            <p>
              将恢复「{pendingRestoreItem?.name || '备份文件'}」。
            </p>
            <p>
              恢复前会停止运行中的浏览器和代理；当前数据不会清空，只合并新增数据，已存在冲突不覆盖。
            </p>
          </div>
        )}
        confirmText="开始恢复"
      />
      <ProfilePackageConflictModal
        preview={profileImportPreview}
        busy={profileImportBusy}
        onClose={() => {
          setProfileImportPreview(null)
          setProfileImportItem(null)
        }}
        onConfirm={(actions) => {
          if (profileImportItem && profileImportPreview) {
            void executeProfileImport(profileImportItem, profileImportPreview, actions)
          }
        }}
      />
    </Card>
  )
}
