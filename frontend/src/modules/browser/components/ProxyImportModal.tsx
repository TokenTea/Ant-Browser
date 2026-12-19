import { useEffect, useMemo, useState } from 'react'
import { toast } from '../../../shared/components'
import { extractErrorMessage } from '../../../shared/utils/errors'
import type { BrowserProxy } from '../types'
import { fetchClashImportFromURL, saveBrowserProxies } from '../api'
import { selectUsableProxies, useProxySpeedStore } from '../proxySpeedStore'
import {
  DIRECT_QUICK_IMPORT_TEMPLATE,
  INITIAL_DIRECT_IMPORT_FORM,
  buildDirectImportCandidate,
  buildDirectImportCandidatesFromText,
  buildImportCandidatesFromClash,
  buildImportPreview,
  buildKeptMissingSourceProxies,
  createExistingProxyPicker,
  nextProxyID,
  parseClashImportText,
  parseDirectImportText,
  resolveImportSourceID,
  type DirectImportForm,
  type ProxyDisplayInfo,
  type ProxyImportMode,
} from '../pages/proxyPool/helpers'
import { ProxyPoolImportModal } from '../pages/proxyPool/ProxyPoolImportModal'
import { ProxyPoolPreviewModal } from '../pages/proxyPool/ProxyPoolModals'

export interface ProxyImportModalProps {
  open: boolean
  onClose: () => void
  existingProxies: BrowserProxy[]
  groups: string[]
  onImported?: (newProxies: BrowserProxy[]) => void | Promise<void>
}

export function ProxyImportModal({
  open,
  onClose,
  existingProxies,
  groups,
  onImported,
}: ProxyImportModalProps) {
  const [importMode, setImportMode] = useState<ProxyImportMode>('clash')
  const [importUrl, setImportUrl] = useState('')
  const [importFetchProxyId, setImportFetchProxyId] = useState('')
  const [importResolvedUrl, setImportResolvedUrl] = useState('')
  const [importText, setImportText] = useState('')
  const [importDnsServers, setImportDnsServers] = useState('')
  const [importNamePrefix, setImportNamePrefix] = useState('')
  const [importGroupName, setImportGroupName] = useState('')
  const [directImportText, setDirectImportText] = useState('')
  const [directImportForm, setDirectImportForm] = useState<DirectImportForm>(() => ({ ...INITIAL_DIRECT_IMPORT_FORM }))
  const [previewModalOpen, setPreviewModalOpen] = useState(false)
  const [previewList, setPreviewList] = useState<ProxyDisplayInfo[]>([])
  const [removedPreviewProxyNames, setRemovedPreviewProxyNames] = useState<string[]>([])
  const [importing, setImporting] = useState(false)
  const [fetchingImportUrl, setFetchingImportUrl] = useState(false)
  // 订阅拉取代理选项：只给测速成功（延迟为正）的节点，按延迟升序。
  const speedResults = useProxySpeedStore(state => state.results)
  const fetchProxyOptions = useMemo(
    () => selectUsableProxies(existingProxies, speedResults),
    [existingProxies, speedResults],
  )

  useEffect(() => {
    if (open) return
    setPreviewModalOpen(false)
  }, [open])

  const resetImportState = () => {
    setImportMode('clash')
    setImportUrl('')
    setImportFetchProxyId('')
    setImportResolvedUrl('')
    setImportText('')
    setImportDnsServers('')
    setImportNamePrefix('')
    setImportGroupName('')
    setDirectImportText('')
    setDirectImportForm({ ...INITIAL_DIRECT_IMPORT_FORM })
    setPreviewList([])
    setRemovedPreviewProxyNames([])
  }

  const handleImportModeChange = (nextMode: ProxyImportMode) => {
    setImportMode(nextMode)
    setImportResolvedUrl('')
    if (nextMode !== 'clash') {
      setImportUrl('')
      setImportFetchProxyId('')
      setImportDnsServers('')
    }
  }

  const handleImportUrlChange = (next: string) => {
    setImportUrl(next)
    if (importResolvedUrl.trim() && next.trim() !== importResolvedUrl.trim()) {
      setImportResolvedUrl('')
    }
  }

  const handleFetchImportURL = async () => {
    const targetURL = importUrl.trim()
    if (!targetURL) {
      toast.error('请输入订阅 URL', undefined, { title: '输入校验', persistent: false })
      return
    }

    setFetchingImportUrl(true)
    try {
      const result = await fetchClashImportFromURL(targetURL, importFetchProxyId)
      const content = (result?.content || '').trim()
      if (!content) {
        throw new Error('订阅内容为空')
      }

      setImportResolvedUrl((result?.url || targetURL).trim())
      setImportText(content)

      if (!importDnsServers.trim() && typeof result?.dnsServers === 'string' && result.dnsServers.trim()) {
        setImportDnsServers(result.dnsServers.trim())
      }
      if (!importGroupName.trim() && typeof result?.suggestedGroup === 'string' && result.suggestedGroup.trim()) {
        setImportGroupName(result.suggestedGroup.trim())
      }

      toast.success(`URL 获取成功，检测到 ${Math.max(0, Number(result?.proxyCount || 0))} 个代理`)
    } catch (error: unknown) {
      setImportResolvedUrl('')
      toast.error(extractErrorMessage(error, '订阅 URL 获取失败'), undefined, { title: '获取订阅失败' })
    } finally {
      setFetchingImportUrl(false)
    }
  }

  const handleParseImport = () => {
    try {
      const prefix = importNamePrefix.trim()
      let candidates
      let previewGroupName = importGroupName.trim()
      if (importMode === 'clash') {
        candidates = buildImportCandidatesFromClash(parseClashImportText(importText), prefix)
      } else if (directImportText.trim()) {
        const parsed = buildDirectImportCandidatesFromText(directImportText)
        candidates = parsed.candidates
        if (!previewGroupName) {
          previewGroupName = parsed.defaultGroupName
        }
      } else {
        candidates = [buildDirectImportCandidate(directImportForm)]
      }
      if (!candidates.length) {
        toast.error('未解析到可导入节点', undefined, { title: '未找到可用节点', persistent: false })
        return
      }
      setPreviewList(buildImportPreview(candidates, previewGroupName))
      setRemovedPreviewProxyNames([])
      setPreviewModalOpen(true)
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '解析导入内容失败'), undefined, { title: '解析失败', persistent: false })
    }
  }

  const handleFillDirectTemplate = () => {
    setDirectImportText(DIRECT_QUICK_IMPORT_TEMPLATE)
  }

  const handleCopyDirectTemplate = async () => {
    try {
      if (!navigator?.clipboard?.writeText) {
        throw new Error('当前环境不支持剪贴板')
      }
      await navigator.clipboard.writeText(DIRECT_QUICK_IMPORT_TEMPLATE)
      toast.success('JSON 模板已复制')
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '复制模板失败'), undefined, { title: '复制模板失败', persistent: false })
    }
  }

  const handleApplyDirectText = () => {
    try {
      const { form, groupName } = parseDirectImportText(directImportText)
      setDirectImportForm(form)
      if (groupName) {
        setImportGroupName(groupName)
      }
      setDirectImportText('')
      toast.success('文本已应用')
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '快速解析失败'), undefined, { title: '文本解析失败', persistent: false })
    }
  }

  const handleConfirmImport = async () => {
    if (previewList.length === 0) {
      toast.error('请至少保留 1 个节点后再导入', undefined, { title: '输入校验', persistent: false })
      return
    }
    setImporting(true)
    try {
      const sourceURL = importMode === 'clash' ? importResolvedUrl.trim() : ''
      const isURLImport = !!sourceURL
      const sourceNamePrefix = importMode === 'clash' ? importNamePrefix.trim() : ''
      const sourceID = isURLImport ? resolveImportSourceID(existingProxies, sourceURL, sourceNamePrefix) : ''
      // 该入口没有自动刷新开关 UI：与既有行为一致，导入的订阅默认手动刷新，
      // 需要定时刷新时在代理池页的更新管理里开启。
      const sourceAutoRefresh = false
      const sourceRefreshIntervalM = 0
      const sourceLastRefreshAt = isURLImport ? new Date().toISOString() : ''
      const oldSourceProxies = isURLImport
        ? existingProxies.filter(item => (item.sourceId || '').trim() === sourceID)
        : []
      const pickExisting = createExistingProxyPicker(oldSourceProxies)
      const sourceFetchProxyId = (importMode === 'clash' ? importFetchProxyId.trim() : '') || undefined

      const newProxies: BrowserProxy[] = previewList.map((p) => {
        const existingProxy = pickExisting(p.proxyName, p.proxyConfig)
        return {
          proxyId: existingProxy?.proxyId || nextProxyID(),
          proxyName: p.proxyName,
          proxyConfig: p.proxyConfig,
          dnsServers: importMode === 'clash' ? importDnsServers.trim() || undefined : undefined,
          groupName: p.groupName.trim() || undefined,
          sourceId: sourceID || undefined,
          sourceUrl: sourceURL || undefined,
          sourceNamePrefix: sourceNamePrefix || undefined,
          sourceAutoRefresh,
          sourceRefreshIntervalM,
          sourceLastRefreshAt: sourceLastRefreshAt || undefined,
          // 持久化导入时选用的拉取代理：定时/手动刷新复用，避免被墙订阅导入后无法再刷新
          sourceFetchProxyId,
        }
      })
      // 与代理池导入和后端刷新同语义：订阅里消失的旧节点标异常保留，不物理删除
      //（删除会让绑定这些节点的实例悬空）。
      const refreshedNames = new Set(newProxies.map(item => (item.proxyName || '').trim()))
      const keptMissing = isURLImport
        ? buildKeptMissingSourceProxies(oldSourceProxies, refreshedNames, {
          sourceAutoRefresh,
          sourceRefreshIntervalM,
          sourceFetchProxyId,
        })
        : []
      const allProxies = isURLImport
        ? existingProxies.filter(item => (item.sourceId || '').trim() !== sourceID).concat(newProxies, keptMissing)
        : [...existingProxies, ...newProxies]

      await saveBrowserProxies(allProxies)
      await onImported?.(newProxies)
      toast.success(`成功导入 ${newProxies.length} 个代理`)
      setPreviewModalOpen(false)
      resetImportState()
      onClose()
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '导入代理失败'), undefined, { title: '导入失败' })
    } finally {
      setImporting(false)
    }
  }

  const handleRemovePreviewProxy = (proxyId: string) => {
    setPreviewList(prev => {
      const removed = prev.find(item => item.proxyId === proxyId)
      if (removed?.proxyName) {
        setRemovedPreviewProxyNames(names => [...names, removed.proxyName])
      }
      return prev.filter(item => item.proxyId !== proxyId)
    })
  }

  const canParseImport = importMode === 'clash'
    ? !!importText.trim()
    : !!directImportText.trim() || (!!directImportForm.server.trim() && !!directImportForm.port.trim())

  return (
    <>
      <ProxyPoolImportModal
        open={open}
        groups={groups}
        showAutoRefresh={false}
        importMode={importMode}
        importUrl={importUrl}
        importFetchProxyId={importFetchProxyId}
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
        onClose={onClose}
        onParse={handleParseImport}
        onFetchImportUrl={() => void handleFetchImportURL()}
        onImportModeChange={handleImportModeChange}
        onImportUrlChange={handleImportUrlChange}
        onImportFetchProxyIdChange={setImportFetchProxyId}
        onImportTextChange={setImportText}
        onImportDnsServersChange={setImportDnsServers}
        onImportNamePrefixChange={setImportNamePrefix}
        onImportGroupNameChange={setImportGroupName}
        onDirectImportTextChange={setDirectImportText}
        onApplyDirectText={handleApplyDirectText}
        onFillDirectTemplate={handleFillDirectTemplate}
        onCopyDirectTemplate={() => void handleCopyDirectTemplate()}
        onDirectImportFormChange={(patch) => setDirectImportForm(prev => ({ ...prev, ...patch }))}
      />
      <ProxyPoolPreviewModal
        open={previewModalOpen}
        importMode={importMode}
        importDnsServers={importDnsServers}
        previewList={previewList}
        removedPreviewProxyNames={removedPreviewProxyNames}
        importing={importing}
        onClose={() => setPreviewModalOpen(false)}
        onBack={() => setPreviewModalOpen(false)}
        onConfirm={() => void handleConfirmImport()}
        onRemoveProxy={handleRemovePreviewProxy}
      />
    </>
  )
}
