import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AlertCircle, Loader2, RotateCcw } from 'lucide-react'
import { Badge, Button, Checkbox, Modal, Switch, toast } from '../../../shared/components'
import { extractErrorMessage } from '../../../shared/utils/errors'
import type { BrowserExtension, BrowserProfile } from '../types'
import {
  fetchBrowserExtensions,
  fetchBrowserProfileExtensionSettings,
  saveBrowserProfileExtensionSettings,
} from '../api/extensions'

interface ProfileExtensionModalProps {
  open: boolean
  profile: BrowserProfile | null
  onClose: () => void
}

export function ProfileExtensionModal({ open, profile, onClose }: ProfileExtensionModalProps) {
  const [extensions, setExtensions] = useState<BrowserExtension[]>([])
  const [configured, setConfigured] = useState(false)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [hasManualDraft, setHasManualDraft] = useState(false)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [saving, setSaving] = useState(false)
  const navigate = useNavigate()

  const defaultEnabledIds = useMemo(
    () => extensions.filter((item) => item.enabled && item.defaultInstall).map((item) => item.extensionId),
    [extensions],
  )
  const defaultInstallCount = defaultEnabledIds.length
  const effectiveDisplaySet = useMemo(
    () => new Set(configured ? selectedIds : defaultEnabledIds),
    [configured, selectedIds, defaultEnabledIds],
  )
  const goToExtensionManagement = () => {
    onClose()
    navigate('/browser/extensions')
  }

  const loadData = useCallback(async (profileId: string, aliveRef?: { current: boolean }) => {
    setLoading(true)
    setLoadError('')
    try {
      const [extensionItems, settings] = await Promise.all([
        fetchBrowserExtensions(),
        fetchBrowserProfileExtensionSettings(profileId),
      ])
      if (aliveRef && !aliveRef.current) return
      setExtensions(extensionItems)
      setConfigured(settings.configured)
      setSelectedIds(settings.extensionIds || [])
      setHasManualDraft(settings.configured)
    } catch (error: unknown) {
      if (aliveRef && !aliveRef.current) return
      setLoadError(extractErrorMessage(error, '加载实例插件配置失败'))
    } finally {
      if (!aliveRef || aliveRef.current) {
        setLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    if (!open || !profile) return
    const aliveRef = { current: true }
    void loadData(profile.profileId, aliveRef)
    return () => {
      aliveRef.current = false
    }
  }, [loadData, open, profile])

  const toggleExtension = (extensionId: string, checked: boolean) => {
    setSelectedIds((current) => {
      if (checked) return current.includes(extensionId) ? current : [...current, extensionId]
      return current.filter((item) => item !== extensionId)
    })
  }

  const handleToggleConfigured = (nextConfigured: boolean) => {
    if (nextConfigured && !configured && !hasManualDraft) {
      setSelectedIds(defaultEnabledIds)
      setHasManualDraft(true)
    } else if (nextConfigured) {
      setHasManualDraft(true)
    }
    setConfigured(nextConfigured)
  }

  const handleSave = async () => {
    if (!profile) return
    setSaving(true)
    try {
      await saveBrowserProfileExtensionSettings(profile.profileId, selectedIds, configured)
      toast.success('实例插件配置已保存；运行中的实例下次启动生效')
      onClose()
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '保存实例插件配置失败'))
    } finally {
      setSaving(false)
    }
  }

  const switchDisabled = loading || Boolean(loadError) || saving

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!saving) onClose()
      }}
      title={profile ? `插件配置：${profile.profileName}` : '插件配置'}
      size="lg"
      height="min(560px, 84vh)"
      closable={!saving}
      subheader={(
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <span
              className={`select-none text-sm font-medium text-[var(--color-text-primary)] ${switchDisabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}
              onClick={() => {
                if (!switchDisabled) handleToggleConfigured(!configured)
              }}
            >
              手动设置本实例
            </span>
            <p className="mt-0.5 text-xs text-[var(--color-text-muted)]">
              关闭时继承「默认安装」（{defaultInstallCount} 个），开启后仅写入下方勾选插件
            </p>
          </div>
          <Switch
            aria-label="手动设置本实例"
            checked={configured}
            onChange={handleToggleConfigured}
            disabled={switchDisabled}
          />
        </div>
      )}
      footer={(
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>取消</Button>
          <Button onClick={handleSave} loading={saving} disabled={loading || Boolean(loadError)}>保存</Button>
        </>
      )}
    >
      {loading ? (
        <div className="flex h-full items-center justify-center gap-2 py-12 text-sm text-[var(--color-text-muted)]">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>加载插件配置中...</span>
        </div>
      ) : loadError ? (
        <div className="flex h-full flex-col items-center justify-center gap-3 py-12 text-center">
          <AlertCircle className="h-8 w-8 text-[#DC2626]" />
          <div className="text-sm font-medium text-[var(--color-text-primary)]">加载实例插件配置失败</div>
          <p className="max-w-md text-xs text-[var(--color-text-muted)]">{loadError}</p>
          {profile && (
            <Button size="sm" variant="secondary" onClick={() => void loadData(profile.profileId)}>
              <RotateCcw className="h-3.5 w-3.5" />
              重试
            </Button>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {!configured && defaultInstallCount === 0 && extensions.length > 0 ? (
            <div className="rounded-lg border border-[var(--color-border-muted)] bg-[var(--color-bg-primary)] px-4 py-3 text-xs text-[var(--color-text-secondary)]">
              当前没有任何插件勾选「默认安装」，本实例启动时不会安装任何插件。需要插件请打开上方手动设置并勾选，或前往插件包管理配置「默认安装」。
            </div>
          ) : null}

          <div className="space-y-2">
            {extensions.map((extension) => (
              <label key={extension.extensionId} className={`flex items-start gap-3 rounded-lg border border-[var(--color-border-default)] px-3 py-2 transition-colors ${configured ? 'cursor-pointer bg-[var(--color-bg-surface)] hover:bg-[var(--color-bg-row-hover)]' : 'cursor-not-allowed bg-[var(--color-bg-primary)] opacity-80'}`}>
                <Checkbox
                  disabled={!configured}
                  checked={effectiveDisplaySet.has(extension.extensionId)}
                  onChange={(checked) => toggleExtension(extension.extensionId, checked)}
                  className="mt-0.5 shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-sm font-medium text-[var(--color-text-primary)]">
                    <span>{extension.name || extension.extensionId}</span>
                    {extension.version ? <span className="text-xs font-normal text-[var(--color-text-muted)]">v{extension.version}</span> : null}
                    {extension.enabled && extension.defaultInstall ? (
                      <Badge variant="info" size="sm">默认安装</Badge>
                    ) : null}
                    {!extension.enabled && extension.defaultInstall ? (
                      <Badge variant="stopped" size="sm">已停用（原默认）</Badge>
                    ) : !extension.enabled ? (
                      <Badge variant="stopped" size="sm">全局停用</Badge>
                    ) : null}
                  </div>
                  <div className="mt-1 break-all font-mono text-xs text-[var(--color-text-muted)]">{extension.extensionId}</div>
                </div>
              </label>
            ))}

            {extensions.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[var(--color-border-default)] bg-[var(--color-bg-primary)] px-4 py-8 text-center text-sm text-[var(--color-text-muted)]">
                <div>还没有安装任何插件包。</div>
                <Button size="sm" variant="secondary" className="mt-3" onClick={goToExtensionManagement}>
                  去插件包管理安装
                </Button>
              </div>
            ) : null}
          </div>
        </div>
      )}
    </Modal>
  )
}
