import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { AlertCircle, ArrowRight, ExternalLink, Inbox, Keyboard, Loader2, Play, RotateCcw, Search } from 'lucide-react'
import { Badge, Button, Input, Modal, OverlayScrollArea, Tabs, TabsContent, TabsList, TabsTrigger, toast } from '../../../shared/components'
import { cn } from '../../../shared/utils/cn'
import { extractErrorMessage } from '../../../shared/utils/errors'
import { useLayoutStore } from '../../../store/layoutStore'
import { bringProfileWindowToFront, startBrowserInstance } from '../api'
import type { BrowserProfile } from '../types'
import { resolveActionFeedback } from '../utils/actionErrors'
import {
  buildRouteSearchText,
  buildSearchText,
  GROUP_ALL,
  GROUP_UNGROUPED,
  normalizeText,
  pickPrimaryTag,
  QUICK_LAUNCH_ROUTES,
  UNTAGGED_LABEL,
  type GroupFilterOption,
  type ProfileTagSection,
  type QuickRouteOption,
} from './QuickLaunchModal.helpers'
import { useQuickLaunchData } from './useQuickLaunchData'

type QuickLaunchTab = 'instances' | 'routes'

interface QuickLaunchModalProps {
  open: boolean
  onClose: () => void
}

export function QuickLaunchModal({ open, onClose }: QuickLaunchModalProps) {
  const navigate = useNavigate()
  const requestNavigation = useLayoutStore((state) => state.requestNavigation)
  const [activeTab, setActiveTab] = useState<QuickLaunchTab>('instances')
  const [query, setQuery] = useState('')
  const [groupFilter, setGroupFilter] = useState(GROUP_ALL)
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [startingId, setStartingId] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const rowRefs = useRef<Record<string, HTMLDivElement | null>>({})

  const { profiles, groups, loading, error, reload } = useQuickLaunchData(open, inputRef)

  useEffect(() => {
    if (!open) return
    setActiveTab('instances')
    setQuery('')
    setGroupFilter(GROUP_ALL)
    setSelectedIndex(0)
    return () => {
      setStartingId('')
    }
  }, [open])

  const switchTab = (nextTab: QuickLaunchTab) => {
    if (startingId) return
    setActiveTab(nextTab)
    setSelectedIndex(0)
    window.setTimeout(() => inputRef.current?.focus(), 0)
  }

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

  const filteredRoutes = useMemo(() => {
    const q = normalizeText(query)
    if (!q) return QUICK_LAUNCH_ROUTES
    return QUICK_LAUNCH_ROUTES.filter((route) => buildRouteSearchText(route).includes(q))
  }, [query])

  const profileIndexMap = useMemo(() => {
    const map = new Map<string, number>()
    orderedProfiles.forEach((profile, index) => {
      map.set(profile.profileId, index)
    })
    return map
  }, [orderedProfiles])

  const activeItemCount = activeTab === 'instances' ? orderedProfiles.length : filteredRoutes.length

  useEffect(() => {
    if (activeItemCount === 0) {
      setSelectedIndex(0)
      return
    }
    if (selectedIndex >= activeItemCount) {
      setSelectedIndex(0)
    }
  }, [activeItemCount, selectedIndex])

  useEffect(() => {
    if (activeTab === 'instances') {
      const target = orderedProfiles[selectedIndex]
      if (!target) return
      rowRefs.current[target.profileId]?.scrollIntoView({ block: 'nearest' })
    } else {
      const target = filteredRoutes[selectedIndex]
      if (!target) return
      rowRefs.current[`route:${target.path}`]?.scrollIntoView({ block: 'nearest' })
    }
  }, [activeTab, filteredRoutes, orderedProfiles, selectedIndex])

  const activateProfile = async (profile: BrowserProfile) => {
    if (startingId) return

    setStartingId(profile.profileId)
    try {
      if (profile.running) {
        const brought = await bringProfileWindowToFront(profile.profileId)
        if (!brought) {
          toast.warning(`未找到「${profile.profileName}」的可见主窗口`)
          return
        }
        onClose()
        return
      }
      const started = await startBrowserInstance(profile.profileId)
      if (started?.runtimeWarning) {
        toast.warning(`实例「${started.profileName || profile.profileName}」已启动：${started.runtimeWarning}`)
      }
      onClose()
    } catch (err: unknown) {
      if (profile.running) {
        toast.error(extractErrorMessage(err, '切到前台失败'))
      } else {
        const feedback = resolveActionFeedback(err, '启动实例失败')
        if (feedback.tone === 'warning') {
          toast.warning(feedback.message)
        } else {
          toast.error(feedback.message)
        }
      }
    } finally {
      setStartingId('')
    }
  }

  const activateRoute = (route: QuickRouteOption) => {
    if (startingId) return
    onClose()
    requestNavigation(() => navigate(route.path))
  }

  const onPanelKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent.isComposing) return

    // 仅在搜索框聚焦且非 Shift+Tab 时用 Tab 快捷切换页签，保留其余区域的正常焦点遍历
    if (
      event.key === 'Tab'
      && !event.shiftKey
      && !event.ctrlKey
      && !event.altKey
      && !event.metaKey
      && event.target === inputRef.current
    ) {
      event.preventDefault()
      switchTab(activeTab === 'instances' ? 'routes' : 'instances')
      return
    }

    if (
      (event.key === 'ArrowLeft' || event.key === 'ArrowRight')
      && event.target === inputRef.current
      && query === ''
    ) {
      event.preventDefault()
      switchTab(activeTab === 'instances' ? 'routes' : 'instances')
      return
    }

    if (event.key === 'Enter') {
      if (event.target instanceof HTMLButtonElement) return
      event.preventDefault()
      if (activeTab === 'instances') {
        const target = orderedProfiles[selectedIndex]
        if (target) void activateProfile(target)
      } else {
        const target = filteredRoutes[selectedIndex]
        if (target) activateRoute(target)
      }
      return
    }

    if (!activeItemCount) return

    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setSelectedIndex((prev) => (prev + 1) % activeItemCount)
      return
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault()
      setSelectedIndex((prev) => (prev - 1 + activeItemCount) % activeItemCount)
    }
  }

  const hasCustomGroups = groupOptions.some((option) => option.id !== GROUP_UNGROUPED)
  const showSectionHeaders = tagSections.length > 1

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
      bodyClassName="overflow-hidden flex flex-col"
      footer={
        <div className="flex w-full items-center justify-between gap-3 text-[12px] text-[var(--color-text-muted)]">
          <div className="inline-flex items-center gap-1.5">
            <Keyboard className="w-3.5 h-3.5 shrink-0" />
            <span>搜索框内 Tab 切换页签 · ↑/↓ 选择 · Enter {activeTab === 'instances' ? '启动/置顶' : '跳转'} · Esc 关闭</span>
          </div>
          <span className="font-mono-data shrink-0">Ctrl + K</span>
        </div>
      }
    >
      <Tabs
        value={activeTab}
        onValueChange={(value) => switchTab(value as QuickLaunchTab)}
        className="flex flex-col flex-1 min-h-0"
      >
        <div
          className="flex-shrink-0 border-b border-[#E4E7EC] bg-[#FFFFFF] px-5 py-3 space-y-2.5"
          onKeyDown={onPanelKeyDown}
        >
          <div className="flex items-center justify-between gap-3">
            <TabsList size="sm" aria-label="快速启动模式">
              <TabsTrigger value="instances">启动实例</TabsTrigger>
              <TabsTrigger value="routes">跳转页面</TabsTrigger>
            </TabsList>
            <span className="text-[12px] text-[var(--color-text-muted)]">
              {activeTab === 'instances' ? `${orderedProfiles.length} 个实例` : `${filteredRoutes.length} 个页面`}
            </span>
          </div>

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
            placeholder={activeTab === 'instances' ? '搜索实例名称、标签或关键字...' : '搜索页面名称、路由或关键词...'}
            disabled={Boolean(startingId)}
          />

          {activeTab === 'instances' && hasCustomGroups && (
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

        <OverlayScrollArea className="flex-1 min-h-0 bg-[#FFFFFF]">
          <TabsContent value="instances" className="mt-0 min-h-full" onKeyDown={onPanelKeyDown}>
            {loading ? (
              <div className="flex min-h-[260px] items-center justify-center gap-2 py-12 text-[14px] text-[var(--color-text-muted)]">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>加载实例列表中...</span>
              </div>
            ) : error ? (
              <div className="flex min-h-[260px] flex-col items-center justify-center gap-3 px-6 py-12 text-center">
                <AlertCircle className="h-8 w-8 text-[#DC2626]" />
                <div className="text-[14px] font-medium text-[var(--color-text-primary)]">加载实例列表失败</div>
                <p className="max-w-md text-[13px] text-[var(--color-text-muted)]">{error}</p>
                <Button size="sm" variant="secondary" onClick={reload}>
                  <RotateCcw className="w-3.5 h-3.5" />
                  重试
                </Button>
              </div>
            ) : orderedProfiles.length === 0 ? (
              <div className="flex min-h-[260px] flex-col items-center justify-center gap-2 px-6 py-12 text-center">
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
                          onClick={() => void activateProfile(profile)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' || event.key === ' ') {
                              event.preventDefault()
                              void activateProfile(profile)
                            }
                          }}
                          className={cn(
                            'flex items-center justify-between gap-4 border-b border-[var(--color-border-muted)] px-5 py-2.5 cursor-pointer transition-colors focus:outline-none focus-visible:bg-[var(--color-bg-hover)]',
                            selected ? 'bg-[var(--color-bg-hover)]' : 'bg-[#FFFFFF] hover:bg-[var(--color-bg-row-hover)]',
                          )}
                        >
                          <div className="min-w-0 flex-1 flex items-center gap-2.5">
                            <Badge variant={profile.running ? 'success' : 'stopped'} size="sm" dot>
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
                              void activateProfile(profile)
                            }}
                          >
                            {startingId !== profile.profileId && (
                              profile.running
                                ? <ExternalLink className="w-3.5 h-3.5" />
                                : <Play className="w-3.5 h-3.5 fill-current" />
                            )}
                            {profile.running ? '切到前台' : '启动'}
                          </Button>
                        </div>
                      )
                    })}
                  </section>
                ))}
              </div>
            )}
          </TabsContent>

          <TabsContent value="routes" className="mt-0 min-h-full" onKeyDown={onPanelKeyDown}>
            {filteredRoutes.length === 0 ? (
              <div className="flex min-h-[260px] flex-col items-center justify-center gap-2 px-6 py-12 text-center">
                <Inbox className="h-9 w-9 stroke-[1.5] text-[#98A2B3]" />
                <div className="text-[14px] font-medium text-[var(--color-text-primary)]">没有匹配的页面</div>
                <div className="text-[12px] text-[var(--color-text-muted)]">请尝试其他页面名称或路由关键字</div>
              </div>
            ) : (
              <div role="listbox" aria-label="快速跳转页面列表">
                {filteredRoutes.map((route, index) => {
                  const selected = index === selectedIndex
                  return (
                    <div
                      key={route.path}
                      ref={(el) => {
                        rowRefs.current[`route:${route.path}`] = el
                      }}
                      role="option"
                      tabIndex={0}
                      aria-selected={selected}
                      onMouseEnter={() => setSelectedIndex(index)}
                      onClick={() => activateRoute(route)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault()
                          activateRoute(route)
                        }
                      }}
                      className={cn(
                        'flex items-center justify-between gap-4 border-b border-[var(--color-border-muted)] px-5 py-2.5 cursor-pointer transition-colors focus:outline-none focus-visible:bg-[var(--color-bg-hover)]',
                        selected ? 'bg-[var(--color-bg-hover)]' : 'bg-[#FFFFFF] hover:bg-[var(--color-bg-row-hover)]',
                      )}
                    >
                      <div className="min-w-0 flex-1 flex items-center gap-2.5">
                        <Badge variant="default" size="sm">{route.section}</Badge>
                        <span className="truncate text-[14px] font-medium text-[var(--color-text-primary)]">
                          {route.name}
                        </span>
                        <span className="font-mono-data truncate text-[12px] text-[var(--color-text-muted)]">
                          {route.path}
                        </span>
                      </div>
                      <Button
                        size="sm"
                        variant={selected ? 'primary' : 'ghost'}
                        onClick={(event) => {
                          event.stopPropagation()
                          activateRoute(route)
                        }}
                      >
                        <ArrowRight className="w-3.5 h-3.5" />
                        跳转
                      </Button>
                    </div>
                  )
                })}
              </div>
            )}
          </TabsContent>
        </OverlayScrollArea>
      </Tabs>
    </Modal>
  )
}
