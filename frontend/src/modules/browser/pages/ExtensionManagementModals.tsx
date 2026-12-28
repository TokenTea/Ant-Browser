import { useEffect, useMemo, useState } from 'react'
import { ExternalLink, Search } from 'lucide-react'
import { Badge, Button, Checkbox, Input, LoadingState, Modal, Select, toast } from '../../../shared/components'
import { extractErrorMessage } from '../../../shared/utils/errors'
import { openExternalURL } from '../../../shared/utils/externalUrl'
import { formatFileSize } from '../../../shared/utils/format'
import type { BrowserExtension, BrowserGroupWithCount, BrowserProfile, BrowserProfileExtensionSettings } from '../types'
import { fetchBrowserProfileExtensionSettings, saveBrowserProfileExtensionSettings, type BrowserExtensionManualDownloadFile, type BrowserExtensionManualInstallGuide } from '../api/extensions'
import { fetchGroups } from '../api/groups'
import { fetchBrowserProfiles } from '../api/profiles'
import { extensionHistoryActionLabel, formatExtensionTime, sameStringSet, type ExtensionHistoryRecord } from './extensionManagementUtils'

const UNGROUPED_PROFILE_GROUP_ID = '__ungrouped__'

type ProfileSort = 'createdAtDesc' | 'createdAtAsc' | 'profileNameAsc' | 'profileNameDesc'

const PROFILE_SORT_OPTIONS = [
  { value: 'createdAtDesc', label: '创建时间 从晚到早' },
  { value: 'createdAtAsc', label: '创建时间 从早到晚' },
  { value: 'profileNameAsc', label: '名称 A 到 Z' },
  { value: 'profileNameDesc', label: '名称 Z 到 A' },
]

export interface ExtensionProfileLimitModalProps {
  open: boolean
  extension: BrowserExtension | null
  allExtensions: BrowserExtension[]
  onClose: () => void
}

export function ExtensionProfileLimitModal({ open, extension, allExtensions, onClose }: ExtensionProfileLimitModalProps) {
  const [profiles, setProfiles] = useState<BrowserProfile[]>([])
  const [groups, setGroups] = useState<BrowserGroupWithCount[]>([])
  const [settingsByProfile, setSettingsByProfile] = useState<Record<string, BrowserProfileExtensionSettings>>({})
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [profileQuery, setProfileQuery] = useState('')
  const [profileSort, setProfileSort] = useState<ProfileSort>('createdAtDesc')
  const [onlyInstalled, setOnlyInstalled] = useState(false)

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds])
  const defaultExtensionIds = useMemo(
    () => allExtensions.filter((item) => item.enabled && item.defaultInstall).map((item) => item.extensionId),
    [allExtensions],
  )
  const groupNameMap = useMemo(() => {
    const map = new Map<string, string>()
    groups.forEach((group) => map.set(group.groupId, group.groupName))
    return map
  }, [groups])

  const profileGroups = useMemo(() => {
    const buckets = new Map<string, BrowserProfile[]>()
    profiles.forEach((profile) => {
      const groupId = (profile.groupId || '').trim() || UNGROUPED_PROFILE_GROUP_ID
      if (!buckets.has(groupId)) buckets.set(groupId, [])
      buckets.get(groupId)!.push(profile)
    })

    const sections = groups
      .filter((group) => buckets.has(group.groupId))
      .sort((a, b) => a.sortOrder - b.sortOrder || a.groupName.localeCompare(b.groupName))
      .map((group) => ({
        groupId: group.groupId,
        groupName: group.groupName,
        profiles: buckets.get(group.groupId) || [],
      }))

    for (const [groupId, items] of buckets.entries()) {
      if (groupId === UNGROUPED_PROFILE_GROUP_ID) continue
      if (!sections.some((section) => section.groupId === groupId)) {
        sections.push({
          groupId,
          groupName: groupNameMap.get(groupId) || `分组 ${groupId}`,
          profiles: items,
        })
      }
    }

    if (buckets.has(UNGROUPED_PROFILE_GROUP_ID)) {
      sections.push({
        groupId: UNGROUPED_PROFILE_GROUP_ID,
        groupName: '未分组',
        profiles: buckets.get(UNGROUPED_PROFILE_GROUP_ID) || [],
      })
    }

    return sections
  }, [profiles, groups, groupNameMap])

  const searchQuery = profileQuery.trim().toLocaleLowerCase()
  const matchesProfile = (profile: BrowserProfile) => (
    !searchQuery
    || profile.profileName.toLocaleLowerCase().includes(searchQuery)
    || profile.profileId.toLocaleLowerCase().includes(searchQuery)
  )
  const sortProfiles = (items: BrowserProfile[]) => {
    const sorted = [...items]
    sorted.sort((left, right) => {
      if (profileSort === 'createdAtDesc' || profileSort === 'createdAtAsc') {
        const leftTime = Date.parse(left.createdAt)
        const rightTime = Date.parse(right.createdAt)
        if (Number.isFinite(leftTime) && Number.isFinite(rightTime) && leftTime !== rightTime) {
          return profileSort === 'createdAtDesc' ? rightTime - leftTime : leftTime - rightTime
        }
      }
      const nameComparison = (left.profileName || left.profileId).localeCompare(
        right.profileName || right.profileId, 'zh-CN', { numeric: true, sensitivity: 'base' },
      )
      if (nameComparison !== 0) {
        return profileSort === 'profileNameDesc' ? -nameComparison : nameComparison
      }
      return left.profileId.localeCompare(right.profileId)
    })
    return sorted
  }
  const visibleProfileGroups = useMemo(() => {
    return profileGroups
      .map((group) => ({
        ...group,
        profiles: sortProfiles(group.profiles.filter(
          (profile) => matchesProfile(profile) && (!onlyInstalled || selectedSet.has(profile.profileId)),
        )),
      }))
      .filter((group) => group.profiles.length > 0)
  }, [profileGroups, searchQuery, profileSort, onlyInstalled, selectedSet])

  useEffect(() => {
    if (!open || !extension) return
    setLoading(true)
    setProfileQuery('')
    setOnlyInstalled(false)
    Promise.all([fetchBrowserProfiles(), fetchGroups()]).then(async ([profileItems, groupItems]) => {
      const profileSettings = await Promise.all(profileItems.map(async (profile) => ({
        profile,
        settings: await fetchBrowserProfileExtensionSettings(profile.profileId),
      })))
      const settingsMap: Record<string, BrowserProfileExtensionSettings> = {}
      profileSettings.forEach(({ profile, settings }) => {
        settingsMap[profile.profileId] = settings
      })
      setProfiles(profileItems)
      setGroups(groupItems)
      setSettingsByProfile(settingsMap)
      setSelectedIds(profileItems
        .filter((profile) => {
          const settings = settingsMap[profile.profileId]
          return settings?.configured
            ? settings.extensionIds.includes(extension.extensionId)
            : Boolean(extension.enabled && extension.defaultInstall)
        })
        .map((profile) => profile.profileId))
    }).catch((error: unknown) => {
      toast.error(extractErrorMessage(error, '加载实例限制失败'))
    }).finally(() => setLoading(false))
  }, [open, extension])

  const toggleProfile = (profileId: string, checked: boolean) => {
    setSelectedIds((current) => {
      if (checked) return current.includes(profileId) ? current : [...current, profileId]
      return current.filter((item) => item !== profileId)
    })
  }

  const toggleGroup = (profileIds: string[], checked: boolean) => {
    setSelectedIds((current) => {
      const next = new Set(current)
      profileIds.forEach((profileId) => {
        if (checked) next.add(profileId)
        else next.delete(profileId)
      })
      return Array.from(next)
    })
  }

  const handleSave = async () => {
    if (!extension) return
    setSaving(true)
    try {
      const selected = new Set(selectedIds)
      let manualFlipCount = 0
      const saveTasks = profiles.map((profile) => {
        const current = settingsByProfile[profile.profileId]
        const baseIds = current?.configured ? current.extensionIds : defaultExtensionIds
        const nextIds = selected.has(profile.profileId)
          ? Array.from(new Set([...baseIds, extension.extensionId]))
          : baseIds.filter((extensionId) => extensionId !== extension.extensionId)

        if (!current?.configured && sameStringSet(baseIds, nextIds)) return null
        if (current?.configured && sameStringSet(current.extensionIds, nextIds)) return null
        if (!current?.configured) manualFlipCount++
        return saveBrowserProfileExtensionSettings(profile.profileId, nextIds, true)
      }).filter((task): task is Promise<BrowserProfileExtensionSettings> => task !== null)

      if (saveTasks.length > 0) await Promise.all(saveTasks)
      const flipHint = manualFlipCount > 0 ? `；其中 ${manualFlipCount} 个实例改为手动设置，不再继承默认安装` : ''
      toast.success(`实例插件设置已保存${flipHint}；运行中的实例下次启动生效`)
      onClose()
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '保存实例限制失败'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!saving) onClose()
      }}
      title={extension ? `设置实例：${extension.name || extension.extensionId}` : '设置实例'}
      size="lg"
      height="min(580px, 84vh)"
      closable={!saving}
      subheader={(
        <div className="space-y-2.5">
          {extension && !extension.enabled && (
            <div className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs text-[#92400E]">
              该插件当前处于全局停用状态，单独绑定后仅作记录，启用后才会随实例加载。
            </div>
          )}
          <div className="rounded-lg border border-[var(--color-border-muted)] bg-[var(--color-bg-primary)] px-3 py-2 text-xs text-[var(--color-text-secondary)]">
            勾选的实例会写入此插件并改为手动设置；未勾选的实例如果当前靠「默认安装」继承该插件，保存后同样改为手动设置并排除。
          </div>
          <div className="flex items-center gap-2.5">
            <Input
              leftIcon={<Search className="w-4 h-4" />}
              aria-label="搜索实例"
              value={profileQuery}
              onChange={event => setProfileQuery(event.target.value)}
              onClear={() => setProfileQuery('')}
              placeholder="搜索实例名称或 ID"
              disabled={loading || profiles.length === 0}
              className="min-w-0 flex-1"
            />
            <Checkbox
              checked={onlyInstalled}
              onChange={setOnlyInstalled}
              disabled={loading || profiles.length === 0}
              label="只看已安装"
              className="shrink-0 text-[12px]"
            />
            <div className="flex shrink-0 items-center gap-1.5">
              <span className="text-xs text-[var(--color-text-muted)]">排序</span>
              <Select
                aria-label="实例排序"
                value={profileSort}
                onChange={event => setProfileSort(event.target.value as ProfileSort)}
                options={PROFILE_SORT_OPTIONS}
                disabled={loading || profiles.length === 0}
                className="w-[176px]"
              />
            </div>
          </div>
        </div>
      )}
      footer={(
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>取消</Button>
          <Button onClick={handleSave} loading={saving} disabled={loading || !extension}>保存</Button>
        </>
      )}
    >
      {loading ? (
        <LoadingState text="正在加载实例..." minHeight="220px" />
      ) : (
        <div className="space-y-3">
          {visibleProfileGroups.map((group) => {
            const groupProfileIds = group.profiles.map((profile) => profile.profileId)
            const selectedCount = groupProfileIds.filter((profileId) => selectedSet.has(profileId)).length
            const allSelected = groupProfileIds.length > 0 && selectedCount === groupProfileIds.length

            return (
              <section key={group.groupId} className="rounded-lg border border-[var(--color-border-default)] bg-[var(--color-bg-surface)]">
                <div className="flex items-center justify-between gap-3 border-b border-[var(--color-border-muted)] px-3 py-2">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-[var(--color-text-primary)]">{group.groupName}</div>
                    <div className="text-xs text-[var(--color-text-muted)]">已选 {selectedCount} / {groupProfileIds.length}</div>
                  </div>
                  <Button size="sm" variant="ghost" onClick={() => toggleGroup(groupProfileIds, !allSelected)}>
                    {allSelected ? '取消本组' : '选择本组'}
                  </Button>
                </div>
                <div className="divide-y divide-[var(--color-border-muted)]">
                  {group.profiles.map((profile) => (
                    <label key={profile.profileId} className="flex items-start gap-3 px-3 py-2 cursor-pointer transition-colors hover:bg-[var(--color-bg-row-hover)]">
                      <Checkbox
                        checked={selectedSet.has(profile.profileId)}
                        onChange={(checked) => toggleProfile(profile.profileId, checked)}
                        className="mt-0.5 shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 text-sm font-medium text-[var(--color-text-primary)]">
                          <span>{profile.profileName || profile.profileId}</span>
                          {profile.running ? <Badge variant="success" size="sm">运行中</Badge> : null}
                          {settingsByProfile[profile.profileId]?.configured ? <Badge variant="default" size="sm">手动设置</Badge> : null}
                        </div>
                        <div className="mt-1 break-all font-mono text-xs text-[var(--color-text-muted)]">{profile.profileId}</div>
                      </div>
                    </label>
                  ))}
                </div>
              </section>
            )
          })}

          {profiles.length === 0 || visibleProfileGroups.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[var(--color-border-default)] bg-[var(--color-bg-primary)] px-4 py-8 text-center text-sm text-[var(--color-text-muted)]">
              {profiles.length === 0
                ? '暂无实例'
                : searchQuery
                  ? '没有匹配的实例'
                  : onlyInstalled
                    ? '没有已安装此插件的实例'
                    : '没有匹配的实例'}
            </div>
          ) : null}
        </div>
      )}
    </Modal>
  )
}

export interface ExtensionHistoryModalProps {
  open: boolean
  records: ExtensionHistoryRecord[]
  onClose: () => void
  onPick: (record: ExtensionHistoryRecord) => void
  onClear: () => void
}

export function ExtensionHistoryModal({ open, records, onClose, onPick, onClear }: ExtensionHistoryModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="插件历史"
      size="lg"
      height="min(560px, 84vh)"
      footer={(
        <>
          <Button
            variant="ghost"
            onClick={onClear}
            disabled={records.length === 0}
            className="mr-auto text-[#DC2626] hover:bg-[#FEF2F2] hover:text-[#B91C1C]"
          >
            清空历史
          </Button>
          <Button variant="secondary" onClick={onClose}>关闭</Button>
        </>
      )}
    >
      <div>
        {records.length === 0 ? (
          <div className="rounded-lg border border-dashed border-[var(--color-border-default)] bg-[var(--color-bg-primary)] px-4 py-8 text-center text-sm text-[var(--color-text-muted)]">
            暂无历史记录
          </div>
        ) : (
          <div className="space-y-2">
            {records.map((record) => (
              <div key={record.id} className="rounded-lg border border-[var(--color-border-default)] bg-[var(--color-bg-surface)] p-3">
                <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-[4px] border border-[#E4E7EC] bg-[#F5F6F8] px-2 py-0.5 text-xs text-[#475467]">{extensionHistoryActionLabel(record.action)}</span>
                      <span className={record.ok ? 'text-xs text-[#059669]' : 'text-xs text-[#DC2626]'}>{record.ok ? '成功' : '失败'}</span>
                      <span className="text-xs text-[var(--color-text-muted)]">{formatExtensionTime(record.createdAt)}</span>
                    </div>
                    <div className="mt-1 truncate text-sm font-medium text-[var(--color-text-primary)]">{record.name || record.extensionId || record.query}</div>
                    {record.extensionId ? <div className="mt-1 break-all font-mono text-xs text-[var(--color-text-muted)]">{record.extensionId}</div> : null}
                    {record.proxyLabel ? <div className="mt-1 text-xs text-[var(--color-text-muted)]">{record.proxyLabel}</div> : null}
                    {record.message ? <div className="mt-1 line-clamp-2 text-xs text-[var(--color-text-muted)]">{record.message}</div> : null}
                  </div>
                  <div className="flex shrink-0 gap-2">
                    <Button type="button" size="sm" variant="secondary" onClick={() => onPick(record)}>
                      <Search className="h-4 w-4" />
                      填入查询
                    </Button>
                    {record.storeUrl ? (
                      <Button type="button" size="sm" variant="secondary" onClick={() => openExternalURL(record.storeUrl)}>
                        <ExternalLink className="h-4 w-4" />
                        商店页
                      </Button>
                    ) : null}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  )
}

export interface ManualInstallModalProps {
  open: boolean
  guide: BrowserExtensionManualInstallGuide | null
  files: BrowserExtensionManualDownloadFile[]
  loading: boolean
  fileLoading: boolean
  importingFileName: string
  onClose: () => void
  onOpenDownloadDir: () => void
  onRefreshFiles: () => void
  onImportFile: (fileName: string) => void
  onImportDirectory: () => void
}

interface ManualDownloadFileListProps {
  files: BrowserExtensionManualDownloadFile[]
  loading?: boolean
  loadingText?: string
  emptyText: string
  emptyClassName?: string
  importingFileName: string
  onImportFile: (fileName: string) => void
}

function ManualDownloadFileList({
  files,
  loading = false,
  loadingText = '正在扫描下载目录...',
  emptyText,
  emptyClassName = 'px-3 py-8 text-center text-sm text-[var(--color-text-muted)]',
  importingFileName,
  onImportFile,
}: ManualDownloadFileListProps) {
  return (
    <div className="rounded-lg border border-[var(--color-border-default)] bg-[var(--color-bg-primary)]">
      {loading ? (
        <div className="px-3 py-8 text-center text-sm text-[var(--color-text-muted)]">{loadingText}</div>
      ) : files.length === 0 ? (
        <div className={emptyClassName}>{emptyText}</div>
      ) : files.map((file) => (
        <div key={file.fileName} className="flex items-center justify-between gap-3 border-b border-[var(--color-border-default)] px-3 py-2 last:border-b-0">
          <div className="min-w-0">
            <div className="truncate text-sm font-medium text-[var(--color-text-primary)]">{file.fileName}</div>
            <div className="mt-0.5 text-xs text-[var(--color-text-muted)]">{formatFileSize(file.sizeBytes)} · {file.updatedAt}</div>
          </div>
          <Button type="button" size="sm" variant="secondary" onClick={() => onImportFile(file.fileName)} loading={importingFileName === file.fileName}>导入</Button>
        </div>
      ))}
    </div>
  )
}

export function ManualInstallModal({ open, guide, files, loading, fileLoading, importingFileName, onClose, onOpenDownloadDir, onRefreshFiles, onImportFile, onImportDirectory }: ManualInstallModalProps) {
  const copyText = async (value: string, label: string) => {
    if (!value) return
    try {
      await navigator.clipboard?.writeText(value)
      toast.success(`${label}已复制`)
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, `复制${label}失败`))
    }
  }

  const fullDownloadPath = guide
    ? `${guide.downloadDir.replace(/[\\/]+$/, '')}\\${guide.fileName}`
    : ''

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="手动安装插件"
      size="lg"
      height="min(620px, 84vh)"
      footer={<Button variant="secondary" onClick={onClose}>关闭</Button>}
    >
      {loading ? (
        <div className="py-24 text-center text-sm text-[var(--color-text-muted)]">正在生成安装信息...</div>
      ) : guide ? (
        <div className="space-y-4">
          <div className="rounded-lg border border-[var(--color-border-default)] bg-[var(--color-bg-primary)] p-3">
            <div className="text-xs text-[var(--color-text-muted)]">插件 ID</div>
            <div className="mt-1 break-all font-mono text-sm text-[var(--color-text-primary)]">{guide.extensionId}</div>
          </div>

          <div className="space-y-2">
            <div className="text-sm font-medium text-[var(--color-text-primary)]">1. 复制下载地址，用浏览器或下载器下载 CRX</div>
            <div className="flex items-center gap-2">
              <Input value={guide.downloadUrl} readOnly className="min-w-0 flex-1 font-mono text-xs" />
              <Button type="button" variant="secondary" className="shrink-0 whitespace-nowrap px-3" onClick={() => copyText(guide.downloadUrl, '下载地址')}>复制</Button>
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-sm font-medium text-[var(--color-text-primary)]">2. 推荐保存到这个路径</div>
            <div className="flex items-center gap-2">
              <Input value={fullDownloadPath} readOnly className="min-w-0 flex-1 font-mono text-xs" />
              <Button type="button" variant="secondary" className="shrink-0 whitespace-nowrap px-3" onClick={() => void copyText(fullDownloadPath, '完整文件路径')}>复制</Button>
              <Button type="button" variant="secondary" className="shrink-0 whitespace-nowrap px-3" onClick={onOpenDownloadDir}>打开</Button>
            </div>
          </div>

          <div className="space-y-2 border-t border-[var(--color-border-muted)] pt-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-sm font-medium text-[var(--color-text-primary)]">3. 选择下载目录里的插件包导入</div>
              <div className="flex items-center gap-2">
                <Button type="button" size="sm" variant="secondary" onClick={onRefreshFiles} loading={fileLoading}>扫描目录</Button>
                <Button type="button" size="sm" variant="secondary" onClick={onImportDirectory}>导入目录</Button>
                {guide.storeUrl ? (
                  <Button type="button" size="sm" variant="secondary" onClick={() => openExternalURL(guide.storeUrl)}>商店页</Button>
                ) : null}
              </div>
            </div>
            <div className="text-xs text-[var(--color-text-muted)]">只扫描上面文件夹里的 CRX / ZIP 文件；如果已解压成插件目录，点击「导入目录」。</div>
            <ManualDownloadFileList
              files={files}
              emptyText="目录里还没有可导入的 CRX / ZIP 文件"
              emptyClassName="px-3 py-5 text-center text-xs text-[var(--color-text-muted)]"
              importingFileName={importingFileName}
              onImportFile={onImportFile}
            />
          </div>
        </div>
      ) : (
        <div className="py-8 text-center text-sm text-[var(--color-text-muted)]">请输入插件 ID 或 Chrome Web Store 链接</div>
      )}
    </Modal>
  )
}

export interface DownloadDirectoryInstallModalProps {
  open: boolean
  files: BrowserExtensionManualDownloadFile[]
  fileLoading: boolean
  importingFileName: string
  onClose: () => void
  onOpenDownloadDir: () => void
  onRefreshFiles: () => void
  onImportFile: (fileName: string) => void
}

export function DownloadDirectoryInstallModal({ open, files, fileLoading, importingFileName, onClose, onOpenDownloadDir, onRefreshFiles, onImportFile }: DownloadDirectoryInstallModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="从下载目录安装"
      size="lg"
      height="min(520px, 84vh)"
      footer={(
        <div className="flex w-full items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={onOpenDownloadDir}>打开目录</Button>
            <Button variant="secondary" onClick={onRefreshFiles} loading={fileLoading}>重新扫描</Button>
          </div>
          <Button variant="secondary" onClick={onClose}>关闭</Button>
        </div>
      )}
    >
      <ManualDownloadFileList
        files={files}
        loading={fileLoading}
        emptyText="没有找到可导入的 CRX / ZIP 文件"
        importingFileName={importingFileName}
        onImportFile={onImportFile}
      />
    </Modal>
  )
}
