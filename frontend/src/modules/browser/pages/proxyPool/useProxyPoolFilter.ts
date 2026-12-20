import { useDeferredValue, useMemo } from 'react'
import type { SortOrder } from '../../../../shared/components/Table'
import type { BrowserProfile, ProxyIPHealthResult } from '../../types'
import { isDirectProxyConfig } from '../../utils/proxyStatusDisplay'
import type { ProxyDisplayInfo } from './helpers'

interface UseProxyPoolFilterOptions {
  displayList: ProxyDisplayInfo[]
  filterProtocol: string
  filterKeyword: string
  filterGroup: string
  filterAvailableOnly: boolean
  filterUnoccupiedOnly?: boolean
  proxyUsageMap?: Map<string, BrowserProfile[]>
  sortColumn: string
  sortOrder: SortOrder
  latencyMap: Record<string, number>
  ipHealthMap: Record<string, ProxyIPHealthResult>
}

const zhCNCollator = new Intl.Collator('zh-CN')
const compareText = (a: string, b: string) => zhCNCollator.compare(a, b)

function getLatencySortTuple(
  latencyMap: Record<string, number>,
  proxy: ProxyDisplayInfo,
): [number, number] {
  if (isDirectProxyConfig(proxy.proxyId, proxy.proxyConfig)) {
    return [6, Number.MAX_SAFE_INTEGER]
  }
  const latency = latencyMap[proxy.proxyId]
  if (latency === undefined) return [5, Number.MAX_SAFE_INTEGER]
  if (latency === -1) return [1, Number.MAX_SAFE_INTEGER]
  if (latency === -2) return [2, Number.MAX_SAFE_INTEGER]
  if (latency === -3) return [3, Number.MAX_SAFE_INTEGER]
  if (latency === -4) return [4, Number.MAX_SAFE_INTEGER]
  return [0, latency]
}

function isProxyAvailable(
  proxy: ProxyDisplayInfo,
  latencyMap: Record<string, number>,
  ipHealthMap: Record<string, ProxyIPHealthResult>,
) {
  if (isDirectProxyConfig(proxy.proxyId, proxy.proxyConfig)) {
    return true
  }
  const latency = latencyMap[proxy.proxyId]
  const speedAvailable = typeof latency === 'number' && latency >= 0
  const ipHealth = ipHealthMap[proxy.proxyId]
  return speedAvailable || Boolean(ipHealth?.ok)
}

function isProxyUnoccupied(
  proxy: ProxyDisplayInfo,
  proxyUsageMap?: Map<string, BrowserProfile[]>,
) {
  if (isDirectProxyConfig(proxy.proxyId, proxy.proxyConfig)) {
    return false
  }
  return (proxyUsageMap?.get(proxy.proxyId)?.length ?? 0) === 0
}

function compareByColumn(
  latencyMap: Record<string, number>,
  a: ProxyDisplayInfo,
  b: ProxyDisplayInfo,
  column: string,
) {
  switch (column) {
    case 'proxyName':
      return compareText(a.proxyName || '', b.proxyName || '')
    case 'groupName':
      return compareText(a.groupName || '', b.groupName || '')
    case 'type':
      return compareText(a.type || '', b.type || '')
    case 'server':
      return compareText(a.server || '', b.server || '')
    case 'port':
      return (a.port || 0) - (b.port || 0)
    case 'latency': {
      const [rankA, valA] = getLatencySortTuple(latencyMap, a)
      const [rankB, valB] = getLatencySortTuple(latencyMap, b)
      if (rankA !== rankB) return rankA - rankB
      if (valA !== valB) return valA - valB
      return compareText(a.proxyName || '', b.proxyName || '')
    }
    default:
      return 0
  }
}

export function useProxyPoolFilter(options: UseProxyPoolFilterOptions) {
  const {
    displayList,
    filterProtocol,
    filterKeyword,
    filterGroup,
    filterAvailableOnly,
    filterUnoccupiedOnly = false,
    proxyUsageMap,
    sortColumn,
    sortOrder,
    latencyMap,
    ipHealthMap,
  } = options

  const deferredKeyword = useDeferredValue(filterKeyword)

  const protocolOptions = useMemo(
    () => ['all', ...Array.from(new Set(displayList.map(p => p.type).filter(t => t !== '-')))],
    [displayList],
  )

  const filteredList = useMemo(() => {
    const keyword = deferredKeyword.toLowerCase()
    const filtered = displayList.filter(p => {
      const matchProtocol = filterProtocol === 'all' || p.type === filterProtocol
      const matchKeyword = !keyword || p.proxyName.toLowerCase().includes(keyword) || p.server.toLowerCase().includes(keyword)
      const matchGroup = filterGroup === 'all' || p.groupName === filterGroup
      const matchAvailable = !filterAvailableOnly || isProxyAvailable(p, latencyMap, ipHealthMap)
      const matchUnoccupied = !filterUnoccupiedOnly || isProxyUnoccupied(p, proxyUsageMap)
      return matchProtocol && matchKeyword && matchGroup && matchAvailable && matchUnoccupied
    })

    if (!sortColumn || !sortOrder) return filtered
    return [...filtered].sort((a, b) => {
      const cmp = compareByColumn(latencyMap, a, b, sortColumn)
      return sortOrder === 'asc' ? cmp : -cmp
    })
  }, [
    displayList,
    filterProtocol,
    deferredKeyword,
    filterGroup,
    filterAvailableOnly,
    filterUnoccupiedOnly,
    proxyUsageMap,
    sortColumn,
    sortOrder,
    latencyMap,
    ipHealthMap,
  ])

  return { protocolOptions, filteredList }
}
