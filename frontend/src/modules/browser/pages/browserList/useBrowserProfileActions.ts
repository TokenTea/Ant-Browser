import type { Dispatch, SetStateAction } from 'react'
import { toast } from '../../../../shared/components'
import {
  deleteBrowserProfile,
  openBrowserFingerprintCheck,
  openBrowserFingerprintCheckOffline,
  restartBrowserInstance,
  startBrowserInstance,
  startBrowserInstanceDirect,
  stopBrowserInstance,
  validateProxyConfig,
} from '../../api'
import type { BrowserProfile } from '../../types'
import { resolveActionErrorMessage, resolveActionFeedback } from '../../utils/actionErrors'
import { warmupProfileProxyBeforeStart } from '../../utils/proxyWarmup'

interface UseBrowserProfileActionsOptions {
  profiles: BrowserProfile[]
  setProxyErrorModal: (open: boolean) => void
  setProxyErrorMsg: (message: string) => void
  setPendingStartId: (profileId: string | null) => void
  setOpError: (message: string) => void
  setStartingIds: Dispatch<SetStateAction<Set<string>>>
  setStoppingIds: Dispatch<SetStateAction<Set<string>>>
  updatePendingIds: (
    setter: Dispatch<SetStateAction<Set<string>>>,
    profileId: string,
    active: boolean,
  ) => void
  mergeProfileState: (profile: BrowserProfile | null | undefined) => void
  loadProfiles: (options?: { silent?: boolean; syncRuntimeState?: boolean }) => Promise<BrowserProfile[] | void>
}

function stripDuplicateActionPrefix(message: string, prefixes: string[]): string {
  let current = message.trim()
  let changed = true
  while (changed) {
    changed = false
    for (const prefix of prefixes) {
      const pattern = new RegExp(`^${prefix}\\s*[:：]\\s*`)
      if (pattern.test(current)) {
        current = current.replace(pattern, '').trim()
        changed = true
      }
    }
  }
  return current || message.trim()
}

export function useBrowserProfileActions({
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
}: UseBrowserProfileActionsOptions) {
  const refreshProfilesInBackground = () => {
    void loadProfiles({ silent: true, syncRuntimeState: true }).catch((error: unknown) => {
      console.warn('后台刷新实例列表失败:', error)
    })
  }

  const handleStart = async (profileId: string) => {
    const profile = profiles.find(p => p.profileId === profileId)
    updatePendingIds(setStartingIds, profileId, true)
    try {
      if (profile) {
        const result = await validateProxyConfig(profile.proxyConfig || '', profile.proxyId || '')
        if (!result.supported) {
          setProxyErrorMsg(result.errorMsg)
          setPendingStartId(profileId)
          setProxyErrorModal(true)
          updatePendingIds(setStartingIds, profileId, false)
          return
        }
      }

      await warmupProfileProxyBeforeStart(profile)
      const startedProfile = await startBrowserInstance(profileId)
      mergeProfileState(startedProfile)
      updatePendingIds(setStartingIds, profileId, false)
      if (startedProfile?.runtimeWarning) {
        toast.warning(startedProfile.runtimeWarning)
      }
      refreshProfilesInBackground()
    } catch (error: unknown) {
      updatePendingIds(setStartingIds, profileId, false)
      const feedback = resolveActionFeedback(error, '实例启动失败')
      const label = profile?.profileName || profileId
      const detail = stripDuplicateActionPrefix(feedback.message, ['实例启动失败'])
      const action = detail.includes('内核管理')
        ? { type: 'navigate' as const, label: '前往内核管理', path: '/browser/cores' }
        : undefined
      if (feedback.tone === 'warning') {
        toast.warning(`「${label}」${detail}`, undefined, { title: '实例启动提示', action })
      } else {
        toast.error(`「${label}」${detail}`, undefined, { title: '实例启动失败', action })
      }
      refreshProfilesInBackground()
    }
  }

  const handleStartDirect = async (profileId: string) => {
    updatePendingIds(setStartingIds, profileId, true)
    try {
      const startedProfile = await startBrowserInstanceDirect(profileId)
      mergeProfileState(startedProfile)
      updatePendingIds(setStartingIds, profileId, false)
      setProxyErrorModal(false)
      setPendingStartId(null)
      if (startedProfile?.runtimeWarning) {
        toast.warning(startedProfile.runtimeWarning)
      }
      refreshProfilesInBackground()
    } catch (error: unknown) {
      updatePendingIds(setStartingIds, profileId, false)
      setProxyErrorModal(false)
      setPendingStartId(null)
      const feedback = resolveActionFeedback(error, '实例直连启动失败')
      const target = profiles.find(p => p.profileId === profileId)
      const label = target?.profileName || profileId
      const detail = stripDuplicateActionPrefix(feedback.message, ['实例直连启动失败', '实例启动失败'])
      const action = detail.includes('内核管理')
        ? { type: 'navigate' as const, label: '前往内核管理', path: '/browser/cores' }
        : undefined
      if (feedback.tone === 'warning') {
        toast.warning(`「${label}」${detail}`, undefined, { title: '实例直连提示', action })
      } else {
        toast.error(`「${label}」${detail}`, undefined, { title: '实例直连失败', action })
      }
      refreshProfilesInBackground()
    }
  }

  const handleStop = async (profileId: string) => {
    updatePendingIds(setStoppingIds, profileId, true)
    try {
      const stoppedProfile = await stopBrowserInstance(profileId)
      mergeProfileState(stoppedProfile)
      updatePendingIds(setStoppingIds, profileId, false)
      refreshProfilesInBackground()
    } catch (error: unknown) {
      updatePendingIds(setStoppingIds, profileId, false)
      const target = profiles.find(p => p.profileId === profileId)
      const label = target?.profileName || profileId
      toast.error(`实例「${label}」停止失败：${resolveActionErrorMessage(error, '实例停止失败')}`, undefined, { title: '实例停止失败' })
      refreshProfilesInBackground()
    }
  }

  const handleRestart = async (profileId: string) => {
    const profile = profiles.find(p => p.profileId === profileId)
    updatePendingIds(setStoppingIds, profileId, true)
    try {
      await warmupProfileProxyBeforeStart(profile)
      const restartedProfile = await restartBrowserInstance(profileId)
      mergeProfileState(restartedProfile)
      updatePendingIds(setStoppingIds, profileId, false)
      if (restartedProfile?.runtimeWarning) {
        toast.warning(restartedProfile.runtimeWarning)
      }
      refreshProfilesInBackground()
    } catch (error: unknown) {
      updatePendingIds(setStoppingIds, profileId, false)
      const feedback = resolveActionFeedback(error, '实例重启失败')
      if (feedback.tone === 'warning') {
        toast.warning(feedback.message)
      } else {
        setOpError(feedback.message)
      }
      refreshProfilesInBackground()
    }
  }

  const handleDelete = async (profileId: string) => {
    await deleteBrowserProfile(profileId)
    toast.success('实例已移入回收站')
    void loadProfiles()
  }

  const handleOpenFingerprintCheck = async (profileId: string, mode: 'online' | 'offline' = 'online') => {
    const profile = profiles.find(p => p.profileId === profileId)
    const label = profile?.profileName || profileId
    updatePendingIds(setStartingIds, profileId, true)
    try {
      if (mode === 'online') {
        await warmupProfileProxyBeforeStart(profile)
      }
      const result = mode === 'offline'
        ? await openBrowserFingerprintCheckOffline(profileId)
        : await openBrowserFingerprintCheck(profileId)
      mergeProfileState(result)
      updatePendingIds(setStartingIds, profileId, false)
      toast.success(
        mode === 'offline'
          ? `已在「${label}」打开本地离线隐私体检`
          : `已在「${label}」打开环境体检页`,
      )
      refreshProfilesInBackground()
    } catch (error: unknown) {
      updatePendingIds(setStartingIds, profileId, false)
      const feedback = resolveActionFeedback(error, mode === 'offline' ? '打开离线隐私体检失败' : '打开环境体检失败')
      if (feedback.tone === 'warning') {
        toast.warning(`「${label}」${feedback.message}`)
      } else {
        toast.error(`「${label}」${feedback.message}`)
      }
      refreshProfilesInBackground()
    }
  }

  return {
    handleStart,
    handleStartDirect,
    handleStop,
    handleRestart,
    handleDelete,
    handleOpenFingerprintCheck,
  }
}
