import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Search, Square } from 'lucide-react'

import { Button, Checkbox, Input, Modal, Select, toast } from '../../../shared/components'
import { extractErrorMessage } from '../../../shared/utils/errors'
import { stopBrowserInstance } from '../../browser/api/instances'
import { fetchBrowserProfiles } from '../../browser/api/profiles'
import type { BrowserProfile } from '../../browser/types'

export interface BackupScopeConfirmOptions {
  allowSkipRunning?: boolean
}

interface BackupScopeModalProps {
  open: boolean
  onClose: () => void
  onConfirm: (profileIds: string[], options?: BackupScopeConfirmOptions) => void
  initialProfileIds?: string[]
}

type BackupScope = 'full' | 'profiles'
type ProfileSort = 'createdAtAsc' | 'createdAtDesc' | 'profileNameAsc' | 'profileNameDesc'

const PROFILE_SORT_OPTIONS = [
  { value: 'createdAtDesc', label: '创建时间 从晚到早' },
  { value: 'createdAtAsc', label: '创建时间 从早到晚' },
  { value: 'profileNameAsc', label: '名称 A 到 Z' },
  { value: 'profileNameDesc', label: '名称 Z 到 A' },
]

function getProfileDisplayName(profile: BrowserProfile) {
  return profile.profileName.trim() || profile.profileId
}

function compareProfileName(left: BrowserProfile, right: BrowserProfile) {
  return getProfileDisplayName(left).localeCompare(getProfileDisplayName(right), 'zh-CN', {
    numeric: true,
    sensitivity: 'base',
  }) || left.profileId.localeCompare(right.profileId)
}

function compareProfileCreatedAt(left: BrowserProfile, right: BrowserProfile, descending: boolean) {
  const leftTime = Date.parse(left.createdAt)
  const rightTime = Date.parse(right.createdAt)
  const leftValid = Number.isFinite(leftTime)
  const rightValid = Number.isFinite(rightTime)

  if (leftValid !== rightValid) return leftValid ? -1 : 1
  if (leftValid && rightValid && leftTime !== rightTime) {
    return descending ? rightTime - leftTime : leftTime - rightTime
  }
  return compareProfileName(left, right)
}

export function BackupScopeModal({
  open,
  onClose,
  onConfirm,
  initialProfileIds = [],
}: BackupScopeModalProps) {
  const [scope, setScope] = useState<BackupScope>('full')
  const [profiles, setProfiles] = useState<BrowserProfile[]>([])
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [profileQuery, setProfileQuery] = useState('')
  const [profileSort, setProfileSort] = useState<ProfileSort>('createdAtDesc')
  const [allowSkipRunning, setAllowSkipRunning] = useState(false)
  const [stoppingAll, setStoppingAll] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) return
    const selected = new Set(initialProfileIds.filter(Boolean))
    setScope(selected.size > 0 ? 'profiles' : 'full')
    setSelectedIds(selected)
    setProfileQuery('')
    setProfileSort('createdAtDesc')
    setAllowSkipRunning(false)
    setStoppingAll(false)
    setError('')
    setLoading(true)

    let active = true
    void fetchBrowserProfiles()
      .then(items => {
        if (!active) return
        const available = items.filter(profile => !profile.deletedAt)
        setProfiles(available)
        setSelectedIds(current => new Set(
          Array.from(current).filter(id => available.some(profile => profile.profileId === id && !profile.running)),
        ))
      })
      .catch((fetchError: unknown) => {
        if (active) {
          setProfiles([])
          setError(extractErrorMessage(fetchError, '读取实例列表失败'))
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => {
      active = false
    }
  }, [initialProfileIds, open])

  const runningProfiles = useMemo(
    () => profiles.filter(profile => profile.running),
    [profiles],
  )
  const selectableProfiles = useMemo(
    () => profiles.filter(profile => !profile.running),
    [profiles],
  )
  const filteredProfiles = useMemo(() => {
    const query = profileQuery.trim().toLocaleLowerCase()
    if (!query) return profiles

    return profiles.filter(profile => (
      profile.profileName.toLocaleLowerCase().includes(query)
      || profile.profileId.toLocaleLowerCase().includes(query)
    ))
  }, [profileQuery, profiles])
  const sortedProfiles = useMemo(() => {
    const sorted = [...filteredProfiles]
    sorted.sort((left, right) => {
      if (profileSort === 'createdAtAsc') return compareProfileCreatedAt(left, right, false)
      if (profileSort === 'createdAtDesc') return compareProfileCreatedAt(left, right, true)
      const nameComparison = compareProfileName(left, right)
      return profileSort === 'profileNameAsc' ? nameComparison : -nameComparison
    })
    return sorted
  }, [filteredProfiles, profileSort])
  const allSelected = selectableProfiles.length > 0 && selectableProfiles.every(profile => selectedIds.has(profile.profileId))

  const toggleProfile = (profileId: string) => {
    setError('')
    setSelectedIds(current => {
      const next = new Set(current)
      if (next.has(profileId)) next.delete(profileId)
      else next.add(profileId)
      return next
    })
  }

  const toggleAll = () => {
    setError('')
    if (allSelected) {
      setSelectedIds(new Set())
      return
    }
    setSelectedIds(new Set(selectableProfiles.map(profile => profile.profileId)))
  }

  const handleStopAllRunning = async () => {
    if (stoppingAll || runningProfiles.length === 0) return
    setStoppingAll(true)
    setError('')
    try {
      const results = await Promise.allSettled(
        runningProfiles.map(profile => stopBrowserInstance(profile.profileId)),
      )
      const failedErrors: string[] = []
      results.forEach((result) => {
        if (result.status === 'rejected') {
          failedErrors.push(extractErrorMessage(result.reason, '停止实例失败'))
        }
      })

      const refreshed = await fetchBrowserProfiles()
      const available = refreshed.filter(profile => !profile.deletedAt)
      setProfiles(available)

      if (failedErrors.length > 0) {
        const message = failedErrors[0]
        setError(message)
        toast.error(message)
      } else {
        const remainingRunning = available.filter(profile => profile.running).length
        if (remainingRunning === 0) {
          toast.success('已停止全部运行中实例')
        } else {
          toast.warning(`仍有 ${remainingRunning} 个实例处于运行状态`)
        }
      }
    } catch (stopError: unknown) {
      const message = extractErrorMessage(stopError, '停止运行中实例失败')
      setError(message)
      toast.error(message)
    } finally {
      setStoppingAll(false)
    }
  }

  const fullBlockedByRunning = scope === 'full' && runningProfiles.length > 0 && !allowSkipRunning

  const handleConfirm = () => {
    if (scope === 'full') {
      if (runningProfiles.length > 0 && !allowSkipRunning) {
        setError('存在运行中实例，请先停止全部运行中实例或勾选「跳过运行中实例继续备份」')
        return
      }
      onConfirm([], { allowSkipRunning: runningProfiles.length > 0 ? allowSkipRunning : false })
      return
    }
    if (selectedIds.size === 0) {
      setError('请选择至少一个实例')
      return
    }
    onConfirm(Array.from(selectedIds))
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="选择备份范围"
      size="lg"
      height="min(560px, 82vh)"
      subheader={(
        <div className="space-y-3">
          <div className="grid gap-2.5 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => {
                setScope('full')
                setError('')
              }}
              className={`flex items-center gap-2.5 rounded-[8px] border px-3.5 py-2.5 text-left transition-colors ${scope === 'full' ? 'border-[#2563EB] bg-[#EFF6FF] text-[#101828]' : 'border-[#D0D5DD] bg-[#FFFFFF] text-[#475467] hover:border-[#98A2B3]'}`}
            >
              <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${scope === 'full' ? 'border-[#2563EB]' : 'border-[#D0D5DD]'}`}>
                {scope === 'full' && <span className="h-2 w-2 rounded-full bg-[#2563EB]" />}
              </span>
              <span className="text-[14px] font-medium">全量备份</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setScope('profiles')
                setError('')
              }}
              className={`flex items-center gap-2.5 rounded-[8px] border px-3.5 py-2.5 text-left transition-colors ${scope === 'profiles' ? 'border-[#2563EB] bg-[#EFF6FF] text-[#101828]' : 'border-[#D0D5DD] bg-[#FFFFFF] text-[#475467] hover:border-[#98A2B3]'}`}
            >
              <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${scope === 'profiles' ? 'border-[#2563EB]' : 'border-[#D0D5DD]'}`}>
                {scope === 'profiles' && <span className="h-2 w-2 rounded-full bg-[#2563EB]" />}
              </span>
              <span className="text-[14px] font-medium">选择实例</span>
            </button>
          </div>

          {scope === 'profiles' && !loading && profiles.length > 0 && (
            <div className="flex flex-wrap items-center gap-2.5 border-t border-[var(--color-border-muted)] pt-3">
              <Checkbox
                checked={allSelected}
                onChange={() => toggleAll()}
                disabled={selectableProfiles.length === 0}
                aria-label={allSelected ? '取消全选实例' : '全选实例'}
                title={allSelected ? '取消全选' : '全选'}
              />
              <Input
                leftIcon={<Search className="h-4 w-4" />}
                aria-label="搜索实例"
                value={profileQuery}
                onChange={event => setProfileQuery(event.target.value)}
                onClear={() => setProfileQuery('')}
                placeholder="搜索实例名称或 ID"
                className="min-w-[160px] flex-1"
              />
              <span className="shrink-0 font-mono-data text-[12px] text-[var(--color-text-muted)]">已选 {selectedIds.size}</span>
              <div className="flex shrink-0 items-center gap-1.5">
                <span className="text-[12px] text-[var(--color-text-muted)]">排序</span>
                <Select
                  aria-label="实例排序"
                  value={profileSort}
                  onChange={event => setProfileSort(event.target.value as ProfileSort)}
                  options={PROFILE_SORT_OPTIONS}
                  className="w-[176px]"
                />
              </div>
            </div>
          )}
        </div>
      )}
      footer={(
        <>
          <Button variant="secondary" onClick={onClose}>取消</Button>
          <Button
            onClick={handleConfirm}
            disabled={loading || stoppingAll || fullBlockedByRunning}
          >
            继续选择渠道
          </Button>
        </>
      )}
    >
      <div className="space-y-3">
        {scope === 'full' ? (
          <div className="space-y-3">
            <div className="rounded-[8px] border border-[var(--color-border-muted)] bg-[var(--color-bg-primary)] p-4 space-y-2 text-[13px] text-[var(--color-text-secondary)]">
              <p className="text-[14px] font-medium text-[#101828]">全量备份包含范围</p>
              <p>将打包全局设置、默认书签、代理池节点与代理链，以及已停止实例的配置与用户数据。</p>
              {runningProfiles.length === 0 && !loading && (
                <p className="text-[12px] text-[#667085]">当前所有实例均已停止，可直接执行完整全量备份。</p>
              )}
            </div>

            {loading && (
              <p className="py-4 text-center text-[13px] text-[var(--color-text-muted)]">正在检查实例运行状态...</p>
            )}

            {!loading && runningProfiles.length > 0 && (
              <div className="rounded-[8px] border border-[#FDE68A] bg-[#FFFBEB] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-[13px] font-medium text-[#92400E]">
                    <AlertTriangle className="h-4 w-4 shrink-0 text-[#D97706]" />
                    <span>当前有 {runningProfiles.length} 个实例正在运行</span>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={stoppingAll}
                    onClick={() => { void handleStopAllRunning() }}
                  >
                    <Square className="h-3.5 w-3.5" />
                    一键停止全部运行中实例
                  </Button>
                </div>

                <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                  {runningProfiles.map(profile => (
                    <span
                      key={profile.profileId}
                      className="inline-flex items-center rounded-[4px] border border-[#FDE68A] bg-white/80 px-2 py-0.5 text-[12px] font-medium leading-tight text-[#92400E]"
                    >
                      {getProfileDisplayName(profile)}
                    </span>
                  ))}
                </div>

                <div className="border-t border-[#FDE68A] pt-2.5 space-y-1.5">
                  <Checkbox
                    checked={allowSkipRunning}
                    onChange={(checked) => {
                      setAllowSkipRunning(checked)
                      setError('')
                    }}
                    disabled={stoppingAll}
                    label="跳过运行中实例继续备份"
                  />
                  <p className="text-[12px] text-[#92400E]/90">
                    {allowSkipRunning
                      ? '已启用跳过：本次全量备份将跳过上述运行中实例，仅打包已停止实例与全局配置。'
                      : '为保证用户数据与数据库快照完整，请先停止运行中实例，或勾选上方「跳过运行中实例继续备份」。'}
                  </p>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div>
            {loading && <p className="py-12 text-center text-[14px] text-[var(--color-text-muted)]">读取实例中...</p>}
            {!loading && profiles.length === 0 && <p className="py-12 text-center text-[14px] text-[var(--color-text-muted)]">暂无可备份实例</p>}
            {!loading && profiles.length > 0 && (
              sortedProfiles.length > 0 ? (
                <div className="divide-y divide-[var(--color-border-muted)]">
                  {sortedProfiles.map(profile => {
                    const disabled = profile.running
                    return (
                      <label
                        key={profile.profileId}
                        className={`flex items-center gap-2.5 py-2.5 text-[14px] transition-colors ${disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:bg-[var(--color-bg-row-hover)]'}`}
                      >
                        <Checkbox
                          checked={selectedIds.has(profile.profileId)}
                          onChange={() => toggleProfile(profile.profileId)}
                          disabled={disabled}
                          aria-label={`选择 ${profile.profileName || profile.profileId}`}
                        />
                        <span className="min-w-0 flex-1 truncate text-[var(--color-text-primary)]">{profile.profileName || profile.profileId}</span>
                        {disabled && (
                          <span className="inline-flex shrink-0 items-center gap-1.5 text-[12px] text-[var(--color-text-muted)]">
                            <span className="h-1.5 w-1.5 rounded-full bg-[#059669]" />
                            运行中不可选
                          </span>
                        )}
                      </label>
                    )
                  })}
                </div>
              ) : (
                <p className="py-12 text-center text-[14px] text-[var(--color-text-muted)]">没有匹配的实例</p>
              )
            )}
          </div>
        )}

        {error && <p role="alert" className="text-[13px] text-[var(--color-error)]">{error}</p>}
      </div>
    </Modal>
  )
}
