import { Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { ConfirmModal, Tabs, TabsContent, TabsList, TabsTrigger, toast } from '../../../shared/components'
import { lazyNamed } from '../../../routes/lazyNamed'
import { extractErrorMessage } from '../../../shared/utils/errors'
import type { SortOrder } from '../../../shared/components/Table'
import type { BrowserProfile, BrowserProxy, ProxyIPHealthResult, ProxyMissingCleanupResult } from '../types'
import {
  cleanupMissingProxies,
  fetchBrowserProfiles,
  fetchBrowserProxies,
  fetchBrowserProxyGroups,
  fetchBrowserSettings,
  fetchSourceCountryMatchMap,
  saveBrowserProxies,
  setSourceCountryMatch,
  updateProxySourceConfig,
} from '../api'
import { selectUsableProxies, useProxySpeedStore } from '../proxySpeedStore'
import { isChainProxyConfig, isDirectProxyConfig } from '../utils/proxyStatusDisplay'
import {
  buildDirectImportCandidate,
  buildProxyUsageData,
  ensureBuiltinProxies,
  getProxyDeleteImpact,
  INITIAL_DIRECT_IMPORT_FORM,
  parseProxyIPHealthJson,
  toDirectImportForm,
  toDisplayList,
  type DirectImportForm,
  type ProxyDisplayInfo,
} from './proxyPool/helpers'
import {
  ProxyPoolEditModal,
  ProxyPoolIPHealthDetailModal,
  ProxyPoolImportModal,
  ProxyPoolPreviewModal,
  type ProxyEditFormValue,
} from './proxyPool/ProxyPoolModals'
import { ProxyPoolChainsCard } from './proxyPool/ProxyPoolChainsCard'
import { ProxyPoolHeader } from './proxyPool/ProxyPoolHeader'
import { ProxyPoolTableCard } from './proxyPool/ProxyPoolTableCard'
import { ProxyPoolCheckSettingsModal } from './proxyPool/ProxyPoolCheckSettingsModal'
import { ProxyPoolUsageGuideModal } from './proxyPool/ProxyPoolUsageGuideModal'
import { ProxySourcePanel } from './proxyPool/ProxySourcePanel'
import { useProxySourceRefresh } from './proxyPool/useProxySourceRefresh'
import { useProxyImportFlow } from './proxyPool/useProxyImportFlow'
import { useProxyChecks } from './proxyPool/useProxyChecks'
import { useProxySelection } from './proxyPool/useProxySelection'
import { useProxyCheckSettingsModal } from './proxyPool/useProxyCheckSettingsModal'
import { useProxyDeleteFlow } from './proxyPool/useProxyDeleteFlow'
import { useProxyPoolFilter } from './proxyPool/useProxyPoolFilter'

const ProxyChainModal = lazyNamed(
  () => import('./proxyPool/ProxyChainModal'),
  'ProxyChainModal',
)

type ProxyPoolTab = 'nodes' | 'chains' | 'subscriptions'

const PROXY_POOL_VIEW_STATE_KEY = 'proxyPool:viewState'

interface ProxyPoolSavedViewState {
  activeTab: ProxyPoolTab
  filterProtocol: string
  filterKeyword: string
  filterGroup: string
  filterAvailableOnly: boolean
  filterUnoccupiedOnly: boolean
  sortColumn: string
  sortOrder: SortOrder
}

function loadProxyPoolSavedViewState(): ProxyPoolSavedViewState {
  const defaults: ProxyPoolSavedViewState = {
    activeTab: 'nodes',
    filterProtocol: 'all',
    filterKeyword: '',
    filterGroup: 'all',
    filterAvailableOnly: false,
    filterUnoccupiedOnly: false,
    sortColumn: '',
    sortOrder: undefined,
  }
  try {
    const raw = sessionStorage.getItem(PROXY_POOL_VIEW_STATE_KEY)
    if (!raw) return defaults
    const parsed = JSON.parse(raw) as Partial<ProxyPoolSavedViewState>
    const activeTab: ProxyPoolTab =
      parsed.activeTab === 'nodes' || parsed.activeTab === 'chains' || parsed.activeTab === 'subscriptions'
        ? parsed.activeTab
        : 'nodes'
    const sortOrder: SortOrder = parsed.sortOrder === 'asc' || parsed.sortOrder === 'desc' ? parsed.sortOrder : undefined
    return {
      activeTab,
      filterProtocol: typeof parsed.filterProtocol === 'string' ? parsed.filterProtocol : 'all',
      filterKeyword: typeof parsed.filterKeyword === 'string' ? parsed.filterKeyword : '',
      filterGroup: typeof parsed.filterGroup === 'string' ? parsed.filterGroup : 'all',
      filterAvailableOnly: Boolean(parsed.filterAvailableOnly),
      filterUnoccupiedOnly: Boolean(parsed.filterUnoccupiedOnly),
      sortColumn: typeof parsed.sortColumn === 'string' ? parsed.sortColumn : '',
      sortOrder,
    }
  } catch (error) {
    console.warn('读取代理池视图状态失败:', error)
    return defaults
  }
}

export function ProxyPoolPage() {
  const [savedViewState] = useState<ProxyPoolSavedViewState>(() => loadProxyPoolSavedViewState())
  const [activeTab, setActiveTab] = useState<ProxyPoolTab>(savedViewState.activeTab)
  const [proxies, setProxies] = useState<BrowserProxy[]>([])
  const [profiles, setProfiles] = useState<BrowserProfile[]>([])
  const [displayList, setDisplayList] = useState<ProxyDisplayInfo[]>([])
  const [globalCustomDns, setGlobalCustomDns] = useState('')
  const [loading, setLoading] = useState(true)
  const [usageGuideOpen, setUsageGuideOpen] = useState(false)
  const [groups, setGroups] = useState<string[]>([])
  const [countryMatchMap, setCountryMatchMap] = useState<Record<string, boolean>>({})

  const [filterProtocol, setFilterProtocol] = useState<string>(savedViewState.filterProtocol)
  const [filterKeyword, setFilterKeyword] = useState<string>(savedViewState.filterKeyword)
  const [filterGroup, setFilterGroup] = useState<string>(savedViewState.filterGroup)
  const [filterAvailableOnly, setFilterAvailableOnly] = useState(savedViewState.filterAvailableOnly)
  const [filterUnoccupiedOnly, setFilterUnoccupiedOnly] = useState(savedViewState.filterUnoccupiedOnly)
  const [sortColumn, setSortColumn] = useState<string>(savedViewState.sortColumn)
  const [sortOrder, setSortOrder] = useState<SortOrder>(savedViewState.sortOrder)

  useEffect(() => {
    try {
      const next: ProxyPoolSavedViewState = {
        activeTab,
        filterProtocol,
        filterKeyword,
        filterGroup,
        filterAvailableOnly,
        filterUnoccupiedOnly,
        sortColumn,
        sortOrder,
      }
      sessionStorage.setItem(PROXY_POOL_VIEW_STATE_KEY, JSON.stringify(next))
    } catch (error) {
      console.warn('保存代理池视图状态失败:', error)
    }
  }, [activeTab, filterProtocol, filterKeyword, filterGroup, filterAvailableOnly, filterUnoccupiedOnly, sortColumn, sortOrder])

  const [chainModalOpen, setChainModalOpen] = useState(false)
  const [editingChain, setEditingChain] = useState<BrowserProxy | null>(null)
  const [savingChain, setSavingChain] = useState(false)

  const {
    checkSettingsOpen,
    setCheckSettingsOpen,
    checkSettings,
    setCheckSettings,
    checkTargetsText,
    setCheckTargetsText,
    updateStructuredTargets,
    rawJsonError,
    targetsValidationError,
    savingCheckSettings,
    openCheckSettings,
    saveCheckSettings,
  } = useProxyCheckSettingsModal()

  const [editModalOpen, setEditModalOpen] = useState(false)
  const [editingProxy, setEditingProxy] = useState<BrowserProxy | null>(null)
  const [directEditMode, setDirectEditMode] = useState(false)
  const [directEditForm, setDirectEditForm] = useState<DirectImportForm>({ ...INITIAL_DIRECT_IMPORT_FORM })
  const [editForm, setEditForm] = useState<ProxyEditFormValue>({
    proxyName: '',
    proxyConfig: '',
    dnsServers: '',
    groupName: '',
  })
  const [saving, setSaving] = useState(false)

  const fetchProfilesSafely = useCallback(
    () =>
      fetchBrowserProfiles().catch((err: unknown) => {
        console.warn('加载实例占用信息失败:', err)
        return [] as BrowserProfile[]
      }),
    [],
  )

  const saveProxies = useCallback(async (list: BrowserProxy[]) => {
    await saveBrowserProxies(list)
    const [savedList, grps, profileList] = await Promise.all([
      fetchBrowserProxies(),
      fetchBrowserProxyGroups(),
      fetchProfilesSafely(),
    ])
    const finalList = ensureBuiltinProxies(savedList)
    setProxies(finalList)
    setGroups(grps)
    setProfiles(profileList)
    setDisplayList(toDisplayList(finalList))
  }, [fetchProfilesSafely])

  const {
    importModalOpen, setImportModalOpen, importMode, importUrl, importFetchProxyId, importAutoRefresh, setImportAutoRefresh, importRefreshIntervalM, setImportRefreshIntervalM, importResolvedUrl, importText,
    importDnsServers, importNamePrefix, importGroupName, directImportText,
    directImportForm, previewModalOpen, setPreviewModalOpen, previewList, removedPreviewProxyNames,
    importing, fetchingImportUrl, canParseImport, setImportText, setImportDnsServers,
    setImportNamePrefix, setImportGroupName, setImportFetchProxyId, setDirectImportText,
    setDirectImportForm, handleRemovePreviewProxy,
    handleImportModeChange, handleFillDirectTemplate,
    handleCopyDirectTemplate, handleApplyDirectText, handleImportUrlChange,
    handleFetchImportURL, handleParseImport, handleConfirmImport,
  } = useProxyImportFlow({
    proxies,
    saveProxies,
  })

  const reloadPoolState = useCallback(async () => {
    const [list, groupList, nextCountryMatchMap, profileList] = await Promise.all([
      fetchBrowserProxies(),
      fetchBrowserProxyGroups(),
      fetchSourceCountryMatchMap(),
      fetchProfilesSafely(),
    ])
    const finalList = ensureBuiltinProxies(list)
    setProxies(finalList)
    setGroups(groupList)
    setCountryMatchMap(nextCountryMatchMap || {})
    setProfiles(profileList)
    setDisplayList(toDisplayList(finalList))
  }, [fetchProfilesSafely])

  const {
    sourceMetas,
    refreshingAllSources,
    refreshingSourceIds,
    refreshSingleSource,
    handleRefreshAllSources,
  } = useProxySourceRefresh({
    proxies,
    reloadProxies: reloadPoolState,
  })

  const {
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
  } = useProxyChecks({ proxies })

  const loadProxies = useCallback(async () => {
    setLoading(true)
    try {
      const [list, groupList, nextCountryMatchMap, profileList] = await Promise.all([
        fetchBrowserProxies(),
        fetchBrowserProxyGroups(),
        fetchSourceCountryMatchMap(),
        fetchProfilesSafely(),
      ])
      const finalList = ensureBuiltinProxies(list)
      setProxies(finalList)
      setGroups(groupList)
      setCountryMatchMap(nextCountryMatchMap || {})
      setProfiles(profileList)
      setDisplayList(toDisplayList(finalList))

      setIPHealthMap(prev => {
        const validIds = new Set(finalList.map(p => p.proxyId))
        const next: Record<string, ProxyIPHealthResult> = {}
        Object.entries(prev).forEach(([proxyId, health]) => {
          if (validIds.has(proxyId)) next[proxyId] = health
        })
        finalList.forEach(proxy => {
          if (!next[proxy.proxyId] && proxy.lastIPHealthJson) {
            const parsed = parseProxyIPHealthJson(proxy.lastIPHealthJson)
            if (parsed) {
              next[proxy.proxyId] = { ...parsed, proxyId: parsed.proxyId || proxy.proxyId }
            }
          }
        })
        return next
      })
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '加载代理失败'))
    } finally {
      setLoading(false)
    }
  }, [fetchProfilesSafely, setIPHealthMap])

  const handleSaveCheckSettings = async () => {
    const saved = await saveCheckSettings()
    if (!saved) return
    await loadProxies()
  }

  useEffect(() => {
    void loadProxies()
    void fetchBrowserSettings()
      .then(settings => setGlobalCustomDns(settings.bridgeCustomDns || ''))
      .catch((err: unknown) => {
        console.warn('读取全局 DNS 配置失败:', err)
        setGlobalCustomDns('')
      })
  }, [loadProxies])

  const { proxyUsageMap, proxyChainRefMap } = useMemo(
    () => buildProxyUsageData(profiles, proxies),
    [profiles, proxies],
  )

  const singleNodeDisplayList = useMemo(
    () => displayList.filter(item => !item.isChain),
    [displayList],
  )
  const chainDisplayList = useMemo(
    () => displayList.filter(item => item.isChain),
    [displayList],
  )

  const { protocolOptions, filteredList } = useProxyPoolFilter({
    displayList: singleNodeDisplayList,
    filterProtocol,
    filterKeyword,
    filterGroup,
    filterAvailableOnly,
    filterUnoccupiedOnly,
    proxyUsageMap,
    sortColumn,
    sortOrder,
    latencyMap,
    ipHealthMap,
  })

  const speedResults = useProxySpeedStore(state => state.results)
  const fetchProxyOptions = useMemo(
    () => selectUsableProxies(proxies, speedResults).map(proxy => ({
      ...proxy,
      lastLatencyMs: speedResults[proxy.proxyId]?.latencyMs ?? proxy.lastLatencyMs,
    })),
    [proxies, speedResults],
  )

  const {
    selectedIds,
    visibleSelectedIds,
    selectedCount,
    allFilteredSelected,
    someFilteredSelected,
    batchDeleteConfirmOpen,
    setBatchDeleteConfirmOpen,
    handleToggleAll,
    handleToggleOne,
    handleBatchDeleteConfirm,
    removeSelectedId,
  } = useProxySelection({ proxies, filteredList, saveProxies })

  const [cleanupPreview, setCleanupPreview] = useState<ProxyMissingCleanupResult | null>(null)
  const [cleaningMissing, setCleaningMissing] = useState(false)
  const missingCount = useMemo(() => proxies.filter(proxy => proxy.sourceMissing).length, [proxies])

  const handleCleanupMissingClick = async () => {
    try {
      const preview = await cleanupMissingProxies('', true)
      if (preview.scanned === 0) {
        toast.info('当前没有标记为异常的订阅节点')
        return
      }
      if (preview.deletable === 0) {
        toast.warning(`异常节点全部被实例或拉取引用占用（共 ${preview.scanned} 个），请先解除绑定后再清理`)
        return
      }
      setCleanupPreview(preview)
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '检查异常节点失败'))
    }
  }

  const handleCleanupMissingConfirm = async () => {
    setCleaningMissing(true)
    try {
      const result = await cleanupMissingProxies('', false)
      const message = result.skipped.length > 0
        ? `已清理 ${result.deleted} 个异常节点，${result.skipped.length} 个仍被引用已跳过`
        : `已清理 ${result.deleted} 个异常节点`
      if (result.deleted > 0) toast.success(message)
      else toast.warning(message)
      await reloadPoolState()
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '清理异常节点失败'))
    } finally {
      setCleaningMissing(false)
    }
  }

  const handleEdit = useCallback((record: ProxyDisplayInfo) => {
    const proxy = proxies.find(p => p.proxyId === record.proxyId)
    if (!proxy) return
    if (isChainProxyConfig(proxy.proxyConfig)) {
      setEditingChain(proxy)
      setChainModalOpen(true)
      return
    }
    setEditingProxy(proxy)
    setEditForm({
      proxyName: proxy.proxyName,
      proxyConfig: proxy.proxyConfig,
      dnsServers: proxy.dnsServers || '',
      groupName: proxy.groupName || '',
    })
    const nextDirectForm = toDirectImportForm(proxy.proxyName, proxy.proxyConfig)
    if (nextDirectForm) {
      setDirectEditMode(true)
      setDirectEditForm(nextDirectForm)
    } else {
      setDirectEditMode(false)
      setDirectEditForm({ ...INITIAL_DIRECT_IMPORT_FORM })
    }
    setEditModalOpen(true)
  }, [proxies])

  const handleSaveProxy = async () => {
    if (!editingProxy) return
    let nextProxyName = editForm.proxyName.trim()
    let nextProxyConfig = editForm.proxyConfig
    if (directEditMode) {
      try {
        const candidate = buildDirectImportCandidate(directEditForm)
        nextProxyName = candidate.proxyName
        nextProxyConfig = candidate.proxyConfig
      } catch (error: unknown) {
        toast.error(extractErrorMessage(error, '代理配置无效'), undefined, { title: '输入校验', persistent: false })
        return
      }
    } else if (!nextProxyName) {
      toast.error('请输入代理名称', undefined, { title: '输入校验', persistent: false })
      return
    }

    setSaving(true)
    try {
      const newProxies = proxies.map(p =>
        p.proxyId === editingProxy.proxyId
          ? {
            ...p,
            proxyName: nextProxyName,
            proxyConfig: nextProxyConfig,
            dnsServers: editForm.dnsServers.trim() || undefined,
            groupName: editForm.groupName.trim() || undefined,
          }
          : p
      )
      await saveProxies(newProxies)
      setEditModalOpen(false)
      toast.success('代理已更新')
    } catch (error: unknown) {
      toast.error(`节点「${nextProxyName}」保存失败：${extractErrorMessage(error, '未知错误')}`, undefined, { title: '保存代理失败' })
    } finally {
      setSaving(false)
    }
  }

  const handleSaveChain = async (payload: {
    proxyId?: string
    proxyName: string
    proxyConfig: string
    groupName?: string
  }) => {
    setSavingChain(true)
    try {
      const exists = payload.proxyId ? proxies.some(p => p.proxyId === payload.proxyId) : false
      const nextProxies = exists
        ? proxies.map(p =>
          p.proxyId === payload.proxyId
            ? { ...p, proxyName: payload.proxyName, proxyConfig: payload.proxyConfig, groupName: payload.groupName }
            : p
        )
        : [
          ...proxies,
          {
            proxyId: `chain-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            proxyName: payload.proxyName,
            proxyConfig: payload.proxyConfig,
            groupName: payload.groupName,
          },
        ]
      await saveProxies(nextProxies)
      setChainModalOpen(false)
      setEditingChain(null)
      setActiveTab('chains')
      toast.success(exists ? '代理链已更新' : '代理链已创建')
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '保存代理链失败'))
    } finally {
      setSavingChain(false)
    }
  }

  const {
    deletingId,
    deleteConfirmOpen,
    handleDeleteClick,
    handleCloseDeleteConfirm,
    handleDeleteConfirm,
  } = useProxyDeleteFlow({ proxies, saveProxies, removeSelectedId })

  const deletingProxy = useMemo(
    () => (deletingId ? proxies.find(p => p.proxyId === deletingId) : undefined),
    [deletingId, proxies],
  )

  const singleDeleteImpact = useMemo(() => {
    if (!deletingId) return { affectedProfiles: [], affectedChains: [] }
    return getProxyDeleteImpact([deletingId], proxyUsageMap, proxyChainRefMap)
  }, [deletingId, proxyUsageMap, proxyChainRefMap])

  const batchDeleteImpact = useMemo(() => {
    if (!batchDeleteConfirmOpen || visibleSelectedIds.length === 0) {
      return { affectedProfiles: [], affectedChains: [] }
    }
    return getProxyDeleteImpact(visibleSelectedIds, proxyUsageMap, proxyChainRefMap)
  }, [batchDeleteConfirmOpen, visibleSelectedIds, proxyUsageMap, proxyChainRefMap])

  const handleCheckOneIPHealthClick = useCallback((record: ProxyDisplayInfo) => {
    void handleCheckOneIPHealth(record)
  }, [handleCheckOneIPHealth])

  const handleTestOneClick = useCallback((record: ProxyDisplayInfo) => {
    void handleTestOne(record)
  }, [handleTestOne])

  const handleRefreshSingleSourceClick = useCallback((sourceId: string) => {
    void refreshSingleSource(sourceId, false)
  }, [refreshSingleSource])

  const handleClearFilters = useCallback(() => {
    setFilterProtocol('all')
    setFilterKeyword('')
    setFilterGroup('all')
    setFilterAvailableOnly(false)
    setFilterUnoccupiedOnly(false)
  }, [])

  const handleOpenBatchDelete = useCallback(() => {
    setBatchDeleteConfirmOpen(true)
  }, [setBatchDeleteConfirmOpen])

  const hasOpenModal =
    importModalOpen
    || previewModalOpen
    || editModalOpen
    || chainModalOpen
    || checkSettingsOpen
    || usageGuideOpen
    || ipHealthDetailOpen
    || deleteConfirmOpen
    || batchDeleteConfirmOpen
    || Boolean(cleanupPreview)

  useEffect(() => {
    const handleQuickCreate = (event: Event) => {
      if (hasOpenModal) return
      event.preventDefault()
      if (activeTab === 'chains') {
        setEditingChain(null)
        setChainModalOpen(true)
      } else {
        setImportModalOpen(true)
      }
    }
    window.addEventListener('app:quick-create', handleQuickCreate)
    return () => {
      window.removeEventListener('app:quick-create', handleQuickCreate)
    }
  }, [activeTab, hasOpenModal, setImportModalOpen])

  const handleTableSort = useCallback(({ column, order }: { column: string; order: SortOrder }) => {
    setSortColumn(column)
    setSortOrder(order)
  }, [])

  const activeTestTargets = activeTab === 'chains'
    ? chainDisplayList.filter(record => !record.chainHasMissingHop)
    : activeTab === 'nodes'
      ? filteredList.filter(record => !isDirectProxyConfig(record.proxyId, record.proxyConfig))
      : []

  return (
    <div className="w-full max-w-[1440px] space-y-5 animate-fade-in">
      <ProxyPoolHeader
        checkingAllIPHealth={checkingAllIPHealth}
        cleaningMissing={cleaningMissing}
        isChainsTab={activeTab === 'chains'}
        isSubscriptionsTab={activeTab === 'subscriptions'}
        missingCount={missingCount}
        onCheckAllIPHealth={() => void handleCheckAllIPHealth(activeTestTargets)}
        onCleanupMissing={() => void handleCleanupMissingClick()}
        onCreateChain={() => { setEditingChain(null); setChainModalOpen(true) }}
        onOpenSettings={() => void openCheckSettings()}
        onOpenUsageGuide={() => setUsageGuideOpen(true)}
        onOpenImport={() => setImportModalOpen(true)}
        onTestAll={() => void handleTestAll(activeTestTargets)}
        testingAll={testingAll}
        testableCount={activeTestTargets.length}
      />

      <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as ProxyPoolTab)}>
        <TabsList>
          <TabsTrigger value="nodes">节点 ({singleNodeDisplayList.length})</TabsTrigger>
          <TabsTrigger value="chains">代理链 ({chainDisplayList.length})</TabsTrigger>
          <TabsTrigger value="subscriptions">订阅 ({sourceMetas.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="nodes" className="mt-4">
          <ProxyPoolTableCard
            allFilteredSelected={allFilteredSelected}
            checkingIPHealthIds={checkingIPHealthIds}
            data={filteredList}
            filterGroup={filterGroup}
            filterKeyword={filterKeyword}
            filterProtocol={filterProtocol}
            filterAvailableOnly={filterAvailableOnly}
            filterUnoccupiedOnly={filterUnoccupiedOnly}
            globalCustomDns={globalCustomDns}
            groups={groups}
            ipHealthMap={ipHealthMap}
            latencyMap={latencyMap}
            latencyEngineMap={latencyEngineMap}
            latencyErrorMap={latencyErrorMap}
            loading={loading}
            proxyUsageMap={proxyUsageMap}
            proxyChainRefMap={proxyChainRefMap}
            onCheckOneIPHealth={handleCheckOneIPHealthClick}
            onClearFilters={handleClearFilters}
            onDelete={handleDeleteClick}
            onEdit={handleEdit}
            onFilterGroupChange={setFilterGroup}
            onFilterKeywordChange={setFilterKeyword}
            onFilterProtocolChange={setFilterProtocol}
            onFilterAvailableOnlyChange={setFilterAvailableOnly}
            onFilterUnoccupiedOnlyChange={setFilterUnoccupiedOnly}
            onOpenBatchDelete={handleOpenBatchDelete}
            onOpenIPHealthDetail={openIPHealthDetail}
            onRefreshSingleSource={handleRefreshSingleSourceClick}
            onSort={handleTableSort}
            onTestOne={handleTestOneClick}
            onToggleAll={handleToggleAll}
            onToggleOne={handleToggleOne}
            protocolOptions={protocolOptions}
            refreshingSourceIds={refreshingSourceIds}
            selectedCount={selectedCount}
            selectedIds={selectedIds}
            someFilteredSelected={someFilteredSelected}
            sortColumn={sortColumn}
            sortOrder={sortOrder}
          />
        </TabsContent>

        <TabsContent value="chains" className="mt-4">
          <ProxyPoolChainsCard
            data={chainDisplayList}
            loading={loading}
            latencyMap={latencyMap}
            latencyErrorMap={latencyErrorMap}
            ipHealthMap={ipHealthMap}
            checkingIPHealthIds={checkingIPHealthIds}
            onCreateChain={() => { setEditingChain(null); setChainModalOpen(true) }}
            onEditChain={handleEdit}
            onDeleteChain={handleDeleteClick}
            onTestOne={(record) => void handleTestOne(record)}
            onCheckOneIPHealth={(record) => void handleCheckOneIPHealth(record)}
            onOpenIPHealthDetail={openIPHealthDetail}
          />
        </TabsContent>

        <TabsContent value="subscriptions" className="mt-4">
          <ProxySourcePanel
            sources={sourceMetas}
            proxies={proxies}
            countryMatchMap={countryMatchMap}
            refreshingAll={refreshingAllSources}
            refreshingSourceIds={refreshingSourceIds}
            cleaningMissing={cleaningMissing}
            missingCount={missingCount}
            fetchProxyOptions={fetchProxyOptions}
            onRefreshAll={() => void handleRefreshAllSources(false)}
            onRefreshOne={(sourceId) => void refreshSingleSource(sourceId, false)}
            onCleanupMissing={() => void handleCleanupMissingClick()}
            onReloadProxies={() => reloadPoolState()}
            onSaveSourceConfig={async (sourceId, autoRefresh, intervalM, fetchProxyId, allowCountryMatch) => {
              try {
                await updateProxySourceConfig(sourceId, autoRefresh, intervalM, fetchProxyId)
                await setSourceCountryMatch(sourceId, allowCountryMatch)
                await reloadPoolState()
                toast.success('订阅源配置已更新')
              } catch (error) {
                toast.error(extractErrorMessage(error, '保存订阅源配置失败'), undefined, { title: '保存订阅源配置失败' })
                throw error
              }
            }}
          />
        </TabsContent>
      </Tabs>

      <Suspense fallback={null}>
        {chainModalOpen ? (
          <ProxyChainModal
            open={chainModalOpen}
            editingChain={editingChain}
            proxies={proxies}
            groups={groups}
            saving={savingChain}
            onClose={() => { setChainModalOpen(false); setEditingChain(null) }}
            onSave={handleSaveChain}
          />
        ) : null}
      </Suspense>

      {usageGuideOpen ? (
        <ProxyPoolUsageGuideModal
          open={usageGuideOpen}
          onClose={() => setUsageGuideOpen(false)}
        />
      ) : null}

      {importModalOpen ? (
        <ProxyPoolImportModal
          open={importModalOpen}
          groups={groups}
          importMode={importMode}
          importUrl={importUrl}
          importFetchProxyId={importFetchProxyId}
          importAutoRefresh={importAutoRefresh}
          importRefreshIntervalM={importRefreshIntervalM}
          importResolvedUrl={importResolvedUrl}
          importText={importText}
          importDnsServers={importDnsServers}
          importNamePrefix={importNamePrefix}
          importGroupName={importGroupName}
          directImportText={directImportText}
          directImportForm={directImportForm}
          fetchingImportUrl={fetchingImportUrl}
          fetchProxyOptions={fetchProxyOptions}
          canParseImport={canParseImport}
          onClose={() => setImportModalOpen(false)}
          onParse={handleParseImport}
          onFetchImportUrl={handleFetchImportURL}
          onImportModeChange={handleImportModeChange}
          onImportUrlChange={handleImportUrlChange}
          onImportFetchProxyIdChange={setImportFetchProxyId}
          onImportAutoRefreshChange={setImportAutoRefresh}
          onImportRefreshIntervalMChange={setImportRefreshIntervalM}
          onImportTextChange={setImportText}
          onImportDnsServersChange={setImportDnsServers}
          onImportNamePrefixChange={setImportNamePrefix}
          onImportGroupNameChange={setImportGroupName}
          onDirectImportTextChange={setDirectImportText}
          onApplyDirectText={handleApplyDirectText}
          onFillDirectTemplate={handleFillDirectTemplate}
          onCopyDirectTemplate={() => void handleCopyDirectTemplate()}
          onDirectImportFormChange={(patch) => setDirectImportForm((prev) => ({ ...prev, ...patch }))}
        />
      ) : null}

      {previewModalOpen ? (
        <ProxyPoolPreviewModal
          open={previewModalOpen}
          importMode={importMode}
          importDnsServers={importDnsServers}
          previewList={previewList}
          removedPreviewProxyNames={removedPreviewProxyNames}
          importing={importing}
          onClose={() => setPreviewModalOpen(false)}
          onBack={() => {
            setPreviewModalOpen(false)
            setImportModalOpen(true)
          }}
          onConfirm={handleConfirmImport}
          onRemoveProxy={handleRemovePreviewProxy}
        />
      ) : null}

      {editModalOpen ? (
        <ProxyPoolEditModal
          open={editModalOpen}
          saving={saving}
          groups={groups}
          editForm={editForm}
          directEditMode={directEditMode}
          directEditForm={directEditForm}
          onClose={() => setEditModalOpen(false)}
          onSave={handleSaveProxy}
          onChange={(patch) => setEditForm((prev) => ({ ...prev, ...patch }))}
          onDirectEditFormChange={(patch) => setDirectEditForm((prev) => ({ ...prev, ...patch }))}
        />
      ) : null}

      {ipHealthDetailOpen ? (
        <ProxyPoolIPHealthDetailModal
          open={ipHealthDetailOpen}
          detail={currentIPHealthDetail}
          onClose={() => setIPHealthDetailOpen(false)}
        />
      ) : null}

      {checkSettingsOpen ? (
        <ProxyPoolCheckSettingsModal
          open={checkSettingsOpen}
          checkSettings={checkSettings}
          checkTargetsText={checkTargetsText}
          rawJsonError={rawJsonError}
          targetsValidationError={targetsValidationError}
          filterAvailableOnly={filterAvailableOnly}
          saving={savingCheckSettings}
          onClose={() => setCheckSettingsOpen(false)}
          onSave={handleSaveCheckSettings}
          onFilterAvailableOnlyChange={setFilterAvailableOnly}
          onCheckSettingsChange={setCheckSettings}
          onTargetsChange={updateStructuredTargets}
          onCheckTargetsTextChange={setCheckTargetsText}
        />
      ) : null}

      <ConfirmModal
        open={deleteConfirmOpen}
        onClose={handleCloseDeleteConfirm}
        onConfirm={handleDeleteConfirm}
        title="确认删除"
        content={
          <div className="space-y-2 text-sm">
            <p>
              确定要删除{deletingProxy?.proxyName ? `「${deletingProxy.proxyName}」` : '这个代理'}吗？
            </p>
            {(singleDeleteImpact.affectedProfiles.length > 0 || singleDeleteImpact.affectedChains.length > 0) ? (
              <div className="rounded-[6px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B] space-y-1.5">
                {singleDeleteImpact.affectedProfiles.length > 0 && (
                  <div>
                    <div className="font-medium">
                      受影响实例（{singleDeleteImpact.affectedProfiles.length} 个）：
                    </div>
                    <div className="mt-0.5 text-[#B91C1C]">
                      {singleDeleteImpact.affectedProfiles.slice(0, 8).map(p => p.profileName || p.profileId).join('、')}
                      {singleDeleteImpact.affectedProfiles.length > 8 ? ` ...等 ${singleDeleteImpact.affectedProfiles.length} 个` : ''}
                    </div>
                  </div>
                )}
                {singleDeleteImpact.affectedChains.length > 0 && (
                  <div>
                    <div className="font-medium">
                      受影响代理链（{singleDeleteImpact.affectedChains.length} 条）：
                    </div>
                    <div className="mt-0.5 text-[#B91C1C]">
                      {singleDeleteImpact.affectedChains.slice(0, 8).map(c => c.proxyName || c.proxyId).join('、')}
                      {singleDeleteImpact.affectedChains.length > 8 ? ` ...等 ${singleDeleteImpact.affectedChains.length} 条` : ''}
                    </div>
                  </div>
                )}
                <p className="text-[#991B1B]">删除后这些实例将失去代理绑定需重选。</p>
              </div>
            ) : (
              <p className="text-xs text-[#667085]">当前无实例或代理链引用此节点，删除后不可恢复。</p>
            )}
          </div>
        }
        confirmText="删除"
        danger
      />

      <ConfirmModal
        open={batchDeleteConfirmOpen}
        onClose={() => setBatchDeleteConfirmOpen(false)}
        onConfirm={handleBatchDeleteConfirm}
        title="批量删除"
        content={
          <div className="space-y-2 text-sm">
            <p>确定要删除选中的 {selectedCount} 个代理吗？此操作不可恢复。</p>
            {(batchDeleteImpact.affectedProfiles.length > 0 || batchDeleteImpact.affectedChains.length > 0) && (
              <div className="rounded-[6px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B] space-y-1.5">
                {batchDeleteImpact.affectedProfiles.length > 0 && (
                  <div>
                    <div className="font-medium">
                      受影响实例（{batchDeleteImpact.affectedProfiles.length} 个）：
                    </div>
                    <div className="mt-0.5 text-[#B91C1C]">
                      {batchDeleteImpact.affectedProfiles.slice(0, 8).map(p => p.profileName || p.profileId).join('、')}
                      {batchDeleteImpact.affectedProfiles.length > 8 ? ` ...等 ${batchDeleteImpact.affectedProfiles.length} 个` : ''}
                    </div>
                  </div>
                )}
                {batchDeleteImpact.affectedChains.length > 0 && (
                  <div>
                    <div className="font-medium">
                      受影响代理链（{batchDeleteImpact.affectedChains.length} 条）：
                    </div>
                    <div className="mt-0.5 text-[#B91C1C]">
                      {batchDeleteImpact.affectedChains.slice(0, 8).map(c => c.proxyName || c.proxyId).join('、')}
                      {batchDeleteImpact.affectedChains.length > 8 ? ` ...等 ${batchDeleteImpact.affectedChains.length} 条` : ''}
                    </div>
                  </div>
                )}
                <p className="text-[#991B1B]">删除后这些实例将失去代理绑定需重选。</p>
              </div>
            )}
          </div>
        }
        confirmText="删除"
        danger
      />

      <ConfirmModal
        open={!!cleanupPreview}
        onClose={() => setCleanupPreview(null)}
        onConfirm={() => void handleCleanupMissingConfirm()}
        title="清理异常节点"
        confirmText="删除"
        danger
        content={cleanupPreview ? (
          <div className="space-y-2 text-sm">
            <p>
              将删除 <span className="font-medium text-[#DC2626]">{cleanupPreview.deletable}</span> 个标记为「异常」的订阅节点（订阅刷新后已不存在）。
            </p>
            {cleanupPreview.skipped.length > 0 && (
              <div className="max-h-40 overflow-y-auto rounded-[6px] bg-[#F5F6F8] px-3 py-2 text-xs text-[#667085]">
                <p className="font-medium text-[#101828]">
                  以下 {cleanupPreview.skipped.length} 个节点仍被引用，将跳过：
                </p>
                <ul className="mt-1 space-y-0.5">
                  {cleanupPreview.skipped.map(item => (
                    <li key={item.proxyId} className="truncate" title={item.proxyName || item.proxyId}>
                      {item.proxyName || item.proxyId}
                      {item.reason === 'instance'
                        ? `（实例：${item.detail}）`
                        : item.reason === 'fetch_proxy'
                          ? `（订阅拉取代理：${item.detail}）`
                          : `（${item.detail}）`}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <p className="text-xs text-[#667085]">仍被实例或订阅拉取绑定的节点不会被删除；删除后不可恢复。</p>
          </div>
        ) : null}
      />
    </div>
  )
}
