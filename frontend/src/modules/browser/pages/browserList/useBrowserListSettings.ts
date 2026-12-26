import { useState } from 'react'
import { toast } from '../../../../shared/components'
import { extractErrorMessage } from '../../../../shared/utils/errors'
import { useLayoutStore } from '../../../../store/layoutStore'
import type { BrowserCore, BrowserCoreInput, BrowserSettings } from '../../types'
import {
  deleteBrowserCore,
  fetchBrowserCores,
  fetchBrowserSettings,
  saveBrowserCore,
  saveBrowserSettings,
  setDefaultBrowserCore,
  validateBrowserCorePath,
} from '../../api'

const DEFAULT_BROWSER_SETTINGS: BrowserSettings = {
  maxConcurrentInstances: 0,
  userDataRoot: 'data',
  defaultFingerprintArgs: [],
  defaultLaunchArgs: [],
  defaultStartUrls: [],
  restoreLastSession: false,
  autoSyncDisplayScale: true,
  bridgeCustomDns: '',
  fingerprintCheckUrl: '',
}

export function useBrowserListSettings() {
  const activeGlobalModal = useLayoutStore((state) => state.activeGlobalModal)
  const openGlobalModal = useLayoutStore((state) => state.openGlobalModal)
  const closeGlobalModals = useLayoutStore((state) => state.closeGlobalModals)
  const settingsModalOpen = activeGlobalModal === 'global_settings'
  const [settings, setSettings] = useState<BrowserSettings>(DEFAULT_BROWSER_SETTINGS)
  const [fingerprintText, setFingerprintText] = useState('')
  const [launchText, setLaunchText] = useState('')
  const [startUrlsText, setStartUrlsText] = useState('')
  const [savingSettings, setSavingSettings] = useState(false)

  const [cores, setCores] = useState<BrowserCore[]>([])
  const [coreModalOpen, setCoreModalOpen] = useState(false)
  const [coreForm, setCoreForm] = useState<BrowserCoreInput>({ coreId: '', coreName: '', corePath: '', isDefault: false })
  const [coreValidation, setCoreValidation] = useState<{ valid: boolean; message: string } | null>(null)
  const [savingCore, setSavingCore] = useState(false)

  const loadSettings = async () => {
    const data = await fetchBrowserSettings()
    setSettings(data)
    setFingerprintText((data.defaultFingerprintArgs || []).join('\n'))
    setLaunchText((data.defaultLaunchArgs || []).join('\n'))
    setStartUrlsText((data.defaultStartUrls || []).join('\n'))
  }

  const loadCores = async () => {
    setCores(await fetchBrowserCores())
  }

  const handleOpenSettings = async () => {
    try {
      await Promise.all([loadSettings(), loadCores()])
      openGlobalModal('global_settings')
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '加载全局设置失败'))
    }
  }

  const handleSaveSettings = async () => {
    setSavingSettings(true)
    try {
      await saveBrowserSettings({
        ...settings,
        defaultFingerprintArgs: fingerprintText.split('\n').map(s => s.trim()).filter(Boolean),
        defaultLaunchArgs: launchText.split('\n').map(s => s.trim()).filter(Boolean),
        defaultStartUrls: startUrlsText.split('\n').map(s => s.trim()).filter(Boolean),
      })
      toast.success('配置已保存')
      closeGlobalModals()
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '保存全局设置失败'), undefined, { title: '保存设置失败' })
    } finally {
      setSavingSettings(false)
    }
  }

  const handleOpenCoreModal = (core?: BrowserCore) => {
    setCoreForm(core ? { ...core } : { coreId: '', coreName: '', corePath: '', isDefault: false })
    setCoreValidation(null)
    setCoreModalOpen(true)
  }

  const handleValidateCorePath = async () => {
    if (!coreForm.corePath.trim()) {
      setCoreValidation({ valid: false, message: '请输入路径' })
      return
    }
    const result = await validateBrowserCorePath(coreForm.corePath)
    setCoreValidation(result)
  }

  const handleSaveCore = async () => {
    const coreName = coreForm.coreName.trim()
    if (!coreName) {
      toast.error('请输入内核名称', undefined, { title: '输入校验', persistent: false })
      return
    }
    if (!coreForm.corePath.trim()) {
      toast.error('请输入内核路径', undefined, { title: '输入校验', persistent: false })
      return
    }
    setSavingCore(true)
    try {
      await saveBrowserCore(coreForm)
      toast.success('内核已保存')
      setCoreModalOpen(false)
      loadCores()
    } catch (error: unknown) {
      toast.error(`内核「${coreName}」保存失败：${extractErrorMessage(error, '未知错误')}`, undefined, { title: '保存内核失败' })
    } finally {
      setSavingCore(false)
    }
  }

  const handleDeleteCore = async (coreId: string): Promise<boolean> => {
    if (cores.length <= 1) {
      toast.error('至少保留一个内核', undefined, { title: '操作提示', persistent: false })
      return false
    }
    const targetName = cores.find(c => c.coreId === coreId)?.coreName || coreId
    try {
      await deleteBrowserCore(coreId)
      toast.success('内核已删除')
      await loadCores()
      return true
    } catch (error) {
      toast.error(`内核「${targetName}」删除失败：${extractErrorMessage(error, '未知错误')}`, undefined, { title: '删除内核失败' })
      return false
    }
  }

  const handleSetDefaultCore = async (coreId: string) => {
    const targetName = cores.find(c => c.coreId === coreId)?.coreName || coreId
    try {
      await setDefaultBrowserCore(coreId)
      toast.success('已设为默认')
      await loadCores()
    } catch (error) {
      toast.error(`设置默认内核「${targetName}」失败：${extractErrorMessage(error, '未知错误')}`, undefined, { title: '设置默认内核失败' })
    }
  }

  return {
    settingsModalOpen,
    closeSettingsModal: closeGlobalModals,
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
  }
}
