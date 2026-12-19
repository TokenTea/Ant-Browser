import { Suspense, useEffect, useMemo, useState } from 'react'
import { AlertCircle, Plus, RotateCcw, Search, Wifi } from 'lucide-react'
import { lazyNamed } from '../../../routes/lazyNamed'
import { Button, ConfirmModal, Input, Modal, toast } from '../../../shared/components'
import { extractErrorMessage } from '../../../shared/utils/errors'
import type { BrowserProxy } from '../types'
import { fetchBrowserProxies, fetchBrowserProxyGroups, saveBrowserProxies } from '../api'
import { useProxySpeedFreshness } from '../proxySpeedFreshness'
import { isProxySpeedResultFresh } from '../pages/proxyPool/storage'
import { useProxySpeedStore } from '../proxySpeedStore'
import { ensureProxySpeedListener, testProxySpeeds, testProxySpeedOnce } from '../proxySpeedService'
import { ProxyEditModal } from './ProxyPickerModal.edit'
import { GroupItem, ProxyRow } from './ProxyPickerModal.rows'
import { ALL_GROUP, BATCH_TEST_CONCURRENCY, DIRECT_PROXY_ID, formatProxyConfigForDisplay, type SpeedResult } from './ProxyPickerModal.helpers'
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
  onSelect: (proxy: BrowserProxy) => void
  onClose: () => void
  onProxyListUpdated?: (proxies: BrowserProxy[]) => void
  onProxyDeleted?: (deletedProxyId: string, nextProxies: BrowserProxy[]) => void
  onProxyTested?: (proxyId: string, result: SpeedResult) => void
}

export function ProxyPickerModal({ open, currentProxyId, title = '从代理池选择', onSelect, onClose, onProxyListUpdated, onProxyDeleted, onProxyTested }: ProxyPickerModalProps) {
  const { now, speedResultMaxAgeMs } = useProxySpeedFreshness(open)
  const [groups, setGroups] = useState<string[]>([])
  const [allProxies, setAllProxies] = useState<BrowserProxy[]>([])
  const [selectedGroup, setSelectedGroup] = useState<string>(ALL_GROUP)
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [importOpen, setImportOpen] = useState(false)
  const speedResults = useProxySpeedStore(state => state.results)
  const testingIds = useProxySpeedStore(state => state.testingIds)
  const [editingProxy, setEditingProxy] = useState<BrowserProxy | null>(null)
  const [editName, setEditName] = useState('')
  const [editConfig, setEditConfig] = useState('')
  const [editGroup, setEditGroup] = useState('')
  const [editDnsServers, setEditDnsServers] = useState('')
  const [savingEdit, setSavingEdit] = useState(false)
  const [deleteCandidate, setDeleteCandidate] = useState<BrowserProxy | null>(null)


  const loadData = async (): Promise<BrowserProxy[]> => {
    setLoading(true)
    setLoadError('')
    try {
      const [groupList, proxyList] = await Promise.all([
        fetchBrowserProxyGroups(),
        fetchBrowserProxies(),
      ])
      const nextProxies = ensureBuiltinDirectProxy(proxyList)
      setGroups(groupList)
      setAllProxies(nextProxies)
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
    setEditingProxy(null)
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
        .catch(() => {
          // 同步失败不打扰用户，下一轮继续。
        })
    }, 20_000)
    return () => window.clearInterval(timer)
  }, [open])

  const getFreshSpeedResult = (proxy: BrowserProxy): SpeedResult | undefined => {
    const result = speedResults[proxy.proxyId]
    if (!result || !isProxySpeedResultFresh(result.testedAt, now, speedResultMaxAgeMs)) return undefined
    return result
  }

  const chainProxiesCount = useMemo(
    () => allProxies.filter(proxy => (proxy.proxyConfig || '').trim().toLowerCase().startsWith('chain://')).length,
    [allProxies],
  )

  const displayProxies = useMemo(() => {
    let list = allProxies
    if (selectedGroup === DIRECT_GROUP) {
      list = list.filter(proxy => proxy.proxyId === DIRECT_PROXY_ID)
    } else if (selectedGroup === CHAIN_GROUP) {
      list = list.filter(proxy => (proxy.proxyConfig || '').trim().toLowerCase().startsWith('chain://'))
    } else if (selectedGroup !== ALL_GROUP) {
      list = list.filter(proxy => proxy.groupName === selectedGroup)
    }
    if (search.trim()) {
      const query = search.trim().toLowerCase()
      list = list.filter(proxy =>
        (proxy.proxyName || '').toLowerCase().includes(query) ||
        (proxy.proxyConfig || '').toLowerCase().includes(query)
      )
    }

    const getSortTuple = (proxy: BrowserProxy): [number, number, string] => {
      const result = getFreshSpeedResult(proxy)

      if (result?.ok && result.latencyMs >= 0) {
        return [0, result.latencyMs, proxy.proxyName || '']
      }
      if (proxy.proxyConfig === 'direct://') {
        return [2, Number.MAX_SAFE_INTEGER, proxy.proxyName || '']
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
  }, [selectedGroup, search, allProxies, speedResults, now, speedResultMaxAgeMs])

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
    if (testingIds[proxyId]) return
    const result = await testProxySpeedOnce(proxyId)
    onProxyTested?.(proxyId, result)
  }

  const testAll = async () => {
    const ids = displayProxies.map(item => item.proxy.proxyId).filter(id => id !== DIRECT_PROXY_ID)
    if (ids.length === 0) return
    const results = await testProxySpeeds(ids, BATCH_TEST_CONCURRENCY)
    results.forEach(result => onProxyTested?.(result.proxyId, result))
  }

  const handleImported = async (newProxies: BrowserProxy[]) => {
    const refreshed = await loadData()
    const targetProxyId = newProxies[newProxies.length - 1]?.proxyId
    if (!targetProxyId) return
    const selected = refreshed.find(proxy => proxy.proxyId === targetProxyId)
    if (!selected) return
    onSelect(selected)
    onClose()
  }

  const handleEditClick = (proxy: BrowserProxy, e: React.MouseEvent) => {
    e.stopPropagation()
    if (proxy.proxyId === DIRECT_PROXY_ID) return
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

  const handleDeleteClick = (proxy: BrowserProxy, e: React.MouseEvent) => {
    e.stopPropagation()
    if (proxy.proxyId === DIRECT_PROXY_ID) return
    setDeleteCandidate(proxy)
  }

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

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title={title}
        size="lg"
        height="min(580px, 84vh)"
        noPadding
        footer={
          <div className="flex w-full items-center justify-between gap-3">
            <span className="text-[12px] text-[#667085]">
              共 {displayProxies.length} 条，点击行即选中（测速失败的节点不可选）
            </span>
            <Button variant="secondary" onClick={onClose}>
              关闭
            </Button>
          </div>
        }
      >
        <div className="flex h-full min-h-0">
          <div className="w-44 border-r border-[var(--color-border-default)] flex flex-col py-2 overflow-y-auto shrink-0 bg-[var(--color-bg-muted)]">
            <GroupItem label="全部" active={selectedGroup === ALL_GROUP} count={allProxies.length} onClick={() => setSelectedGroup(ALL_GROUP)} />
            <GroupItem
              label={'\u4e0d\u4f7f\u7528\u4ee3\u7406'}
              active={selectedGroup === DIRECT_GROUP}
              count={allProxies.some(proxy => proxy.proxyId === DIRECT_PROXY_ID) ? 1 : 0}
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
          </div>

          <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
            <div className="px-3 py-2 border-b border-[var(--color-border-default)] flex gap-2 items-center shrink-0">
              <Input
                leftIcon={<Search className="w-4 h-4" />}
                value={search}
                onChange={e => setSearch(e.target.value)}
                onClear={() => setSearch('')}
                placeholder="搜索代理名称或配置..."
                className="flex-1 min-w-0"
              />
              <Button variant="secondary" size="md" onClick={() => setImportOpen(true)}>
                <Plus className="w-3.5 h-3.5" />
                导入代理
              </Button>
              <Button
                variant="secondary"
                size="md"
                onClick={testAll}
                disabled={Object.keys(testingIds).length > 0 || displayProxies.length === 0}
              >
                <Wifi className="w-3.5 h-3.5" />
                全部测速
              </Button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto">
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
                  const speedResult = getFreshSpeedResult(item.proxy)
                  const unavailable = !!speedResult && !speedResult.ok
                  return (
                    <ProxyRow
                      key={item.proxy.proxyId}
                      proxy={item.proxy}
                      selected={item.proxy.proxyId === currentProxyId}
                      testing={!!testingIds[item.proxy.proxyId]}
                      speedResult={speedResult}
                      displayConfig={item.displayConfig}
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
            </div>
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
        content={`确认删除代理「${deleteCandidate?.proxyName || ''}」？`}
        confirmText="确认删除"
        cancelText="取消"
        danger
      />
    </>
  )
}
