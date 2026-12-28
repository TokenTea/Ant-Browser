import { AlertTriangle, CheckCircle2, Download, ExternalLink, FolderOpen } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { PROJECT_GITHUB_URL } from '../../config/links'
import { Alert, Button, FormItem, Input, Modal, Progress, Select, toast } from '../../shared/components'
import { openExternalURL } from '../../shared/utils/externalUrl'
import { EventsOn, Quit } from '../../wailsjs/runtime/runtime'
import { useLayoutStore } from '../../store/layoutStore'
import {
  applyAppUpdate,
  applyPendingAppUpdate,
  checkAppUpdateVersion,
  clearPendingAppUpdate,
  downloadAppUpdateWithChannel,
  getDownloadedAppUpdate,
  getPendingAppUpdate,
  openUpdatePackageLocation,
} from './api'
import { ProxyNodeSelect } from './ProxyNodeSelect'
import type { AppDownloadedUpdate, AppUpdateInfo, UpdatePendingInfo, UpdateProgress } from './types'
import { resolveUpdateError } from './updateErrors'
import {
  loadUpdateChannel,
  loadUpdateProxySelection,
  normalizeUpdateVersion,
  saveUpdateChannel,
  saveUpdateProxySelection,
  type UpdateChannel,
} from './updatePrefs'
import { useUpdateDownloadProxies } from './useUpdateDownloadProxies'

interface UpdateCheckModalProps {
  open: boolean
  onClose: () => void
  currentVersion: string
}

export function UpdateCheckModal({ open, onClose, currentVersion }: UpdateCheckModalProps) {
  const setAppUpdateAvailable = useLayoutStore((state) => state.setAppUpdateAvailable)
  const [info, setInfo] = useState<AppUpdateInfo | null>(null)
  const [checking, setChecking] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [installing, setInstalling] = useState(false)
  const [progress, setProgress] = useState<UpdateProgress | null>(null)
  const [confirmInstall, setConfirmInstall] = useState(false)
  // 恢复上次检查/下载用的代理，避免每次打开都退回直连（直连读取不到更新清单）。
  const [savedSelection] = useState(() => loadUpdateProxySelection())
  const [channel, setChannel] = useState<UpdateChannel>(() => loadUpdateChannel())
  // 空字符串表示跟随通道内的最新版本，非空表示用户指定了具体版本。
  const [checkVersion, setCheckVersion] = useState('')
  const [proxyMode, setProxyMode] = useState<'direct' | 'pool' | 'custom'>(savedSelection?.mode ?? 'direct')
  const [proxyId, setProxyId] = useState(savedSelection?.proxyId ?? '')
  const [customProxy, setCustomProxy] = useState(savedSelection?.customProxy ?? '')
  const [downloaded, setDownloaded] = useState<AppDownloadedUpdate | null>(null)
  const [pendingUpdate, setPendingUpdate] = useState<UpdatePendingInfo | null>(null)
  const { options: proxyOptions, ready: proxyOptionsReady } = useUpdateDownloadProxies(open)
  // 下载完成后自动进入安装确认；用户中途关掉弹窗则不打扰。
  const autoInstallRef = useRef(false)
  const openRef = useRef(open)

  useEffect(() => {
    openRef.current = open
    if (!open) {
      setConfirmInstall(false)
    }
  }, [open])

  useEffect(() => {
    saveUpdateProxySelection({ mode: proxyMode, proxyId, customProxy })
  }, [proxyMode, proxyId, customProxy])

  useEffect(() => {
    saveUpdateChannel(channel)
  }, [channel])

  const selectedPoolProxy = proxyMode === 'pool'
    ? proxyOptions.find(item => item.proxy.proxyId === proxyId)?.proxy
    : undefined

  // 检查和下载共用同一份代理选择；返回 null 表示「选了代理池但没选到可用节点」。
  const resolveProxySelection = (): { proxyConfig: string; proxyID: string } | null => {
    if (proxyMode === 'custom') {
      return { proxyConfig: customProxy.trim(), proxyID: '' }
    }
    if (proxyMode === 'pool') {
      if (!selectedPoolProxy) return null
      return { proxyConfig: selectedPoolProxy.proxyConfig?.trim() || '', proxyID: selectedPoolProxy.proxyId }
    }
    return { proxyConfig: '', proxyID: '' }
  }

  const runCheck = async () => {
    if (checking) return
    const selection = resolveProxySelection()
    if (!selection) {
      toast.error(proxyId ? '所选节点已不可用，请重新选择' : '请先选择代理节点', undefined, { title: '输入校验', persistent: false })
      return
    }
    setChecking(true)
    try {
      const result = await checkAppUpdateVersion(selection.proxyConfig, selection.proxyID, channel, checkVersion)
      setInfo(result)
      setAppUpdateAvailable(result.ok && result.updateAvailable)
      if (!result.ok && checkVersion !== '') {
        // 指定版本不存在时退回“最新版本”，避免下拉卡在一个查不到的版本上。
        setCheckVersion('')
      }
      if (result.ok && result.updateAvailable) {
        toast.success(`发现新版本 v${result.latestVersion}`)
      }
    } catch (error: unknown) {
      setInfo({
        ok: false,
        currentVersion,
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
      setChecking(false)
    }
  }

  useEffect(() => {
    if (!open) return
    void getDownloadedAppUpdate()
      .then(setDownloaded)
      .catch((error: unknown) => {
        console.warn('读取已下载更新失败:', error)
        setDownloaded(null)
      })
    void getPendingAppUpdate()
      .then(setPendingUpdate)
      .catch((error: unknown) => {
        console.warn('读取待安装更新失败:', error)
        setPendingUpdate(null)
      })
  }, [open])

  // 打开或切换代理后自动检查：代理池模式要等节点列表就绪且能匹配到上次的节点。
  // 自定义代理地址不在这里触发（否则每敲一个字符都会请求一次），改为输入框失焦时检查。
  useEffect(() => {
    if (!open) return
    if (proxyMode === 'pool' && (!proxyOptionsReady || !selectedPoolProxy)) return
    const timer = window.setTimeout(() => {
      if (downloading || installing) return
      void runCheck()
    }, 300)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, channel, checkVersion, proxyMode, proxyId, proxyOptionsReady, selectedPoolProxy?.proxyId])

  useEffect(() => {
    const off = EventsOn('app:update:progress', (payload: UpdateProgress) => {
      if (!payload) return
      setProgress(payload)
      if (payload.phase === 'done' || payload.phase === 'error') {
        setDownloading(false)
        if (payload.phase === 'error') {
          autoInstallRef.current = false
          toast.error(payload.message || '更新下载失败')
        } else {
          void clearPendingAppUpdate()
            .then(() => setPendingUpdate(null))
            .catch((error: unknown) => {
              console.warn('清除待安装更新标记失败:', error)
              setPendingUpdate(null)
            })
          void getDownloadedAppUpdate()
            .then(setDownloaded)
            .catch((error: unknown) => {
              console.warn('读取已下载更新失败:', error)
              setDownloaded(null)
            })
          if (autoInstallRef.current) {
            autoInstallRef.current = false
            if (openRef.current) setConfirmInstall(true)
          }
        }
      }
    })
    return () => off()
  }, [])

  const startDownload = async (autoInstall: boolean) => {
    if (downloading || installing) return
    if (!updateAvailable) {
      toast.error('当前没有可下载的更新', undefined, { title: '操作提示', persistent: false })
      return
    }
    const selection = resolveProxySelection()
    if (!selection) {
      toast.error(proxyId ? '所选节点已不可用，请重新选择' : '请先选择代理节点', undefined, { title: '输入校验', persistent: false })
      return
    }
    if (proxyMode === 'custom' && !customProxy.trim()) {
      toast.error('请填写代理地址', undefined, { title: '输入校验', persistent: false })
      return
    }
    const { proxyConfig, proxyID } = selection

    autoInstallRef.current = autoInstall
    setDownloading(true)
    setProgress({
      phase: 'resolving',
      progress: 0,
      message: proxyConfig || proxyID ? '准备下载（使用指定代理）' : '准备下载（直连）',
    })
    try {
      // 显式传版本：用户可能在下拉里选了非最新版本，后端按版本精确解析资产。
      const started = await downloadAppUpdateWithChannel(info.latestVersion, '', proxyConfig, proxyID, channel)
      if (!started) {
        autoInstallRef.current = false
        toast.error('当前环境不支持应用内更新', undefined, { title: '操作提示', persistent: false })
        setDownloading(false)
      }
    } catch (error: unknown) {
      autoInstallRef.current = false
      toast.error(resolveUpdateError(error, '启动下载失败'), undefined, { title: '下载更新失败' })
      setDownloading(false)
    }
  }

  const handlePrimaryAction = async () => {
    if (downloading || installing) return
    // 本地已有可安装的包（版本匹配或当前检查失败），直接进入安装确认。
    if (canInstallDownloaded) {
      setConfirmInstall(true)
      return
    }
    void startDownload(true)
  }

  const handleDownloadOnly = () => {
    void startDownload(false)
  }

  const handleOpenLocation = async () => {
    try {
      const opened = await openUpdatePackageLocation()
      if (!opened) {
        toast.error('当前环境不支持打开文件位置', undefined, { title: '操作提示', persistent: false })
      }
    } catch (error: unknown) {
      toast.error(resolveUpdateError(error, '打开文件位置失败'), undefined, { title: '打开文件位置失败' })
    }
  }

  const handlePendingInstall = async () => {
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
      toast.error(resolveUpdateError(error, '重新准备安装失败'))
      void getPendingAppUpdate()
        .then(setPendingUpdate)
        .catch((refreshError: unknown) => {
          console.warn('刷新待安装更新状态失败:', refreshError)
        })
    } finally {
      setInstalling(false)
    }
  }

  const handleInstall = async () => {
    if (installing) return
    if (pendingUpdate && !pendingUpdate.missing && !canInstallDownloaded) {
      toast.success('即将退出并更新')
      window.setTimeout(() => Quit(), 800)
      return
    }
    setInstalling(true)
    try {
      const started = await applyAppUpdate(downloaded?.version || info?.latestVersion || '', '')
      if (!started) {
        toast.error('当前环境不支持自动安装', undefined, { title: '操作提示', persistent: false })
        return
      }
      toast.success('即将退出并更新')
      window.setTimeout(() => Quit(), 800)
    } catch (error: unknown) {
      toast.error(resolveUpdateError(error, '准备安装失败'))
      // 安装包可能已被清理，重新读取一次状态，避免按钮继续停在可安装状态。
      void getDownloadedAppUpdate()
        .then(setDownloaded)
        .catch((refreshError: unknown) => {
          console.warn('刷新已下载更新状态失败:', refreshError)
          setDownloaded(null)
        })
    } finally {
      setInstalling(false)
    }
  }

  const updateAvailable = info?.ok === true && info.updateAvailable
  // 本地已下载的包就是当前最新版本时，直接给安装入口，避免重新下载。
  const downloadedMatchesLatest =
    !!downloaded &&
    !!info?.latestVersion &&
    normalizeUpdateVersion(downloaded.version) === normalizeUpdateVersion(info.latestVersion)
  // 检查失败时也允许安装已下载的包（版本由后端再次校验）；检查成功但已有更新版本时，要求版本匹配。
  const canInstallDownloaded = !!downloaded && (!info?.ok || (updateAvailable && downloadedMatchesLatest))
  const canDownloadAndInstall = updateAvailable || canInstallDownloaded
  const versionLabel = currentVersion || info?.currentVersion || '未知'
  const latestVersionLabel = info?.latestVersion
    ? `v${info.latestVersion}`
    : checking
      ? '检查中…'
      : '—'
  const statusLabel = checking
    ? '检查中'
    : updateAvailable
      ? '有可用更新'
      : info?.ok
        ? '已是最新版本'
        : info
          ? '检查失败'
          : '未检查'
  const statusTone = checking
    ? 'bg-[#EEF0F4] text-[#344054]'
    : updateAvailable
      ? 'bg-[#EFF8FF] text-[#175CD3]'
      : info?.ok
        ? 'bg-[#ECFDF3] text-[#027A48]'
        : info
          ? 'bg-[#FEF3F2] text-[#B42318]'
          : 'bg-[#EEF0F4] text-[#667085]'
  const projectOrReleaseUrl = info?.releaseUrl || PROJECT_GITHUB_URL

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!installing) {
          setConfirmInstall(false)
          onClose()
        }
      }}
      title="检查更新"
      size="md"
      height="min(560px, 84vh)"
      closable={!installing}
      footer={
        confirmInstall ? (
          <div className="flex w-full flex-col gap-2.5">
            <div role="alert" className="flex items-start gap-2 rounded-md border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs leading-5 text-[#475467]">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]" />
              <div className="min-w-0 flex-1">
                <span className="font-medium text-[#101828]">确认退出并安装更新：</span>
                应用将立即退出，安装版将自动在后台安装并重启；若未生效，将自动弹出安装向导。若当前为便携版，请在发布页下载新版压缩包覆盖替换。
              </div>
            </div>
            <div className="flex w-full items-center justify-between gap-2">
              <Button
                variant="ghost"
                onClick={() => openExternalURL(projectOrReleaseUrl)}
                disabled={installing}
              >
                {info?.releaseUrl ? '打开发布页' : '打开项目页'}
                <ExternalLink className="h-4 w-4" />
              </Button>
              <div className="flex items-center gap-2.5">
                <Button variant="secondary" onClick={() => setConfirmInstall(false)} disabled={installing}>
                  取消
                </Button>
                <Button
                  onClick={() => { void handleInstall() }}
                  loading={installing}
                >
                  退出并安装
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex w-full items-center justify-between gap-2">
            <Button
              variant="ghost"
              onClick={() => openExternalURL(projectOrReleaseUrl)}
            >
              {info?.releaseUrl ? '打开发布页' : '打开项目页'}
              <ExternalLink className="h-4 w-4" />
            </Button>
            <div className="flex items-center gap-2.5">
              <Button variant="secondary" onClick={onClose}>关闭</Button>
              <Button
                icon={<Download className="h-4 w-4" />}
                onClick={() => { void handlePrimaryAction() }}
                loading={downloading || installing}
                disabled={!canDownloadAndInstall || checking}
              >
                {canInstallDownloaded ? '退出并安装' : '下载并安装'}
              </Button>
            </div>
          </div>
        )
      }
    >
        <div className="space-y-4">
          <div className="rounded-lg border border-[var(--color-border-muted)] bg-[var(--color-bg-muted)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-5">
                <div>
                  <p className="text-xs text-[var(--color-text-muted)]">当前版本</p>
                  <p className="mt-1 font-mono-data text-lg font-semibold text-[var(--color-text-primary)]">
                    v{versionLabel}
                  </p>
                </div>
                <div className="h-9 w-px bg-[var(--color-border-muted)]" />
                <div>
                  <p className="text-xs text-[var(--color-text-muted)]">最新版本</p>
                  <p className={`mt-1 font-mono-data text-lg font-semibold ${updateAvailable ? 'text-[#2563EB]' : 'text-[var(--color-text-primary)]'}`}>
                    {latestVersionLabel}
                  </p>
                </div>
              </div>
              <span className={`rounded-[4px] px-2.5 py-1 text-xs font-medium ${statusTone}`}>
                {statusLabel}
              </span>
            </div>
          </div>

          <div className="space-y-3">
            <FormItem label="更新通道" hint="正式版只更新稳定发布；预览版会包含标记为预发布的版本">
              <Select
                value={channel}
                onChange={(event) => {
                  setChannel(event.target.value as UpdateChannel)
                  setCheckVersion('')
                }}
                options={[
                  { value: 'stable', label: '正式版' },
                  { value: 'preview', label: '预览版' },
                ]}
              />
            </FormItem>
            {info?.ok && (info.versions?.length ?? 0) > 0 ? (
              <FormItem label="版本" hint="只列出高于当前版本的最新两个版本">
                <Select
                  value={checkVersion || info.latestVersion}
                  onChange={(event) => setCheckVersion(event.target.value)}
                  options={(info.versions || []).map((version) => ({ value: version, label: `v${version}` }))}
                />
              </FormItem>
            ) : null}
            <FormItem label="检查 / 下载代理">
              <Select
                value={proxyMode}
                onChange={(event) => setProxyMode(event.target.value as 'direct' | 'pool' | 'custom')}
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
                  onChange={(event) => setCustomProxy(event.target.value)}
                  onBlur={() => {
                    if (customProxy.trim()) void runCheck()
                  }}
                  placeholder="socks5://127.0.0.1:7890"
                />
              </FormItem>
            ) : null}
          </div>

          {pendingUpdate ? (
            pendingUpdate.missing ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs">
                <div className="flex items-center gap-2 text-[var(--color-text-primary)]">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-[var(--color-error)]" />
                  <span>上次下载的安装包已丢失（v{pendingUpdate.version || '未知'}），请重新下载更新</span>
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
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs">
                <div className="flex items-center gap-2 text-[var(--color-text-primary)]">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-[var(--color-warning)]" />
                  <span>上次下载的安装包尚未安装（v{pendingUpdate.version || '未知'}）</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button size="sm" onClick={() => { void handlePendingInstall() }} loading={installing}>
                    重新打开安装
                  </Button>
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
          ) : null}

          {info && !info.ok ? (
            <Alert
              type="error"
              title="检查更新失败"
              message={
                <div className="space-y-1">
                  <p className="break-all">{info.error || '检查更新失败'}</p>
                  {info.error.includes('预览版本') ? (
                    <p className="text-xs text-[var(--color-text-muted)]">预览通道当前没有可用的预览版本，可切换回正式版。</p>
                  ) : null}
                </div>
              }
            />
          ) : null}

          {canInstallDownloaded && downloaded ? (
            <div className="flex items-center gap-3 rounded-lg border border-[var(--color-success)]/30 bg-[var(--color-success)]/10 px-3 py-2">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--color-success)]" />
                <span className="shrink-0 text-sm text-[var(--color-text-primary)]">已下载 v{downloaded.version}</span>
                <span className="truncate text-xs text-[var(--color-text-muted)]" title={downloaded.installerPath}>
                  {downloaded.installerPath}
                </span>
              </div>
              <Button
                size="sm"
                variant="ghost"
                className="shrink-0"
                onClick={() => { void handleOpenLocation() }}
              >
                <FolderOpen className="h-3.5 w-3.5" />
                打开所在目录
              </Button>
            </div>
          ) : downloading || progress?.phase === 'error' ? (
            <div className="rounded-lg border border-[var(--color-border-muted)] px-3 py-2">
              <Progress
                percent={progress?.progress ?? 0}
                status={progress?.phase === 'error' ? 'error' : 'normal'}
                size="sm"
              />
              <p className="mt-1 text-xs text-[var(--color-text-muted)]">{progress?.message || '准备下载…'}</p>
            </div>
          ) : updateAvailable ? (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--color-border-muted)] px-3 py-2">
              <span className="text-xs text-[var(--color-text-muted)]">尚未下载</span>
              <Button size="sm" variant="secondary" icon={<Download className="h-3.5 w-3.5" />} onClick={handleDownloadOnly} loading={downloading}>
                下载
              </Button>
            </div>
          ) : null}
        </div>
      </Modal>
  )
}
