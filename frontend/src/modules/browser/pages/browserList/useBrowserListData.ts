import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from '../../../../shared/components'
import { extractErrorMessage } from '../../../../shared/utils/errors'
import type { BrowserGroupWithCount, BrowserProfile, BrowserProxy, ProfileConsistencyReport } from '../../types'
import { batchCheckProfileConsistency, fetchBrowserProfiles, fetchBrowserProfileTrash, fetchBrowserProxies, fetchGroups } from '../../api'
import { EventsOn } from '../../../../wailsjs/runtime/runtime'

const PROFILE_LIST_FALLBACK_REFRESH_MS = 15_000
const APP_READY_EVENT = 'app:ready'

interface UseBrowserListDataOptions {
  loadCores: () => Promise<void>
}

export function useBrowserListData({ loadCores }: UseBrowserListDataOptions) {
  const [profiles, setProfiles] = useState<BrowserProfile[]>([])
  const [loading, setLoading] = useState(true)
  const [proxies, setProxies] = useState<BrowserProxy[]>([])
  const [groups, setGroups] = useState<BrowserGroupWithCount[]>([])
  const [trashCount, setTrashCount] = useState(0)
  const [consistencyMap, setConsistencyMap] = useState<Record<string, ProfileConsistencyReport>>({})
  const [startingIds, setStartingIds] = useState<Set<string>>(new Set())
  const [stoppingIds, setStoppingIds] = useState<Set<string>>(new Set())
  const profilesRef = useRef<BrowserProfile[]>([])
  const silentRefreshInFlightRef = useRef(false)
  const initialLoadInFlightRef = useRef(false)
  const initialLoadQueuedRef = useRef(false)
  const consistencySeqRef = useRef(0)

  const updatePendingIds = (
    setter: React.Dispatch<React.SetStateAction<Set<string>>>,
    profileId: string,
    active: boolean
  ) => {
    setter(prev => {
      const next = new Set(prev)
      if (active) {
        next.add(profileId)
      } else {
        next.delete(profileId)
      }
      return next
    })
  }

  const replaceProfilesState = (items: BrowserProfile[]) => {
    profilesRef.current = items
    setProfiles(items)
  }

  const updateProfilesState = (updater: (items: BrowserProfile[]) => BrowserProfile[]) => {
    const next = updater(profilesRef.current)
    profilesRef.current = next
    setProfiles(next)
  }

  const mergeProfileState = (profile: BrowserProfile | null | undefined) => {
    if (!profile) return
    updateProfilesState(prev => prev.map(item => (
      item.profileId === profile.profileId ? { ...item, ...profile } : item
    )))
  }

  const syncProfiles = (items: BrowserProfile[], syncRuntimeState: boolean) => {
    if (syncRuntimeState) {
      const previousById = new Map(profilesRef.current.map(item => [item.profileId, item]))
      const newlyRunning = items.find(item => item.running && !previousById.get(item.profileId)?.running)
      if (newlyRunning) {
        updatePendingIds(setStartingIds, newlyRunning.profileId, false)
        updatePendingIds(setStoppingIds, newlyRunning.profileId, false)
      }
      items.forEach(item => {
        if (!item.running && previousById.get(item.profileId)?.running) {
          updatePendingIds(setStartingIds, item.profileId, false)
          updatePendingIds(setStoppingIds, item.profileId, false)
        }
      })
    }
    replaceProfilesState(items)
  }

  const refreshConsistency = useCallback(async (targetProfiles: BrowserProfile[] = profilesRef.current) => {
    const ids = targetProfiles.map((item) => item.profileId).filter(Boolean)
    const seq = ++consistencySeqRef.current
    if (ids.length === 0) {
      setConsistencyMap({})
      return
    }
    try {
      const reports = await batchCheckProfileConsistency(ids)
      if (consistencySeqRef.current !== seq) return
      const nextMap: Record<string, ProfileConsistencyReport> = {}
      for (const report of reports) {
        if (report?.profileId) {
          nextMap[report.profileId] = report
        }
      }
      setConsistencyMap(nextMap)
    } catch (error: unknown) {
      console.warn('执行防关联一致性预检失败:', error)
    }
  }, [])

  const loadProfiles = useCallback(async ({ silent = false, syncRuntimeState = false }: { silent?: boolean; syncRuntimeState?: boolean } = {}) => {
    if (silent && silentRefreshInFlightRef.current) {
      return profilesRef.current
    }
    if (!silent) {
      setLoading(true)
    } else {
      silentRefreshInFlightRef.current = true
    }
    try {
      const items = await fetchBrowserProfiles()
      syncProfiles(items, syncRuntimeState)
      void refreshConsistency(items)
      return items
    } finally {
      if (silent) {
        silentRefreshInFlightRef.current = false
      } else {
        setLoading(false)
      }
    }
  }, [refreshConsistency])

  const loadGroups = useCallback(async () => {
    setGroups(await fetchGroups())
  }, [])

  const refreshTrashCount = useCallback(async () => {
    try {
      const trashList = await fetchBrowserProfileTrash()
      setTrashCount(trashList.length)
    } catch (error: unknown) {
      console.warn('读取回收站数量失败:', error)
    }
  }, [])

  const updateProxiesState = (items: BrowserProxy[]) => {
    setProxies(items)
    void refreshConsistency()
  }

  const loadProxyCatalog = async () => {
    try {
      const list = await fetchBrowserProxies()
      setProxies(list)
    } catch (error: unknown) {
      setProxies([])
      toast.error(extractErrorMessage(error, '加载代理目录失败'))
    }
  }

  useEffect(() => {
    let disposed = false
    let runtimeRetryTimer: number | null = null
    let silentReloadTimer: number | null = null
    let runtimeSubscriptionFailed = false
    const runtimeUnsubscribers: Array<() => void> = []

    const scheduleSilentProfileReload = () => {
      if (disposed || silentReloadTimer !== null) return
      silentReloadTimer = window.setTimeout(() => {
        silentReloadTimer = null
        if (!disposed) {
          void loadProfiles({ silent: true, syncRuntimeState: true })
        }
      }, 120)
    }

    const patchProfileRuntimeFromEvent = (payload: any) => {
      if (!payload || typeof payload !== 'object') return
      const profileId = typeof payload.profileId === 'string' ? payload.profileId : ''
      if (!profileId) return
      const patch: Partial<BrowserProfile> = {}
      if (typeof payload.running === 'boolean') patch.running = payload.running
      if (typeof payload.pid === 'number') patch.pid = payload.pid
      if (typeof payload.windowMarkerCode === 'string') patch.windowMarkerCode = payload.windowMarkerCode
      if (typeof payload.runtimeWarning === 'string') patch.runtimeWarning = payload.runtimeWarning
      if (Object.keys(patch).length > 0) {
        updateProfilesState(prev => prev.map(item => (
          item.profileId === profileId ? { ...item, ...patch } : item
        )))
      }
    }

    const loadInitialData = () => {
      if (disposed) return
      if (initialLoadInFlightRef.current) {
        initialLoadQueuedRef.current = true
        return
      }

      initialLoadQueuedRef.current = false
      initialLoadInFlightRef.current = true
      void Promise.allSettled([
        loadProfiles(),
        loadGroups(),
        loadProxyCatalog(),
        loadCores(),
        refreshTrashCount(),
      ]).finally(() => {
        initialLoadInFlightRef.current = false
        if (!disposed && initialLoadQueuedRef.current) {
          initialLoadQueuedRef.current = false
          loadInitialData()
        }
      })
    }

    const clearPending = (payload: any) => {
      const profileId = typeof payload === 'string' ? payload : payload?.profileId
      if (profileId) {
        updatePendingIds(setStartingIds, profileId, false)
        updatePendingIds(setStoppingIds, profileId, false)
      }
    }

    loadInitialData()

    const subscribeRuntimeEvents = () => {
      if (disposed) return
      const subscriptions: Array<() => void> = []
      try {
        const subscribe = (eventName: string, handler: (...data: any[]) => void) => {
          const unsubscribe = EventsOn(eventName, handler)
          if (typeof unsubscribe !== 'function') {
            throw new Error('runtime event subscription unavailable')
          }
          subscriptions.push(unsubscribe)
        }

        subscribe('browser:instance:started', (payload: any) => {
          clearPending(payload)
          patchProfileRuntimeFromEvent(payload)
          scheduleSilentProfileReload()
        })
        subscribe('browser:instance:updated', (payload: any) => {
          clearPending(payload)
          patchProfileRuntimeFromEvent(payload)
          scheduleSilentProfileReload()
        })
        subscribe('browser:instance:stopped', (payload: any) => {
          clearPending(payload)
          patchProfileRuntimeFromEvent(
            typeof payload === 'string'
              ? { profileId: payload, running: false, pid: 0, windowMarkerCode: '' }
              : payload,
          )
          scheduleSilentProfileReload()
        })
        subscribe('browser:instance:crashed', (payload: any) => {
          clearPending(payload)
          patchProfileRuntimeFromEvent(
            payload && typeof payload === 'object'
              ? { ...payload, running: false, pid: 0, windowMarkerCode: '' }
              : payload,
          )
          scheduleSilentProfileReload()
        })
        subscribe(APP_READY_EVENT, () => {
          loadInitialData()
        })

        runtimeUnsubscribers.push(...subscriptions)
        if (runtimeSubscriptionFailed) {
          runtimeSubscriptionFailed = false
          loadInitialData()
        }
      } catch {
        subscriptions.forEach(unsubscribe => unsubscribe())
        runtimeSubscriptionFailed = true
        if (runtimeRetryTimer === null) {
          runtimeRetryTimer = window.setTimeout(() => {
            runtimeRetryTimer = null
            subscribeRuntimeEvents()
          }, 250)
        }
      }
    }

    subscribeRuntimeEvents()

    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return
      void loadProfiles({ silent: true, syncRuntimeState: true })
    }, PROFILE_LIST_FALLBACK_REFRESH_MS)

    return () => {
      disposed = true
      window.clearInterval(timer)
      if (silentReloadTimer !== null) {
        window.clearTimeout(silentReloadTimer)
      }
      if (runtimeRetryTimer !== null) {
        window.clearTimeout(runtimeRetryTimer)
      }
      runtimeUnsubscribers.forEach(unsubscribe => unsubscribe())
    }
  }, [])

  return {
    profiles,
    loading,
    proxies,
    groups,
    trashCount,
    consistencyMap,
    startingIds,
    stoppingIds,
    setStartingIds,
    setStoppingIds,
    updatePendingIds,
    updateProfilesState,
    mergeProfileState,
    updateProxiesState,
    loadProfiles,
    loadGroups,
    refreshTrashCount,
    refreshConsistency,
  }
}
