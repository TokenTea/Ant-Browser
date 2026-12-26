import { Suspense, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button, ConfirmModal, FormItem, Modal, toast } from '../../../shared/components'
import { extractErrorMessage } from '../../../shared/utils/errors'
import { lazyNamed } from '../../../routes/lazyNamed'
import type {
  BrowserCore,
  BrowserProfile,
  BrowserProfileCopyOptions,
  BrowserProfilePackageImportAction,
  BrowserProfilePackageImportPreview,
  BrowserProxy,
  TrashProfileItem,
} from '../types'
import { BrowserCoreEditorModal, BrowserListHeader } from '../components/BrowserListLayout'
import { BatchToolbar } from '../components/BrowserListWidgets'
import { BrowserProfilesPanel } from '../components/BrowserProfilesPanel'
import { GlobalBrowserSettingsModal } from '../components/GlobalBrowserSettingsModal'
import { GroupManagementModal } from '../components/GroupManagementModal'
import { GroupSelector } from '../components/GroupSelector'
import { TagInput } from '../components/TagInput'
import { BatchCreateProfileModal } from '../components/BatchCreateProfileModal'
import { BatchAssignProxyModal } from '../components/BatchAssignProxyModal'
import { BatchSwitchCoreModal } from '../components/BatchSwitchCoreModal'
import { createBrowserProfileCopyOptions, isBrowserProfileCopyOptionsValid } from '../copyOptions'
import { buildBrowserProfileCopyName } from '../copyName'
import { resolveActionFeedback } from '../utils/actionErrors'
import { BrowserListDialogs } from './browserList/BrowserListDialogs'
import { useBrowserListDerived, useBrowserListViewState } from './browserList/useBrowserListViewState'
import { useBrowserListSettings } from './browserList/useBrowserListSettings'
import { useBrowserListData } from './browserList/useBrowserListData'
import { useBrowserProfileActions } from './browserList/useBrowserProfileActions'
import { warmupProfileProxyBeforeStart } from '../utils/proxyWarmup'
import {
  batchPermanentlyDeleteBrowserProfiles,
  batchRemoveProfileTags,
  batchRestoreBrowserProfiles,
  batchSetProfileTags,
  bringProfileWindowToFront,
  cleanupBrowserProfileTrash,
  copyBrowserProfile,
  deleteBrowserProfile,
  exportBrowserProfilePackage,
  fetchBrowserProfileTrashWithSize,
  importBrowserProfilePackageWithOptions,
  moveInstancesToGroup,
  permanentlyDeleteBrowserProfile,
  prepareBrowserProfilePackageImport,
  restoreBrowserProfile,
  startBrowserInstance,
  stopBrowserInstance,
  updateBrowserProfile,
  openUserDataDir,
} from '../api'

const directProxyID = '__direct__'

const ProxyPickerModal = lazyNamed(
  () => import('../components/ProxyPickerModal'),
  'ProxyPickerModal',
)
const ProfileExtensionModal = lazyNamed(
  () => import('../components/ProfileExtensionModal'),
  'ProfileExtensionModal',
)

export function BrowserListPage() {
  const navigate = useNavigate()
  const searchInputRef = useRef<HTMLInputElement>(null)
  const batchStartCancelledRef = useRef(false)

  const {
    viewMode,
    setViewMode,
    filters,
    setFilters,
    headerCollapsed,
    setHeaderCollapsed,
  } = useBrowserListViewState()

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [batchStarting, setBatchStarting] = useState(false)
  const [batchStopping, setBatchStopping] = useState(false)
  const [batchOperating, setBatchOperating] = useState(false)
  const [profilePackageBusy, setProfilePackageBusy] = useState(false)
  const [profileImportPreview, setProfileImportPreview] = useState<BrowserProfilePackageImportPreview | null>(null)
  const [pendingDeleteCore, setPendingDeleteCore] = useState<BrowserCore | null>(null)
  const [deletingCore, setDeletingCore] = useState(false)
  const [deleteConfirm, setDeleteConfirm] = useState<{
    open: boolean
    mode: 'single' | 'batch'
    profileId?: string
    profileName?: string
    count: number
  }>({ open: false, mode: 'single', count: 0 })

  // 代理不支持弹窗
  const [proxyErrorModal, setProxyErrorModal] = useState(false)
  const [proxyErrorMsg, setProxyErrorMsg] = useState('')
  const [opError, setOpError] = useState('')
  const [pendingStartId, setPendingStartId] = useState<string | null>(null)

  // 动态代理切换确认弹窗 (R1.1)
  const [dynamicSwitchConfirm, setDynamicSwitchConfirm] = useState<{
    open: boolean
    profile: BrowserProfile | null
    proxy: BrowserProxy | null
  }>({ open: false, profile: null, proxy: null })
  const [switchingProxy, setSwitchingProxy] = useState(false)

  // 关键字弹窗
  const [kwModal, setKwModal] = useState<{ open: boolean; profile: BrowserProfile | null }>({ open: false, profile: null })
  const openKwModal = (profile: BrowserProfile) => setKwModal({ open: true, profile })
  const closeKwModal = () => setKwModal({ open: false, profile: null })

  const [extensionModal, setExtensionModal] = useState<{ open: boolean; profile: BrowserProfile | null }>({ open: false, profile: null })
  const openExtensionModal = (profile: BrowserProfile) => setExtensionModal({ open: true, profile })
  const closeExtensionModal = () => setExtensionModal({ open: false, profile: null })

  const [proxyPickerProfile, setProxyPickerProfile] = useState<BrowserProfile | null>(null)

  // 分组管理 & 批量运维弹窗
  const [groupModalOpen, setGroupModalOpen] = useState(false)
  const [batchCreateOpen, setBatchCreateOpen] = useState(false)
  const [batchSwitchCoreOpen, setBatchSwitchCoreOpen] = useState(false)
  const [batchAssignProxyOpen, setBatchAssignProxyOpen] = useState(false)
  const [batchMoveGroupOpen, setBatchMoveGroupOpen] = useState(false)
  const [batchTargetGroupId, setBatchTargetGroupId] = useState('')
  const [movingGroup, setMovingGroup] = useState(false)
  const [batchEditTagsOpen, setBatchEditTagsOpen] = useState(false)
  const [batchTagsInput, setBatchTagsInput] = useState<string[]>([])
  const [batchTagsMode, setBatchTagsMode] = useState<'append' | 'replace' | 'remove'>('append')
  const [savingBatchTags, setSavingBatchTags] = useState(false)

  // 复制弹窗
  const [copyModal, setCopyModal] = useState<{ open: boolean; profile: BrowserProfile | null }>({ open: false, profile: null })
  const [copyName, setCopyName] = useState('')
  const [copyOptions, setCopyOptions] = useState<BrowserProfileCopyOptions>(() => createBrowserProfileCopyOptions())
  const [copying, setCopying] = useState(false)

  // 回收站弹窗
  const [trashModalOpen, setTrashModalOpen] = useState(false)
  const [trashProfiles, setTrashProfiles] = useState<TrashProfileItem[]>([])
  const [trashLoading, setTrashLoading] = useState(false)
  const [trashSelectedIds, setTrashSelectedIds] = useState<Set<string>>(new Set())
  const [trashBatchBusy, setTrashBatchBusy] = useState(false)
  const [restoringId, setRestoringId] = useState('')
  const [permanentlyDeletingId, setPermanentlyDeletingId] = useState('')
  const [permanentDeleteConfirm, setPermanentDeleteConfirm] = useState<{ open: boolean; profile: TrashProfileItem | null }>({
    open: false,
    profile: null,
  })
  const [batchPermanentDeleteConfirmOpen, setBatchPermanentDeleteConfirmOpen] = useState(false)
  const [cleanupTrashConfirmOpen, setCleanupTrashConfirmOpen] = useState(false)

  const openCopyModal = (profile: BrowserProfile) => {
    setCopyName(buildBrowserProfileCopyName(profile.profileName))
    setCopyOptions(createBrowserProfileCopyOptions())
    setCopyModal({ open: true, profile })
  }
  const closeCopyModal = () => {
    setCopyModal({ open: false, profile: null })
    setCopyName('')
    setCopyOptions(createBrowserProfileCopyOptions())
  }

  const {
    settingsModalOpen,
    closeSettingsModal,
    settings,
    setSettings,
    fingerprintText,
    setFingerprintText,
    launchText,
    setLaunchText,
    startUrlsText,
    setStartUrlsText,
    savingSettings,
    cores,
    coreModalOpen,
    setCoreModalOpen,
    coreForm,
    setCoreForm,
    coreValidation,
    setCoreValidation,
    savingCore,
    loadSettings,
    loadCores,
    handleOpenSettings,
    handleSaveSettings,
    handleOpenCoreModal,
    handleValidateCorePath,
    handleSaveCore,
    handleDeleteCore,
    handleSetDefaultCore,
  } = useBrowserListSettings()

  const {
    profiles,
    loading,
    proxies,
    groups,
    trashCount,
    consistencyMap,
    startingIds,
    stoppingIds,
    setStartingIds,
    setStoppingIds,
    updatePendingIds,
    updateProfilesState,
    mergeProfileState,
    updateProxiesState,
    loadProfiles,
    loadGroups,
    refreshTrashCount,
    refreshConsistency,
  } = useBrowserListData({ loadCores })

  const {
    runningCount,
    allTags,
    filteredProfiles,
    resolveProfileCore,
    getProfileCoreLabel,
    isProfileStarting,
    isProfileStopping,
    isProfileBusy,
    getProfileStatus,
  } = useBrowserListDerived(profiles, cores, proxies, filters, startingIds, stoppingIds)

  const {
    handleStart,
    handleStartDirect,
    handleStop,
    handleRestart,
    handleOpenFingerprintCheck,
  } = useBrowserProfileActions({
    profiles,
    setProxyErrorModal,
    setProxyErrorMsg,
    setPendingStartId,
    setOpError,
    setStartingIds,
    setStoppingIds,
    updatePendingIds,
    mergeProfileState,
    loadProfiles,
  })

  // R1.7: 筛选或列表变化时自动裁剪不可见的 selectedIds
  useEffect(() => {
    const visibleIds = new Set(filteredProfiles.map((p) => p.profileId))
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev
      let changed = false
      const next = new Set<string>()
      prev.forEach((id) => {
        if (visibleIds.has(id)) {
          next.add(id)
        } else {
          changed = true
        }
      })
      return changed ? next : prev
    })
  }, [filteredProfiles])

  // R3.1: 页面快捷键联动 (Ctrl+F / Ctrl+N)
  useEffect(() => {
    const onFocusSearch = (event: Event) => {
      event.preventDefault()
      if (headerCollapsed) {
        setHeaderCollapsed(false)
        window.setTimeout(() => {
          searchInputRef.current?.focus()
          searchInputRef.current?.select()
        }, 40)
      } else {
        searchInputRef.current?.focus()
        searchInputRef.current?.select()
      }
    }
    const onQuickCreate = (event: Event) => {
      event.preventDefault()
      navigate('/browser/edit/new')
    }
    window.addEventListener('app:focus-search', onFocusSearch)
    window.addEventListener('app:quick-create', onQuickCreate)
    return () => {
      window.removeEventListener('app:focus-search', onFocusSearch)
      window.removeEventListener('app:quick-create', onQuickCreate)
    }
  }, [headerCollapsed, navigate, setHeaderCollapsed])

  // 批量操作
  const toggleSelect = (profileId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      next.has(profileId) ? next.delete(profileId) : next.add(profileId)
      return next
    })
  }

  const handleSelectAll = () => {
    setSelectedIds(new Set(filteredProfiles.map((p) => p.profileId)))
  }

  const handleDeselectAll = () => {
    setSelectedIds(new Set())
  }

  const handleBatchStart = async () => {
    const ids = Array.from(selectedIds)
    if (ids.length === 0 || batchStarting) return
    batchStartCancelledRef.current = false
    setBatchStarting(true)
    let success = 0, pending = 0, failed = 0, skipped = 0
    const pendingMessages: string[] = []
    const failureMessages: string[] = []
    for (const id of ids) {
      if (batchStartCancelledRef.current) {
        skipped++
        continue
      }
      const profile = profiles.find((p) => p.profileId === id)
      if (!profile || profile.running) {
        skipped++
        continue
      }
      updatePendingIds(setStartingIds, id, true)
      try {
        await warmupProfileProxyBeforeStart(profile)
        if (batchStartCancelledRef.current) {
          skipped++
          continue
        }
        const startedProfile = await startBrowserInstance(id)
        mergeProfileState(startedProfile)
        if (!startedProfile?.running) {
          failed++
          failureMessages.push(`${profile.profileName}：实例未进入运行状态。`)
        } else {
          success++
        }
      } catch (error: unknown) {
        const feedback = resolveActionFeedback(error, '实例启动失败')
        if (feedback.pendingAttach) {
          pending++
          pendingMessages.push(`${profile.profileName}：${feedback.message}`)
        } else {
          failed++
          failureMessages.push(`${profile.profileName}：${feedback.message}`)
        }
      } finally {
        updatePendingIds(setStartingIds, id, false)
      }
    }
    const wasCancelled = batchStartCancelledRef.current
    batchStartCancelledRef.current = false
    setBatchStarting(false)
    const summary = [`成功 ${success}`]
    if (pending > 0) summary.push(`待接管 ${pending}`)
    if (failed > 0) summary.push(`失败 ${failed}`)
    if (skipped > 0) summary.push(`跳过 ${skipped}`)
    if (wasCancelled) {
      toast.info(`已中止剩余排队启动：${summary.join('，')}`)
    } else if (failed > 0 && success === 0 && pending === 0) {
      toast.error(`批量启动失败：${summary.join('，')}`)
    } else if (failed > 0 || pending > 0 || skipped > 0) {
      toast.warning(`批量启动结果：${summary.join('，')}`)
    } else if (success > 0) {
      toast.success(`批量启动完成：${summary.join('，')}`)
    } else {
      toast.info(`没有可启动的实例${skipped > 0 ? `，跳过 ${skipped}` : ''}`)
    }
    if (pendingMessages.length > 0) {
      const preview = pendingMessages.slice(0, 3)
      const more = pendingMessages.length > preview.length ? `\n另有 ${pendingMessages.length - preview.length} 个实例已打开窗口，仍在后台接管。` : ''
      toast.warning(`以下实例已打开窗口，仍在后台接管：\n${preview.join('\n')}${more}`)
    }
    if (failureMessages.length > 0) {
      const preview = failureMessages.slice(0, 3)
      const more = failureMessages.length > preview.length ? `\n另有 ${failureMessages.length - preview.length} 个实例启动失败，请逐个检查。` : ''
      toast.error(`以下实例启动失败：\n${preview.join('\n')}${more}`)
    }
    void loadProfiles({ silent: true, syncRuntimeState: true })
  }

  const handleCancelBatchStart = () => {
    batchStartCancelledRef.current = true
  }

  const handleBatchStop = async () => {
    const ids = Array.from(selectedIds)
    if (ids.length === 0 || batchStopping) return
    batchStartCancelledRef.current = true
    setBatchStopping(true)
    let success = 0, failed = 0, skipped = 0
    const failureMessages: string[] = []
    for (const id of ids) {
      const profile = profiles.find((p) => p.profileId === id)
      if (!profile || !profile.running) {
        skipped++
        continue
      }
      updatePendingIds(setStoppingIds, id, true)
      try {
        const stoppedProfile = await stopBrowserInstance(id)
        mergeProfileState(stoppedProfile)
        if (stoppedProfile && !stoppedProfile.running) {
          success++
        } else {
          failed++
          failureMessages.push(`${profile.profileName}：实例未能进入已停止状态。`)
        }
      } catch (error: unknown) {
        const message = extractErrorMessage(error, '实例停止失败')
        console.warn('批量停止实例失败:', id, error)
        failed++
        failureMessages.push(`${profile.profileName}：${message}`)
      } finally {
        updatePendingIds(setStoppingIds, id, false)
      }
    }
    setBatchStopping(false)
    const summary = [`成功 ${success}`]
    if (failed > 0) summary.push(`失败 ${failed}`)
    if (skipped > 0) summary.push(`跳过 ${skipped}`)
    if (failed > 0 && success === 0) {
      toast.error(`批量停止失败：${summary.join('，')}`)
    } else if (failed > 0 || skipped > 0) {
      toast.warning(`批量停止结果：${summary.join('，')}`)
    } else if (success > 0) {
      toast.success(`批量停止完成：${summary.join('，')}`)
    } else {
      toast.info(`没有可停止的实例${skipped > 0 ? `，跳过 ${skipped}` : ''}`)
    }
    if (failureMessages.length > 0) {
      const preview = failureMessages.slice(0, 3)
      const more = failureMessages.length > preview.length ? `\n另有 ${failureMessages.length - preview.length} 个实例停止失败。` : ''
      toast.error(`以下实例停止失败：\n${preview.join('\n')}${more}`)
    }
    void loadProfiles({ silent: true, syncRuntimeState: true })
  }

  const handleBringToFront = async (profileId: string) => {
    try {
      const ok = await bringProfileWindowToFront(profileId)
      if (!ok) {
        toast.warning('未找到运行中的浏览器主窗口')
      }
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '窗口置顶失败'))
    }
  }

  const requestProfileExport = (ids: string[]) => {
    if (ids.length === 0 || profilePackageBusy) return
    const runningNames = profiles
      .filter((profile) => ids.includes(profile.profileId) && profile.running)
      .map((profile) => profile.profileName)
    if (runningNames.length > 0) {
      toast.error(`请先停止实例再导出：${runningNames.slice(0, 3).join('、')}${runningNames.length > 3 ? ' 等' : ''}`, undefined, {
        title: '无法导出运行中实例',
        persistent: false,
      })
      return
    }
    void executeProfileExport(ids)
  }

  const handleBatchExport = async () => {
    const ids = Array.from(selectedIds)
    requestProfileExport(ids)
  }

  const handleExportProfile = async (profile: BrowserProfile) => {
    requestProfileExport([profile.profileId])
  }

  const executeProfileExport = async (ids: string[]) => {
    if (ids.length === 0) return
    setProfilePackageBusy(true)
    try {
      const result = await exportBrowserProfilePackage(ids)
      if (result.cancelled) return
      toast.success(`已导出 ${result.profileCount} 个实例`)
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '导出实例失败'), undefined, { title: '导出实例失败' })
    } finally {
      setProfilePackageBusy(false)
    }
  }

  const handleOpenUserDataDir = async (profile: BrowserProfile) => {
    try {
      if (!profile.userDataDir.trim()) {
        toast.warning('该实例没有用户数据目录')
        return
      }
      const opened = await openUserDataDir(profile.userDataDir)
      if (!opened) {
        toast.warning('当前环境不支持打开数据目录')
      }
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '打开数据目录失败'), undefined, { title: '打开数据目录失败' })
    }
  }

  const executeProfileImport = async (zipPath: string, actions: BrowserProfilePackageImportAction[], confirmConflict = false) => {
    if (!zipPath.trim()) {
      setProfileImportPreview(null)
      setProfilePackageBusy(false)
      return
    }
    setProfilePackageBusy(true)
    setProfileImportPreview(null)
    try {
      const result = await importBrowserProfilePackageWithOptions(zipPath, 'new', confirmConflict, actions)
      if (result.cancelled) return
      const warnings = result.warnings || []
      const createdCount = result.createdCount ?? Math.max(0, result.importedCount - (result.overwrittenCount || 0))
      const overwrittenCount = result.overwrittenCount ?? 0
      const renamedCount = result.renamedCount ?? 0
      const summary = `已处理：新建 ${createdCount} 个，覆盖 ${overwrittenCount} 个，重命名 ${renamedCount} 个`
      if (warnings.length > 0) {
        toast.warning(`${summary}，${warnings.length} 条提示：${warnings[0]}`)
      } else {
        toast.success(summary)
      }
      setSelectedIds(new Set())
      await loadProfiles()
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '导入实例失败'), undefined, { title: '导入实例失败' })
    } finally {
      setProfilePackageBusy(false)
    }
  }

  const handleImportProfiles = async () => {
    if (profilePackageBusy) return
    setProfilePackageBusy(true)
    try {
      const preview = await prepareBrowserProfilePackageImport()
      if (preview.cancelled) {
        setProfilePackageBusy(false)
        return
      }
      setProfilePackageBusy(false)
      setProfileImportPreview(preview)
      return
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '导入实例失败'), undefined, { title: '导入实例失败' })
      setProfilePackageBusy(false)
    }
  }

  const notifyRunningProfilesCannotBeDeleted = (profileIds: string[]) => {
    if (!profileIds.some((profileId) => profiles.find((profile) => profile.profileId === profileId)?.running)) return false
    toast.warning('请先停止实例再删除')
    return true
  }

  const openDeleteConfirm = (profileId: string) => {
    const profile = profiles.find((item) => item.profileId === profileId)
    if (notifyRunningProfilesCannotBeDeleted([profileId])) return
    setDeleteConfirm({
      open: true,
      mode: 'single',
      profileId,
      profileName: profile?.profileName,
      count: 1,
    })
  }

  const loadTrashProfiles = async () => {
    setTrashLoading(true)
    try {
      const items = await fetchBrowserProfileTrashWithSize()
      setTrashProfiles(items)
      setTrashSelectedIds((prev) => {
        const valid = new Set(items.map((item) => item.profileId))
        const next = new Set<string>()
        prev.forEach((id) => {
          if (valid.has(id)) next.add(id)
        })
        return next
      })
      void refreshTrashCount()
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '加载回收站失败'), undefined, { title: '加载回收站失败' })
    } finally {
      setTrashLoading(false)
    }
  }

  const openTrashModal = () => {
    setTrashSelectedIds(new Set())
    setTrashModalOpen(true)
    void loadTrashProfiles()
  }

  const handleToggleTrashSelect = (profileId: string) => {
    setTrashSelectedIds((prev) => {
      const next = new Set(prev)
      next.has(profileId) ? next.delete(profileId) : next.add(profileId)
      return next
    })
  }

  const handleToggleTrashSelectAll = (checked: boolean) => {
    if (checked) {
      setTrashSelectedIds(new Set(trashProfiles.map((item) => item.profileId)))
    } else {
      setTrashSelectedIds(new Set())
    }
  }

  const handleRestoreProfile = async (profileId: string) => {
    setRestoringId(profileId)
    try {
      await restoreBrowserProfile(profileId)
      toast.success('实例已恢复')
      await loadTrashProfiles()
      await loadProfiles()
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '恢复实例失败'), undefined, { title: '恢复实例失败' })
    } finally {
      setRestoringId('')
    }
  }

  const handleBatchRestoreTrash = async () => {
    const ids = Array.from(trashSelectedIds)
    if (ids.length === 0) return
    setTrashBatchBusy(true)
    try {
      const count = await batchRestoreBrowserProfiles(ids)
      toast.success(`已恢复 ${count} 个实例`)
      setTrashSelectedIds(new Set())
      await loadTrashProfiles()
      await loadProfiles()
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '批量恢复失败'))
    } finally {
      setTrashBatchBusy(false)
    }
  }

  const handleConfirmPermanentDelete = async () => {
    const profile = permanentDeleteConfirm.profile
    if (!profile) return
    setPermanentlyDeletingId(profile.profileId)
    try {
      await permanentlyDeleteBrowserProfile(profile.profileId)
      toast.success('实例已彻底删除')
      setPermanentDeleteConfirm({ open: false, profile: null })
      await loadTrashProfiles()
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '彻底删除实例失败'), undefined, { title: '彻底删除失败' })
    } finally {
      setPermanentlyDeletingId('')
    }
  }

  const handleConfirmBatchPermanentDelete = async () => {
    const ids = Array.from(trashSelectedIds)
    if (ids.length === 0) return
    setTrashBatchBusy(true)
    try {
      const count = await batchPermanentlyDeleteBrowserProfiles(ids)
      toast.success(`已彻底删除 ${count} 个实例`)
      setBatchPermanentDeleteConfirmOpen(false)
      setTrashSelectedIds(new Set())
      await loadTrashProfiles()
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '批量彻底删除失败'))
    } finally {
      setTrashBatchBusy(false)
    }
  }

  const handleConfirmCleanupTrash = async () => {
    setTrashBatchBusy(true)
    try {
      await cleanupBrowserProfileTrash()
      toast.success('回收站已清空')
      setCleanupTrashConfirmOpen(false)
      setTrashSelectedIds(new Set())
      await loadTrashProfiles()
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '清空回收站失败'))
    } finally {
      setTrashBatchBusy(false)
    }
  }

  const openBatchDeleteConfirm = () => {
    const ids = Array.from(selectedIds)
    if (ids.length === 0) return
    if (notifyRunningProfilesCannotBeDeleted(ids)) return
    setDeleteConfirm({ open: true, mode: 'batch', count: ids.length })
  }

  const closeDeleteConfirm = () => {
    if (batchOperating) return
    setDeleteConfirm({ open: false, mode: 'single', count: 0 })
  }

  const handleConfirmDelete = async () => {
    const ids = deleteConfirm.mode === 'batch'
      ? Array.from(selectedIds)
      : deleteConfirm.profileId ? [deleteConfirm.profileId] : []
    if (ids.length === 0) return
    if (notifyRunningProfilesCannotBeDeleted(ids)) return
    setBatchOperating(true)
    try {
      for (const id of ids) {
        await deleteBrowserProfile(id)
      }
      setSelectedIds((prev) => {
        const next = new Set(prev)
        ids.forEach((id) => next.delete(id))
        return next
      })
      toast.success(ids.length > 1 ? `已删除 ${ids.length} 个实例` : '实例已删除')
      setDeleteConfirm({ open: false, mode: 'single', count: 0 })
      await Promise.all([loadProfiles(), refreshTrashCount()])
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '删除实例失败'), undefined, { title: '删除实例失败' })
    } finally {
      setBatchOperating(false)
    }
  }

  const handleCopy = async (profileId: string) => {
    if (!copyModal.profile) return
    setCopying(true)
    try {
      await copyBrowserProfile(profileId, copyName.trim(), copyOptions)
      toast.success('实例已复制')
      closeCopyModal()
      await loadProfiles()
    } catch (error: unknown) {
      setOpError(extractErrorMessage(error, '复制失败'))
    } finally {
      setCopying(false)
    }
  }

  const copyConfirmDisabled =
    !copyName.trim() || !isBrowserProfileCopyOptionsValid(copyOptions)

  // R1.1: 行内切换代理：动态实例先确认切换为固定节点模式，禁止发送 proxyMode: 'dynamic' + 非空 proxyId
  const executeSaveProfileProxy = async (profile: BrowserProfile, proxy: BrowserProxy) => {
    setSwitchingProxy(true)
    try {
      const updated = await updateBrowserProfile(profile.profileId, {
        profileName: profile.profileName,
        userDataDir: profile.userDataDir,
        coreId: profile.coreId,
        restoreLastSession: profile.restoreLastSession,
        fingerprintArgs: profile.fingerprintArgs,
        proxyMode: 'fixed',
        proxyGroupName: '',
        proxyId: proxy.proxyId,
        proxyConfig: '',
        memoryLimitMb: profile.memoryLimitMb || 0,
        launchArgs: profile.launchArgs,
        tags: profile.tags,
        keywords: profile.keywords || [],
        groupId: profile.groupId || '',
      })
      if (!updated || updated.proxyMode === 'dynamic' || (updated.proxyId || '') !== proxy.proxyId) {
        toast.error('代理切换未生效：后端返回的绑定状态与预期不一致', undefined, { title: '切换代理失败' })
        await loadProfiles({ silent: true })
        return
      }
      mergeProfileState(updated)
      setDynamicSwitchConfirm({ open: false, profile: null, proxy: null })
      toast.success('代理已切换')
      void refreshConsistency()
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '切换代理失败'), undefined, { title: '切换代理失败' })
    } finally {
      setSwitchingProxy(false)
    }
  }

  const saveProfileProxy = (profile: BrowserProfile, proxy: BrowserProxy) => {
    if (profile.proxyMode === 'dynamic') {
      setDynamicSwitchConfirm({ open: true, profile, proxy })
      return
    }
    void executeSaveProfileProxy(profile, proxy)
  }

  const handleProxyDeletedFromPicker = (deletedProxyId: string, nextProxies: BrowserProxy[]) => {
    updateProxiesState(nextProxies)
    if (!proxyPickerProfile || proxyPickerProfile.proxyId !== deletedProxyId) return
    toast.error(`${proxyPickerProfile.profileName} 绑定的代理已被删除，请重新选择代理（不会自动改为直连）`, undefined, {
      title: '需重新绑定代理',
      dedupeKey: `proxy-deleted-${proxyPickerProfile.profileId}-${deletedProxyId}`,
    })
  }

  const handleConfirmBatchMoveGroup = async () => {
    const ids = Array.from(selectedIds)
    if (ids.length === 0) return
    setMovingGroup(true)
    try {
      await moveInstancesToGroup(ids, batchTargetGroupId)
      toast.success(`已将 ${ids.length} 个实例移入目标分组`)
      setBatchMoveGroupOpen(false)
      await Promise.all([loadProfiles(), loadGroups()])
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '批量移动分组失败'))
    } finally {
      setMovingGroup(false)
    }
  }

  const handleConfirmBatchEditTags = async () => {
    const ids = Array.from(selectedIds)
    if (ids.length === 0) return
    setSavingBatchTags(true)
    try {
      if (batchTagsMode === 'remove') {
        await batchRemoveProfileTags(ids, batchTagsInput)
        toast.success(`已从 ${ids.length} 个实例移除指定标签`)
      } else {
        await batchSetProfileTags(ids, batchTagsInput, batchTagsMode === 'replace')
        toast.success(`已更新 ${ids.length} 个实例的标签`)
      }
      setBatchEditTagsOpen(false)
      await loadProfiles()
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '批量更新标签失败'))
    } finally {
      setSavingBatchTags(false)
    }
  }

  const selectedIdArray = Array.from(selectedIds)

  return (
    <div className="flex h-full min-h-0 w-full max-w-[1440px] flex-col gap-4 animate-fade-in">
      <div className="shrink-0">
        <BrowserListHeader
          profileCount={profiles.length}
          filteredProfileCount={filteredProfiles.length}
          runningCount={runningCount}
          trashCount={trashCount}
          headerCollapsed={headerCollapsed}
          viewMode={viewMode}
          proxies={proxies}
          cores={cores}
          groups={groups}
          allTags={allTags}
          filters={filters}
          searchInputRef={searchInputRef}
          onFiltersChange={setFilters}
          onToggleHeaderCollapsed={() => setHeaderCollapsed((prev) => !prev)}
          onRefresh={() => {
            void loadProfiles()
            void refreshTrashCount()
          }}
          onOpenSettings={handleOpenSettings}
          onOpenGroups={() => setGroupModalOpen(true)}
          onOpenTrash={openTrashModal}
          onOpenBatchCreate={() => {
            void loadSettings()
            setBatchCreateOpen(true)
          }}
          onImportProfiles={handleImportProfiles}
          importingProfiles={profilePackageBusy}
          onViewModeChange={setViewMode}
        />
      </div>

      {/* 批量操作工具栏 */}
      <BatchToolbar
        selectedCount={selectedIds.size}
        totalCount={filteredProfiles.length}
        onSelectAll={handleSelectAll}
        onDeselectAll={handleDeselectAll}
        onBatchStart={handleBatchStart}
        onCancelBatchStart={handleCancelBatchStart}
        onBatchStop={handleBatchStop}
        onBatchExport={handleBatchExport}
        onBatchDelete={openBatchDeleteConfirm}
        onOpenBatchSwitchCore={() => setBatchSwitchCoreOpen(true)}
        onOpenBatchMoveGroup={() => {
          setBatchTargetGroupId('')
          setBatchMoveGroupOpen(true)
        }}
        onOpenBatchEditTags={() => {
          setBatchTagsInput([])
          setBatchTagsMode('append')
          setBatchEditTagsOpen(true)
        }}
        onOpenBatchAssignProxy={() => setBatchAssignProxyOpen(true)}
        batchStarting={batchStarting}
        batchStopping={batchStopping}
        batchOperating={batchOperating}
        exporting={profilePackageBusy}
      />

      <BrowserProfilesPanel
        loading={loading}
        viewMode={viewMode}
        sortBy={filters.sortBy}
        profiles={filteredProfiles}
        proxies={proxies}
        consistencyMap={consistencyMap}
        selectedIds={selectedIds}
        resolveProfileCore={resolveProfileCore}
        getProfileCoreLabel={getProfileCoreLabel}
        getProfileStatus={getProfileStatus}
        isProfileStarting={isProfileStarting}
        isProfileStopping={isProfileStopping}
        isProfileBusy={isProfileBusy}
        onToggleSelect={toggleSelect}
        onSelectAll={handleSelectAll}
        onDeselectAll={handleDeselectAll}
        onStart={(profileId) => { void handleStart(profileId) }}
        onStop={(profileId) => { void handleStop(profileId) }}
        onRestart={(profileId) => { void handleRestart(profileId) }}
        onBringToFront={(profileId) => { void handleBringToFront(profileId) }}
        onOpenKeywords={openKwModal}
        onOpenExtensions={openExtensionModal}
        onOpenDataDir={(profile) => { void handleOpenUserDataDir(profile) }}
        onExport={(profile) => { void handleExportProfile(profile) }}
        onOpenCopy={openCopyModal}
        onOpenProxyPicker={setProxyPickerProfile}
        onOpenFingerprintCheck={(profileId, mode) => { void handleOpenFingerprintCheck(profileId, mode) }}
        onDelete={openDeleteConfirm}
      />

      <Suspense fallback={null}>
        {proxyPickerProfile ? (
          <ProxyPickerModal
            open
            currentProxyId={proxyPickerProfile.proxyId || directProxyID}
            title={`切换代理：${proxyPickerProfile.profileName}`}
            onSelect={(proxy: BrowserProxy) => {
              saveProfileProxy(proxyPickerProfile, proxy)
            }}
            onProxyListUpdated={updateProxiesState}
            onProxyDeleted={handleProxyDeletedFromPicker}
            onClose={() => setProxyPickerProfile(null)}
          />
        ) : null}
      </Suspense>

      <Suspense fallback={null}>
        {extensionModal.open ? (
          <ProfileExtensionModal
            open
            profile={extensionModal.profile}
            onClose={closeExtensionModal}
          />
        ) : null}
      </Suspense>

      {settingsModalOpen ? (
        <GlobalBrowserSettingsModal
          open={settingsModalOpen}
          settings={settings}
          fingerprintText={fingerprintText}
          launchText={launchText}
          startUrlsText={startUrlsText}
          savingSettings={savingSettings}
          cores={cores}
          onClose={closeSettingsModal}
          onSave={handleSaveSettings}
          onSettingsChange={(patch) => setSettings((prev) => ({ ...prev, ...patch }))}
          onFingerprintTextChange={setFingerprintText}
          onLaunchTextChange={setLaunchText}
          onStartUrlsTextChange={setStartUrlsText}
          onAddCore={() => handleOpenCoreModal()}
          onEditCore={handleOpenCoreModal}
          onDeleteCore={(core) => {
            if (cores.length <= 1) {
              toast.error('至少保留一个内核', undefined, { title: '无法删除内核', persistent: false })
              return
            }
            setPendingDeleteCore(core)
          }}
          onSetDefaultCore={handleSetDefaultCore}
        />
      ) : null}

      {coreModalOpen ? (
        <BrowserCoreEditorModal
          open={coreModalOpen}
          coreForm={coreForm}
          coreValidation={coreValidation}
          savingCore={savingCore}
          onClose={() => setCoreModalOpen(false)}
          onSave={handleSaveCore}
          onValidate={handleValidateCorePath}
          onCoreFormChange={(patch) => {
            setCoreForm((prev) => ({ ...prev, ...patch }))
            if (Object.prototype.hasOwnProperty.call(patch, 'corePath')) {
              setCoreValidation(null)
            }
          }}
        />
      ) : null}

      <GroupManagementModal
        open={groupModalOpen}
        groups={groups}
        onClose={() => setGroupModalOpen(false)}
        onGroupsChanged={async () => {
          await Promise.all([loadGroups(), loadProfiles({ silent: true })])
        }}
      />

      <BatchCreateProfileModal
        open={batchCreateOpen}
        cores={cores}
        groups={groups}
        proxies={proxies}
        profiles={profiles}
        allTags={allTags}
        settings={settings}
        onClose={() => setBatchCreateOpen(false)}
        onCreated={async () => {
          await Promise.all([loadProfiles(), loadGroups()])
        }}
      />

      <BatchSwitchCoreModal
        open={batchSwitchCoreOpen}
        profileIds={selectedIdArray}
        profiles={profiles}
        cores={cores}
        onClose={() => setBatchSwitchCoreOpen(false)}
        onUpdated={async () => {
          await loadProfiles()
        }}
      />

      <BatchAssignProxyModal
        open={batchAssignProxyOpen}
        profileIds={selectedIdArray}
        profiles={profiles}
        proxies={proxies}
        onClose={() => setBatchAssignProxyOpen(false)}
        onAssigned={async () => {
          await loadProfiles()
        }}
      />

      <Modal
        open={batchMoveGroupOpen}
        onClose={() => {
          if (!movingGroup) setBatchMoveGroupOpen(false)
        }}
        title="批量移动分组"
        size="sm"
        closable={!movingGroup}
        footer={
          <>
            <Button variant="secondary" onClick={() => setBatchMoveGroupOpen(false)} disabled={movingGroup}>
              取消
            </Button>
            <Button onClick={() => void handleConfirmBatchMoveGroup()} loading={movingGroup}>
              确认移动
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-[13px] text-[var(--color-text-secondary)]">
            将选中的 <span className="font-mono-data font-semibold text-[var(--color-text-primary)]">{selectedIdArray.length}</span> 个实例移至指定分组：
          </p>
          <FormItem label="目标分组">
            <GroupSelector
              groups={groups}
              value={batchTargetGroupId}
              onChange={setBatchTargetGroupId}
              placeholder="未分组"
            />
          </FormItem>
        </div>
      </Modal>

      <Modal
        open={batchEditTagsOpen}
        onClose={() => {
          if (!savingBatchTags) setBatchEditTagsOpen(false)
        }}
        title="批量编辑标签"
        size="md"
        closable={!savingBatchTags}
        footer={
          <>
            <Button variant="secondary" onClick={() => setBatchEditTagsOpen(false)} disabled={savingBatchTags}>
              取消
            </Button>
            <Button
              onClick={() => void handleConfirmBatchEditTags()}
              loading={savingBatchTags}
              disabled={batchTagsMode !== 'replace' && batchTagsInput.length === 0}
            >
              确认应用
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <p className="text-[13px] text-[var(--color-text-secondary)]">
            针对选中的 <span className="font-mono-data font-semibold text-[var(--color-text-primary)]">{selectedIdArray.length}</span> 个实例批量调整标签：
          </p>
          <div className="flex flex-wrap gap-3" role="radiogroup" aria-label="标签操作模式">
            {[
              { id: 'append' as const, label: '追加标签' },
              { id: 'replace' as const, label: '覆盖原有标签' },
              { id: 'remove' as const, label: '移除指定标签' },
            ].map((item) => {
              const active = batchTagsMode === item.id
              return (
                <label
                  key={item.id}
                  className={`inline-flex cursor-pointer items-center gap-2 rounded-[6px] border px-3 py-1.5 text-[13px] transition-colors ${
                    active
                      ? 'border-[#2563EB] bg-[#EFF6FF] font-medium text-[#1D4ED8]'
                      : 'border-[var(--color-border-default)] bg-[var(--color-bg-surface)] text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-elevated)]'
                  }`}
                >
                  <input
                    type="radio"
                    name="batch-tags-mode"
                    value={item.id}
                    checked={active}
                    onChange={() => setBatchTagsMode(item.id)}
                    className="h-3.5 w-3.5 accent-[#2563EB]"
                  />
                  <span>{item.label}</span>
                </label>
              )
            })}
          </div>
          <FormItem label="标签列表">
            <TagInput
              value={batchTagsInput}
              onChange={setBatchTagsInput}
              suggestions={allTags}
              placeholder="输入标签后按回车，支持从已有标签选择"
            />
          </FormItem>
        </div>
      </Modal>

      <ConfirmModal
        open={dynamicSwitchConfirm.open}
        onClose={() => {
          if (!switchingProxy) setDynamicSwitchConfirm({ open: false, profile: null, proxy: null })
        }}
        onConfirm={async () => {
          if (dynamicSwitchConfirm.profile && dynamicSwitchConfirm.proxy) {
            await executeSaveProfileProxy(dynamicSwitchConfirm.profile, dynamicSwitchConfirm.proxy)
          }
        }}
        loading={switchingProxy}
        preventAutoClose
        title="切换为固定代理模式"
        content={`实例「${dynamicSwitchConfirm.profile?.profileName || ''}」当前处于动态代理模式，选择具体节点「${dynamicSwitchConfirm.proxy?.proxyName || dynamicSwitchConfirm.proxy?.proxyId || ''}」将切换为固定节点模式，是否继续？`}
        confirmText="确认切换"
      />

      <BrowserListDialogs
        proxyErrorModal={proxyErrorModal}
        pendingStartId={pendingStartId}
        proxyErrorMsg={proxyErrorMsg}
        onCloseProxyError={() => {
          setProxyErrorModal(false)
          setPendingStartId(null)
        }}
        onStartDirect={() => {
          if (pendingStartId) {
            void handleStartDirect(pendingStartId)
          }
        }}
        startingDirect={pendingStartId ? startingIds.has(pendingStartId) : false}
        kwModal={kwModal}
        onCloseKeywords={closeKwModal}
        onKeywordsSaved={(keywords) => {
          updateProfilesState((prev) =>
            prev.map((p) => (p.profileId === kwModal.profile!.profileId ? { ...p, keywords } : p)),
          )
        }}
        copyModal={copyModal}
        copyName={copyName}
        copyOptions={copyOptions}
        onCopyNameChange={setCopyName}
        onCopyOptionsChange={setCopyOptions}
        onCloseCopy={closeCopyModal}
        onConfirmCopy={() => copyModal.profile && handleCopy(copyModal.profile.profileId)}
        copyConfirmDisabled={copyConfirmDisabled}
        copying={copying}
        deleteConfirm={deleteConfirm}
        deleting={batchOperating}
        onCloseDeleteConfirm={closeDeleteConfirm}
        onConfirmDelete={() => { void handleConfirmDelete() }}
        trashModalOpen={trashModalOpen}
        trashProfiles={trashProfiles}
        trashLoading={trashLoading}
        trashSelectedIds={trashSelectedIds}
        trashBatchBusy={trashBatchBusy}
        restoringId={restoringId}
        permanentlyDeletingId={permanentlyDeletingId}
        permanentDeleteConfirm={permanentDeleteConfirm}
        batchPermanentDeleteConfirmOpen={batchPermanentDeleteConfirmOpen}
        cleanupTrashConfirmOpen={cleanupTrashConfirmOpen}
        onCloseTrash={() => setTrashModalOpen(false)}
        onToggleTrashSelect={handleToggleTrashSelect}
        onToggleTrashSelectAll={handleToggleTrashSelectAll}
        onBatchRestoreTrash={() => { void handleBatchRestoreTrash() }}
        onOpenBatchPermanentDelete={() => setBatchPermanentDeleteConfirmOpen(true)}
        onCloseBatchPermanentDelete={() => setBatchPermanentDeleteConfirmOpen(false)}
        onConfirmBatchPermanentDelete={() => { void handleConfirmBatchPermanentDelete() }}
        onOpenCleanupTrash={() => setCleanupTrashConfirmOpen(true)}
        onCloseCleanupTrash={() => setCleanupTrashConfirmOpen(false)}
        onConfirmCleanupTrash={() => { void handleConfirmCleanupTrash() }}
        onRestoreProfile={(profileId) => { void handleRestoreProfile(profileId) }}
        onOpenPermanentDelete={(profile) => setPermanentDeleteConfirm({ open: true, profile })}
        onClosePermanentDelete={() => setPermanentDeleteConfirm({ open: false, profile: null })}
        onConfirmPermanentDelete={() => { void handleConfirmPermanentDelete() }}
        opError={opError}
        onCloseOpError={() => setOpError('')}
        profileImportPreview={profileImportPreview}
        profileImportBusy={profilePackageBusy}
        onCloseProfileImport={() => {
          setProfileImportPreview(null)
          setProfilePackageBusy(false)
        }}
        onConfirmProfileImport={(actions) => {
          if (profileImportPreview) {
            void executeProfileImport(profileImportPreview.zipPath, actions, true)
          }
        }}
      />

      <ConfirmModal
        open={!!pendingDeleteCore}
        onClose={() => {
          if (!deletingCore) setPendingDeleteCore(null)
        }}
        onConfirm={async () => {
          if (!pendingDeleteCore) return
          setDeletingCore(true)
          try {
            const ok = await handleDeleteCore(pendingDeleteCore.coreId)
            if (ok) {
              setPendingDeleteCore(null)
            }
          } finally {
            setDeletingCore(false)
          }
        }}
        title="删除内核"
        content={`确定删除内核「${pendingDeleteCore?.coreName || pendingDeleteCore?.coreId || ''}」吗？`}
        confirmText="删除"
        danger
        preventAutoClose
        loading={deletingCore}
      />
    </div>
  )
}
