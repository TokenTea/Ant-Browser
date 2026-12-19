import { useEffect, useMemo, useState } from 'react'
import { Search } from 'lucide-react'

import { Button, Checkbox, Input, Modal, Select } from '../../../shared/components'
import { fetchBrowserProfiles } from '../../browser/api/profiles'
import type { BrowserProfile } from '../../browser/types'

interface BackupScopeModalProps {
  open: boolean
  onClose: () => void
  onConfirm: (profileIds: string[]) => void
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
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) return
    const selected = new Set(initialProfileIds.filter(Boolean))
    setScope(selected.size > 0 ? 'profiles' : 'full')
    setSelectedIds(selected)
    setProfileQuery('')
    setProfileSort('createdAtDesc')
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
      .catch(fetchError => {
        if (active) {
          setProfiles([])
          setError(fetchError?.message || '读取实例列表失败')
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => {
      active = false
    }
  }, [initialProfileIds, open])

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

  const handleConfirm = () => {
    if (scope === 'full') {
      onConfirm([])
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
          <Button onClick={handleConfirm}>继续选择渠道</Button>
        </>
      )}
    >
      <div className="space-y-3">
        {scope === 'full' ? (
          <div className="rounded-[8px] border border-[var(--color-border-muted)] bg-[var(--color-bg-primary)] p-4 space-y-2 text-[13px] text-[var(--color-text-secondary)]">
            <p className="text-[14px] font-medium text-[#101828]">全量备份包含范围</p>
            <p>将打包全部停止中的实例配置、用户数据、代理池节点与代理链、全局设置与默认书签。</p>
            <p className="text-[12px] text-[#667085]">如有实例正在运行，建议先停止或切换到「选择实例」进行单选导出。</p>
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
                      <div
                        key={profile.profileId}
                        onClick={() => { if (!disabled) toggleProfile(profile.profileId) }}
                        className={`flex items-center gap-2.5 py-2.5 text-[14px] transition-colors ${disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:bg-[var(--color-bg-row-hover)]'}`}
                      >
                        <Checkbox
                          checked={selectedIds.has(profile.profileId)}
                          onChange={() => toggleProfile(profile.profileId)}
                          onClick={event => event.stopPropagation()}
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
                      </div>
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
