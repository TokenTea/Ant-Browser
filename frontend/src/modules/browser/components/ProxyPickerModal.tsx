import { Suspense, useEffect, useMemo, useState } from 'react'
import { AlertCircle, HeartPulse, Plus, RotateCcw, Search } from 'lucide-react'
import { lazyNamed } from '../../../routes/lazyNamed'
import { Button, Checkbox, ConfirmModal, Input, Modal, OverlayScrollArea, toast } from '../../../shared/components'
import { extractErrorMessage } from '../../../shared/utils/errors'
import type { BrowserProfile, BrowserProxy } from '../types'
import { fetchBrowserProfiles, fetchBrowserProxies, fetchBrowserProxyGroups, saveBrowserProxies } from '../api'
import { useProxySpeedFreshness } from '../proxySpeedFreshness'
import { isProxySpeedResultFresh } from '../pages/proxyPool/storage'
import { buildProxyUsageData, getProxyDeleteImpact } from '../pages/proxyPool/helpers'
import { useProxySpeedStore } from '../proxySpeedStore'
import { ensureProxySpeedListener, testProxySpeeds, testProxySpeedOnce } from '../proxySpeedService'
import { isChainProxyConfig, isDirectProxyConfig } from '../utils/proxyStatusDisplay'
import { ProxyEditModal } from './ProxyPickerModal.edit'
import { GroupItem, ProxyRow } from './ProxyPickerModal.rows'
import { ALL_GROUP, BATCH_TEST_CONCURRENCY, formatProxyConfigForDisplay, type SpeedResult } from './ProxyPickerModal.helpers'
import { ensureBuiltinDirectProxy } from '../utils/chainProxyParser'

const DIRECT_GROUP = '__direct_proxy__'
const CHAIN_GROUP = '__chain_proxies__'

const ProxyImportModal = lazyNamed(
  () => import('./ProxyImportModal'),
  'ProxyImportModal',
)

const ProxyChainModal = lazyNamed(
  () => import('../pages/proxyPool/ProxyChainModal'),
  'ProxyChainModal',
)

interface ProxyPickerModalProps {
  open: boolean
  currentProxyId: string
  title?: string
  profiles?: BrowserProfile[]
  onEditChain?: (proxy: BrowserProxy) => void
  onSelect: (proxy: BrowserProxy) => void
  onClose: () => void
  onProxyListUpdated?: (proxies: BrowserProxy[]) => void
  onProxyDeleted?: (deletedProxyId: string, nextProxies: BrowserProxy[]) => void
  onProxyTested?: (proxyId: string, result: SpeedResult) => void
}

export function ProxyPickerModal({
  open,
  currentProxyId,
  title = '从代理池选择',
  profiles: externalProfiles,
  onEditChain,
  onSelect,
  onClose,
  onProxyListUpdated,
  onProxyDeleted,
  onProxyTested,
}: ProxyPickerModalProps) {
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
  const speedResults = useProxySpeedStore(state => state.results)
  const testingIds = useProxySpeedStore(state => state.testingIds)
  const [editingProxy, setEditingProxy] = useState<BrowserProxy | null>(null)
  const [editingChain, setEditingChain] = useState<BrowserProxy | null>(null)
  const [savingChain, setSavingChain] = useState(false)
  const [editName, setEditName] = useState('')
  const [editConfig, setEditConfig] = useState('')
  const [editGroup, setEditGroup] = useState('')
  const [editDnsServers, setEditDnsServers] = useState('')
  const [savingEdit, setSavingEdit] = useState(false)
  const [deleteCandidate, setDeleteCandidate] = useState<BrowserProxy | null>(null)

  const effectiveProfiles = externalProfiles ?? internalProfiles

  const loadData = async (): Promise<BrowserProxy[]> => {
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
      setLoadError(extractErrorMessage(error, '加载代理列表失败'))
      return []
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (!open) return
    setSelectedGroup(ALL_GROUP)
    setSearch('')
    setUnoccupiedOnly(false)
    setEditingProxy(null)
    setEditingChain(null)
    setDeleteCandidate(null)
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

  const handleImported = async (newProxies: BrowserProxy[]) => {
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

  const handleEditClick = (proxy: BrowserProxy, e: React.MouseEvent) => {
    e.stopPropagation()
    if (isDirectProxyConfig(proxy.proxyId, proxy.proxyConfig)) return
    if (isChainProxyConfig(proxy.proxyConfig)) {
      if (onEditChain) {
        onEditChain(proxy)
        return
      }
      setEditingChain(proxy)
      return
    }
    setEditingProxy(proxy)
    setEditName(proxy.proxyName || '')
    setEditConfig(proxy.proxyConfig || '')
    setEditGroup(proxy.groupName || '')
    setEditDnsServers(proxy.dnsServers || '')
  }

  const closeEditModal = () => {
    setEditingProxy(null)
    setSavingEdit(false)
  }

  const handleSaveEdit = async () => {
    if (!editingProxy) return
    const nextName = editName.trim()
    if (!nextName) {
      toast.error('请输入代理名称', undefined, { title: '输入校验', persistent: false })
      return
    }

    const nextConfig = editConfig.trim()

    const nextProxies = allProxies.map(item =>
      item.proxyId === editingProxy.proxyId
        ? {
            ...item,
            proxyName: nextName,
            proxyConfig: nextConfig,
            groupName: editGroup.trim() || undefined,
            dnsServers: editDnsServers.trim() || undefined,
          }
        : item
    )

    setSavingEdit(true)
    try {
      await saveBrowserProxies(nextProxies)
      setAllProxies(nextProxies)
      onProxyListUpdated?.(nextProxies)
      if (editingProxy.proxyId === currentProxyId) {
        const updated = nextProxies.find(item => item.proxyId === currentProxyId)
        if (updated) onSelect(updated)
      }
      toast.success('代理已更新')
      closeEditModal()
    } catch (error: unknown) {
      toast.error(`${editingProxy.proxyName || editingProxy.proxyId}：${extractErrorMessage(error, '保存代理失败')}`, undefined, {
        title: '保存代理失败',
      })
    } finally {
      setSavingEdit(false)
    }
  }

  const handleSaveChain = async (payload: {
    proxyId?: string
    proxyName: string
    proxyConfig: string
    groupName?: string
  }) => {
    if (!payload.proxyId) return
    setSavingChain(true)
    try {
      const nextProxies = allProxies.map(item =>
        item.proxyId === payload.proxyId
          ? {
              ...item,
              proxyName: payload.proxyName,
              proxyConfig: payload.proxyConfig,
              groupName: payload.groupName,
            }
          : item
      )
      await saveBrowserProxies(nextProxies)
      setAllProxies(nextProxies)
      onProxyListUpdated?.(nextProxies)
      if (payload.proxyId === currentProxyId) {
        const updated = nextProxies.find(item => item.proxyId === currentProxyId)
        if (updated) onSelect(updated)
      }
      toast.success('代理链已更新')
      setEditingChain(null)
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '保存代理链失败'), undefined, { title: '保存代理链失败' })
    } finally {
      setSavingChain(false)
    }
  }

  const handleDeleteClick = (proxy: BrowserProxy, e: React.MouseEvent) => {
    e.stopPropagation()
    if (isDirectProxyConfig(proxy.proxyId, proxy.proxyConfig)) return
    setDeleteCandidate(proxy)
  }

  const deleteImpact = useMemo(() => {
    if (!deleteCandidate) return { affectedProfiles: [], affectedChains: [] }
    return getProxyDeleteImpact([deleteCandidate.proxyId], proxyUsageMap, proxyChainRefMap)
  }, [deleteCandidate, proxyUsageMap, proxyChainRefMap])

  const handleDeleteConfirm = async () => {
    if (!deleteCandidate) return
    const nextProxies = allProxies.filter(item => item.proxyId !== deleteCandidate.proxyId)
    try {
      await saveBrowserProxies(nextProxies)
      setAllProxies(nextProxies)
      onProxyListUpdated?.(nextProxies)
      onProxyDeleted?.(deleteCandidate.proxyId, nextProxies)
      toast.success('代理已删除')
      setDeleteCandidate(null)
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '删除代理失败'), undefined, { title: '删除代理失败' })
    }
  }

  const testableDisplayCount = useMemo(
    () => displayProxies.filter(item => !isDirectProxyConfig(item.proxy.proxyId, item.proxy.proxyConfig)).length,
    [displayProxies],
  )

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
        footer={
          <div className="flex w-full items-center justify-between gap-3">
            <span className="text-[12px] text-[#667085]">
              共 {displayProxies.length} 条，点击行即选中（测速失败的节点不可选，直连随时可用）
            </span>
            <Button variant="secondary" onClick={onClose}>
              关闭
            </Button>
          </div>
        }
      >
        <div className="flex flex-1 min-h-0">
          <OverlayScrollArea
            className="w-44 border-r border-[var(--color-border-default)] shrink-0 bg-[var(--color-bg-muted)]"
            viewportClassName="flex flex-col py-2"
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
            {groups.map(groupName => (
              <GroupItem
                key={groupName}
                label={groupName}
                active={selectedGroup === groupName}
                count={groupCounts.get(groupName) || 0}
                onClick={() => setSelectedGroup(groupName)}
              />
            ))}
            {groups.length === 0 && chainProxiesCount === 0 && (
              <p className="px-3 py-2 text-xs text-[var(--color-text-muted)]">暂无分组</p>
            )}
          </OverlayScrollArea>

          <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
            <div className="px-3 py-2 border-b border-[var(--color-border-default)] flex flex-wrap gap-2 items-center shrink-0">
              <Input
                leftIcon={<Search className="w-4 h-4" />}
                value={search}
                onChange={e => setSearch(e.target.value)}
                onClear={() => setSearch('')}
                placeholder="搜索代理名称或配置..."
                className="flex-1 min-w-[160px]"
              />
              <Checkbox
                checked={unoccupiedOnly}
                onChange={setUnoccupiedOnly}
                label="仅看未占用"
              />
              <Button variant="secondary" size="md" onClick={() => setImportOpen(true)}>
                <Plus className="w-3.5 h-3.5" />
                导入代理
              </Button>
              <Button
                variant="secondary"
                size="md"
                onClick={testAll}
                disabled={Object.keys(testingIds).length > 0 || testableDisplayCount === 0}
              >
                <HeartPulse className="w-3.5 h-3.5" />
                全部测速
              </Button>
            </div>

            <OverlayScrollArea className="flex-1 min-h-0">
              {loading ? (
                <div className="flex items-center justify-center h-32 text-sm text-[var(--color-text-muted)]">加载中...</div>
              ) : loadError ? (
                <div className="flex flex-col items-center justify-center gap-2.5 h-44 px-6 text-center">
                  <AlertCircle className="w-7 h-7 text-[#DC2626]" />
                  <div className="text-sm font-medium text-[var(--color-text-primary)]">加载代理列表失败</div>
                  <p className="text-xs text-[var(--color-text-muted)]">{loadError}</p>
                  <Button size="sm" variant="secondary" onClick={() => { void loadData() }}>
                    <RotateCcw className="w-3.5 h-3.5" />
                    重试
                  </Button>
                </div>
              ) : displayProxies.length === 0 ? (
                <div className="flex items-center justify-center h-32 text-sm text-[var(--color-text-muted)]">暂无代理</div>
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
                      onEdit={e => handleEditClick(item.proxy, e)}
                      onDelete={e => handleDeleteClick(item.proxy, e)}
                    />
                  )
                })
              )}
            </OverlayScrollArea>
          </div>
        </div>
      </Modal>

      <Suspense fallback={null}>
        {importOpen ? (
          <ProxyImportModal
            open={importOpen}
            onClose={() => setImportOpen(false)}
            existingProxies={allProxies}
            groups={groups}
            onImported={handleImported}
          />
        ) : null}
      </Suspense>

      <Suspense fallback={null}>
        {editingChain ? (
          <ProxyChainModal
            open={!!editingChain}
            editingChain={editingChain}
            proxies={allProxies}
            groups={groups}
            saving={savingChain}
            onClose={() => setEditingChain(null)}
            onSave={handleSaveChain}
          />
        ) : null}
      </Suspense>

      <ProxyEditModal
        open={!!editingProxy}
        editName={editName}
        editConfig={editConfig}
        editGroup={editGroup}
        editDnsServers={editDnsServers}
        saving={savingEdit}
        setEditName={setEditName}
        setEditConfig={setEditConfig}
        setEditGroup={setEditGroup}
        setEditDnsServers={setEditDnsServers}
        onClose={closeEditModal}
        onSave={handleSaveEdit}
      />
      <ConfirmModal
        open={!!deleteCandidate}
        onClose={() => setDeleteCandidate(null)}
        onConfirm={handleDeleteConfirm}
        title="删除代理"
        content={
          deleteCandidate ? (
            <div className="space-y-2 text-sm">
              <p>确定要删除代理「{deleteCandidate.proxyName || deleteCandidate.proxyId}」吗？</p>
              {(deleteImpact.affectedProfiles.length > 0 || deleteImpact.affectedChains.length > 0) ? (
                <div className="rounded-[6px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B] space-y-1.5">
                  {deleteImpact.affectedProfiles.length > 0 && (
                    <div>
                      <div className="font-medium">
                        受影响实例（{deleteImpact.affectedProfiles.length} 个）：
                      </div>
                      <div className="mt-0.5 text-[#B91C1C]">
                        {deleteImpact.affectedProfiles.slice(0, 8).map(p => p.profileName || p.profileId).join('、')}
                        {deleteImpact.affectedProfiles.length > 8 ? ` ...等 ${deleteImpact.affectedProfiles.length} 个` : ''}
                      </div>
                    </div>
                  )}
                  {deleteImpact.affectedChains.length > 0 && (
                    <div>
                      <div className="font-medium">
                        受影响代理链（{deleteImpact.affectedChains.length} 条）：
                      </div>
                      <div className="mt-0.5 text-[#B91C1C]">
                        {deleteImpact.affectedChains.slice(0, 8).map(c => c.proxyName || c.proxyId).join('、')}
                        {deleteImpact.affectedChains.length > 8 ? ` ...等 ${deleteImpact.affectedChains.length} 条` : ''}
                      </div>
                    </div>
                  )}
                  <p className="text-[#991B1B]">删除后这些实例将失去代理绑定需重选。</p>
                </div>
              ) : (
                <p className="text-xs text-[#667085]">当前无实例或代理链引用此节点，删除后不可恢复。</p>
              )}
            </div>
          ) : null
        }
        confirmText="确认删除"
        cancelText="取消"
        danger
      />
    </>
  )
}
