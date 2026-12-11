import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Copy, Globe, Play, RefreshCw, RotateCcw, Square } from 'lucide-react'
import { Badge, Button, Card, Input, PageHeader, Tabs, TabsList, TabsTrigger, toast } from '../../../shared/components'
import type { BrowserProfile } from '../types'
import { EventsOn } from '../../../wailsjs/runtime/runtime'
import {
  fetchBrowserProfiles,
  openBrowserUrl,
  regenerateBrowserProfileCode,
  restartBrowserInstance,
  startBrowserInstance,
  stopBrowserInstance,
} from '../api'
import { SnapshotTab } from '../components/SnapshotTab'
import { resolveActionErrorMessage, resolveActionFeedback } from '../utils/actionErrors'
import { warmupProfileProxyBeforeStart } from '../utils/proxyWarmup'

const resolveRuntimeStatus = (running: boolean, lastError = '') => {
	if (!running && lastError.trim()) return { variant: 'error' as const, label: '异常' }
	if (!running) return { variant: 'default' as const, label: '已停止' }
	return { variant: 'success' as const, label: '运行中' }
}

const formatTime = (value?: string) => {
  if (!value) return '-'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '-'
  return date.toLocaleString('zh-CN')
}

type TabKey = 'overview' | 'snapshot'

const TABS: { key: TabKey; label: string }[] = [
  { key: 'overview', label: '概览' },
  { key: 'snapshot', label: '快照管理' },
]

export function BrowserDetailPage() {
  const { id } = useParams()
  const [profile, setProfile] = useState<BrowserProfile | null>(null)
  const [loading, setLoading] = useState(true)
  const [targetUrl, setTargetUrl] = useState('https://example.com')
  const [activeTab, setActiveTab] = useState<TabKey>('overview')
  const [pendingAction, setPendingAction] = useState<'starting' | 'stopping' | 'restarting' | null>(null)

  const loadProfile = async (initial = false) => {
    if (initial) setLoading(true)
    try {
      const list = await fetchBrowserProfiles()
      const current = list.find(item => item.profileId === id) || null
      setProfile(current)
      return current
    } finally {
      if (initial) setLoading(false)
    }
  }

  const refreshProfileInBackground = () => {
    void loadProfile().catch(() => undefined)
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

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64 text-sm text-[var(--color-text-muted)]">
        加载实例详情中...
      </div>
    )
  }

  if (!profile) {
    return (
      <div className="flex items-center justify-center h-64 text-sm text-[var(--color-text-muted)]">
        暂无实例信息
      </div>
    )
  }

  const handleOpenUrl = async () => {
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
    } catch (error: any) {
      const feedback = resolveActionFeedback(error, '打开地址失败')
      if (feedback.tone === 'warning') {
        toast.warning(feedback.message)
      } else {
        toast.error(feedback.message)
      }
    }
  }

  const handleStart = async () => {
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
    } catch (error: any) {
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
    setPendingAction('stopping')
    try {
      const stoppedProfile = await stopBrowserInstance(profile.profileId)
      if (stoppedProfile) {
        setProfile(stoppedProfile)
      }
    } catch (error: any) {
      toast.error(resolveActionErrorMessage(error, '实例停止失败'))
    } finally {
      refreshProfileInBackground()
      setPendingAction(null)
    }
  }

  const handleRestart = async () => {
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
    } catch (error: any) {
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

  const isStarting = pendingAction === 'starting'
  const isStopping = pendingAction === 'stopping'
  const isRestarting = pendingAction === 'restarting'
  const isBusy = pendingAction !== null
  const runtimeStatus = resolveRuntimeStatus(profile.running, profile.lastError)

  return (
    <div className="w-full max-w-[1080px] space-y-5 animate-fade-in">
      {/* 页头 */}
      <PageHeader
        title="实例详情"
        subtitle={profile.profileName}
        actions={(
          <>
            <Link to={`/browser/edit/${profile.profileId}`}>
              <Button variant="secondary">编辑配置</Button>
            </Link>
            <Link to="/browser/list">
              <Button variant="ghost">返回列表</Button>
            </Link>
          </>
        )}
      />

      {/* Tab 导航 */}
      <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as typeof activeTab)}>
        <TabsList size="sm" aria-label="实例详情分区">
          {TABS.map(tab => (
            <TabsTrigger key={tab.key} value={tab.key}>{tab.label}</TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      {/* 概览 Tab */}
      {activeTab === 'overview' && (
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
                  <span className="min-w-0 truncate text-right" title={profile.coreId || '默认'}>{profile.coreId || '默认'}</span>
                </div>
                <div className="flex items-center justify-between gap-4">
                  <span className="shrink-0">代理配置</span>
                  <span className="min-w-0 truncate text-right font-mono-data text-xs" title={profile.proxyConfig || '-'}>{profile.proxyConfig || '-'}</span>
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
                <div className="flex justify-between items-center">
                  <span>快捷码</span>
                  <div className="flex items-center gap-1">
                    {profile.launchCode ? (
                      <>
                        <code className="text-xs font-mono bg-[var(--color-bg-secondary)] px-1.5 py-0.5 rounded text-[var(--color-accent)]">{profile.launchCode}</code>
                        <button
                          onClick={() => navigator.clipboard.writeText(profile.launchCode!).then(() => toast.success('已复制快捷码'))}
                          className="p-0.5 hover:text-[var(--color-accent)] text-[var(--color-text-muted)] transition-colors"
                          title="复制"
                        >
                          <Copy className="w-3 h-3" />
                        </button>
                        <button
                          onClick={async () => {
                            await regenerateBrowserProfileCode(profile.profileId)
                            loadProfile()
                            toast.success('快捷码已重新生成')
                          }}
                          className="p-0.5 hover:text-[var(--color-accent)] text-[var(--color-text-muted)] transition-colors"
                          title="重新生成"
                        >
                          <RefreshCw className="w-3 h-3" />
                        </button>
                      </>
                    ) : (
                      <span className="text-[var(--color-text-muted)]">-</span>
                    )}
                  </div>
                </div>
              </div>
            </Card>
          </div>

          <Card title="快捷操作">
            <div className="flex flex-wrap items-center gap-2">
              {profile.running ? (
                <Button size="sm" variant="secondary" onClick={handleStop} loading={isStopping} disabled={isBusy && !isStopping}>
                  {!isStopping && <Square className="w-4 h-4" />}
                  {isStopping ? '停止中' : '停止'}
                </Button>
              ) : (
                <Button size="sm" onClick={handleStart} loading={isStarting} disabled={isBusy && !isStarting}>
                  {!isStarting && <Play className="w-4 h-4" />}
                  {isStarting ? '启动中' : '启动'}
                </Button>
              )}
              <Button size="sm" variant="ghost" onClick={handleRestart} loading={isRestarting} disabled={isBusy && !isRestarting}>
                {!isRestarting && <RotateCcw className="w-4 h-4" />}
                {isRestarting ? '重启中' : '重启'}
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

          <Card title="打开地址">
            <div className="flex flex-col md:flex-row md:items-center gap-3">
              <Input value={targetUrl} onChange={e => setTargetUrl(e.target.value)} placeholder="请输入目标地址" className="flex-1 min-w-0" />
              <Button onClick={handleOpenUrl}>
                <Globe className="w-4 h-4" />
                打开
              </Button>
            </div>
          </Card>
        </div>
      )}

      {/* 快照管理 Tab */}
      {activeTab === 'snapshot' && (
        <SnapshotTab profileId={profile.profileId} running={profile.running} />
      )}
    </div>
  )
}
