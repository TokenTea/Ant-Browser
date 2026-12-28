import { Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, HeartPulse, Inbox, Plus, RotateCcw, Search } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { lazyNamed } from '../../../routes/lazyNamed'
import { Button, Checkbox, Input, Modal, OverlayScrollArea, Skeleton, toast } from '../../../shared/components'
import { extractErrorMessage } from '../../../shared/utils/errors'
import { useLayoutStore } from '../../../store/layoutStore'
import type { BrowserProfile, BrowserProxy } from '../types'
import { fetchBrowserProfiles, fetchBrowserProxies, fetchBrowserProxyGroups } from '../api'
import { useProxySpeedFreshness } from '../proxySpeedFreshness'
import { isProxySpeedResultFresh } from '../pages/proxyPool/storage'
import { buildProxyUsageData } from '../pages/proxyPool/helpers'
import { useProxySpeedStore } from '../proxySpeedStore'
import { ensureProxySpeedListener, testProxySpeeds, testProxySpeedOnce } from '../proxySpeedService'
import { isChainProxyConfig, isDirectProxyConfig } from '../utils/proxyStatusDisplay'
import { GroupItem, ProxyRow } from './ProxyPickerModal.rows'
import { ALL_GROUP, BATCH_TEST_CONCURRENCY, formatProxyConfigForDisplay, type SpeedResult } from './ProxyPickerModal.helpers'
import { ensureBuiltinDirectProxy } from '../utils/chainProxyParser'

const DIRECT_GROUP = '__direct_proxy__'
const CHAIN_GROUP = '__chain_proxies__'

const ProxyImportModal = lazyNamed(
  () => import('./ProxyImportModal'),
  'ProxyImportModal',
)

interface ProxyPickerModalProps {
  open: boolean
  currentProxyId: string
  title?: string
  profiles?: BrowserProfile[]
  /** @deprecated 行内编辑已迁至代理池管理页，保留兼容并行调用方 */
  onEditChain?: (proxy: BrowserProxy) => void
  onSelect: (proxy: BrowserProxy) => void
  onClose: () => void
  onProxyListUpdated?: (proxies: BrowserProxy[]) => void
  /** @deprecated 行内删除已迁至代理池管理页，保留兼容并行调用方 */
  onProxyDeleted?: (deletedProxyId: string, nextProxies: BrowserProxy[]) => void
  onProxyTested?: (proxyId: string, result: SpeedResult) => void
}

export function ProxyPickerModal({
  open,
  currentProxyId,
  title = '从代理池选择',
  profiles: externalProfiles,
  onEditChain: _onEditChain,
  onSelect,
  onClose,
  onProxyListUpdated,
  onProxyDeleted: _onProxyDeleted,
  onProxyTested,
}: ProxyPickerModalProps) {
  const navigate = useNavigate()
  const requestNavigation = useLayoutStore(state => state.requestNavigation)
  const { now, speedResultMaxAgeMs } = useProxySpeedFreshness(open)
  const [groups, setGroups] = useState<string[]>([])
  const [allProxies, setAllProxies] = useState<BrowserProxy[]>([])
  const [internalProfiles, setInternalProfiles] = useState<BrowserProfile[]>([])
  const [selectedGroup, setSelectedGroup] = useState<string>(ALL_GROUP)
  const [search, setSearch] = useState('')
  const [unoccupiedOnly, setUnoccupiedOnly] = useState(false)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [importOpen, setImportOpen] = useState(false)
  const [importMounted, setImportMounted] = useState(false)
  const openRef = useRef(open)
  openRef.current = open
  const loadSeqRef = useRef(0)
  const speedResults = useProxySpeedStore(state => state.results)
  const testingIds = useProxySpeedStore(state => state.testingIds)

  const effectiveProfiles = externalProfiles ?? internalProfiles

  const loadData = async (): Promise<BrowserProxy[]> => {
    const requestSeq = ++loadSeqRef.current
    setLoading(true)
    setLoadError('')
    try {
      const profilesPromise = externalProfiles
        ? Promise.resolve(externalProfiles)
        : fetchBrowserProfiles().catch((err: unknown) => {
            console.warn('加载实例列表用于代理占用统计失败:', err)
            return [] as BrowserProfile[]
          })
      const [groupList, proxyList, profileList] = await Promise.all([
        fetchBrowserProxyGroups(),
        fetchBrowserProxies(),
        profilesPromise,
      ])
      if (!openRef.current || loadSeqRef.current !== requestSeq) {
        return []
      }
      const nextProxies = ensureBuiltinDirectProxy(proxyList)
      setGroups(groupList)
      setAllProxies(nextProxies)
      if (!externalProfiles) {
        setInternalProfiles(profileList)
      }
      onProxyListUpdated?.(nextProxies)
      useProxySpeedStore.getState().applyBackendResults(nextProxies, (testedAt) => isProxySpeedResultFresh(testedAt))
      return nextProxies
    } catch (error: unknown) {
      if (!openRef.current || loadSeqRef.current !== requestSeq) {
        return []
      }
      setLoadError(extractErrorMessage(error, '加载代理列表失败'))
      return []
    } finally {
      if (loadSeqRef.current === requestSeq) {
        setLoading(false)
      }
    }
  }

  useEffect(() => {
    if (!open) {
      loadSeqRef.current += 1
      setLoading(false)
      setImportOpen(false)
      setImportMounted(false)
      return
    }
    setSelectedGroup(ALL_GROUP)
    setSearch('')
    setUnoccupiedOnly(false)
    ensureProxySpeedListener()
    void loadData()
  }, [open])

  // 弹窗常开时，后台调度器测出的新结果不会触发列表重拉，这里周期性同步一次，
  // 避免"后端已经测出结果、界面一直显示未测"。
  useEffect(() => {
    if (!open) return
    const timer = window.setInterval(() => {
      void fetchBrowserProxies()
        .then(list => {
          if (!openRef.current) return
          const nextProxies = ensureBuiltinDirectProxy(list)
          useProxySpeedStore
            .getState()
            .applyBackendResults(nextProxies, testedAt => isProxySpeedResultFresh(testedAt))
        })
        .catch((err: unknown) => {
          console.warn('同步代理测速结果失败:', err)
        })
    }, 20_000)
    return () => window.clearInterval(timer)
  }, [open])

  const getFreshSpeedResult = (proxy: BrowserProxy): SpeedResult | undefined => {
    const result = speedResults[proxy.proxyId]
    if (!result || !isProxySpeedResultFresh(result.testedAt, now, speedResultMaxAgeMs)) return undefined
    return result
  }

  const { proxyUsageMap, proxyChainRefMap } = useMemo(
    () => buildProxyUsageData(effectiveProfiles, allProxies),
    [effectiveProfiles, allProxies],
  )

  const chainProxiesCount = useMemo(
    () => allProxies.filter(proxy => isChainProxyConfig(proxy.proxyConfig)).length,
    [allProxies],
  )

  const displayProxies = useMemo(() => {
    let list = allProxies
    if (selectedGroup === DIRECT_GROUP) {
      list = list.filter(proxy => isDirectProxyConfig(proxy.proxyId, proxy.proxyConfig))
    } else if (selectedGroup === CHAIN_GROUP) {
      list = list.filter(proxy => isChainProxyConfig(proxy.proxyConfig))
    } else if (selectedGroup !== ALL_GROUP) {
      list = list.filter(proxy => proxy.groupName === selectedGroup)
    }
    if (unoccupiedOnly) {
      list = list.filter(proxy => {
        if (isDirectProxyConfig(proxy.proxyId, proxy.proxyConfig)) return true
        return (proxyUsageMap.get(proxy.proxyId)?.length || 0) === 0
      })
    }
    if (search.trim()) {
      const query = search.trim().toLowerCase()
      list = list.filter(proxy =>
        (proxy.proxyName || '').toLowerCase().includes(query) ||
        (proxy.proxyConfig || '').toLowerCase().includes(query) ||
        (proxy.groupName || '').toLowerCase().includes(query)
      )
    }

    const getSortTuple = (proxy: BrowserProxy): [number, number, string] => {
      // 最先判断直连，确保直连绝不因 0ms 占据 rank 0 首位
      if (isDirectProxyConfig(proxy.proxyId, proxy.proxyConfig)) {
        return [2, Number.MAX_SAFE_INTEGER, proxy.proxyName || '']
      }
      const result = getFreshSpeedResult(proxy)
      if (result?.ok && result.latencyMs >= 0) {
        return [0, result.latencyMs, proxy.proxyName || '']
      }
      if (result && !result.ok) {
        return [3, Number.MAX_SAFE_INTEGER, proxy.proxyName || '']
      }
      return [4, Number.MAX_SAFE_INTEGER, proxy.proxyName || '']
    }

    return [...list]
      .sort((a, b) => {
        const [rankA, latencyA, nameA] = getSortTuple(a)
        const [rankB, latencyB, nameB] = getSortTuple(b)
        if (rankA !== rankB) return rankA - rankB
        if (latencyA !== latencyB) return latencyA - latencyB
        return nameA.localeCompare(nameB, 'zh-CN')
      })
      .map(proxy => ({
        proxy,
        displayConfig: formatProxyConfigForDisplay(proxy.proxyConfig, allProxies),
      }))
  }, [selectedGroup, unoccupiedOnly, search, allProxies, proxyUsageMap, speedResults, now, speedResultMaxAgeMs])

  const groupCounts = useMemo(() => {
    const counts = new Map<string, number>()
    allProxies.forEach(proxy => {
      const key = proxy.groupName || ''
      counts.set(key, (counts.get(key) || 0) + 1)
    })
    return counts
  }, [allProxies])

  const testOne = async (proxyId: string, e: React.MouseEvent) => {
    e.stopPropagation()
    const target = allProxies.find(p => p.proxyId === proxyId)
    if (isDirectProxyConfig(proxyId, target?.proxyConfig) || testingIds[proxyId]) return
    const result = await testProxySpeedOnce(proxyId)
    onProxyTested?.(proxyId, result)
  }

  const testAll = async () => {
    const ids = displayProxies
      .filter(item => !isDirectProxyConfig(item.proxy.proxyId, item.proxy.proxyConfig))
      .map(item => item.proxy.proxyId)
    if (ids.length === 0) return
    const results = await testProxySpeeds(ids, BATCH_TEST_CONCURRENCY)
    results.forEach(result => onProxyTested?.(result.proxyId, result))
  }

  const handleOpenImport = () => {
    setImportMounted(true)
    setImportOpen(true)
  }

  const handleImported = async (newProxies: BrowserProxy[]) => {
    setImportOpen(false)
    setImportMounted(false)
    const refreshed = await loadData()
    if (newProxies.length === 1) {
      const targetProxyId = newProxies[0]?.proxyId
      if (!targetProxyId) return
      const selected = refreshed.find(proxy => proxy.proxyId === targetProxyId)
      if (!selected) return
      onSelect(selected)
      onClose()
      return
    }

    if (newProxies.length > 1) {
      const importedGroup = newProxies
        .map(item => (item.groupName || '').trim())
        .find(Boolean)
      setSearch('')
      if (importedGroup) {
        setSelectedGroup(importedGroup)
      } else {
        setSelectedGroup(ALL_GROUP)
      }
      toast.info(`已导入 ${newProxies.length} 个节点，请在列表中选择目标节点`)
    }
  }

  const testableDisplayCount = useMemo(
    () => displayProxies.filter(item => !isDirectProxyConfig(item.proxy.proxyId, item.proxy.proxyConfig)).length,
    [displayProxies],
  )

  const hasActiveFilters = Boolean(search.trim()) || unoccupiedOnly || selectedGroup !== ALL_GROUP

  const handleClearFilters = () => {
    setSearch('')
    setUnoccupiedOnly(false)
    setSelectedGroup(ALL_GROUP)
  }

  const handleManageProxyPool = () => {
    onClose()
    requestNavigation(() => navigate('/browser/proxy-pool'))
  }

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title={title}
        size="lg"
        height="min(600px, 84vh)"
        noPadding
        bodyClassName="overflow-hidden flex flex-col"
        subheader={
          <div className="flex items-center gap-2.5">
            <Input
              leftIcon={<Search className="w-4 h-4" />}
              value={search}
              onChange={e => setSearch(e.target.value)}
              onClear={() => setSearch('')}
              placeholder="搜索代理名称、地址或分组..."
              className="flex-1 min-w-0"
            />
            <Checkbox
              checked={unoccupiedOnly}
              onChange={setUnoccupiedOnly}
              label="仅看未占用"
              className="shrink-0"
            />
            <Button variant="secondary" size="md" onClick={handleOpenImport} className="shrink-0">
              <Plus className="w-3.5 h-3.5" />
              导入代理
            </Button>
            <Button
              variant="secondary"
              size="md"
              onClick={testAll}
              disabled={Object.keys(testingIds).length > 0 || testableDisplayCount === 0}
              className="shrink-0"
            >
              <HeartPulse className="w-3.5 h-3.5" />
              全部测速
            </Button>
          </div>
        }
        footer={
          <div className="flex w-full items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <Button variant="ghost" size="sm" onClick={handleManageProxyPool} className="shrink-0">
                管理代理池 →
              </Button>
              <span className="h-4 w-px bg-[var(--color-border-muted)] shrink-0" aria-hidden="true" />
              <span className="font-mono-data text-[12px] text-[#667085] truncate">
                {displayProxies.length} 条可选 · 点击行即选中
              </span>
            </div>
            <Button variant="secondary" onClick={onClose}>
              关闭
            </Button>
          </div>
        }
      >
        <div className="flex flex-1 min-h-0">
          <OverlayScrollArea
            className="w-[176px] shrink-0 border-r border-[var(--color-border-muted)] bg-[var(--color-bg-shell)]"
            viewportClassName="flex flex-col gap-0.5 px-2 py-2.5"
          >
            <GroupItem label="全部" active={selectedGroup === ALL_GROUP} count={allProxies.length} onClick={() => setSelectedGroup(ALL_GROUP)} />
            <GroupItem
              label={'\u4e0d\u4f7f\u7528\u4ee3\u7406'}
              active={selectedGroup === DIRECT_GROUP}
              count={allProxies.some(proxy => isDirectProxyConfig(proxy.proxyId, proxy.proxyConfig)) ? 1 : 0}
              onClick={() => {
                setSelectedGroup(DIRECT_GROUP)
                setSearch('')
              }}
            />
            {chainProxiesCount > 0 && (
              <GroupItem
                label="多跳代理链"
                active={selectedGroup === CHAIN_GROUP}
                count={chainProxiesCount}
                onClick={() => setSelectedGroup(CHAIN_GROUP)}
              />
            )}
            <div className="my-2 border-t border-[var(--color-border-muted)]" />
            <div className="px-2.5 pb-1 text-[12px] font-medium text-[#667085]">分组</div>
            {groups.map(groupName => (
              <GroupItem
                key={groupName}
                label={groupName}
                active={selectedGroup === groupName}
                count={groupCounts.get(groupName) || 0}
                onClick={() => setSelectedGroup(groupName)}
              />
            ))}
            {groups.length === 0 && (
              <p className="px-2.5 py-1.5 text-[12px] text-[#667085]">暂无分组</p>
            )}
          </OverlayScrollArea>

          <OverlayScrollArea className="flex-1 min-h-0 bg-[#FFFFFF]">
            {loading ? (
              <div className="divide-y divide-[var(--color-border-muted)]" role="status" aria-busy="true" aria-label="加载代理列表">
                {Array.from({ length: 6 }).map((_, index) => (
                  <div key={`proxy-picker-skeleton-${index}`} className="flex items-center gap-3 px-4 py-2.5">
                    <div className="flex-1 min-w-0 space-y-2">
                      <div className="flex items-center gap-2">
                        <Skeleton className="h-3.5 w-32" />
                        <Skeleton className="h-3.5 w-12" />
                      </div>
                      <div className="flex items-center gap-3">
                        <Skeleton className="h-3 w-48" />
                        <Skeleton className="h-3 w-20 ml-auto" />
                      </div>
                    </div>
                    <Skeleton className="h-3.5 w-14 shrink-0" />
                    <Skeleton className="h-7 w-7 shrink-0 rounded-[4px]" />
                    <span className="w-4 shrink-0" />
                  </div>
                ))}
              </div>
            ) : loadError ? (
              <div className="flex flex-col items-center justify-center gap-2.5 h-full min-h-[260px] px-6 text-center">
                <AlertCircle className="w-7 h-7 text-[#DC2626]" />
                <div className="text-[14px] font-medium text-[#101828]">加载代理列表失败</div>
                <p className="text-[12px] text-[#667085] max-w-sm break-words">{loadError}</p>
                <Button size="sm" variant="secondary" onClick={() => { void loadData() }}>
                  <RotateCcw className="w-3.5 h-3.5" />
                  重试
                </Button>
              </div>
            ) : displayProxies.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-3 h-full min-h-[260px] px-6 text-center">
                <Inbox className="w-8 h-8 stroke-[1.5] text-[#98A2B3]" />
                <div className="space-y-1">
                  <div className="text-[14px] font-medium text-[#101828]">
                    {hasActiveFilters ? '没有匹配的代理节点' : '代理池暂无节点'}
                  </div>
                  <p className="text-[12px] text-[#667085]">
                    {hasActiveFilters ? '可尝试清空当前搜索、分组或未占用筛选条件' : '导入 Clash 订阅或单条代理配置后即可在此选择'}
                  </p>
                </div>
                {hasActiveFilters ? (
                  <Button size="sm" variant="secondary" onClick={handleClearFilters}>
                    <RotateCcw className="w-3.5 h-3.5" />
                    清空筛选
                  </Button>
                ) : (
                  <Button size="sm" variant="secondary" onClick={handleOpenImport}>
                    <Plus className="w-3.5 h-3.5" />
                    导入代理
                  </Button>
                )}
              </div>
            ) : (
              displayProxies.map(item => {
                const isDirect = isDirectProxyConfig(item.proxy.proxyId, item.proxy.proxyConfig)
                const speedResult = getFreshSpeedResult(item.proxy)
                const unavailable = !isDirect && !!speedResult && !speedResult.ok
                return (
                  <ProxyRow
                    key={item.proxy.proxyId}
                    proxy={item.proxy}
                    selected={item.proxy.proxyId === currentProxyId}
                    testing={!!testingIds[item.proxy.proxyId]}
                    speedResult={speedResult}
                    displayConfig={item.displayConfig}
                    boundProfiles={proxyUsageMap.get(item.proxy.proxyId) || []}
                    chainRefs={proxyChainRefMap.get(item.proxy.proxyId) || []}
                    unavailable={unavailable}
                    onSelect={() => {
                      if (unavailable) {
                        toast.error(`${item.proxy.proxyName || item.proxy.proxyId} 测速失败，已被标记为不可用；请先测速恢复后再选择`, undefined, {
                          title: '代理暂不可用',
                          persistent: false,
                        })
                        return
                      }
                      onSelect(item.proxy)
                      onClose()
                    }}
                    onTest={e => testOne(item.proxy.proxyId, e)}
                  />
                )
              })
            )}
          </OverlayScrollArea>
        </div>
      </Modal>

      <Suspense fallback={null}>
        {importMounted ? (
          <ProxyImportModal
            open={importOpen}
            onClose={() => setImportOpen(false)}
            existingProxies={allProxies}
            groups={groups}
            onImported={handleImported}
          />
        ) : null}
      </Suspense>
    </>
  )
}
