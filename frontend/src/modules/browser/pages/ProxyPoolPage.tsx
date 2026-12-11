import { useCallback, useEffect, useMemo, useState } from 'react'
import { ConfirmModal, Tabs, TabsContent, TabsList, TabsTrigger, toast } from '../../../shared/components'
import type { SortOrder } from '../../../shared/components/Table'
import type { BrowserProxy, ProxyIPHealthResult, ProxyMissingCleanupResult } from '../types'
import { cleanupMissingProxies, fetchBrowserProxies, fetchBrowserProxyGroups, fetchBrowserSettings, saveBrowserProxies, updateProxySourceConfig } from '../api'
import { selectUsableProxies, useProxySpeedStore } from '../proxySpeedStore'
import {
  buildChainImportCandidate,
  buildDirectImportCandidate,
  createInitialChainImportForm,
  ensureBuiltinProxies,
  INITIAL_DIRECT_IMPORT_FORM,
  isChainProxyConfig,
  toChainImportForm,
  toDirectImportForm,
  toDisplayList,
  type ChainImportForm,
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
import { ProxyChainModal } from './proxyPool/ProxyChainModal'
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

type ProxyPoolTab = 'nodes' | 'chains' | 'subscriptions'

export function ProxyPoolPage() {
  const [activeTab, setActiveTab] = useState<ProxyPoolTab>('nodes')
  const [proxies, setProxies] = useState<BrowserProxy[]>([])
  const [displayList, setDisplayList] = useState<ProxyDisplayInfo[]>([])
  const [globalCustomDns, setGlobalCustomDns] = useState('')
  const [loading, setLoading] = useState(true)
  const [usageGuideOpen, setUsageGuideOpen] = useState(false)
  const [groups, setGroups] = useState<string[]>([])

  const [filterProtocol, setFilterProtocol] = useState<string>('all')
  const [filterKeyword, setFilterKeyword] = useState('')
  const [filterGroup, setFilterGroup] = useState<string>('all')
  const [filterAvailableOnly, setFilterAvailableOnly] = useState(false)
  const [sortColumn, setSortColumn] = useState<string>('')
  const [sortOrder, setSortOrder] = useState<SortOrder>(undefined)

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
    savingCheckSettings,
    openCheckSettings,
    saveCheckSettings,
  } = useProxyCheckSettingsModal()

  const [editModalOpen, setEditModalOpen] = useState(false)
  const [editingProxy, setEditingProxy] = useState<BrowserProxy | null>(null)
  const [chainEditMode, setChainEditMode] = useState(false)
  const [chainEditForm, setChainEditForm] = useState<ChainImportForm>(() => createInitialChainImportForm())
  const [directEditMode, setDirectEditMode] = useState(false)
  const [directEditForm, setDirectEditForm] = useState<DirectImportForm>({ ...INITIAL_DIRECT_IMPORT_FORM })
  const [editForm, setEditForm] = useState<ProxyEditFormValue>({
    proxyName: '',
    proxyConfig: '',
    dnsServers: '',
    groupName: '',
  })
  const [saving, setSaving] = useState(false)

  const saveProxies = useCallback(async (list: BrowserProxy[]) => {
    await saveBrowserProxies(list)
    const [savedList, grps] = await Promise.all([
      fetchBrowserProxies(),
      fetchBrowserProxyGroups(),
    ])
    const finalList = ensureBuiltinProxies(savedList)
    setProxies(finalList)
    setGroups(grps)
    setDisplayList(toDisplayList(finalList))
  }, [])

  const {
    importModalOpen, setImportModalOpen, importMode, importUrl, importFetchProxyId, importAutoRefresh, setImportAutoRefresh, importRefreshIntervalM, setImportRefreshIntervalM, importResolvedUrl, importText,
    importDnsServers, importNamePrefix, importGroupName, chainImportText, directImportText,
    chainImportForm, directImportForm, previewModalOpen, setPreviewModalOpen, previewList, removedPreviewProxyNames,
    importing, fetchingImportUrl, canParseImport, setImportText, setImportDnsServers,
    setImportNamePrefix, setImportGroupName, setImportFetchProxyId, setChainImportText, setDirectImportText,
    setChainImportForm, setDirectImportForm, handleRemovePreviewProxy, updateChainImportHop,
    handleImportModeChange, handleFillChainTemplate, handleFillDirectTemplate, handleCopyChainTemplate,
    handleCopyDirectTemplate, handleApplyChainJSON, handleApplyDirectText, handleImportUrlChange,
    handleFetchImportURL, handleParseImport, handleConfirmImport,
  } = useProxyImportFlow({
    proxies,
    saveProxies,
  })

  const reloadPoolState = useCallback(async () => {
    const [list, groupList] = await Promise.all([
      fetchBrowserProxies(),
      fetchBrowserProxyGroups(),
    ])
    const finalList = ensureBuiltinProxies(list)
    setProxies(finalList)
    setGroups(groupList)
    setDisplayList(toDisplayList(finalList))
  }, [])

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
      const [list, groupList] = await Promise.all([
        fetchBrowserProxies(),
        fetchBrowserProxyGroups(),
      ])
      const finalList = ensureBuiltinProxies(list)
      setProxies(finalList)
      setGroups(groupList)
      setDisplayList(toDisplayList(finalList))

      setIPHealthMap(prev => {
        const validIds = new Set(finalList.map(p => p.proxyId))
        const next: Record<string, ProxyIPHealthResult> = {}
        Object.entries(prev).forEach(([proxyId, health]) => {
          if (validIds.has(proxyId)) next[proxyId] = health
        })
        return next
      })
    } catch (error: any) {
      toast.error(error?.message || '加载代理失败')
    } finally {
      setLoading(false)
    }
  }, [setIPHealthMap])

  const handleSaveCheckSettings = async () => {
    const saved = await saveCheckSettings()
    if (!saved) return
    await loadProxies()
  }

  useEffect(() => {
    void loadProxies()
    void fetchBrowserSettings()
      .then(settings => setGlobalCustomDns(settings.bridgeCustomDns || ''))
      .catch(() => setGlobalCustomDns(''))
  }, [loadProxies])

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
    } catch (error: any) {
      toast.error(error?.message || '检查异常节点失败')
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
    } catch (error: any) {
      toast.error(error?.message || '清理异常节点失败')
    } finally {
      setCleaningMissing(false)
    }
  }

  const updateChainEditHop = (hop: 'first' | 'second', field: keyof ChainImportForm['first'], value: string) => {
    setChainEditForm(prev => ({
      ...prev,
      [hop]: {
        ...prev[hop],
        [field]: value,
      },
    }))
  }

  const handleEdit = (record: ProxyDisplayInfo) => {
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
    const nextChainForm = toChainImportForm(proxy.proxyName, proxy.proxyConfig)
    const nextDirectForm = nextChainForm ? null : toDirectImportForm(proxy.proxyName, proxy.proxyConfig)
    if (nextChainForm) {
      setChainEditMode(true)
      setChainEditForm(nextChainForm)
      setDirectEditMode(false)
      setDirectEditForm({ ...INITIAL_DIRECT_IMPORT_FORM })
    } else if (nextDirectForm) {
      setChainEditMode(false)
      setChainEditForm(createInitialChainImportForm())
      setDirectEditMode(true)
      setDirectEditForm(nextDirectForm)
    } else {
      setChainEditMode(false)
      setChainEditForm(createInitialChainImportForm())
      setDirectEditMode(false)
      setDirectEditForm({ ...INITIAL_DIRECT_IMPORT_FORM })
    }
    setEditModalOpen(true)
  }

  const handleSaveProxy = async () => {
    if (!editingProxy) return
    let nextProxyName = editForm.proxyName.trim()
    let nextProxyConfig = editForm.proxyConfig
    if (chainEditMode) {
      try {
        const candidate = buildChainImportCandidate(chainEditForm)
        nextProxyName = candidate.proxyName
        nextProxyConfig = candidate.proxyConfig
      } catch (error: any) {
        toast.error(error?.message || '链式代理配置无效')
        return
      }
    } else if (directEditMode) {
      try {
        const candidate = buildDirectImportCandidate(directEditForm)
        nextProxyName = candidate.proxyName
        nextProxyConfig = candidate.proxyConfig
      } catch (error: any) {
        toast.error(error?.message || '代理配置无效')
        return
      }
    } else if (!nextProxyName) {
      toast.error('请输入代理名称')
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
    } catch (error: any) {
      toast.error(error?.message || '保存失败')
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
    } catch (error: any) {
      toast.error(error?.message || '保存代理链失败')
    } finally {
      setSavingChain(false)
    }
  }

  const {
    deleteConfirmOpen,
    setDeleteConfirmOpen,
    handleDeleteClick,
    handleDeleteConfirm,
  } = useProxyDeleteFlow({ proxies, saveProxies, removeSelectedId })

  const activeTestTargets = activeTab === 'chains'
    ? chainDisplayList.filter(record => !record.chainHasMissingHop)
    : filteredList.filter(record => record.proxyConfig !== 'direct://')

  return (
    <div className="w-full max-w-[1440px] space-y-5 animate-fade-in">
      <ProxyPoolHeader
        checkingAllIPHealth={checkingAllIPHealth}
        cleaningMissing={cleaningMissing}
        missingCount={missingCount}
        onCheckAllIPHealth={() => void handleCheckAllIPHealth(activeTestTargets)}
        onCleanupMissing={() => void handleCleanupMissingClick()}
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
            globalCustomDns={globalCustomDns}
            groups={groups}
            ipHealthMap={ipHealthMap}
            latencyMap={latencyMap}
            latencyEngineMap={latencyEngineMap}
            latencyErrorMap={latencyErrorMap}
            loading={loading}
            onCheckOneIPHealth={(record) => void handleCheckOneIPHealth(record)}
            onClearFilters={() => {
              setFilterProtocol('all')
              setFilterKeyword('')
              setFilterGroup('all')
              setFilterAvailableOnly(false)
            }}
            onDelete={handleDeleteClick}
            onEdit={handleEdit}
            onFilterGroupChange={setFilterGroup}
            onFilterKeywordChange={setFilterKeyword}
            onFilterProtocolChange={setFilterProtocol}
            onFilterAvailableOnlyChange={setFilterAvailableOnly}
            onOpenBatchDelete={() => setBatchDeleteConfirmOpen(true)}
            onOpenIPHealthDetail={openIPHealthDetail}
            onRefreshSingleSource={(sourceId) => void refreshSingleSource(sourceId, false)}
            onSort={({ column, order }) => {
              setSortColumn(column)
              setSortOrder(order)
            }}
            onTestOne={(record) => void handleTestOne(record)}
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
            refreshingAll={refreshingAllSources}
            refreshingSourceIds={refreshingSourceIds}
            cleaningMissing={cleaningMissing}
            missingCount={missingCount}
            fetchProxyOptions={fetchProxyOptions}
            onRefreshAll={() => void handleRefreshAllSources(false)}
            onRefreshOne={(sourceId) => void refreshSingleSource(sourceId, false)}
            onCleanupMissing={() => void handleCleanupMissingClick()}
            onReloadProxies={() => reloadPoolState()}
            onSaveSourceConfig={async (sourceId, autoRefresh, intervalM, fetchProxyId) => {
              try {
                await updateProxySourceConfig(sourceId, autoRefresh, intervalM, fetchProxyId)
                await reloadPoolState()
                toast.success('订阅源配置已更新')
              } catch (error: any) {
                toast.error(error?.message || '保存订阅源配置失败')
                throw error
              }
            }}
          />
        </TabsContent>
      </Tabs>

      <ProxyChainModal
        open={chainModalOpen}
        editingChain={editingChain}
        proxies={proxies}
        groups={groups}
        saving={savingChain}
        onClose={() => { setChainModalOpen(false); setEditingChain(null) }}
        onSave={handleSaveChain}
      />

      <ProxyPoolUsageGuideModal
        open={usageGuideOpen}
        onClose={() => setUsageGuideOpen(false)}
      />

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
        chainImportText={chainImportText}
        directImportText={directImportText}
        chainImportForm={chainImportForm}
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
        onChainImportTextChange={setChainImportText}
        onDirectImportTextChange={setDirectImportText}
        onApplyChainJSON={handleApplyChainJSON}
        onApplyDirectText={handleApplyDirectText}
        onChainImportFormChange={(patch) => setChainImportForm((prev) => ({ ...prev, ...patch }))}
        onChainImportHopChange={updateChainImportHop}
        onFillChainTemplate={handleFillChainTemplate}
        onCopyChainTemplate={() => void handleCopyChainTemplate()}
        onFillDirectTemplate={handleFillDirectTemplate}
        onCopyDirectTemplate={() => void handleCopyDirectTemplate()}
        onDirectImportFormChange={(patch) => setDirectImportForm((prev) => ({ ...prev, ...patch }))}
      />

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

      <ProxyPoolEditModal
        open={editModalOpen}
        saving={saving}
        groups={groups}
        editForm={editForm}
        chainEditMode={chainEditMode}
        chainEditForm={chainEditForm}
        directEditMode={directEditMode}
        directEditForm={directEditForm}
        onClose={() => setEditModalOpen(false)}
        onSave={handleSaveProxy}
        onChange={(patch) => setEditForm((prev) => ({ ...prev, ...patch }))}
        onChainEditFormChange={(patch) => setChainEditForm((prev) => ({ ...prev, ...patch }))}
        onDirectEditFormChange={(patch) => setDirectEditForm((prev) => ({ ...prev, ...patch }))}
        onChainEditHopChange={updateChainEditHop}
      />

      <ProxyPoolIPHealthDetailModal
        open={ipHealthDetailOpen}
        detail={currentIPHealthDetail}
        onClose={() => setIPHealthDetailOpen(false)}
      />

      <ProxyPoolCheckSettingsModal
        open={checkSettingsOpen}
        checkSettings={checkSettings}
        checkTargetsText={checkTargetsText}
        filterAvailableOnly={filterAvailableOnly}
        saving={savingCheckSettings}
        onClose={() => setCheckSettingsOpen(false)}
        onSave={handleSaveCheckSettings}
        onFilterAvailableOnlyChange={setFilterAvailableOnly}
        onCheckSettingsChange={setCheckSettings}
        onCheckTargetsTextChange={setCheckTargetsText}
      />

      <ConfirmModal
        open={deleteConfirmOpen}
        onClose={() => setDeleteConfirmOpen(false)}
        onConfirm={handleDeleteConfirm}
        title="确认删除"
        content="确定要删除这个代理吗？若被代理链或实例引用，相关节点将受影响。"
        confirmText="删除"
        danger
      />

      <ConfirmModal
        open={batchDeleteConfirmOpen}
        onClose={() => setBatchDeleteConfirmOpen(false)}
        onConfirm={handleBatchDeleteConfirm}
        title="批量删除"
        content={`确定要删除选中的 ${selectedCount} 个代理吗？此操作不可恢复。`}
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
