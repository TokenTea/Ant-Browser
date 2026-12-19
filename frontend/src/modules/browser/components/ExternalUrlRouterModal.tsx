import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, Check, Copy, ExternalLink, Globe, Loader2, Play, RotateCcw, Search } from 'lucide-react'
import { Badge, Button, Input, Modal, toast } from '../../../shared/components'
import { extractErrorMessage } from '../../../shared/utils/errors'
import { EventsOn } from '../../../wailsjs/runtime/runtime'
import { fetchBrowserProfiles } from '../api'
import type { BrowserProfile } from '../types'
import {
  consumePendingExternalURLs,
  fetchSystemBrowsers,
  openExternalURLInProfile,
  openExternalURLInSystemBrowser,
  type SystemBrowserOption,
} from '../../settings/api'

function extractUrlHost(rawUrl: string): string {
  try {
    return new URL(rawUrl).host
  } catch {
    return ''
  }
}

function buildProfileSearchText(profile: BrowserProfile): string {
  return [
    profile.profileName,
    profile.proxyConfig,
    ...(profile.tags || []),
    ...(profile.keywords || []),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
}

function formatProxySummary(profile: BrowserProfile): string {
  if (profile.proxyMode === 'dynamic' && profile.proxyGroupName) {
    return `动态分组：${profile.proxyGroupName}`
  }
  const raw = (profile.proxyConfig || '').trim()
  if (!raw || raw.toLowerCase() === 'direct' || raw.toLowerCase() === 'direct://') {
    return '直连'
  }
  if (raw.length > 36) {
    return `${raw.slice(0, 36)}...`
  }
  return raw
}

export function ExternalUrlRouterModal() {
  const [urlQueue, setUrlQueue] = useState<string[]>([])
  const [profiles, setProfiles] = useState<BrowserProfile[]>([])
  const [systemBrowsers, setSystemBrowsers] = useState<SystemBrowserOption[]>([])
  const [loadingTargets, setLoadingTargets] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [submittingTargetKey, setSubmittingTargetKey] = useState('')
  const [query, setQuery] = useState('')
  const [copiedUrl, setCopiedUrl] = useState(false)
  const searchInputRef = useRef<HTMLInputElement>(null)

  const currentUrl = urlQueue[0] || ''
  const open = currentUrl !== ''

  const enqueueFromBackend = useCallback(async () => {
    try {
      const pending = await consumePendingExternalURLs()
      if (pending.length === 0) return
      setUrlQueue((prev) => [...prev, ...pending])
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      toast.error(`读取待打开外部链接失败：${message}`)
    }
  }, [])

  useEffect(() => {
    void enqueueFromBackend()
    let off: (() => void) | undefined
    try {
      off = EventsOn('app:external-url', () => {
        void enqueueFromBackend()
      })
    } catch (error) {
      console.warn('EventsOn app:external-url failed:', error)
    }
    return () => {
      if (typeof off === 'function') {
        off()
      }
    }
  }, [enqueueFromBackend])

  const loadTargets = useCallback(async (aliveRef?: { current: boolean }) => {
    setLoadingTargets(true)
    setLoadError('')
    try {
      const [profileList, browserList] = await Promise.all([
        fetchBrowserProfiles(),
        fetchSystemBrowsers(),
      ])
      if (aliveRef && !aliveRef.current) return
      setProfiles(profileList)
      setSystemBrowsers(browserList)
    } catch (error: unknown) {
      if (aliveRef && !aliveRef.current) return
      setLoadError(extractErrorMessage(error, '加载浏览器实例列表失败'))
    } finally {
      if (!aliveRef || aliveRef.current) {
        setLoadingTargets(false)
      }
    }
  }, [])

  useEffect(() => {
    if (!currentUrl) return
    const aliveRef = { current: true }
    setQuery('')
    setCopiedUrl(false)
    void loadTargets(aliveRef)

    const focusTimer = window.setTimeout(() => {
      searchInputRef.current?.focus()
    }, 60)

    return () => {
      aliveRef.current = false
      window.clearTimeout(focusTimer)
    }
  }, [currentUrl, loadTargets])

  const shiftCurrentUrl = useCallback(() => {
    setUrlQueue((prev) => prev.slice(1))
  }, [])

  const clearAllUrls = useCallback(() => {
    if (submittingTargetKey) return
    setUrlQueue([])
  }, [submittingTargetKey])

  // Escape closes handled by shared Modal component; prevent close when busy via closable={!isBusy}.

  const filteredProfiles = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return profiles
    return profiles.filter((profile) => buildProfileSearchText(profile).includes(q))
  }, [profiles, query])

  const runningProfiles = useMemo(
    () => filteredProfiles.filter((profile) => profile.running),
    [filteredProfiles],
  )
  const stoppedProfiles = useMemo(
    () => filteredProfiles.filter((profile) => !profile.running),
    [filteredProfiles],
  )

  const filteredSystemBrowsers = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return systemBrowsers
    return systemBrowsers.filter((item) => item.name.toLowerCase().includes(q))
  }, [systemBrowsers, query])

  const handleCopyUrl = async () => {
    if (!currentUrl) return
    try {
      await navigator.clipboard.writeText(currentUrl)
      setCopiedUrl(true)
      window.setTimeout(() => setCopiedUrl(false), 1500)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      toast.error(`复制链接失败：${message}`, undefined, { title: '复制失败', persistent: false })
    }
  }

  const handleOpenInProfile = async (profile: BrowserProfile) => {
    if (!currentUrl || submittingTargetKey) return
    const key = `profile:${profile.profileId}`
    setSubmittingTargetKey(key)
    try {
      await openExternalURLInProfile(profile.profileId, currentUrl)
      toast.success(
        profile.running
          ? `已在「${profile.profileName}」当前会话中打开链接`
          : `已启动「${profile.profileName}」并打开链接`,
      )
      shiftCurrentUrl()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      toast.error(`在「${profile.profileName}」打开链接失败：${message}`)
    } finally {
      setSubmittingTargetKey('')
    }
  }

  const handleOpenInSystemBrowser = async (browser: SystemBrowserOption) => {
    if (!currentUrl || submittingTargetKey) return
    const key = `system:${browser.id}`
    setSubmittingTargetKey(key)
    try {
      await openExternalURLInSystemBrowser(browser.id, currentUrl)
      toast.success(`已交由 ${browser.name} 打开链接`)
      shiftCurrentUrl()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      toast.error(`使用 ${browser.name} 打开链接失败：${message}`)
    } finally {
      setSubmittingTargetKey('')
    }
  }

  const host = extractUrlHost(currentUrl)
  const isBusy = submittingTargetKey !== ''

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!isBusy) shiftCurrentUrl()
      }}
      title="选择打开方式"
      size="md"
      height="min(580px, 84vh)"
      closable={!isBusy}
      subheader={(
        <div className="space-y-3">
          <div className="rounded-lg border border-[var(--color-border-muted)] bg-[var(--color-bg-primary)] p-3">
            <div className="flex items-center justify-between gap-2 mb-1">
              <div className="flex items-center gap-2 min-w-0">
                <Globe className="h-4 w-4 text-[var(--color-accent)] shrink-0" />
                <span className="text-sm font-medium text-[var(--color-text-primary)] truncate">
                  {host || '外部链接'}
                </span>
                {urlQueue.length > 1 && (
                  <Badge variant="info" size="sm">
                    待处理 1 / {urlQueue.length}
                  </Badge>
                )}
              </div>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => { void handleCopyUrl() }}
                disabled={isBusy}
              >
                {copiedUrl ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedUrl ? '已复制' : '复制'}
              </Button>
            </div>
            <p className="text-xs text-[var(--color-text-secondary)] break-all max-h-14 overflow-y-auto">
              {currentUrl}
            </p>
          </div>

          <Input
            ref={searchInputRef}
            leftIcon={<Search className="w-4 h-4" />}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onClear={() => setQuery('')}
            placeholder="搜索实例名称、标签或系统浏览器..."
            disabled={isBusy}
          />
        </div>
      )}
      footer={
        <div className="flex items-center justify-between gap-3 w-full">
          {urlQueue.length > 1 ? (
            <Button
              variant="ghost"
              size="md"
              onClick={clearAllUrls}
              disabled={isBusy}
              className="text-[#DC2626] hover:bg-[#FEF2F2] hover:text-[#B91C1C]"
            >
              清空全部（{urlQueue.length}）
            </Button>
          ) : (
            <span className="text-[12px] text-[var(--color-text-muted)]">
              按 ESC 跳过当前链接；将在所选浏览器中直接打开
            </span>
          )}
          <div className="flex items-center gap-2.5 shrink-0">
            {urlQueue.length > 1 && (
              <span className="text-[12px] text-[var(--color-text-muted)]">按 ESC 跳过当前链接</span>
            )}
            <Button variant="secondary" size="md" onClick={shiftCurrentUrl} disabled={isBusy}>
              取消
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {loadingTargets ? (
          <div className="flex items-center justify-center gap-2 py-12 text-sm text-[var(--color-text-muted)]">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>正在加载浏览器实例列表...</span>
          </div>
        ) : loadError ? (
          <div className="flex flex-col items-center justify-center gap-3 py-12 text-center">
            <AlertCircle className="w-8 h-8 text-[#DC2626]" />
            <div className="text-sm font-medium text-[var(--color-text-primary)]">加载可选浏览器失败</div>
            <p className="max-w-md text-xs text-[var(--color-text-muted)]">{loadError}</p>
            <Button size="sm" variant="secondary" onClick={() => void loadTargets()}>
              <RotateCcw className="w-3.5 h-3.5" />
              重试
            </Button>
          </div>
        ) : (
          <>
            {runningProfiles.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-xs font-medium text-[var(--color-text-muted)] px-1">
                  运行中的指纹实例（{runningProfiles.length}）
                </div>
                {runningProfiles.map((profile) => {
                  const key = `profile:${profile.profileId}`
                  const marker = (profile.windowMarkerCode || '').trim().toUpperCase()
                  return (
                    <button
                      key={profile.profileId}
                      type="button"
                      disabled={isBusy}
                      onClick={() => { void handleOpenInProfile(profile) }}
                      className="w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg border border-[var(--color-border-muted)] bg-[var(--color-bg-surface)] hover:border-[var(--color-border-default)] hover:bg-[var(--color-bg-row-hover)] transition-colors text-left disabled:opacity-60"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {marker ? (
                          <span className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-[var(--color-accent)]/15 text-[var(--color-accent)] text-xs font-semibold shrink-0">
                            {marker}
                          </span>
                        ) : (
                          <span className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-[var(--color-success)]/15 text-[var(--color-success)] text-xs font-semibold shrink-0">
                            开
                          </span>
                        )}
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-medium text-[var(--color-text-primary)] truncate">
                              {profile.profileName}
                            </span>
                            <Badge variant="success" size="sm" dot>运行中</Badge>
                          </div>
                          <div className="text-xs text-[var(--color-text-muted)] truncate">
                            {formatProxySummary(profile)}
                          </div>
                        </div>
                      </div>
                      <span className="text-xs text-[var(--color-accent)] shrink-0">
                        {submittingTargetKey === key ? '打开中...' : '当前窗口打开'}
                      </span>
                    </button>
                  )
                })}
              </div>
            )}

            {stoppedProfiles.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-xs font-medium text-[var(--color-text-muted)] px-1">
                  未运行的指纹实例（{stoppedProfiles.length}）
                </div>
                {stoppedProfiles.map((profile) => {
                  const key = `profile:${profile.profileId}`
                  return (
                    <button
                      key={profile.profileId}
                      type="button"
                      disabled={isBusy}
                      onClick={() => { void handleOpenInProfile(profile) }}
                      className="w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg border border-[var(--color-border-muted)] bg-[var(--color-bg-surface)] hover:border-[var(--color-border-default)] hover:bg-[var(--color-bg-row-hover)] transition-colors text-left disabled:opacity-60"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-[var(--color-bg-muted)] text-[var(--color-text-muted)] shrink-0">
                          <Play className="w-3.5 h-3.5" />
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-medium text-[var(--color-text-primary)] truncate">
                              {profile.profileName}
                            </span>
                            {profile.tags?.slice(0, 2).map((tag) => (
                              <Badge key={tag} variant="default" size="sm">{tag}</Badge>
                            ))}
                          </div>
                          <div className="text-xs text-[var(--color-text-muted)] truncate">
                            {formatProxySummary(profile)}
                          </div>
                        </div>
                      </div>
                      <span className="text-xs text-[var(--color-text-secondary)] shrink-0">
                        {submittingTargetKey === key ? '启动中...' : '启动并打开'}
                      </span>
                    </button>
                  )
                })}
              </div>
            )}

            {filteredSystemBrowsers.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-xs font-medium text-[var(--color-text-muted)] px-1">
                  本机其他浏览器（{filteredSystemBrowsers.length}）
                </div>
                {filteredSystemBrowsers.map((browser) => {
                  const key = `system:${browser.id}`
                  return (
                    <button
                      key={browser.id}
                      type="button"
                      disabled={isBusy}
                      onClick={() => { void handleOpenInSystemBrowser(browser) }}
                      className="w-full flex items-center justify-between gap-3 px-3 py-2 rounded-lg border border-[var(--color-border-muted)] bg-[var(--color-bg-surface)] hover:border-[var(--color-border-default)] hover:bg-[var(--color-bg-row-hover)] transition-colors text-left disabled:opacity-60"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <ExternalLink className="w-4 h-4 text-[var(--color-text-muted)] shrink-0" />
                        <span className="text-sm text-[var(--color-text-primary)] truncate">
                          {browser.name}
                        </span>
                      </div>
                      <span className="text-xs text-[var(--color-text-muted)] shrink-0">
                        {submittingTargetKey === key ? '正在唤起...' : '回退打开'}
                      </span>
                    </button>
                  )
                })}
              </div>
            )}

            {runningProfiles.length === 0 &&
              stoppedProfiles.length === 0 &&
              filteredSystemBrowsers.length === 0 && (
                <div className="py-8 text-center text-sm text-[var(--color-text-muted)]">
                  没有匹配的浏览器实例或系统浏览器
                </div>
              )}
          </>
        )}
      </div>
    </Modal>
  )
}
