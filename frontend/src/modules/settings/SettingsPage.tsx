import { useEffect, useState } from 'react'
import { RotateCcw, Save } from 'lucide-react'

import { Button, ConfirmModal, PageHeader, toast } from '../../shared/components'
import {
  defaultDefaultBrowserStatus,
  enableDefaultBrowser,
  fetchDefaultBrowserStatus,
  fetchSettings,
  resetSettings,
  restoreDefaultBrowser,
  saveSettings,
} from './api'
import type { DefaultBrowserStatus } from './api'
import { DefaultBrowserSettingsCard } from './components/DefaultBrowserSettingsCard'
import { SettingsRuntimeCard } from './components/SettingsGeneralCards'
import { defaultSettings } from './types'
import type { AppSettings } from './types'

export function SettingsPage() {
  const [settings, setSettings] = useState<AppSettings>(defaultSettings)
  const [defaultBrowserStatus, setDefaultBrowserStatus] = useState<DefaultBrowserStatus>(defaultDefaultBrowserStatus)
  const [defaultBrowserBusy, setDefaultBrowserBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [hasChanges, setHasChanges] = useState(false)
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false)

  useEffect(() => {
    void loadSettings()
  }, [])

  useEffect(() => {
    const syncDefaultBrowserStatus = () => {
      if (document.visibilityState !== 'visible') return
      fetchDefaultBrowserStatus()
        .then(setDefaultBrowserStatus)
        .catch((error) => {
          console.warn('Auto refresh default browser status failed:', error)
        })
    }
    window.addEventListener('focus', syncDefaultBrowserStatus)
    document.addEventListener('visibilitychange', syncDefaultBrowserStatus)
    return () => {
      window.removeEventListener('focus', syncDefaultBrowserStatus)
      document.removeEventListener('visibilitychange', syncDefaultBrowserStatus)
    }
  }, [])

  const loadSettings = async () => {
    setLoading(true)
    try {
      const [data, defaultBrowser] = await Promise.all([
        fetchSettings(),
        fetchDefaultBrowserStatus(),
      ])
      setSettings(data)
      setDefaultBrowserStatus(defaultBrowser)
      setHasChanges(false)
    } catch (error) {
      const message = error instanceof Error ? error.message : '系统设置加载失败'
      toast.error(message)
    } finally {
      setLoading(false)
    }
  }

  const handleChange = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
    setSettings(prev => ({ ...prev, [key]: value }))
    setHasChanges(true)
  }

  const handleSave = async () => {
    setSaving(true)
    try {
      const success = await saveSettings(settings)
      if (success) {
        setHasChanges(false)
        toast.success('设置已保存')
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : '保存失败，请检查配置'
      toast.error(message)
    } finally {
      setSaving(false)
    }
  }

  const handleReset = async () => {
    try {
      const nextSettings = await resetSettings()
      setSettings(nextSettings)
      setHasChanges(false)
      toast.success('设置已重置')
    } catch (error) {
      const message = error instanceof Error ? error.message : '设置重置失败'
      toast.error(message)
    }
  }

  const getErrorMessage = (error: unknown, fallback: string) =>
    error instanceof Error && error.message ? error.message : String(error || fallback)

  const handleDefaultBrowserRefresh = async () => {
    setDefaultBrowserBusy(true)
    try {
      const next = await fetchDefaultBrowserStatus()
      setDefaultBrowserStatus(next)
    } catch (error) {
      toast.error(getErrorMessage(error, '刷新默认浏览器状态失败'))
    } finally {
      setDefaultBrowserBusy(false)
    }
  }

  const handleDefaultBrowserEnable = async () => {
    setDefaultBrowserBusy(true)
    try {
      const next = await enableDefaultBrowser()
      setDefaultBrowserStatus(next)
      if (!next.isDefaultHttp || !next.isDefaultHttps) {
        toast.success('已自动注册并打开系统默认应用页，请点击「设为默认值」')
      } else {
        toast.success('已更新默认浏览器注册状态')
      }
    } catch (error) {
      toast.error(getErrorMessage(error, '设为默认浏览器失败'))
    } finally {
      setDefaultBrowserBusy(false)
    }
  }

  const handleDefaultBrowserRestore = async () => {
    setDefaultBrowserBusy(true)
    try {
      const next = await restoreDefaultBrowser()
      setDefaultBrowserStatus(next)
      if (next.isDefaultHttp || next.isDefaultHttps) {
        toast.success(
          next.previousBrowserName
            ? `已清理注册并打开 ${next.previousBrowserName} 设置页，请点击「设为默认值」完成还原`
            : '已清理注册并打开 Windows 默认应用设置页，请切换回原浏览器',
        )
      } else {
        toast.success('已取消默认浏览器注册并还原')
      }
    } catch (error) {
      toast.error(getErrorMessage(error, '还原默认浏览器失败'))
    } finally {
      setDefaultBrowserBusy(false)
    }
  }

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <div className="h-6 w-6 animate-spin rounded-full border-2 border-[var(--color-border-default)] border-t-[var(--color-accent)]" />
      </div>
    )
  }

  return (
    <div className="w-full max-w-[1080px] space-y-5 animate-fade-in">
      <PageHeader
        title="系统设置"
        actions={(
          <>
            <Button variant="secondary" onClick={() => setResetConfirmOpen(true)}>
              <RotateCcw className="h-4 w-4" />
              重置
            </Button>
            <Button onClick={handleSave} loading={saving} disabled={!hasChanges}>
              <Save className="h-4 w-4" />
              保存
            </Button>
          </>
        )}
      />

      <DefaultBrowserSettingsCard
        status={defaultBrowserStatus}
        busy={defaultBrowserBusy}
        onEnable={() => { void handleDefaultBrowserEnable() }}
        onRestore={() => { void handleDefaultBrowserRestore() }}
        onRefresh={() => { void handleDefaultBrowserRefresh() }}
      />
      <SettingsRuntimeCard settings={settings} onChange={handleChange} />

      <ConfirmModal
        open={resetConfirmOpen}
        onClose={() => setResetConfirmOpen(false)}
        onConfirm={() => { void handleReset() }}
        title="重置所有设置"
        content="确定要重置所有设置吗？将重置通用设置和备份渠道；不会删除浏览器实例、代理或内核数据。"
        confirmText="确认重置"
        danger
      />
    </div>
  )
}
