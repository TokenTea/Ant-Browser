import { useEffect, useState } from 'react'
import { Plug } from 'lucide-react'

import { Badge, Button, Modal, toast } from '../../../shared/components'
import { extractErrorMessage } from '../../../shared/utils/errors'
import { backupChannelDefinitions, type BackupChannelId, type BackupChannelStatus } from '../channels'
import { fetchLocalBackupSettings, selectLocalBackupDirectory } from '../api'
import { fetchOpenListSettings, testOpenListConnection } from '../channels/openlist/api'
import { fetchS3Settings, testS3Connection } from '../channels/s3/api'

interface BackupChannelConfigModalProps {
  open: boolean
  onClose: () => void
  onSelect: (channelId: BackupChannelId) => void
  onLocalConfigured?: (directory: string) => void
}

export function BackupChannelConfigModal({
  open,
  onClose,
  onSelect,
  onLocalConfigured,
}: BackupChannelConfigModalProps) {
  const options = backupChannelDefinitions.filter(option => option.configurable)
  const [busyChannel, setBusyChannel] = useState<BackupChannelId | null>(null)
  const [statusLoading, setStatusLoading] = useState(false)
  const [channelStatus, setChannelStatus] = useState<Partial<Record<BackupChannelId, BackupChannelStatus>>>({})

  useEffect(() => {
    if (!open) return
    let active = true
    setStatusLoading(true)
    void Promise.allSettled([
      fetchLocalBackupSettings(),
      fetchOpenListSettings(),
      fetchS3Settings(),
    ]).then(([localRes, openListRes, s3Res]) => {
      if (!active) return
      const nextStatus: Partial<Record<BackupChannelId, BackupChannelStatus>> = {}
      if (localRes.status === 'fulfilled') {
        const dir = localRes.value.localDirectory.trim()
        nextStatus.local = {
          configured: Boolean(dir),
          summary: dir || undefined,
        }
      }
      if (openListRes.status === 'fulfilled') {
        const s = openListRes.value
        const configured = Boolean(s.authConfigured && s.baseURL.trim())
        nextStatus.openlist = {
          configured,
          summary: configured ? `${s.baseURL}${s.remotePath ? `/${s.remotePath}` : ''}` : undefined,
        }
      }
      if (s3Res.status === 'fulfilled') {
        const s = s3Res.value
        const configured = Boolean(s.credentialsConfigured && s.bucket.trim())
        nextStatus.s3 = {
          configured,
          summary: configured ? `${s.bucket}${s.prefix ? `/${s.prefix}` : ''}` : undefined,
        }
      }
      setChannelStatus(nextStatus)
    }).finally(() => {
      if (active) setStatusLoading(false)
    })
    return () => {
      active = false
    }
  }, [open])

  const handleTest = async (channelId: BackupChannelId) => {
    if (busyChannel || channelId === 'local') return

    setBusyChannel(channelId)
    const label = channelId === 'openlist' ? 'OpenList' : 'S3'
    try {
      if (channelId === 'openlist') {
        const settings = await fetchOpenListSettings()
        if (!settings.baseURL.trim() || !settings.authConfigured) {
          throw new Error('请先保存完整 OpenList 配置')
        }
        await testOpenListConnection({
          baseURL: settings.baseURL,
          remotePath: settings.remotePath,
          authMode: settings.authMode,
          username: settings.username,
          password: '',
          token: '',
          uploadRateLimitMBps: String(settings.uploadRateLimitMBps),
        })
      } else if (channelId === 's3') {
        const settings = await fetchS3Settings()
        if (!settings.region.trim() || !settings.bucket.trim() || !settings.credentialsConfigured) {
          throw new Error('请先保存完整 S3 配置')
        }
        await testS3Connection({
          endpoint: settings.endpoint,
          region: settings.region,
          bucket: settings.bucket,
          prefix: settings.prefix,
          forcePathStyle: settings.forcePathStyle,
          accessKeyID: '',
          secretAccessKey: '',
          sessionToken: '',
        })
      }
      toast.success(`${label} 连接测试成功`)
    } catch (testError) {
      toast.error(extractErrorMessage(testError, `${label} 连接测试失败`))
    } finally {
      setBusyChannel(null)
    }
  }

  const handleLocalConfigure = async () => {
    if (busyChannel) return

    setBusyChannel('local')
    try {
      const result = await selectLocalBackupDirectory()
      if (result.cancelled) return
      if (!result.localDirectory) {
        throw new Error('未返回本地备份目录')
      }
      setChannelStatus(prev => ({
        ...prev,
        local: { configured: true, summary: result.localDirectory },
      }))
      onLocalConfigured?.(result.localDirectory)
      toast.success('本地备份目录已保存')
    } catch (localError) {
      toast.error(extractErrorMessage(localError, '选择本地备份目录失败'))
    } finally {
      setBusyChannel(null)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="配置备份渠道"
      size="md"
      closable={busyChannel === null}
      footer={<Button variant="secondary" onClick={onClose} disabled={busyChannel !== null}>取消</Button>}
    >
      <div className="space-y-2">
        {options.map(option => {
          const Icon = option.icon
          const isLocal = option.id === 'local'
          const status = channelStatus[option.id]
          const configured = Boolean(status?.configured)
          return (
            <div
              key={option.id}
              className="group flex w-full items-center gap-3 rounded-lg border border-[var(--color-border-default)] bg-[var(--color-bg-surface)] px-3 py-3 text-left transition-[border-color,background-color,box-shadow] duration-150 ease-[cubic-bezier(0.2,0,0,1)] hover:border-[var(--color-border-strong)] hover:bg-[var(--color-bg-row-hover)] hover:shadow-[0_1px_3px_rgba(16,24,40,0.06)]"
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[var(--color-bg-muted)] text-[var(--color-text-secondary)] transition-[background-color,color,box-shadow] duration-150 ease-[cubic-bezier(0.2,0,0,1)] group-hover:bg-[var(--color-bg-surface)] group-hover:text-[var(--color-text-primary)] group-hover:shadow-[0_1px_2px_rgba(16,24,40,0.06)]">
                <Icon className="h-4 w-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium text-[var(--color-text-primary)]">{option.label}</span>
                  <Badge variant={statusLoading ? 'default' : configured ? 'default' : 'warning'} size="sm">
                    {statusLoading ? '读取中' : configured ? '已配置' : '未配置'}
                  </Badge>
                </span>
                <span className="block text-xs text-[var(--color-text-muted)]">{option.description}</span>
                {configured && status?.summary ? (
                  <span className="mt-0.5 block truncate font-mono-data text-xs text-[var(--color-text-secondary)]" title={status.summary}>
                    {status.summary}
                  </span>
                ) : null}
              </span>
              <div className="flex shrink-0 items-center gap-2">
                {!isLocal && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    icon={<Plug className="h-3.5 w-3.5" />}
                    onClick={() => { void handleTest(option.id) }}
                    loading={busyChannel === option.id}
                    disabled={busyChannel !== null || statusLoading || !configured}
                    title={configured ? `测试${option.label}连接` : `请先配置${option.label}后再测试`}
                  >
                    测试
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    if (isLocal) {
                      void handleLocalConfigure()
                    } else {
                      onSelect(option.id)
                    }
                  }}
                  loading={isLocal && busyChannel === option.id}
                  disabled={busyChannel !== null}
                >
                  配置
                </Button>
              </div>
            </div>
          )
        })}
      </div>
    </Modal>
  )
}
