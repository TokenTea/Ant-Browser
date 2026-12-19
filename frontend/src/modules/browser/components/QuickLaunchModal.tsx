import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { AlertCircle, Inbox, Keyboard, Loader2, Play, RotateCcw, Search } from 'lucide-react'
import { Badge, Button, Input, Modal, toast } from '../../../shared/components'
import { cn } from '../../../shared/utils/cn'
import { startBrowserInstance } from '../api'
import type { BrowserProfile } from '../types'
import { resolveActionFeedback } from '../utils/actionErrors'
import {
  buildSearchText,
  GROUP_ALL,
  GROUP_UNGROUPED,
  normalizeText,
  pickPrimaryTag,
  UNTAGGED_LABEL,
  type GroupFilterOption,
  type ProfileTagSection,
} from './QuickLaunchModal.helpers'
import { useQuickLaunchData } from './useQuickLaunchData'

interface QuickLaunchModalProps {
  open: boolean
  onClose: () => void
}

export function QuickLaunchModal({ open, onClose }: QuickLaunchModalProps) {
  const [query, setQuery] = useState('')
  const [groupFilter, setGroupFilter] = useState(GROUP_ALL)
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [startingId, setStartingId] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const rowRefs = useRef<Record<string, HTMLDivElement | null>>({})

  const { profiles, groups, loading, error, reload } = useQuickLaunchData(open, inputRef)

  useEffect(() => {
    if (!open) return
    setQuery('')
    setGroupFilter(GROUP_ALL)
    setSelectedIndex(0)
    return () => {
      setStartingId('')
    }
  }, [open])

  const groupNameMap = useMemo(() => {
    const map = new Map<string, string>()
    groups.forEach((group) => {
      map.set(group.groupId, group.groupName)
    })
    return map
  }, [groups])

  const groupOptions = useMemo<GroupFilterOption[]>(() => {
    const countMap = new Map<string, number>()
    profiles.forEach((profile) => {
      const key = (profile.groupId || '').trim() || GROUP_UNGROUPED
      countMap.set(key, (countMap.get(key) || 0) + 1)
    })

    const options: GroupFilterOption[] = groups.map((group) => ({
      id: group.groupId,
      name: group.groupName,
      count: countMap.get(group.groupId) || 0,
    }))

    for (const [key, count] of countMap.entries()) {
      if (key === GROUP_UNGROUPED) continue
      if (!options.some((item) => item.id === key)) {
        options.push({ id: key, name: groupNameMap.get(key) || `分组 ${key}`, count })
      }
    }

    if ((countMap.get(GROUP_UNGROUPED) || 0) > 0 || options.length > 0) {
      options.push({
        id: GROUP_UNGROUPED,
        name: '未分组',
        count: countMap.get(GROUP_UNGROUPED) || 0,
      })
    }

    return options
  }, [profiles, groups, groupNameMap])

  useEffect(() => {
    if (groupFilter === GROUP_ALL) return
    if (!groupOptions.some((item) => item.id === groupFilter)) {
      setGroupFilter(GROUP_ALL)
    }
  }, [groupFilter, groupOptions])

  const groupFilteredProfiles = useMemo(() => {
    if (groupFilter === GROUP_ALL) return profiles
    if (groupFilter === GROUP_UNGROUPED) {
      return profiles.filter((profile) => !(profile.groupId || '').trim())
    }
    return profiles.filter((profile) => (profile.groupId || '').trim() === groupFilter)
  }, [profiles, groupFilter])

  const filteredProfiles = useMemo(() => {
    const q = normalizeText(query)
    if (!q) return groupFilteredProfiles
    return groupFilteredProfiles.filter((item) => buildSearchText(item).includes(q))
  }, [groupFilteredProfiles, query])

  const tagSections = useMemo<ProfileTagSection[]>(() => {
    if (!filteredProfiles.length) return []

    const bucket = new Map<string, BrowserProfile[]>()
    for (const profile of filteredProfiles) {
      const tag = pickPrimaryTag(profile)
      if (!bucket.has(tag)) {
        bucket.set(tag, [])
      }
      bucket.get(tag)!.push(profile)
    }

    const tags = Array.from(bucket.keys()).sort((a, b) => {
      if (a === UNTAGGED_LABEL) return 1
      if (b === UNTAGGED_LABEL) return -1
      return a.localeCompare(b, 'zh-CN')
    })

    return tags.map((tag) => ({ tag, items: bucket.get(tag)! }))
  }, [filteredProfiles])

  // 按页面实际渲染顺序建立线性索引，确保 ↑/↓ 与视觉顺序完全一致
  const orderedProfiles = useMemo(
    () => tagSections.flatMap((section) => section.items),
    [tagSections],
  )

  const profileIndexMap = useMemo(() => {
    const map = new Map<string, number>()
    orderedProfiles.forEach((profile, index) => {
      map.set(profile.profileId, index)
    })
    return map
  }, [orderedProfiles])

  useEffect(() => {
    if (orderedProfiles.length === 0) {
      setSelectedIndex(0)
      return
    }
    if (selectedIndex >= orderedProfiles.length) {
      setSelectedIndex(0)
    }
  }, [orderedProfiles, selectedIndex])

  useEffect(() => {
    const target = orderedProfiles[selectedIndex]
    if (!target) return
    rowRefs.current[target.profileId]?.scrollIntoView({ block: 'nearest' })
  }, [orderedProfiles, selectedIndex])

  const startProfile = async (profile: BrowserProfile) => {
    if (startingId) return

    setStartingId(profile.profileId)
    try {
      const started = await startBrowserInstance(profile.profileId)
      if (started?.runtimeWarning) {
        toast.warning(`实例「${started.profileName || profile.profileName}」已启动：${started.runtimeWarning}`)
      }
      onClose()
    } catch (err: unknown) {
      const feedback = resolveActionFeedback(err, '启动实例失败')
      if (feedback.tone === 'warning') {
        toast.warning(feedback.message)
      } else {
        toast.error(feedback.message)
      }
    } finally {
      setStartingId('')
    }
  }

  const onPanelKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent.isComposing) return

    if (event.key === 'Enter') {
      if (event.target instanceof HTMLButtonElement) return
      event.preventDefault()
      const target = orderedProfiles[selectedIndex]
      if (target) {
        void startProfile(target)
      }
      return
    }

    if (!orderedProfiles.length) return

    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setSelectedIndex((prev) => (prev + 1) % orderedProfiles.length)
      return
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault()
      setSelectedIndex((prev) => (prev - 1 + orderedProfiles.length) % orderedProfiles.length)
    }
  }

  const hasCustomGroups = groupOptions.some((option) => option.id !== GROUP_UNGROUPED)
  const showSectionHeaders = tagSections.length > 1

  const subheaderContent = (
    <div className="space-y-2.5" onKeyDown={onPanelKeyDown}>
      <Input
        ref={inputRef}
        leftIcon={<Search className="w-4 h-4" />}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value)
          setSelectedIndex(0)
        }}
        onClear={() => {
          setQuery('')
          setSelectedIndex(0)
          inputRef.current?.focus()
        }}
        placeholder="搜索实例名称、标签或关键字..."
        disabled={Boolean(startingId)}
      />

      {hasCustomGroups && (
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          <button
            type="button"
            onClick={() => {
              setGroupFilter(GROUP_ALL)
              setSelectedIndex(0)
            }}
            className={cn(
              'shrink-0 rounded-[4px] border px-2.5 py-1 text-[12px] transition-colors',
              groupFilter === GROUP_ALL
                ? 'border-[#BFDBFE] bg-[#EFF6FF] font-medium text-[#1D4ED8]'
                : 'border-transparent bg-[var(--color-bg-elevated)] text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-text-primary)]',
            )}
          >
            全部分组 ({profiles.length})
          </button>
          {groupOptions.map((option) => {
            const active = groupFilter === option.id
            return (
              <button
                key={option.id}
                type="button"
                onClick={() => {
                  setGroupFilter(option.id)
                  setSelectedIndex(0)
                }}
                className={cn(
                  'shrink-0 rounded-[4px] border px-2.5 py-1 text-[12px] transition-colors',
                  active
                    ? 'border-[#BFDBFE] bg-[#EFF6FF] font-medium text-[#1D4ED8]'
                    : 'border-transparent bg-[var(--color-bg-elevated)] text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-text-primary)]',
                )}
              >
                {option.name} ({option.count})
              </button>
            )
          })}
        </div>
      )}
    </div>
  )

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!startingId) onClose()
      }}
      title="快速启动"
      size="lg"
      height="min(560px, 80vh)"
      closable={!startingId}
      noPadding
      subheader={subheaderContent}
      footer={
        <div className="flex w-full items-center justify-between gap-3 text-[12px] text-[var(--color-text-muted)]">
          <div className="inline-flex items-center gap-1.5">
            <Keyboard className="w-3.5 h-3.5 shrink-0" />
            <span>↑/↓ 选择 · Enter 启动 · Esc 关闭</span>
          </div>
          <span className="font-mono-data shrink-0">Ctrl + K</span>
        </div>
      }
    >
      <div className="h-full bg-[#FFFFFF]" onKeyDown={onPanelKeyDown}>
        {loading ? (
          <div className="flex h-full items-center justify-center gap-2 py-12 text-[14px] text-[var(--color-text-muted)]">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>加载实例列表中...</span>
          </div>
        ) : error ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 py-12 text-center">
            <AlertCircle className="h-8 w-8 text-[#DC2626]" />
            <div className="text-[14px] font-medium text-[var(--color-text-primary)]">加载实例列表失败</div>
            <p className="max-w-md text-[13px] text-[var(--color-text-muted)]">{error}</p>
            <Button size="sm" variant="secondary" onClick={reload}>
              <RotateCcw className="w-3.5 h-3.5" />
              重试
            </Button>
          </div>
        ) : orderedProfiles.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-6 py-12 text-center">
            <Inbox className="h-9 w-9 stroke-[1.5] text-[#98A2B3]" />
            <div className="text-[14px] font-medium text-[var(--color-text-primary)]">
              {profiles.length === 0 ? '暂无浏览器实例' : '没有匹配的实例'}
            </div>
            <div className="text-[12px] text-[var(--color-text-muted)]">
              {profiles.length === 0 ? '可先在实例列表页新建实例' : '可调整搜索关键词或分组筛选'}
            </div>
          </div>
        ) : (
          <div role="listbox" aria-label="快速启动实例列表">
            {tagSections.map((section) => (
              <section key={section.tag}>
                {showSectionHeaders && (
                  <div className="sticky top-0 z-10 flex items-center justify-between border-b border-[var(--color-border-muted)] bg-[var(--color-bg-table-header)] px-5 py-1.5">
                    <span className="text-[12px] font-medium text-[var(--color-text-muted)]">
                      {section.tag}
                    </span>
                    <span className="font-mono-data text-[12px] text-[var(--color-text-muted)]">
                      {section.items.length}
                    </span>
                  </div>
                )}

                {section.items.map((profile) => {
                  const index = profileIndexMap.get(profile.profileId) ?? 0
                  const selected = index === selectedIndex
                  const groupName = profile.groupId ? groupNameMap.get(profile.groupId) : ''
                  const displayTags = (profile.tags || [])
                    .filter((tag) => !showSectionHeaders || tag.trim() !== section.tag)
                    .slice(0, 3)

                  return (
                    <div
                      key={profile.profileId}
                      ref={(el) => {
                        rowRefs.current[profile.profileId] = el
                      }}
                      role="option"
                      tabIndex={0}
                      aria-selected={selected}
                      onMouseEnter={() => setSelectedIndex(index)}
                      onClick={() => void startProfile(profile)}
                      className={cn(
                        'flex items-center justify-between gap-4 border-b border-[var(--color-border-muted)] px-5 py-2.5 cursor-pointer transition-colors focus:outline-none focus-visible:bg-[var(--color-bg-hover)]',
                        selected ? 'bg-[var(--color-bg-hover)]' : 'bg-[#FFFFFF] hover:bg-[var(--color-bg-row-hover)]',
                      )}
                    >
                      <div className="min-w-0 flex-1 flex items-center gap-2.5">
                        <Badge variant={profile.running ? 'success' : 'default'} size="sm" dot>
                          {profile.running ? '运行中' : '已停止'}
                        </Badge>
                        <span className="min-w-0 truncate text-[14px] font-medium text-[var(--color-text-primary)]">
                          {profile.profileName}
                        </span>
                        {groupFilter === GROUP_ALL && groupName && (
                          <span className="shrink-0 text-[12px] text-[var(--color-text-muted)]">
                            · {groupName}
                          </span>
                        )}
                        {displayTags.length > 0 && (
                          <div className="hidden sm:flex items-center gap-1 shrink-0">
                            {displayTags.map((tag) => (
                              <Badge key={tag} size="sm">{tag}</Badge>
                            ))}
                          </div>
                        )}
                      </div>

                      <Button
                        size="sm"
                        variant={selected ? 'primary' : 'ghost'}
                        loading={startingId === profile.profileId}
                        disabled={Boolean(startingId)}
                        onClick={(event) => {
                          event.stopPropagation()
                          void startProfile(profile)
                        }}
                      >
                        {startingId !== profile.profileId && <Play className="w-3.5 h-3.5 fill-current" />}
                        {profile.running ? '打开' : '启动'}
                      </Button>
                    </div>
                  )
                })}
              </section>
            ))}
          </div>
        )}
      </div>
    </Modal>
  )
}
