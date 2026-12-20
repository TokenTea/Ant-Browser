import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from '../../../../shared/components'
import { extractErrorMessage } from '../../../../shared/utils/errors'
import { isDirectProxyConfig } from '../../utils/proxyStatusDisplay'
import { EventsOn } from '../../../../wailsjs/runtime/runtime'
import {
  browserProxyBatchCheckIPHealth,
  browserProxyCheckIPHealth,
} from '../../api'
import type { ProxyIPHealthResult } from '../../types'
import { useProxySpeedStore, type ProxySpeedSource } from '../../proxySpeedStore'
import { ensureProxySpeedListener, recordProxySpeedResult, testProxySpeeds, testProxySpeedOnce } from '../../proxySpeedService'
import type { ProxyDisplayInfo } from './helpers'
import { readIPHealthCache, writeIPHealthCache, isProxySpeedResultFresh, toLatencyValue } from './storage'

interface UseProxyChecksOptions {
  proxies: ProxySpeedSource[]
}

function resolveErrorMessage(error: unknown, fallback: string): string {
  return extractErrorMessage(error, fallback)
}

// 测速结果统一存放在 useProxySpeedStore（全局唯一），本 hook 只负责展示派生与批量操作编排。
export function useProxyChecks({ proxies }: UseProxyChecksOptions) {
  const [testingAll, setTestingAll] = useState(false)
  const [ipHealthMap, setIPHealthMap] = useState<Record<string, ProxyIPHealthResult>>({})
  const [checkingIPHealthIds, setCheckingIPHealthIds] = useState<Set<string>>(new Set())
  const [checkingAllIPHealth, setCheckingAllIPHealth] = useState(false)
  const [ipHealthDetailOpen, setIPHealthDetailOpen] = useState(false)
  const [currentIPHealthDetail, setCurrentIPHealthDetail] = useState<ProxyIPHealthResult | null>(null)

  const ipHealthLoadedRef = useRef(false)
  const ipHealthMapRef = useRef<Record<string, ProxyIPHealthResult>>({})
  const checkingIPHealthIdsRef = useRef<Set<string>>(new Set())
  const persistTimerRef = useRef<number | null>(null)

  ipHealthMapRef.current = ipHealthMap
  checkingIPHealthIdsRef.current = checkingIPHealthIds

  const speedResults = useProxySpeedStore((state) => state.results)
  const testingIds = useProxySpeedStore((state) => state.testingIds)

  const { latencyMap, latencyEngineMap, latencyErrorMap } = useMemo(() => {
    const latency: Record<string, number> = {}
    const engine: Record<string, string> = {}
    const error: Record<string, string> = {}
    Object.entries(speedResults).forEach(([proxyId, result]) => {
      latency[proxyId] = toLatencyValue(result.ok, result.latencyMs, result.error)
      if (result.engine) engine[proxyId] = result.engine
      if (result.error) error[proxyId] = result.error
    })
    Object.keys(testingIds).forEach((proxyId) => { latency[proxyId] = -1 })
    return { latencyMap: latency, latencyEngineMap: engine, latencyErrorMap: error }
  }, [speedResults, testingIds])

  useEffect(() => {
    const store = useProxySpeedStore.getState()
    store.applyBackendResults(proxies, (testedAt) => isProxySpeedResultFresh(testedAt))
    if (proxies.length > 0) {
      store.prune(new Set(proxies.map((proxy) => proxy.proxyId)))
    }
  }, [proxies])

  useEffect(() => {
    ensureProxySpeedListener()
  }, [])

  useEffect(() => {
    const initial = readIPHealthCache()
    ipHealthLoadedRef.current = true
    ipHealthMapRef.current = initial
    setIPHealthMap(initial)
  }, [])

  useEffect(() => {
    if (!ipHealthLoadedRef.current) return
    if (persistTimerRef.current !== null) {
      window.clearTimeout(persistTimerRef.current)
    }
    persistTimerRef.current = window.setTimeout(() => {
      persistTimerRef.current = null
      writeIPHealthCache(ipHealthMapRef.current)
    }, 500)
    return () => {
      if (persistTimerRef.current !== null) {
        window.clearTimeout(persistTimerRef.current)
        persistTimerRef.current = null
      }
    }
  }, [ipHealthMap])

  useEffect(() => () => {
    if (ipHealthLoadedRef.current) {
      writeIPHealthCache(ipHealthMapRef.current)
    }
  }, [])

  useEffect(() => {
    const markBridgeFailure = (proxyIds: string[], message: string) => {
      Array.from(new Set(proxyIds.filter(Boolean))).forEach((proxyId) => {
        recordProxySpeedResult({ proxyId, ok: false, latencyMs: -1, error: message })
      })
    }
    const offFailed = EventsOn('proxy:bridge:failed', (data: { proxyId?: string; error?: string }) => {
      if (data.proxyId) markBridgeFailure([data.proxyId], data.error || '代理桥接启动失败')
    })
    const offDied = EventsOn('proxy:bridge:died', (data: { proxyIds?: string[]; error?: string }) => {
      markBridgeFailure(data.proxyIds || [], data.error || '代理桥接进程已退出')
    })
    return () => {
      offFailed()
      offDied()
    }
  }, [])

  const handleTestOne = useCallback(async (record: ProxyDisplayInfo) => {
    if (isDirectProxyConfig(record.proxyId, record.proxyConfig)) {
      toast.info('直连模式无需测速')
      return
    }
    const label = record.proxyName || record.proxyId
    const result = await testProxySpeedOnce(record.proxyId)
    if (!result.ok && result.error) {
      toast.error(`${label}：${result.error}`, undefined, {
        title: '代理测速失败',
        dedupeKey: `proxy:speed:${record.proxyId}`,
        persistent: false,
      })
    }
  }, [])

  const handleTestAll = useCallback(async (items: ProxyDisplayInfo[]) => {
    const testable = items.filter((proxy) => !isDirectProxyConfig(proxy.proxyId, proxy.proxyConfig))
    if (testable.length === 0) return
    setTestingAll(true)
    try {
      const results = await testProxySpeeds(testable.map((proxy) => proxy.proxyId))
      const failed = results.filter((result) => !result.ok).length
      if (failed > 0) {
        const reasonCounts = new Map<string, number>()
        results.forEach((result) => {
          if (result.ok || !result.error) return
          reasonCounts.set(result.error, (reasonCounts.get(result.error) || 0) + 1)
        })
        const topReason = Array.from(reasonCounts.entries()).sort((a, b) => b[1] - a[1])[0]
        const suffix = topReason ? `；主要原因：${topReason[0]}（${topReason[1]} 条）` : ''
        toast.error(`批量测速完成：${failed} 条失败，共 ${results.length} 条${suffix}`, undefined, {
          title: '批量测速存在失败',
          dedupeKey: 'proxy:speed:batch',
        })
      }
    } finally {
      setTestingAll(false)
    }
  }, [])

  const handleCheckOneIPHealth = useCallback(async (record: ProxyDisplayInfo) => {
    if (isDirectProxyConfig(record.proxyId, record.proxyConfig)) {
      toast.info('直连模式无需检测')
      return
    }
    if (checkingIPHealthIdsRef.current.has(record.proxyId)) return

    const label = record.proxyName || record.proxyId
    setCheckingIPHealthIds((prev) => new Set(prev).add(record.proxyId))
    try {
      const result = await browserProxyCheckIPHealth(record.proxyId)
      setIPHealthMap((prev) => ({ ...prev, [record.proxyId]: result }))
      if (!result.ok) {
        toast.error(`${label}：${result.error || '检测失败'}`, undefined, {
          title: '出口 IP 检测失败',
          dedupeKey: `proxy:ip:${record.proxyId}`,
          persistent: false,
        })
      }
    } catch (error) {
      toast.error(`${label}：${resolveErrorMessage(error, 'IP 健康检测失败')}`, undefined, {
        title: '出口 IP 检测失败',
        dedupeKey: `proxy:ip:${record.proxyId}`,
        persistent: false,
      })
    } finally {
      setCheckingIPHealthIds((prev) => {
        const next = new Set(prev)
        next.delete(record.proxyId)
        return next
      })
    }
  }, [])

  const handleCheckAllIPHealth = useCallback(async (items: ProxyDisplayInfo[]) => {
    const testable = items.filter((p) => !isDirectProxyConfig(p.proxyId, p.proxyConfig))
    if (testable.length === 0) return
    setCheckingAllIPHealth(true)

    const ids = testable.map((p) => p.proxyId)
    const idSet = new Set(ids)
    setCheckingIPHealthIds((prev) => new Set([...Array.from(prev), ...ids]))

    let pendingResults: Record<string, ProxyIPHealthResult> = {}
    let flushTimer: number | null = null

    const flushPending = () => {
      if (flushTimer !== null) {
        window.clearTimeout(flushTimer)
        flushTimer = null
      }
      const batchIds = Object.keys(pendingResults)
      if (batchIds.length === 0) return
      const batch = pendingResults
      pendingResults = {}
      setIPHealthMap((prev) => ({ ...prev, ...batch }))
      setCheckingIPHealthIds((prev) => {
        const next = new Set(prev)
        batchIds.forEach((id) => next.delete(id))
        return next
      })
    }

    const off = EventsOn('proxy:iphealth:result', (data: ProxyIPHealthResult) => {
      if (!data?.proxyId || !idSet.has(data.proxyId)) return
      pendingResults[data.proxyId] = data
      if (flushTimer === null) {
        flushTimer = window.setTimeout(flushPending, 100)
      }
    })

    try {
      const results = await browserProxyBatchCheckIPHealth(ids, 10)
      flushPending()
      setIPHealthMap((prev) => {
        const next = { ...prev }
        results.forEach((result) => {
          if (result?.proxyId && idSet.has(result.proxyId)) next[result.proxyId] = result
        })
        return next
      })
      const failed = results.filter((r) => !r.ok).length
      if (failed > 0) toast.info(`IP 健康检测完成：成功 ${results.length - failed}，失败 ${failed}`)
      else toast.success(`IP 健康检测完成：共 ${results.length} 条`)
    } catch (error) {
      flushPending()
      toast.error(resolveErrorMessage(error, '批量 IP 健康检测失败'), undefined, {
        title: '批量 IP 检测失败',
        dedupeKey: 'proxy:ip:batch',
      })
    } finally {
      flushPending()
      off()
      setCheckingIPHealthIds((prev) => {
        const next = new Set(prev)
        ids.forEach((id) => next.delete(id))
        return next
      })
      setCheckingAllIPHealth(false)
    }
  }, [])

  const openIPHealthDetail = useCallback((proxyId: string) => {
    const result = ipHealthMapRef.current[proxyId]
    if (!result) return
    setCurrentIPHealthDetail(result)
    setIPHealthDetailOpen(true)
  }, [])

  return {
    latencyMap,
    latencyEngineMap,
    latencyErrorMap,
    testingAll,
    ipHealthMap,
    checkingIPHealthIds,
    checkingAllIPHealth,
    ipHealthDetailOpen,
    setIPHealthDetailOpen,
    currentIPHealthDetail,
    setIPHealthMap,
    handleTestOne,
    handleTestAll,
    handleCheckOneIPHealth,
    handleCheckAllIPHealth,
    openIPHealthDetail,
  }
}