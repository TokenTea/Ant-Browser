import { useCallback, useEffect, useState, type RefObject } from 'react'
import { extractErrorMessage } from '../../../shared/utils/errors'
import { fetchBrowserProfiles, fetchGroups } from '../api'
import type { BrowserGroupWithCount, BrowserProfile } from '../types'
import { sortProfiles } from './QuickLaunchModal.helpers'

export function useQuickLaunchData(open: boolean, inputRef: RefObject<HTMLInputElement | null>) {
  const [profiles, setProfiles] = useState<BrowserProfile[]>([])
  const [groups, setGroups] = useState<BrowserGroupWithCount[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const loadData = useCallback(async (aliveRef?: { current: boolean }) => {
    setLoading(true)
    setError('')
    try {
      const [profilesResult, groupsResult] = await Promise.allSettled([
        fetchBrowserProfiles(),
        fetchGroups(),
      ])
      if (aliveRef && !aliveRef.current) return

      if (profilesResult.status === 'fulfilled') {
        setProfiles((profilesResult.value || []).slice().sort(sortProfiles))
      } else {
        setProfiles([])
        setError(extractErrorMessage(profilesResult.reason, '加载实例列表失败'))
      }

      setGroups(groupsResult.status === 'fulfilled' ? groupsResult.value || [] : [])
    } finally {
      if (!aliveRef || aliveRef.current) {
        setLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    if (!open) return

    const aliveRef = { current: true }
    let focusTimer: number | null = null

    void loadData(aliveRef).finally(() => {
      if (!aliveRef.current) return
      focusTimer = window.setTimeout(() => inputRef.current?.focus(), 0)
    })

    return () => {
      aliveRef.current = false
      if (focusTimer !== null) {
        window.clearTimeout(focusTimer)
      }
    }
  }, [inputRef, loadData, open])

  const reload = useCallback(() => {
    void loadData()
  }, [loadData])

  return { profiles, groups, loading, error, reload }
}
