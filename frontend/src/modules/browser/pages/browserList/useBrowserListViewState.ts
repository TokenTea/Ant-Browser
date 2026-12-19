import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { BrowserCore, BrowserProfile } from '../../types'
import { EMPTY_FILTERS, type InstanceFilters } from '../../components/InstanceFilterBar'
import type { BrowserViewMode } from '../../components/BrowserListLayout'

export const resolveProfileStatus = (running: boolean, starting: boolean, stopping: boolean, lastError = '') => {
  if (starting) {
    return { variant: 'default' as const, label: '启动中' }
  }
  if (stopping) {
    return { variant: 'default' as const, label: '停止中' }
  }
  if (!running && lastError.trim()) {
    return { variant: 'error' as const, label: '异常' }
  }
  if (running) {
    return { variant: 'success' as const, label: '运行中' }
  }
  return { variant: 'default' as const, label: '已停止' }
}

export function useBrowserListViewState() {
  const [viewMode, setViewMode] = useState<BrowserViewMode>(() => {
    return (localStorage.getItem('browser:viewMode') as BrowserViewMode) || 'table'
  })
  const [filters, setFilters] = useState<InstanceFilters>(() => {
    try {
      const saved = localStorage.getItem('browser:filters')
      if (saved) {
        const parsed = JSON.parse(saved)
        return { ...EMPTY_FILTERS, ...parsed, tags: new Set(parsed.tags || []) }
      }
    } catch { /* ignore */ }
    return EMPTY_FILTERS
  })
  const [headerCollapsed, setHeaderCollapsed] = useState(() => {
    return localStorage.getItem('browser:headerCollapsed') === 'true'
  })

  const filtersSaveTimerRef = useRef<number | null>(null)
  const filtersRef = useRef(filters)
  filtersRef.current = filters
  const filtersMountedRef = useRef(false)

  const persistFilters = (nextFilters: InstanceFilters) => {
    try {
      const serializable = { ...nextFilters, tags: Array.from(nextFilters.tags) }
      localStorage.setItem('browser:filters', JSON.stringify(serializable))
    } catch (error) {
      console.warn('保存实例筛选条件失败:', error)
    }
  }

  useEffect(() => {
    if (filtersMountedRef.current) {
      try {
        sessionStorage.setItem('browser:list:scroll:table', '0')
        sessionStorage.setItem('browser:list:scroll:card', '0')
      } catch (error) {
        console.warn('重置实例列表滚动位置失败:', error)
      }
    } else {
      filtersMountedRef.current = true
    }

    if (filtersSaveTimerRef.current !== null) {
      window.clearTimeout(filtersSaveTimerRef.current)
    }
    filtersSaveTimerRef.current = window.setTimeout(() => {
      filtersSaveTimerRef.current = null
      persistFilters(filtersRef.current)
    }, 300)
    return () => {
      if (filtersSaveTimerRef.current !== null) {
        window.clearTimeout(filtersSaveTimerRef.current)
        filtersSaveTimerRef.current = null
        persistFilters(filtersRef.current)
      }
    }
  }, [filters])

  useEffect(() => {
    localStorage.setItem('browser:viewMode', viewMode)
  }, [viewMode])

  useEffect(() => {
    localStorage.setItem('browser:headerCollapsed', String(headerCollapsed))
  }, [headerCollapsed])

  return {
    viewMode,
    setViewMode,
    filters,
    setFilters,
    headerCollapsed,
    setHeaderCollapsed,
  }
}

export function useBrowserListDerived(
  profiles: BrowserProfile[],
  cores: BrowserCore[],
  filters: InstanceFilters,
  startingIds: Set<string>,
  stoppingIds: Set<string>
) {
  const runningCount = useMemo(() => profiles.filter(profile => profile.running).length, [profiles])
  const allTags = useMemo(() => {
    const set = new Set<string>()
    profiles.forEach(profile => profile.tags?.forEach(tag => set.add(tag)))
    return Array.from(set).sort()
  }, [profiles])

  const defaultCore = useMemo(() => {
    return cores.find(core => core.isDefault) || cores[0] || null
  }, [cores])

  const coreById = useMemo(
    () => new Map(cores.map(core => [core.coreId, core])),
    [cores],
  )

  const resolveProfileCore = useCallback((profile: BrowserProfile) => {
    const coreId = (profile.coreId || '').trim()
    if (coreId && !/^default$/i.test(coreId)) {
      return coreById.get(coreId) || null
    }
    return defaultCore
  }, [coreById, defaultCore])

  const getProfileCoreLabel = useCallback((profile: BrowserProfile) => {
    const resolvedCore = resolveProfileCore(profile)
    if (resolvedCore) {
      return resolvedCore.coreName
    }

    const coreId = (profile.coreId || '').trim()
    if (!coreId || /^default$/i.test(coreId)) {
      return '使用默认内核'
    }
    return coreId
  }, [resolveProfileCore])

  const isProfileStarting = useCallback((profileId: string) => startingIds.has(profileId), [startingIds])
  const isProfileStopping = useCallback((profileId: string) => stoppingIds.has(profileId), [stoppingIds])
  const isProfileBusy = useCallback(
    (profileId: string) => startingIds.has(profileId) || stoppingIds.has(profileId),
    [startingIds, stoppingIds],
  )

  const getProfileStatus = useCallback((profile: BrowserProfile) => (
    resolveProfileStatus(profile.running, isProfileStarting(profile.profileId), isProfileStopping(profile.profileId), profile.lastError)
  ), [isProfileStarting, isProfileStopping])

  const filteredProfiles = useMemo(() => {
    const unifiedKeyword = filters.keyword || filters.kwSearch
    return profiles.filter(profile => {
      if (filters.groupId === '__ungrouped__' && profile.groupId) return false
      if (filters.groupId && filters.groupId !== '__ungrouped__' && profile.groupId !== filters.groupId) return false
      if (unifiedKeyword && !matchesProfileKeyword(profile, unifiedKeyword)) return false
      if (filters.status === 'running' && !profile.running) return false
      if (filters.status === 'stopped' && profile.running) return false
      if (filters.proxyId === '__none__' && (profile.proxyId || profile.proxyConfig)) return false
      if (filters.proxyId && filters.proxyId !== '__none__' && profile.proxyId !== filters.proxyId) return false
      if (filters.coreId) {
        const effectiveCore = resolveProfileCore(profile)
        if (!effectiveCore || effectiveCore.coreId !== filters.coreId) return false
      }
      if (filters.tags.size > 0 && !profile.tags?.some(tag => filters.tags.has(tag))) return false
      return true
    }).sort((a, b) => naturalCollator.compare(a.profileName, b.profileName))
  }, [profiles, filters, resolveProfileCore])

  return {
    runningCount,
    allTags,
    filteredProfiles,
    resolveProfileCore,
    getProfileCoreLabel,
    isProfileStarting,
    isProfileStopping,
    isProfileBusy,
    getProfileStatus,
  }
}

function normalizeSearchText(value: string): string {
  return value.trim().toLowerCase()
}

function normalizeCompactSearchText(value: string): string {
  return normalizeSearchText(value).replace(/[\s_-]+/g, '')
}

function matchesProfileKeyword(profile: BrowserProfile, keyword: string): boolean {
  const query = normalizeSearchText(keyword)
  if (!query) return true

  const compactQuery = normalizeCompactSearchText(query)
  const values = [
    profile.profileName,
    profile.profileId,
    profile.userDataDir,
    profile.proxyId,
    profile.proxyBindName,
    profile.proxyBindSourceUrl,
    profile.groupId,
    ...(profile.tags || []),
    ...(profile.keywords || []),
  ]

  return values.some(value => {
    const text = normalizeSearchText(String(value || ''))
    if (!text) return false
    return text.includes(query) || normalizeCompactSearchText(text).includes(compactQuery)
  })
}

const naturalCollator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })
