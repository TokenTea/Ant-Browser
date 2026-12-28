import { useEffect, useState, useCallback, useRef } from 'react'
import { ArrowDownToLine, ChevronDown, FileArchive, FolderOpen, FolderSearch, Monitor, MoreHorizontal, Plus } from 'lucide-react'
import {
  Badge,
  Button,
  Card,
  ConfirmModal,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  PageHeader,
  Table,
  Tooltip,
  toast,
} from '../../../shared/components'
import type { TableColumn } from '../../../shared/components/Table'
import type { BrowserCore, BrowserCoreInput, BrowserCoreValidateResult, BrowserSettings, BrowserCoreExtended, BrowserProxy } from '../types'
import { fetchBrowserCores, saveBrowserCore, deleteBrowserCore, setDefaultBrowserCore, validateBrowserCorePath, openCorePath, fetchBrowserSettings, saveBrowserSettings, fetchCoreExtendedInfo, scanBrowserCores, importLocalBrowserCore, importLocalBrowserCoreDirectory, importSystemBrowsers, BrowserCoreDownload, fetchBrowserProxies, redownloadBrowserCore } from '../api'
import { EventsOn, EventsOff } from '../../../wailsjs/runtime/runtime'
import { extractErrorMessage } from '../../../shared/utils/errors'
import { useLayoutStore } from '../../../store/layoutStore'
import { GlobalBrowserSettingsModal } from '../components/GlobalBrowserSettingsModal'
import { CoreDownloadModal } from './coreManagement/CoreDownloadModal'
import { fetchCoreDownloadRecommendation, type CoreDownloadRecommendation } from './coreManagement/coreDownloadRecommendation'
import { CoreEditModal } from './coreManagement/CoreEditModal'
import { CoreSettingsCard } from './coreManagement/CoreSettingsCard'
import type { CoreDisplayInfo, CoreDownloadForm, CoreDownloadProgress, CoreDownloadSource, CoreEditForm } from './coreManagement.types'

function engineBadgeConfig(engineType: string): { label: string; variant: 'default' | 'success' | 'warning' | 'info' } {
  switch (engineType) {
    case 'aliasmode-chromium':
      return { label: 'Aliasmode 主力', variant: 'default' }
    case 'vanilla-chromium':
      return { label: 'Vanilla 原生', variant: 'default' }
    default:
      return { label: 'Fingerprint', variant: 'default' }
  }
}

function isFingerprint148Core(core: Pick<CoreDisplayInfo, 'effectiveEngineType' | 'chromeVersion' | 'coreName' | 'corePath'>): boolean {
  if (core.effectiveEngineType !== 'fingerprint-chromium') return false
  const version = (core.chromeVersion || '').trim()
  if (version.startsWith('148')) return true
  if (!version) {
    return /(?:^|\D)148(?:\.\d+|\D|$)/.test(core.coreName || '') || /(?:^|\D)148(?:\.\d+|\D|$)/.test(core.corePath || '')
  }
  return false
}

export function CoreManagementPage() {
  const [cores, setCores] = useState<BrowserCore[]>([])
  const [displayList, setDisplayList] = useState<CoreDisplayInfo[]>([])
  const [loading, setLoading] = useState(true)
  const [settingsLoaded, setSettingsLoaded] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [importing, setImporting] = useState(false)
  const [importingSystem, setImportingSystem] = useState(false)

  // 全局设置状态
  const activeGlobalModal = useLayoutStore((state) => state.activeGlobalModal)
  const openGlobalModal = useLayoutStore((state) => state.openGlobalModal)
  const closeGlobalModals = useLayoutStore((state) => state.closeGlobalModals)
  const [settings, setSettings] = useState<BrowserSettings>({
    maxConcurrentInstances: 0,
    userDataRoot: '',
    defaultFingerprintArgs: [],
    defaultLaunchArgs: [],
    defaultStartUrls: [],
    restoreLastSession: false,
    autoSyncDisplayScale: true,
    bridgeCustomDns: '',
  })
  const [draftSettings, setDraftSettings] = useState<BrowserSettings>({
    maxConcurrentInstances: 0,
    userDataRoot: '',
    defaultFingerprintArgs: [],
    defaultLaunchArgs: [],
    defaultStartUrls: [],
    restoreLastSession: false,
    autoSyncDisplayScale: true,
    bridgeCustomDns: '',
  })
  const [fingerprintText, setFingerprintText] = useState('')
  const [launchText, setLaunchText] = useState('')
  const [startUrlsText, setStartUrlsText] = useState('')
  const [savingSettings, setSavingSettings] = useState(false)
  const settingsModalOpen = activeGlobalModal === 'global_settings'

  // 编辑弹窗状态
  const [editModalOpen, setEditModalOpen] = useState(false)
  const [editingCore, setEditingCore] = useState<BrowserCore | null>(null)
  const [editForm, setEditForm] = useState<CoreEditForm>({ coreName: '', corePath: '', engineType: '' })
  const [saving, setSaving] = useState(false)
  const [pathValidating, setPathValidating] = useState(false)
  const [pathValidResult, setPathValidResult] = useState<BrowserCoreValidateResult | null>(null)

  // 删除确认状态
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false)
  const [deletingCore, setDeletingCore] = useState<CoreDisplayInfo | null>(null)

  // 内核下载
  const [downloadModalOpen, setDownloadModalOpen] = useState(false)
  const [downloadForm, setDownloadForm] = useState<CoreDownloadForm>({ source: 'aliasmode-chromium', name: '', url: '', proxyMode: 'system', proxyId: '', mode: 'download' })
  const [downloadProgress, setDownloadProgress] = useState<CoreDownloadProgress | null>(null)
  const [downloadRecommendation, setDownloadRecommendation] = useState<CoreDownloadRecommendation | null>(null)
  const [recommendationLoading, setRecommendationLoading] = useState(false)
  const [recommendationError, setRecommendationError] = useState('')
  const recommendationSeqRef = useRef(0)
  const pathValidateSeqRef = useRef(0)
  const [importProgress, setImportProgress] = useState<CoreDownloadProgress | null>(null)
  const [proxies, setProxies] = useState<BrowserProxy[]>([])

  const loadProxies = useCallback(async () => {
    try {
      const list = await fetchBrowserProxies()
      setProxies(list)
    } catch (error: unknown) {
      console.warn('获取代理列表失败:', error)
      toast.error(extractErrorMessage(error, '获取代理列表失败'))
    }
  }, [])

  useEffect(() => {
    loadData()
    void loadProxies()

    // 监听下载进度
    const onDownloadProgress = (data: { phase: string; progress: number; message: string }) => {
      setDownloadProgress(data)
      if (data.phase === 'done') {
        toast.success(data.message)
        setTimeout(() => {
          setDownloadModalOpen(false)
          setDownloadProgress(null)
          loadData() // 更新内核列表
        }, 1500)
      } else if (data.phase === 'error') {
        toast.error(data.message)
        setDownloadProgress(null) // 清理进度使其可以重新开始
      }
    }
    EventsOn('download:progress', onDownloadProgress)

    const onImportProgress = (data: { phase: string; progress: number; message: string }) => {
      setImportProgress(data)
      if (data.phase === 'done' || data.phase === 'error') {
        setTimeout(() => setImportProgress(null), 1200)
      }
    }
    EventsOn('core-import:progress', onImportProgress)

    return () => {
      EventsOff('download:progress')
      EventsOff('core-import:progress')
    }
  }, [])

  const loadData = async () => {
    setLoading(true)
    try {
      // 并行加载设置、内核列表和扩展信息
      const [settingsData, coreList, extendedInfo] = await Promise.all([
        fetchBrowserSettings(),
        fetchBrowserCores(),
        fetchCoreExtendedInfo(),
      ])

      setSettings(settingsData)
      setSettingsLoaded(true)
      setCores(coreList)

      // 创建扩展信息映射
      const extendedMap = new Map<string, BrowserCoreExtended>()
      extendedInfo.forEach(info => extendedMap.set(info.coreId, info))

      // 验证所有路径并合并扩展信息
      const displayInfoList: CoreDisplayInfo[] = await Promise.all(
        coreList.map(async (core) => {
          const result = await validateBrowserCorePath(core.corePath)
          const extended = extendedMap.get(core.coreId)
          return {
            coreId: core.coreId,
            coreName: core.coreName,
            corePath: core.corePath,
            engineType: core.engineType || extended?.engineType || '',
            effectiveEngineType: extended?.effectiveEngineType || core.engineType || 'fingerprint-chromium',
            engineSource: extended?.engineSource || (core.engineType ? 'manual' : 'default'),
            isDefault: core.isDefault,
            pathValid: result.valid,
            pathMessage: result.message,
            chromeVersion: extended?.chromeVersion || '',
            instanceCount: extended?.instanceCount || 0,
          }
        })
      )
      setDisplayList(displayInfoList)
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '加载内核列表失败'))
    } finally {
      setLoading(false)
    }
  }

  // 防抖验证路径
  const validatePath = useCallback(async (path: string) => {
    const seq = ++pathValidateSeqRef.current
    if (!path.trim()) {
      setPathValidResult(null)
      setPathValidating(false)
      return
    }
    setPathValidating(true)
    try {
      const result = await validateBrowserCorePath(path)
      if (pathValidateSeqRef.current !== seq) return
      setPathValidResult(result)
    } catch (error: unknown) {
      if (pathValidateSeqRef.current !== seq) return
      const message = extractErrorMessage(error, '验证内核路径失败')
      console.warn('验证内核路径失败:', error)
      setPathValidResult({ valid: false, message })
    } finally {
      if (pathValidateSeqRef.current === seq) {
        setPathValidating(false)
      }
    }
  }, [])

  // 路径输入变化时触发验证（防抖）
  useEffect(() => {
    if (!editModalOpen) {
      pathValidateSeqRef.current += 1
      setPathValidating(false)
      return
    }
    const timer = setTimeout(() => {
      if (editForm.corePath) {
        void validatePath(editForm.corePath)
      } else {
        pathValidateSeqRef.current += 1
        setPathValidResult(null)
        setPathValidating(false)
      }
    }, 500)
    return () => clearTimeout(timer)
  }, [editForm.corePath, editModalOpen, validatePath])

  const resolveSelectedDownloadProxy = useCallback((proxyMode: string, proxyId: string) => {
    if (proxyMode === 'system') return { proxyConfig: '__system__', proxyId: '' }
    if (proxyMode === 'direct') return { proxyConfig: '__direct__', proxyId: '' }
    const proxyProfile = proxies.find(p => p.proxyId === proxyId)
    return {
      proxyConfig: proxyProfile?.proxyConfig || '',
      proxyId: proxyId || '',
    }
  }, [proxies])

  const refreshDownloadRecommendation = useCallback(async (source: CoreDownloadSource, proxyMode: string, proxyId: string) => {
    const seq = ++recommendationSeqRef.current
    setRecommendationLoading(true)
    setRecommendationError('')
    setDownloadRecommendation(null)
    try {
      const selected = resolveSelectedDownloadProxy(proxyMode, proxyId)
      const rec = await fetchCoreDownloadRecommendation(source, selected.proxyConfig, selected.proxyId)
      if (recommendationSeqRef.current !== seq) return
      setDownloadRecommendation(rec)
      if (rec) {
        setDownloadForm(prev => (prev.source === source && !prev.url.trim()
          ? { ...prev, url: rec.downloadUrl }
          : prev))
      }
    } catch (error: unknown) {
      if (recommendationSeqRef.current !== seq) return
      const msg = extractErrorMessage(error, '获取推荐地址失败')
      setRecommendationError(msg)
    } finally {
      if (recommendationSeqRef.current === seq) {
        setRecommendationLoading(false)
      }
    }
  }, [resolveSelectedDownloadProxy])

  useEffect(() => {
    if (!downloadModalOpen) {
      recommendationSeqRef.current += 1
      return
    }
    void refreshDownloadRecommendation(downloadForm.source, downloadForm.proxyMode, downloadForm.proxyId)
  }, [downloadModalOpen, downloadForm.source, downloadForm.proxyMode, downloadForm.proxyId, refreshDownloadRecommendation])

  // 表格列定义
  const columns: TableColumn<CoreDisplayInfo>[] = [
    {
      key: 'coreName',
      title: '内核名称',
      render: (val, record) => (
        <div className="w-full min-w-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <Tooltip content={String(val || '')} side="top" className="max-w-[360px] break-all">
              <span className="truncate font-medium text-[var(--color-text-primary)] min-w-0">
                {val || '-'}
              </span>
            </Tooltip>
            {record.isDefault && <Badge variant="info" size="sm" className="shrink-0">默认</Badge>}
          </div>
          <Tooltip content={record.corePath || '-'} side="top" className="max-w-[440px] break-all">
            <span className="mt-0.5 block w-full truncate font-mono-data text-[12px] text-[var(--color-text-muted)]">
              {record.corePath || '-'}
            </span>
          </Tooltip>
        </div>
      ),
    },
    {
      key: 'effectiveEngineType',
      title: '驱动',
      width: '166px',
      render: (_, record) => {
        const badge = engineBadgeConfig(record.effectiveEngineType)
        return (
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <Badge variant={badge.variant} size="sm">{badge.label}</Badge>
            <span className="text-xs text-[#667085]">{record.engineSource === 'manual' ? '手动' : '自动'}</span>
          </span>
        )
      },
    },
    {
      key: 'chromeVersion',
      title: 'Chrome 版本',
      width: '132px',
      render: (val) => (
        <Tooltip content={val ? String(val) : undefined} side="top">
          <span className="block truncate font-mono-data text-[13px] text-[#475467]">
            {val || '-'}
          </span>
        </Tooltip>
      ),
    },
    {
      key: 'instanceCount',
      title: '使用实例',
      width: '80px',
      align: 'center',
      render: (val) => <Badge variant="default" size="sm">{val}</Badge>,
    },
    {
      key: 'pathValid',
      title: '状态',
      width: '76px',
      align: 'center',
      render: (val) => (
        <Badge variant={val ? 'success' : 'error'} size="sm" dot>
          {val ? '有效' : '无效'}
        </Badge>
      ),
    },
    {
      key: 'actions',
      title: '操作',
      width: '144px',
      align: 'right',
      render: (_, record) => {
        const deleteReason = record.instanceCount > 0
          ? `已有 ${record.instanceCount} 个实例使用此内核，不能删除`
          : record.isDefault
            ? '默认内核不能删除'
            : ''
        return (
          <div className="inline-flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
            <Tooltip content="打开目录" side="top">
              <Button type="button" size="icon-sm" variant="ghost" aria-label="打开目录" onClick={() => handleOpenPath(record.corePath)}>
                <FolderOpen className="w-4 h-4" />
              </Button>
            </Tooltip>
            <Button type="button" size="sm" variant="ghost" className="px-2" onClick={() => handleEdit(record)}>
              编辑
            </Button>
            <DropdownMenu>
              <Tooltip content="更多操作" side="top">
                <DropdownMenuTrigger asChild>
                  <Button type="button" size="icon-sm" variant="ghost" aria-label="更多操作">
                    <MoreHorizontal className="w-4 h-4" />
                  </Button>
                </DropdownMenuTrigger>
              </Tooltip>
              <DropdownMenuContent align="end" className="w-40">
                {!record.isDefault && (
                  <DropdownMenuItem onSelect={() => handleSetDefault(record.coreId)}>
                    设为默认内核
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onSelect={() => handleRedownload(record)}>
                  重新下载
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  danger
                  disabled={Boolean(deleteReason)}
                  onSelect={() => { if (!deleteReason) handleDeleteClick(record) }}
                >
                  {record.instanceCount > 0 ? '删除（使用中）' : record.isDefault ? '删除（默认内核）' : '删除内核'}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )
      },
    },
  ]

  // 打开内核路径
  const handleOpenPath = async (corePath: string) => {
    try {
      await openCorePath(corePath)
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '打开目录失败'), undefined, { title: '打开内核目录失败' })
    }
  }

  // 扫描 chrome 目录，自动注册新内核
  const handleScan = async () => {
    setScanning(true)
    try {
      await scanBrowserCores()
      await loadData()
      toast.success('扫描完成')
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '扫描失败'), undefined, { title: '扫描内核失败' })
    } finally {
      setScanning(false)
    }
  }

  const handleImportLocal = async () => {
    setImporting(true)
    setImportProgress({ phase: 'selecting', progress: 0, message: '请选择本地内核包...' })
    try {
      const imported = await importLocalBrowserCore()
      if (!imported) {
        setImportProgress(null)
        return
      }
      await loadData()
      toast.success(`已导入：${imported.coreName}`)
    } catch (error: unknown) {
      setImportProgress(null)
      toast.error(extractErrorMessage(error, '导入失败'), undefined, { title: '导入本地内核失败' })
    } finally {
      setImporting(false)
    }
  }

  const handleImportLocalDirectory = async () => {
    setImporting(true)
    setImportProgress({ phase: 'selecting', progress: 0, message: '请选择已解压内核目录...' })
    try {
      const imported = await importLocalBrowserCoreDirectory()
      if (!imported) {
        setImportProgress(null)
        return
      }
      await loadData()
      toast.success(`已导入解压目录内核：${imported.coreName}`)
    } catch (error: unknown) {
      setImportProgress(null)
      toast.error(extractErrorMessage(error, '导入解压目录失败'), undefined, { title: '导入本地内核目录失败' })
    } finally {
      setImporting(false)
    }
  }

  const handleImportSystemBrowsers = async () => {
    setImportingSystem(true)
    try {
      const res = await importSystemBrowsers()
      const importedCores = res?.importedCores || []
      await loadData()
      if (importedCores.length > 0) {
        toast.success(`已导入本机浏览器：${importedCores.map(core => core.coreName).join('、')}`)
      } else if ((res?.discoveredCount || 0) > 0) {
        toast.info(`检测到 ${res.discoveredCount} 个本机浏览器，均已注册`)
      } else {
        toast.warning('未在本机检测到可用的 Google Chrome 或 Microsoft Edge')
      }
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '导入本机浏览器失败'), undefined, { title: '导入本机浏览器失败' })
    } finally {
      setImportingSystem(false)
    }
  }

  // 新增内核
  const handleAdd = () => {
    setEditingCore(null)
    setEditForm({ coreName: '', corePath: '', engineType: '' })
    setPathValidResult(null)
    setEditModalOpen(true)
  }

  // 编辑内核
  const handleEdit = (record: CoreDisplayInfo) => {
    const core = cores.find(c => c.coreId === record.coreId)
    if (core) {
      setEditingCore(core)
      setEditForm({ coreName: core.coreName, corePath: core.corePath, engineType: core.engineType || record.engineType || '' })
      setPathValidResult({ valid: record.pathValid, message: record.pathMessage })
      setEditModalOpen(true)
    }
  }

  const handleOpenDownload = () => {
    const defaultSource: CoreDownloadSource = 'aliasmode-chromium'
    setDownloadForm({ source: defaultSource, name: '', url: '', proxyMode: 'system', proxyId: '', mode: 'download' })
    setDownloadProgress(null)
    void loadProxies()
    setDownloadModalOpen(true)
  }

  const handleRedownload = (record: CoreDisplayInfo) => {
    const source: CoreDownloadSource = record.effectiveEngineType === 'aliasmode-chromium'
      ? 'aliasmode-chromium'
      : 'fingerprint-chromium'
    setDownloadForm({ coreId: record.coreId, source, name: record.coreName, url: '', proxyMode: 'system', proxyId: '', mode: 'redownload' })
    setDownloadProgress(null)
    void loadProxies()
    setDownloadModalOpen(true)
  }

  const handleDownloadSourceChange = (source: CoreDownloadSource) => {
    setDownloadForm(prev => ({ ...prev, source, url: '' }))
  }

  // 保存内核
  const handleSaveCore = async () => {
    if (!editForm.coreName.trim()) {
      toast.error('请输入内核名称', undefined, { title: '输入校验', persistent: false })
      return
    }
    if (!editForm.corePath.trim()) {
      toast.error('请输入内核路径', undefined, { title: '输入校验', persistent: false })
      return
    }
    setSaving(true)
    try {
      const input: BrowserCoreInput = {
        coreId: editingCore?.coreId || `core-${Date.now()}`,
        coreName: editForm.coreName.trim(),
        corePath: editForm.corePath.trim(),
        engineType: editForm.engineType || '',
        isDefault: editingCore?.isDefault || false,
      }
      await saveBrowserCore(input)
      await loadData()
      setEditModalOpen(false)
      toast.success(editingCore ? '内核已更新' : '内核已添加')
    } catch (error: unknown) {
      toast.error(`内核「${editForm.coreName.trim()}」保存失败：${extractErrorMessage(error, '未知错误')}`, undefined, { title: '保存内核失败' })
    } finally {
      setSaving(false)
    }
  }

  // 删除点击
  const handleDeleteClick = (record: CoreDisplayInfo) => {
	if (record.instanceCount > 0) {
		toast.warning(`已有 ${record.instanceCount} 个实例使用此内核，不能删除`)
		return
	}
    if (record.isDefault) {
      toast.warning('默认内核不能删除')
      return
    }
    setDeletingCore(record)
    setDeleteConfirmOpen(true)
  }

  // 确认删除
  const handleDeleteConfirm = async () => {
    if (!deletingCore) return
    const targetName = deletingCore.coreName || deletingCore.coreId
    try {
      await deleteBrowserCore(deletingCore.coreId)
      await loadData()
      toast.success('内核已删除')
    } catch (error: unknown) {
      toast.error(`内核「${targetName}」删除失败：${extractErrorMessage(error, '未知错误')}`, undefined, { title: '删除内核失败' })
    }
    setDeletingCore(null)
  }

  // 设为默认
  const handleSetDefault = async (coreId: string) => {
    const target = cores.find(c => c.coreId === coreId)
    const targetName = target?.coreName || coreId
    try {
      await setDefaultBrowserCore(coreId)
      await loadData()
      toast.success('已设为默认内核')
    } catch (error: unknown) {
      toast.error(`设置默认内核「${targetName}」失败：${extractErrorMessage(error, '未知错误')}`, undefined, { title: '设置默认内核失败' })
    }
  }

  // 开始下载
  const handleStartDownloadCore = async () => {
    if (!downloadForm.name.trim() || !downloadForm.url.trim()) {
      toast.error('请输入名称和下载地址', undefined, { title: '输入校验', persistent: false })
      return
    }
    if (downloadForm.mode === 'redownload' && !downloadForm.coreId) {
      toast.error('缺少内核 ID', undefined, { title: '输入校验', persistent: false })
      return
    }
    setDownloadProgress({ phase: 'starting', progress: 0, message: '准备下载...' })
    try {
      // 在这儿我们需要从 proxies 中寻找匹配到的代理设定，如果有则传过去的 url
      let targetProxy = ''
      if (downloadForm.proxyMode === 'system') {
        targetProxy = '__system__'
      } else if (downloadForm.proxyMode === 'direct') {
        targetProxy = '__direct__'
      } else {
        const proxyProfile = proxies.find(p => p.proxyId === downloadForm.proxyId)
        targetProxy = downloadForm.proxyId
        if (proxyProfile && proxyProfile.proxyConfig) {
          targetProxy = proxyProfile.proxyConfig
        }
      }

      if (downloadForm.mode === 'redownload') {
        await redownloadBrowserCore(downloadForm.coreId || '', downloadForm.url.trim(), targetProxy)
      } else {
        await BrowserCoreDownload(downloadForm.name.trim(), downloadForm.url.trim(), targetProxy, downloadForm.source)
      }
    } catch (err: unknown) {
      toast.error(`内核「${downloadForm.name.trim()}」启动下载失败：${extractErrorMessage(err, '未知错误')}`, undefined, { title: '启动下载失败' })
      setDownloadProgress(null)
    }
  }

  // 打开设置编辑弹窗
  const handleEditSettings = async () => {
    try {
      const latest = await fetchBrowserSettings()
      setSettings(latest)
      setDraftSettings(latest)
      setFingerprintText((latest.defaultFingerprintArgs || []).join('\n'))
      setLaunchText((latest.defaultLaunchArgs || []).join('\n'))
      setStartUrlsText((latest.defaultStartUrls || []).join('\n'))
      openGlobalModal('global_settings')
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '读取全局设置失败'))
    }
  }

  // 保存设置
  const handleSaveSettings = async () => {
    setSavingSettings(true)
    try {
      const newSettings: BrowserSettings = {
        ...draftSettings,
        userDataRoot: draftSettings.userDataRoot.trim(),
        defaultFingerprintArgs: fingerprintText.split('\n').map(s => s.trim()).filter(Boolean),
        defaultLaunchArgs: launchText.split('\n').map(s => s.trim()).filter(Boolean),
        defaultStartUrls: startUrlsText.split('\n').map(s => s.trim()).filter(Boolean),
      }
      await saveBrowserSettings(newSettings)
      setSettings(newSettings)
      closeGlobalModals()
      toast.success('设置已保存')
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '保存失败'), undefined, { title: '保存设置失败' })
    } finally {
      setSavingSettings(false)
    }
  }


  const hasFingerprint148Core = displayList.some(isFingerprint148Core)

  return (
    <div className="w-full max-w-[1440px] space-y-5 animate-fade-in">
      <PageHeader
        title="内核管理"
        actions={(
          <>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="secondary"
                  loading={importing || importingSystem}
                  icon={<ArrowDownToLine className="w-4 h-4" />}
                >
                  导入本地
                  <ChevronDown className="w-4 h-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-[184px]">
                <DropdownMenuItem onSelect={() => void handleImportLocal()}>
                  <FileArchive className="w-4 h-4 shrink-0 text-[var(--color-text-muted)]" />
                  <span>内核压缩包</span>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void handleImportLocalDirectory()}>
                  <FolderOpen className="w-4 h-4 shrink-0 text-[var(--color-text-muted)]" />
                  <span>本地解压目录</span>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => void handleImportSystemBrowsers()}>
                  <Monitor className="w-4 h-4 shrink-0 text-[var(--color-text-muted)]" />
                  <span>本地浏览器</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="secondary">
                  <span>更多</span>
                  <ChevronDown className="w-4 h-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-[164px]">
                <DropdownMenuItem disabled={scanning} onSelect={() => void handleScan()}>
                  <FolderSearch className="w-4 h-4 shrink-0 text-[var(--color-text-muted)]" />
                  <span>{scanning ? '扫描内核中...' : '扫描内核'}</span>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={handleAdd}>
                  <Plus className="w-4 h-4 shrink-0 text-[var(--color-text-muted)]" />
                  <span>手动新增内核</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button onClick={handleOpenDownload}>下载内核</Button>
          </>
        )}
      />

      {importProgress && (
        <div className="flex items-center justify-between rounded-lg border border-[var(--color-border-default)] bg-[var(--color-bg-secondary)] px-3 py-2 text-sm">
          <span className="text-[var(--color-text-secondary)]">{importProgress.message}</span>
          <span className="text-[var(--color-text-muted)]">{Math.max(0, Math.min(100, importProgress.progress))}%</span>
        </div>
      )}

      <CoreSettingsCard settings={settings} loading={loading && !settingsLoaded} onEdit={() => { void handleEditSettings() }} />

      {/* 内核列表卡片 */}
      <Card padding="none" title="内核列表">
        {hasFingerprint148Core && (
          <div className="border-b border-amber-200 bg-amber-50/70 px-5 py-3 text-[13px] leading-relaxed text-amber-800">
            检测到 Fingerprint Chromium 148 内核：严格 Cloudflare 验证站点易出现循环校验，建议切换 Aliasmode 或 Vanilla
          </div>
        )}
        <Table
          columns={columns}
          data={displayList}
          rowKey="coreId"
          loading={loading}
          tableLayout="fixed"
          compact
          tableMinWidth={820}
          maxHeight="none"
          emptyText="暂无内核，请添加内核"
        />
      </Card>

      <GlobalBrowserSettingsModal
        open={settingsModalOpen}
        settings={draftSettings}
        fingerprintText={fingerprintText}
        launchText={launchText}
        startUrlsText={startUrlsText}
        savingSettings={savingSettings}
        onClose={closeGlobalModals}
        onSave={() => { void handleSaveSettings() }}
        onSettingsChange={(patch) => setDraftSettings((prev) => ({ ...prev, ...patch }))}
        onFingerprintTextChange={setFingerprintText}
        onLaunchTextChange={setLaunchText}
        onStartUrlsTextChange={setStartUrlsText}
      />

      <CoreEditModal
        open={editModalOpen}
        isEditing={Boolean(editingCore)}
        form={editForm}
        saving={saving}
        pathValidating={pathValidating}
        pathValidResult={pathValidResult}
        setForm={setEditForm}
        onClose={() => setEditModalOpen(false)}
        onSave={handleSaveCore}
      />

      {/* 删除确认弹窗 */}
      <ConfirmModal
        open={deleteConfirmOpen}
        onClose={() => setDeleteConfirmOpen(false)}
        onConfirm={handleDeleteConfirm}
        title="删除内核"
        content={`确定要删除内核"${deletingCore?.coreName}"吗？此操作不可恢复。`}
        confirmText="删除"
        danger
      />

      <CoreDownloadModal
        open={downloadModalOpen}
        form={downloadForm}
        progress={downloadProgress}
        recommendation={downloadRecommendation}
        recommendationLoading={recommendationLoading}
        recommendationError={recommendationError}
        proxies={proxies}
        setForm={setDownloadForm}
        setProgress={setDownloadProgress}
        onSourceChange={handleDownloadSourceChange}
        onRefreshRecommendation={() => void refreshDownloadRecommendation(downloadForm.source, downloadForm.proxyMode, downloadForm.proxyId)}
        onClose={() => {
          setDownloadModalOpen(false)
        }}
        onStart={handleStartDownloadCore}
      />
    </div>
  )
}
