import { useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { AlertCircle, AppWindow, Globe, Play, RotateCcw, Shield, ShieldCheck, Square } from 'lucide-react'
import { Badge, Button, Card, Input, LoadingState, PageHeader, Tabs, TabsContent, TabsList, TabsTrigger, toast } from '../../../shared/components'
import { formatLocalDateTime } from '../../../shared/utils/format'
import type { BrowserCore, BrowserProfile, BrowserProxy } from '../types'
import { EventsOn } from '../../../wailsjs/runtime/runtime'
import {
  bringProfileWindowToFront,
  fetchBrowserCores,
  fetchBrowserProfiles,
  fetchBrowserProxies,
  openBrowserFingerprintCheck,
  openBrowserFingerprintCheckOffline,
  openBrowserUrl,
  restartBrowserInstance,
  startBrowserInstance,
  stopBrowserInstance,
} from '../api'
import { SnapshotTab } from '../components/SnapshotTab'
import { resolveActionErrorMessage, resolveActionFeedback } from '../utils/actionErrors'
import { formatProfileProxySummary } from '../utils/proxyStatusDisplay'
import { warmupProfileProxyBeforeStart } from '../utils/proxyWarmup'

const resolveRuntimeStatus = (running: boolean, lastError = '') => {
  if (!running && lastError.trim()) return { variant: 'error' as const, label: '异常' }
  if (!running) return { variant: 'stopped' as const, label: '已停止' }
  return { variant: 'success' as const, label: '运行中' }
}

const formatTime = (value?: string) => formatLocalDateTime(value)

type TabKey = 'overview' | 'snapshot'

const TABS: { key: TabKey; label: string }[] = [
  { key: 'overview', label: '概览' },
  { key: 'snapshot', label: '快照管理' },
]

export function BrowserDetailPage() {
  const { id } = useParams()
  const location = useLocation()
  const navigate = useNavigate()
  const [profile, setProfile] = useState<BrowserProfile | null>(null)
  const [cores, setCores] = useState<BrowserCore[]>([])
  const [proxies, setProxies] = useState<BrowserProxy[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [targetUrl, setTargetUrl] = useState('https://example.com')
  const [activeTab, setActiveTab] = useState<TabKey>('overview')
  const [pendingAction, setPendingAction] = useState<'starting' | 'stopping' | 'restarting' | 'check-online' | 'check-offline' | null>(null)

  const loadProfile = async (initial = false) => {
    if (initial) {
      setLoading(true)
      setLoadError('')
    }
    try {
      const [profilesResult, coresResult, proxiesResult] = await Promise.allSettled([
        fetchBrowserProfiles(),
        fetchBrowserCores(),
        fetchBrowserProxies(),
      ])
      if (profilesResult.status !== 'fulfilled') {
        throw profilesResult.reason
      }
      const list = profilesResult.value
      const current = list.find(item => item.profileId === id) || null
      setProfile(current)
      if (coresResult.status === 'fulfilled') {
        setCores(coresResult.value)
      } else {
        console.warn('加载内核列表失败:', coresResult.reason)
      }
      if (proxiesResult.status === 'fulfilled') {
        setProxies(proxiesResult.value)
      } else {
        console.warn('加载代理列表失败:', proxiesResult.reason)
      }
      setLoadError('')
      return current
    } catch (error: unknown) {
      const message = resolveActionErrorMessage(error, '加载实例详情失败')
      console.warn('加载实例详情失败:', error)
      if (initial) {
        setLoadError(message)
        toast.error(message)
      }
      return null
    } finally {
      if (initial) setLoading(false)
    }
  }

  const refreshProfileInBackground = () => {
    void loadProfile()
  }

  useEffect(() => { void loadProfile(true) }, [id])

  useEffect(() => {
    if (!id) return

    const handleRuntimeChange = (payload: any) => {
      const profileId = typeof payload === 'string' ? payload : payload?.profileId
      if (profileId !== id) return

      setPendingAction(null)
      void loadProfile()
    }

    const offStarted = EventsOn('browser:instance:started', handleRuntimeChange)
    const offUpdated = EventsOn('browser:instance:updated', handleRuntimeChange)
    const offStopped = EventsOn('browser:instance:stopped', handleRuntimeChange)
    const offCrashed = EventsOn('browser:instance:crashed', handleRuntimeChange)

    return () => {
      offStarted?.()
      offUpdated?.()
      offStopped?.()
      offCrashed?.()
    }
  }, [id])

  const resolvedCoreLabel = useMemo(() => {
    if (!profile) return '-'
    const coreId = (profile.coreId || '').trim()
    const defaultCore = cores.find((c) => c.isDefault) || cores[0] || null
    if (!coreId || /^default$/i.test(coreId)) {
      return defaultCore ? `默认内核 (${defaultCore.coreName})` : '默认内核'
    }
    const matched = cores.find((c) => c.coreId === coreId)
    return matched ? matched.coreName : `未知内核 (${coreId})`
  }, [cores, profile])

  const proxySummary = useMemo(() => {
    if (!profile) return '-'
    return formatProfileProxySummary(profile, proxies)
  }, [profile, proxies])

  const handleOpenUrl = async () => {
    if (!profile) return
    const normalizedTargetUrl = targetUrl.trim()
    if (!normalizedTargetUrl) {
      toast.warning('请输入目标地址')
      return
    }

    try {
      const opened = await openBrowserUrl(profile.profileId, normalizedTargetUrl)
      if (!opened) {
        toast.warning('打开指令未执行')
        return
      }
      toast.success('已在运行中实例打开地址')
    } catch (error: unknown) {
      const feedback = resolveActionFeedback(error, '打开地址失败')
      if (feedback.tone === 'warning') {
        toast.warning(feedback.message)
      } else {
        toast.error(feedback.message)
      }
    }
  }

  const handleStart = async () => {
    if (!profile) return
    setPendingAction('starting')
    try {
      await warmupProfileProxyBeforeStart(profile)
      const startedProfile = await startBrowserInstance(profile.profileId)
      if (startedProfile) {
        setProfile(startedProfile)
      }
      if (startedProfile?.runtimeWarning) {
        toast.warning(startedProfile.runtimeWarning)
      }
    } catch (error: unknown) {
      const feedback = resolveActionFeedback(error, '实例启动失败')
      if (feedback.tone === 'warning') {
        toast.warning(feedback.message)
      } else {
        toast.error(feedback.message)
      }
    } finally {
      refreshProfileInBackground()
      setPendingAction(null)
    }
  }

  const handleStop = async () => {
    if (!profile) return
    setPendingAction('stopping')
    try {
      const stoppedProfile = await stopBrowserInstance(profile.profileId)
      if (stoppedProfile) {
        setProfile(stoppedProfile)
      }
    } catch (error: unknown) {
      toast.error(resolveActionErrorMessage(error, '实例停止失败'))
    } finally {
      refreshProfileInBackground()
      setPendingAction(null)
    }
  }

  const handleRestart = async () => {
    if (!profile) return
    setPendingAction('restarting')
    try {
      await warmupProfileProxyBeforeStart(profile)
      const restartedProfile = await restartBrowserInstance(profile.profileId)
      if (restartedProfile) {
        setProfile(restartedProfile)
      }
      if (restartedProfile?.runtimeWarning) {
        toast.warning(restartedProfile.runtimeWarning)
      }
    } catch (error: unknown) {
      const feedback = resolveActionFeedback(error, '实例重启失败')
      if (feedback.tone === 'warning') {
        toast.warning(feedback.message)
      } else {
        toast.error(feedback.message)
      }
    } finally {
      refreshProfileInBackground()
      setPendingAction(null)
    }
  }

  const handleOpenCheck = async (mode: 'online' | 'offline') => {
    if (!profile) return
    setPendingAction(mode === 'offline' ? 'check-offline' : 'check-online')
    try {
      if (mode === 'online') {
        await warmupProfileProxyBeforeStart(profile)
      }
      const nextProfile = mode === 'offline'
        ? await openBrowserFingerprintCheckOffline(profile.profileId)
        : await openBrowserFingerprintCheck(profile.profileId)
      if (nextProfile) {
        setProfile(nextProfile)
      }
      toast.success(mode === 'offline' ? '已在目标浏览器打开本地离线隐私体检' : '已在目标浏览器打开环境体检页')
    } catch (error: unknown) {
      const feedback = resolveActionFeedback(error, mode === 'offline' ? '打开离线隐私体检失败' : '打开环境体检失败')
      if (feedback.tone === 'warning') {
        toast.warning(feedback.message)
      } else {
        toast.error(feedback.message)
      }
    } finally {
      refreshProfileInBackground()
      setPendingAction(null)
    }
  }

  const isStarting = pendingAction === 'starting'
  const isStopping = pendingAction === 'stopping'
  const isRestarting = pendingAction === 'restarting'
  const isCheckingOnline = pendingAction === 'check-online'
  const isCheckingOffline = pendingAction === 'check-offline'
  const isBusy = pendingAction !== null
  const runtimeStatus = profile ? resolveRuntimeStatus(profile.running, profile.lastError) : null

  return (
    <div className="w-full max-w-[1440px] space-y-5 animate-fade-in">
      {/* 页头 */}
      <PageHeader
        title="实例详情"
        subtitle={profile?.profileName}
        onBack={() => navigate('/browser/list')}
        backLabel="返回列表"
        actions={profile ? (
          <Button
            variant="secondary"
            onClick={() => navigate(`/browser/edit/${profile.profileId}`, { state: { from: location.pathname } })}
          >
            编辑配置
          </Button>
        ) : undefined}
      />

      {loading ? (
        <LoadingState text="加载实例详情中..." minHeight="280px" />
      ) : !profile || !runtimeStatus ? (
        <Card>
          <div className="flex flex-col items-center justify-center gap-3 py-12 text-center">
            <AlertCircle className={`h-8 w-8 ${loadError ? 'text-[#DC2626]' : 'text-[var(--color-text-muted)]'}`} />
            <div className="text-[14px] font-medium text-[var(--color-text-primary)]">
              {loadError ? '加载实例详情失败' : '暂无实例信息'}
            </div>
            <p className="max-w-md text-[13px] text-[var(--color-text-muted)] break-words">
              {loadError || '未找到该实例，可能已被删除'}
            </p>
            <div className="flex items-center gap-2 pt-1">
              <Button
                variant="secondary"
                size="sm"
                icon={<RotateCcw className="w-3.5 h-3.5" />}
                onClick={() => { void loadProfile(true) }}
              >
                重试
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => navigate('/browser/list')}
              >
                返回列表
              </Button>
            </div>
          </div>
        </Card>
      ) : (
        <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as typeof activeTab)}>
          <TabsList size="sm" aria-label="实例详情分区">
            {TABS.map(tab => (
              <TabsTrigger key={tab.key} value={tab.key}>{tab.label}</TabsTrigger>
            ))}
          </TabsList>

          <TabsContent value="overview" className="mt-4">
            <div className="space-y-4">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
                <Card title="运行信息" className="h-full">
                  <div className="space-y-3 text-sm text-[var(--color-text-secondary)]">
                    <div className="flex items-center justify-between gap-4">
                      <span>状态</span>
                      <Badge variant={runtimeStatus.variant} dot>{runtimeStatus.label}</Badge>
                    </div>
                    <div className="flex items-center justify-between gap-4">
                      <span>进程 PID</span>
                      <span className="font-mono-data">{profile.pid || '-'}</span>
                    </div>
                    <div className="flex items-center justify-between gap-4">
                      <span>最近启动</span>
                      <span className="font-mono-data text-[13px]">{formatTime(profile.lastStartAt)}</span>
                    </div>
                    <div className="flex items-center justify-between gap-4">
                      <span>最近停止</span>
                      <span className="font-mono-data text-[13px]">{formatTime(profile.lastStopAt)}</span>
                    </div>
                  </div>
                </Card>

                <Card title="配置摘要" className="h-full">
                  <div className="space-y-3 text-sm text-[var(--color-text-secondary)]">
                    <div className="flex items-center justify-between gap-4">
                      <span className="shrink-0">用户数据目录</span>
                      <span className="min-w-0 truncate text-right font-mono-data text-xs" title={profile.userDataDir}>{profile.userDataDir}</span>
                    </div>
                    <div className="flex items-center justify-between gap-4">
                      <span className="shrink-0">内核</span>
                      <span className="min-w-0 truncate text-right" title={resolvedCoreLabel}>{resolvedCoreLabel}</span>
                    </div>
                    <div className="flex items-center justify-between gap-4">
                      <span className="shrink-0">代理配置</span>
                      <span className="min-w-0 truncate text-right font-mono-data text-xs" title={proxySummary}>{proxySummary}</span>
                    </div>
                    <div className="flex items-center justify-between gap-4">
                      <span className="shrink-0">指纹参数</span>
                      <span className="shrink-0">{profile.fingerprintArgs?.length || 0} 项</span>
                    </div>
                    <div className="flex items-center justify-between gap-4">
                      <span className="shrink-0">启动参数</span>
                      <span className="shrink-0">{profile.launchArgs?.length || 0} 项</span>
                    </div>
                    <div className="flex items-center justify-between gap-4">
                      <span className="shrink-0">标签</span>
                      <span className="min-w-0 truncate text-right" title={profile.tags?.join(', ') || '-'}>{profile.tags?.join(', ') || '-'}</span>
                    </div>
                  </div>
                </Card>
              </div>

              <Card title="快捷操作">
                <div className="flex flex-wrap items-center gap-2">
                  {profile.running ? (
                    <>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={handleStop}
                        icon={<Square className="w-4 h-4" />}
                        loading={isStopping}
                        disabled={isBusy && !isStopping}
                      >
                        停止
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={isBusy}
                        onClick={() => {
                          void bringProfileWindowToFront(profile.profileId).catch((error: unknown) => {
                            toast.error(resolveActionErrorMessage(error, '切到前台失败'))
                          })
                        }}
                      >
                        <AppWindow className="w-4 h-4" />
                        切到前台
                      </Button>
                    </>
                  ) : (
                    <Button
                      size="sm"
                      onClick={handleStart}
                      icon={<Play className="w-4 h-4" />}
                      loading={isStarting}
                      disabled={isBusy && !isStarting}
                    >
                      启动
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={handleRestart}
                    icon={<RotateCcw className="w-4 h-4" />}
                    loading={isRestarting}
                    disabled={isBusy && !isRestarting}
                  >
                    重启
                  </Button>
                  <span className="w-px h-4 bg-[var(--color-border-muted)] mx-0.5" />
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => { void handleOpenCheck('online') }}
                    icon={<ShieldCheck className="w-4 h-4" />}
                    loading={isCheckingOnline}
                    disabled={isBusy && !isCheckingOnline}
                  >
                    环境体检
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => { void handleOpenCheck('offline') }}
                    icon={<Shield className="w-4 h-4" />}
                    loading={isCheckingOffline}
                    disabled={isBusy && !isCheckingOffline}
                  >
                    离线隐私体检
                  </Button>
                </div>
              </Card>

              {profile.lastError && (
                <Card title="最近错误">
                  <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 whitespace-pre-line">
                    {profile.lastError}
                  </div>
                </Card>
              )}

              {profile.runtimeWarning && (
                <Card title="运行提示">
                  <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-700 whitespace-pre-line">
                    {profile.runtimeWarning}
                  </div>
                </Card>
              )}

              <Card title="打开网页">
                <div className="flex flex-col md:flex-row md:items-center gap-3">
                  <Input value={targetUrl} onChange={e => setTargetUrl(e.target.value)} placeholder="请输入目标地址" className="flex-1 min-w-0" />
                  <Button onClick={handleOpenUrl}>
                    <Globe className="w-4 h-4" />
                    打开
                  </Button>
                </div>
              </Card>
            </div>
          </TabsContent>

          <TabsContent value="snapshot" className="mt-4">
            <SnapshotTab profileId={profile.profileId} running={profile.running} />
          </TabsContent>
        </Tabs>
      )}
    </div>
  )
}
