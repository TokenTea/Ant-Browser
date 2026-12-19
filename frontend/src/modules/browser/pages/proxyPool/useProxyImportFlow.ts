import { useState } from 'react'
import { toast } from '../../../../shared/components'
import { extractErrorMessage } from '../../../../shared/utils/errors'
import type { BrowserProxy } from '../../types'
import { fetchClashImportFromURL, setSourceIgnoredProxyNames } from '../../api'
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
} from './helpers'
import { appendSourceIgnoredProxyNames } from './storage'

interface UseProxyImportFlowOptions {
  proxies: BrowserProxy[]
  saveProxies: (list: BrowserProxy[]) => Promise<void>
}

export function useProxyImportFlow({
  proxies,
  saveProxies,
}: UseProxyImportFlowOptions) {
  const [importModalOpen, setImportModalOpen] = useState(false)
  const [importMode, setImportMode] = useState<ProxyImportMode>('clash')
  const [importUrl, setImportUrl] = useState('')
  const [importFetchProxyId, setImportFetchProxyId] = useState('')
  // 定时刷新开关 + 间隔（仅 URL 导入）：默认关闭，由用户在导入弹窗显式开启。
  // 开启后该源参与后端定时拉取（后端调度器默认启用），错过的时间点下次启动补上。
  const [importAutoRefresh, setImportAutoRefresh] = useState(false)
  const [importRefreshIntervalM, setImportRefreshIntervalM] = useState(1440)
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

  const handleRemovePreviewProxy = (proxyId: string) => {
    const target = previewList.find(item => item.proxyId === proxyId)
    if (target) {
      setRemovedPreviewProxyNames(prev => prev.includes(target.proxyName) ? prev : [...prev, target.proxyName])
    }
    setPreviewList(prev => prev.filter(item => item.proxyId !== proxyId))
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

  const handleFillDirectTemplate = () => {
    setDirectImportText(DIRECT_QUICK_IMPORT_TEMPLATE)
  }

  const handleCopyDirectTemplate = async () => {
    try {
      if (!navigator?.clipboard?.writeText) throw new Error('当前环境不支持剪贴板')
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
      if (groupName) setImportGroupName(groupName)
      setDirectImportText('')
      toast.success('文本已应用')
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '快速解析失败'), undefined, { title: '文本解析失败', persistent: false })
    }
  }

  const handleImportUrlChange = (nextValue: string) => {
    setImportUrl(nextValue)
    if (importResolvedUrl.trim() && nextValue.trim() !== importResolvedUrl.trim()) {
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
      if (!content) throw new Error('订阅内容为空')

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
      } else {
        if (directImportText.trim()) {
          const parsed = buildDirectImportCandidatesFromText(directImportText)
          candidates = parsed.candidates
          if (!previewGroupName) previewGroupName = parsed.defaultGroupName
        } else {
          candidates = [buildDirectImportCandidate(directImportForm)]
        }
      }
      if (!candidates.length) {
        toast.error('未解析到可导入节点', undefined, { title: '未找到可用节点', persistent: false })
        return
      }
      const preview = buildImportPreview(candidates, previewGroupName)
      setRemovedPreviewProxyNames([])
      setPreviewList(preview)
      setImportModalOpen(false)
      setPreviewModalOpen(true)
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '解析导入内容失败'), undefined, { title: '解析失败', persistent: false })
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
      const sourceID = isURLImport ? resolveImportSourceID(proxies, sourceURL, sourceNamePrefix) : ''
      const sourceAutoRefresh = isURLImport ? importAutoRefresh : false
      const sourceRefreshIntervalM = sourceAutoRefresh ? importRefreshIntervalM : 0
      const sourceLastRefreshAt = isURLImport ? new Date().toISOString() : ''
      const oldSourceProxies = isURLImport
        ? proxies.filter(item => (item.sourceId || '').trim() === sourceID)
        : []
      const pickExisting = createExistingProxyPicker(oldSourceProxies)
      // 持久化导入时选用的拉取代理：定时/手动刷新复用，避免被墙订阅导入后无法再刷新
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
        sourceFetchProxyId,
        }
      })
      // 与后端订阅刷新语义一致：名称匹配不上的旧节点不删除，
      // 保留在池内并标记异常（实例绑定不动），订阅里重新出现时自动恢复。
      // 保留行同步该源的新配置，避免同一源出现两套开关/间隔/拉取代理。
      const refreshedNames = new Set(newProxies.map(item => (item.proxyName || '').trim()))
      const keptMissing = isURLImport
        ? buildKeptMissingSourceProxies(oldSourceProxies, refreshedNames, {
          sourceAutoRefresh,
          sourceRefreshIntervalM,
          sourceFetchProxyId,
        })
        : []
      const allProxies = isURLImport
        ? proxies.filter(item => (item.sourceId || '').trim() !== sourceID).concat(newProxies, keptMissing)
        : [...proxies, ...newProxies]
      await saveProxies(allProxies)
      if (isURLImport && removedPreviewProxyNames.length > 0) {
        appendSourceIgnoredProxyNames(sourceID, removedPreviewProxyNames)
        try {
          await setSourceIgnoredProxyNames(sourceID, removedPreviewProxyNames)
        } catch {
          // 后端持久化失败不阻断导入，本地名单仍然生效
        }
      }
      setPreviewModalOpen(false)
      setImportUrl('')
      setImportFetchProxyId('')
      setImportAutoRefresh(false)
      setImportRefreshIntervalM(1440)
      setImportResolvedUrl('')
      setImportText('')
      setImportDnsServers('')
      setImportNamePrefix('')
      setImportGroupName('')
      setDirectImportText('')
      setDirectImportForm({ ...INITIAL_DIRECT_IMPORT_FORM })
      setPreviewList([])
      setRemovedPreviewProxyNames([])
      toast.success(`成功导入 ${newProxies.length} 个代理`)
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '导入代理失败'), undefined, { title: '导入失败' })
    } finally {
      setImporting(false)
    }
  }

  const canParseImport = importMode === 'clash'
    ? !!importText.trim()
    : !!directImportText.trim() || (!!directImportForm.server.trim() && !!directImportForm.port.trim())

  return {
    importModalOpen, setImportModalOpen, importMode, importUrl, importFetchProxyId, importAutoRefresh, setImportAutoRefresh, importRefreshIntervalM, setImportRefreshIntervalM, importResolvedUrl, importText,
    importDnsServers, importNamePrefix, importGroupName, directImportText,
    directImportForm, previewModalOpen, setPreviewModalOpen, previewList, removedPreviewProxyNames,
    importing, fetchingImportUrl, canParseImport, setImportText, setImportDnsServers,
    setImportNamePrefix, setImportGroupName, setImportFetchProxyId, setDirectImportText,
    setDirectImportForm, handleRemovePreviewProxy,
    handleImportModeChange, handleFillDirectTemplate,
    handleCopyDirectTemplate, handleApplyDirectText, handleImportUrlChange,
    handleFetchImportURL, handleParseImport, handleConfirmImport,
  }
}
