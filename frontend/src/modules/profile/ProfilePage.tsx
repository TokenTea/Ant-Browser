import {
  Github,
  Mail,
  Globe,
  BookOpen,
  MessageSquare,
  Coffee,
  ExternalLink,
  RefreshCw,
  Download,
  AlertTriangle,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import logoImage from '../../resources/images/logo.png'
import { Alert, Badge, Button, Card, ConfirmModal, FormItem, Input, Modal, PageHeader, Progress, Select, toast } from '../../shared/components'
import { openExternalURL } from '../../shared/utils/externalUrl'
import { EventsOn, Quit } from '../../wailsjs/runtime/runtime'
import { useLayoutStore } from '../../store/layoutStore'
import {
  applyAppUpdate,
  applyPendingAppUpdate,
  checkAppUpdateWithSavedProxy,
  clearDownloadedAppUpdate,
  clearPendingAppUpdate,
  createDefaultProfilePageData,
  downloadAppUpdateWithProxySelection,
  getDownloadedAppUpdate,
  getPendingAppUpdate,
  loadCurrentAppVersion,
  loadProfilePageData,
} from './api'
import type { AppDownloadedUpdate, AppUpdateInfo, IconKey, ProfilePageData, UpdatePendingInfo, UpdateProgress } from './types'
import { ProxyNodeSelect } from './ProxyNodeSelect'
import { resolveUpdateError } from './updateErrors'
import { useUpdateDownloadProxies } from './useUpdateDownloadProxies'

const ICON_MAP = {
  'book-open': BookOpen,
  globe: Globe,
  'message-square': MessageSquare,
  github: Github,
  mail: Mail,
  'external-link': ExternalLink,
}

const CHANNEL_ICON_CLASS: Partial<Record<IconKey, string>> = {
  'book-open': 'text-[#1e80ff]',
  globe: 'text-[#0f766e]',
  'message-square': 'text-[#16a34a]',
  github: 'text-[var(--color-text-primary)]',
  mail: 'text-[var(--color-accent)]',
}

export function ProfilePage() {
  const [pageData, setPageData] = useState<ProfilePageData>(() => createDefaultProfilePageData())
  const [appVersion, setAppVersion] = useState('')
  const [updateCheck, setUpdateCheck] = useState<AppUpdateInfo | null>(null)
  const [checkingUpdate, setCheckingUpdate] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [updateProgress, setUpdateProgress] = useState<UpdateProgress | null>(null)
  const [pendingUpdate, setPendingUpdate] = useState<UpdatePendingInfo | null>(null)
  const [downloadedUpdate, setDownloadedUpdate] = useState<AppDownloadedUpdate | null>(null)
  const [confirmInstall, setConfirmInstall] = useState(false)
  const [installing, setInstalling] = useState(false)
  const [testMode, setTestMode] = useState(false)
  const [downloadProxyOpen, setDownloadProxyOpen] = useState(false)
  const [proxyMode, setProxyMode] = useState<'direct' | 'pool' | 'custom'>('direct')
  const [proxyId, setProxyId] = useState('')
  const [customProxy, setCustomProxy] = useState('')
  const { options: proxyOptions } = useUpdateDownloadProxies(true)
  const simulationTimersRef = useRef<number[]>([])

  const clearSimulationTimers = () => {
    simulationTimersRef.current.forEach(timer => window.clearTimeout(timer))
    simulationTimersRef.current = []
  }

  const resetUpdateSimulation = () => {
    clearSimulationTimers()
    setTestMode(false)
    setUpdateCheck(null)
    setUpdateProgress(null)
    setPendingUpdate(null)
    setDownloadedUpdate(null)
    setConfirmInstall(false)
    // 重新读取真实的 pending / 已下载状态，避免模拟状态把真实更新包一起藏起来。
    void getPendingAppUpdate().then(setPendingUpdate).catch((error: unknown) => {
      console.warn('刷新待安装更新状态失败:', error)
    })
    void getDownloadedAppUpdate().then(setDownloadedUpdate).catch((error: unknown) => {
      console.warn('刷新已下载更新状态失败:', error)
    })
  }

  useEffect(() => {
    let active = true

    const syncProfile = async () => {
      try {
        const data = await loadProfilePageData()
        if (!active) return
        setPageData(data)
      } catch (error: unknown) {
        if (!active) return
        console.warn('加载关于信息失败:', error)
        toast.error(resolveUpdateError(error, '加载关于信息失败'))
      }
    }

    void syncProfile()

    void loadCurrentAppVersion()
      .then((version) => {
        if (active) setAppVersion(version)
      })
      .catch((error: unknown) => {
        console.warn('读取当前应用版本失败:', error)
        if (active) setAppVersion('')
      })

    const offProgress = EventsOn('app:update:progress', (payload: UpdateProgress) => {
      if (!active || !payload) return
      setUpdateProgress(payload)
      if (payload.phase === 'done' || payload.phase === 'error') {
        setDownloading(false)
        if (payload.phase === 'error') {
          toast.error(payload.message || '更新下载失败')
        } else {
          // 新包已就绪：清掉旧 pending，避免确认时走“重新打开旧安装包”分支
          void clearPendingAppUpdate()
            .then(() => setPendingUpdate(null))
            .catch((error: unknown) => {
              console.warn('清除待安装更新标记失败:', error)
              setPendingUpdate(null)
            })
          void getDownloadedAppUpdate()
            .then((downloaded) => { if (active) setDownloadedUpdate(downloaded) })
            .catch((error: unknown) => {
              console.warn('读取已下载更新失败:', error)
            })
        }
      }
    })
    const offPending = EventsOn('app:update:pending', (payload: UpdatePendingInfo) => {
      if (active && payload) setPendingUpdate(payload)
    })
    const offAvailable = EventsOn('app:update:available', (payload: AppUpdateInfo) => {
      if (!active || !payload) return
      setUpdateCheck(payload)
      useLayoutStore.getState().setAppUpdateAvailable(true)
    })
    void getPendingAppUpdate()
      .then((pending) => { if (active) setPendingUpdate(pending) })
      .catch((error: unknown) => {
        console.warn('读取待安装更新失败:', error)
      })
    void getDownloadedAppUpdate()
      .then((downloaded) => { if (active) setDownloadedUpdate(downloaded) })
      .catch((error: unknown) => {
        console.warn('读取已下载更新失败:', error)
      })

    return () => {
      active = false
      clearSimulationTimers()
      offProgress()
      offPending()
      offAvailable()
    }
  }, [])

  const openExternal = (url: string) => {
    openExternalURL(url)
  }

  const handleCheckForUpdates = async () => {
    if (checkingUpdate) return
    if (testMode) resetUpdateSimulation()
    setCheckingUpdate(true)
    try {
      const info = await checkAppUpdateWithSavedProxy()
      setUpdateCheck(info)
      useLayoutStore.getState().setAppUpdateAvailable(info.ok && info.updateAvailable)
      if (info.ok && info.updateAvailable) {
        toast.success(`发现新版本 v${info.latestVersion}`)
      } else if (info.ok) {
        toast.success('已是最新版本')
      } else {
        toast.error(info.error || '检查更新失败')
      }
    } catch (error: unknown) {
      setUpdateCheck({
        ok: false,
        currentVersion: appVersion,
        latestVersion: '',
        updateAvailable: false,
        releaseUrl: '',
        notesUrl: '',
        force: false,
        assets: {},
        error: resolveUpdateError(error, '检查更新失败'),
      })
      // 检查失败时保留上次的红点状态：失败不等于没有新版本。
      toast.error(resolveUpdateError(error, '检查更新失败'))
    } finally {
      setCheckingUpdate(false)
    }
  }

  const handleDownloadUpdate = async () => {
    if (downloading) return
    setDownloadProxyOpen(true)
  }

  const handleConfirmDownloadProxy = async () => {
    const selectedPoolProxy = proxyMode === 'pool'
      ? proxyOptions.find(item => item.proxy.proxyId === proxyId)?.proxy
      : undefined
    if (proxyMode === 'pool' && !selectedPoolProxy) {
      toast.error(proxyId ? '所选节点已不可用，请重新选择' : '请先选择代理节点', undefined, { title: '输入校验', persistent: false })
      return
    }
    if (proxyMode === 'custom' && !customProxy.trim()) {
      toast.error('请填写代理地址', undefined, { title: '输入校验', persistent: false })
      return
    }
    setDownloadProxyOpen(false)
    if (testMode) {
      runSimulatedDownload(true)
      return
    }
    let proxyConfig = ''
    let proxyID = ''
    if (selectedPoolProxy) {
      proxyConfig = selectedPoolProxy.proxyConfig?.trim() || ''
      proxyID = selectedPoolProxy.proxyId
    } else if (proxyMode === 'custom') {
      proxyConfig = customProxy.trim()
    }

    setDownloading(true)
    setUpdateProgress({
      phase: 'resolving',
      progress: 0,
      message: proxyConfig || proxyID ? '准备下载（使用指定代理）' : '准备下载（直连）',
    })
    try {
      const started = await downloadAppUpdateWithProxySelection('', '', proxyConfig, proxyID)
      if (!started) {
        toast.error('当前环境不支持应用内更新', undefined, { title: '操作提示', persistent: false })
        setDownloading(false)
      }
    } catch (error: unknown) {
      toast.error(resolveUpdateError(error, '启动下载失败'), undefined, { title: '下载更新失败' })
      setDownloading(false)
    }
  }

  const handleApplyUpdate = async () => {
    setConfirmInstall(false)
    setInstalling(true)
    try {
      const started = await applyAppUpdate(downloadedUpdate?.version || '', '')
      if (!started) {
        toast.error('当前环境不支持自动安装', undefined, { title: '操作提示', persistent: false })
        return
      }
      toast.success('即将退出并更新')
      window.setTimeout(() => Quit(), 800)
    } catch (error: unknown) {
      toast.error(resolveUpdateError(error, '准备安装失败'), undefined, { title: '准备安装失败' })
      // 安装包可能已被清理，重新读取一次状态，避免留下点了就报错的入口。
      void getPendingAppUpdate().then(setPendingUpdate).catch((refreshError: unknown) => {
        console.warn('刷新待安装更新状态失败:', refreshError)
      })
      void getDownloadedAppUpdate().then(setDownloadedUpdate).catch((refreshError: unknown) => {
        console.warn('刷新已下载更新状态失败:', refreshError)
      })
    } finally {
      setInstalling(false)
    }
  }

  const handlePendingInstall = async () => {
    if (testMode) {
      setConfirmInstall(true)
      return
    }
    if (installing) return
    setInstalling(true)
    try {
      const started = await applyPendingAppUpdate()
      if (!started) {
        toast.error('当前环境不支持自动安装', undefined, { title: '操作提示', persistent: false })
        return
      }
      setConfirmInstall(true)
    } catch (error: unknown) {
      toast.error(resolveUpdateError(error, '重新准备安装失败'), undefined, { title: '准备安装失败' })
      // 安装包可能已经丢失，刷新一次状态让提示变成明确失败态。
      void getPendingAppUpdate().then(setPendingUpdate).catch((refreshError: unknown) => {
        console.warn('刷新待安装更新状态失败:', refreshError)
      })
    } finally {
      setInstalling(false)
    }
  }

  const runSimulatedDownload = (autoConfirm = false) => {
    clearSimulationTimers()
    setUpdateProgress({ phase: 'resolving', progress: 0, message: '准备下载更新包' })
    simulationTimersRef.current.push(window.setTimeout(() => {
      setUpdateProgress({ phase: 'downloading', progress: 60, message: '测试模式：模拟下载中' })
    }, 300))
    simulationTimersRef.current.push(window.setTimeout(() => {
      setUpdateProgress({ phase: 'done', progress: 100, message: '测试模式：下载完成' })
      if (autoConfirm) setConfirmInstall(true)
    }, 1200))
  }

  const handleSimulateUpdate = () => {
    setTestMode(true)
    setPendingUpdate(null)
    setDownloadedUpdate(null)
    setUpdateCheck({
      ok: true,
      currentVersion: appVersion || '1.9.8',
      latestVersion: '99.0.0-test',
      updateAvailable: true,
      releaseUrl: '',
      notesUrl: '',
      force: false,
      assets: {},
      error: '',
    })
    runSimulatedDownload(true)
    toast.success('已模拟发现新版本 v99.0.0-test')
  }

  const handleSimulatePending = () => {
    clearSimulationTimers()
    setTestMode(true)
    setUpdateCheck(null)
    setUpdateProgress(null)
    setDownloadedUpdate(null)
    setPendingUpdate({
      version: '99.0.0-test',
      installerPath: '',
      pid: 0,
      createdAt: '',
      missing: false,
    })
    setConfirmInstall(true)
    toast.success('已模拟待安装状态')
  }

  const handleClearTest = () => {
    resetUpdateSimulation()
    toast.success('已清除测试状态')
  }

  const authorInfo = pageData.author
  const projectInfo = pageData.project

  return (
    <div className="w-full max-w-[1440px] space-y-5 animate-fade-in">
      <PageHeader title="关于" />
      <Card padding="lg">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="flex min-w-0 flex-col gap-4 sm:flex-row sm:items-start">
            <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full text-[22px] font-bold tracking-tight text-white">
              <img
                src={logoImage}
                alt={authorInfo.name}
                className="h-full w-full object-contain"
                onError={(e) => {
                  e.currentTarget.style.display = 'none'
                  e.currentTarget.parentElement?.classList.add('fallback-logo')
                }}
              />
              <span className="hidden fallback-content">{authorInfo.initial}</span>
            </div>

            <div className="min-w-0 space-y-2.5">
              <div className="space-y-0.5">
                <h2 className="text-[18px] font-semibold leading-tight tracking-tight text-[var(--color-text-primary)]">
                  {authorInfo.name}
                </h2>
                <p className="text-[13px] text-[var(--color-text-muted)]">{authorInfo.title}</p>
              </div>

              <p className="max-w-3xl text-[13px] leading-relaxed text-[var(--color-text-secondary)]">
                {authorInfo.bio}
              </p>

              {authorInfo.website ? (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[12px] text-[var(--color-text-muted)]">
                  <button
                    type="button"
                    className="inline-flex items-center gap-1.5 text-[var(--color-text-primary)] transition-colors hover:text-[#2563EB]"
                    onClick={() => openExternal(authorInfo.website)}
                  >
                    <Globe className="h-3.5 w-3.5" />
                    {stripProtocol(authorInfo.website)}
                  </button>
                </div>
              ) : null}
            </div>
          </div>

          <div className="flex flex-wrap gap-2 lg:justify-end">
            {authorInfo.github ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => openExternal(authorInfo.github)}
              >
                <Github className="h-3.5 w-3.5" />
                GitHub
              </Button>
            ) : null}
          </div>
        </div>
      </Card>

      <div className="grid gap-3 grid-cols-1 md:grid-cols-2 xl:grid-cols-3">
        {authorInfo.channels.map((channel) => {
          const Icon = getIcon(channel.icon)
          const iconClassName = CHANNEL_ICON_CLASS[channel.icon || 'globe'] || 'text-[var(--color-text-primary)]'
          const content = (
            <Card
              className="h-full border-[var(--color-border-muted)] transition-colors duration-150 hover:border-[var(--color-border-default)]"
              padding="md"
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[var(--color-bg-elevated)]">
                    <Icon className={`h-4 w-4 ${iconClassName}`} />
                  </div>
                  <div className="min-w-0 flex-1 space-y-0.5 text-left">
                    <p className="truncate text-[15px] font-semibold leading-tight text-[var(--color-text-primary)]">
                      {channel.name}
                    </p>
                    <p className="text-[12px] text-[var(--color-text-muted)]">{channel.description}</p>
                    <p className="truncate font-mono-data text-[12px] text-[var(--color-text-secondary)]" title={channel.detail}>{channel.detail}</p>
                  </div>
                </div>
                {channel.href ? <ExternalLink className="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" /> : null}
              </div>
            </Card>
          )

          if (!channel.href) {
            return <div key={channel.name} className="h-full">{content}</div>
          }

          return (
            <button
              key={channel.name}
              type="button"
              onClick={() => openExternal(channel.href!)}
              className="block h-full w-full text-left"
            >
              {content}
            </button>
          )
        })}
      </div>

      {import.meta.env.DEV ? (
        <Card title="更新链路测试" padding="lg">
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" size="sm" onClick={handleSimulateUpdate}>模拟发现新版本</Button>
            <Button variant="secondary" size="sm" onClick={handleSimulatePending}>模拟待安装</Button>
            <Button variant="ghost" size="sm" onClick={handleClearTest}>清除测试状态</Button>
            <span className="text-xs text-[var(--color-text-muted)]">仅模拟界面状态，不触发真实下载或退出</span>
          </div>
        </Card>
      ) : null}

      <Card
        title="关于本项目"
        actions={<Coffee className="h-4 w-4 text-[var(--color-text-muted)]" />}
        padding="lg"
      >
        <div className="space-y-4 text-[14px] leading-6 text-[var(--color-text-secondary)]">
          {pendingUpdate ? (
            pendingUpdate.missing ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-sm">
                <div className="flex items-center gap-2 text-[var(--color-text-primary)]">
                  <AlertTriangle className="h-4 w-4 text-[var(--color-error)]" />
                  上次下载的安装包已丢失（v{pendingUpdate.version || '未知'}），请重新下载更新
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    void clearPendingAppUpdate()
                      .then(() => setPendingUpdate(null))
                      .catch((error: unknown) => toast.error(resolveUpdateError(error, '清除安装提示失败')))
                  }}
                >
                  清除提示
                </Button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-sm">
                <div className="flex items-center gap-2 text-[var(--color-text-primary)]">
                  <AlertTriangle className="h-4 w-4 text-[var(--color-warning)]" />
                  上次下载的安装包尚未安装（v{pendingUpdate.version || '未知'}）
                </div>
                <div className="flex gap-2">
                  <Button size="sm" onClick={() => { void handlePendingInstall() }} loading={installing}>重新打开安装</Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      void clearPendingAppUpdate()
                        .then(() => setPendingUpdate(null))
                        .catch((error: unknown) => toast.error(resolveUpdateError(error, '清除安装提示失败')))
                    }}
                  >
                    忽略
                  </Button>
                </div>
              </div>
            )
          ) : downloadedUpdate ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-sm">
              <div className="flex items-center gap-2 text-[var(--color-text-primary)]">
                <Download className="h-4 w-4 text-[var(--color-warning)]" />
                已下载 v{downloadedUpdate.version}，可直接安装
              </div>
              <div className="flex gap-2">
                <Button size="sm" onClick={() => setConfirmInstall(true)} loading={installing}>退出并安装</Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    void clearDownloadedAppUpdate()
                      .then(() => setDownloadedUpdate(null))
                      .catch((error: unknown) => toast.error(resolveUpdateError(error, '清除已下载更新失败')))
                  }}
                >
                  忽略
                </Button>
              </div>
            </div>
          ) : null}
          <div className="flex flex-col gap-3 border-b border-[var(--color-border-muted)] pb-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="flex flex-wrap items-center gap-2 font-semibold text-[var(--color-text-primary)]">
                <span>当前版本 {appVersion ? `v${appVersion}` : '未知'}</span>
                {updateCheck?.ok && updateCheck.updateAvailable ? (
                  <span className="text-sm font-normal text-[var(--color-warning)]">
                    最新 v{updateCheck.latestVersion}
                  </span>
                ) : null}
              </p>
              {updateCheck?.ok && !updateCheck.updateAvailable ? (
                <p className="text-sm text-[var(--color-text-muted)]">已是最新版本</p>
              ) : updateCheck && !updateCheck.ok ? (
                <Alert type="error" title="检查更新失败" message={updateCheck.error || '检查更新失败'} />
              ) : null}
            </div>
            <div className="flex flex-wrap gap-2 sm:justify-end">
              <Button variant="secondary" size="sm" onClick={() => { void handleCheckForUpdates() }} loading={checkingUpdate}>
                <RefreshCw className="h-4 w-4" />
                检查更新
              </Button>
              {updateCheck?.ok && updateCheck.updateAvailable ? (
                updateProgress?.phase === 'done' ? (
                  <Button size="sm" onClick={() => setConfirmInstall(true)} loading={installing}>
                    退出并安装
                  </Button>
                ) : (
                  <Button size="sm" onClick={() => { void handleDownloadUpdate() }} loading={downloading}>
                    <Download className="h-4 w-4" />
                    下载更新
                  </Button>
                )
              ) : null}
              {updateCheck?.ok && updateCheck.updateAvailable && updateCheck.releaseUrl ? (
                <Button variant="ghost" size="sm" onClick={() => openExternal(updateCheck.releaseUrl)}>
                  打开发布页
                  <ExternalLink className="h-3.5 w-3.5" />
                </Button>
              ) : null}
            </div>
          </div>
          {updateProgress && (downloading || updateProgress.phase === 'done' || updateProgress.phase === 'error') ? (
            <div className="rounded-lg border border-[var(--color-border-muted)] px-3 py-2">
              <Progress
                percent={updateProgress.progress}
                status={updateProgress.phase === 'error' ? 'error' : updateProgress.phase === 'done' ? 'success' : 'normal'}
                size="sm"
              />
              <p className="mt-1 text-xs text-[var(--color-text-muted)]">{updateProgress.message}</p>
            </div>
          ) : null}
          <p>
            <Badge className="mr-1.5">{projectInfo.introBadge}</Badge>
            {projectInfo.introText}
          </p>
          <div className="flex flex-wrap gap-1.5">
            {projectInfo.techStack.map((item) => (
              <Badge key={item}>
                {item}
              </Badge>
            ))}
          </div>
          <p>{projectInfo.description}</p>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {projectInfo.actions.map((action) => {
              const Icon = getIcon(action.icon)
              return (
                <Button
                  key={action.label}
                  variant="secondary"
                  size="sm"
                  onClick={() => openExternal(action.href)}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {action.label}
                  <ExternalLink className="h-3 w-3" />
                </Button>
              )
            })}
          </div>
        </div>
      </Card>

      <Modal
        open={downloadProxyOpen}
        onClose={() => setDownloadProxyOpen(false)}
        title="下载更新 · 选择代理"
        size="md"
        minHeight="280px"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDownloadProxyOpen(false)}>取消</Button>
            <Button onClick={() => { void handleConfirmDownloadProxy() }}>开始下载</Button>
          </>
        }
      >
        <div className="space-y-4">
          <FormItem label="下载代理">
            <Select
              value={proxyMode}
              onChange={event => setProxyMode(event.target.value as 'direct' | 'pool' | 'custom')}
              options={[
                { value: 'direct', label: '直连' },
                { value: 'pool', label: '使用代理池节点' },
                { value: 'custom', label: '自定义代理地址' },
              ]}
            />
          </FormItem>
          {proxyMode === 'pool' ? (
            <>
              <FormItem label="代理节点">
                <ProxyNodeSelect
                  value={proxyId}
                  onChange={setProxyId}
                  options={proxyOptions.map(({ proxy, latencyMs }) => ({
                    value: proxy.proxyId,
                    label: proxy.proxyName || proxy.proxyId,
                    latencyMs,
                  }))}
                />
              </FormItem>
              {proxyOptions.length === 0 ? (
                <p className="text-xs text-[var(--color-warning)]">
                  暂无可用节点，请先到代理池测速，或改用直连/自定义代理。
                </p>
              ) : null}
            </>
          ) : null}
          {proxyMode === 'custom' ? (
            <FormItem label="代理地址" hint="例如 http://127.0.0.1:7890 或 socks5://127.0.0.1:1080">
              <Input
                value={customProxy}
                onChange={event => setCustomProxy(event.target.value)}
                placeholder="socks5://127.0.0.1:7890"
              />
            </FormItem>
          ) : null}
        </div>
      </Modal>

      <ConfirmModal
        open={confirmInstall}
        title="退出并安装更新"
        content="应用将立即退出，安装版将自动在后台安装并重启；若未生效，将自动弹出安装向导。若当前为便携版，请在发布页下载新版压缩包覆盖替换。"
        confirmText="退出并安装"
        onConfirm={() => {
          if (testMode) {
            setConfirmInstall(false)
            toast.success('测试模式：跳过退出')
            return
          }
          if (pendingUpdate) {
            // pending 场景已由 handlePendingInstall 启动 waiter，这里只负责退出
            toast.success('即将退出并更新')
            window.setTimeout(() => Quit(), 800)
            return
          }
          void handleApplyUpdate()
        }}
        onClose={() => setConfirmInstall(false)}
      />
    </div>
  )
}

function getIcon(icon?: IconKey) {
  return ICON_MAP[icon || 'globe'] || Globe
}

function stripProtocol(value: string): string {
  return value.replace(/^https?:\/\//, '').replace(/\/$/, '')
}
