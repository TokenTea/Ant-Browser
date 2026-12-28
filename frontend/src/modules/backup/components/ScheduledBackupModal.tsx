import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, Clock3, Cloud, Database, HardDrive, XCircle } from 'lucide-react'

import { Badge, Button, Checkbox, FormItem, Input, Modal, Select, Switch, toast } from '../../../shared/components'
import { extractErrorMessage } from '../../../shared/utils/errors'
import { formatLocalDateTime } from '../../../shared/utils/format'
import {
  defaultScheduledBackupSettings,
  fetchScheduledBackupSettings,
  saveScheduledBackupSettings,
  type ScheduledBackupDraft,
  type ScheduledBackupSettings,
  type ScheduledBackupTarget,
} from '../schedule/api'

const HOUR_OPTIONS = Array.from({ length: 24 }, (_, hour) => {
  const val = String(hour).padStart(2, '0')
  return { value: val, label: `${val} 时` }
})

const MINUTE_OPTIONS = Array.from({ length: 60 }, (_, minute) => {
  const val = String(minute).padStart(2, '0')
  return { value: val, label: `${val} 分` }
})

const TARGET_META: Array<{
  id: ScheduledBackupTarget
  label: string
  description: string
  icon: typeof HardDrive
}> = [
  { id: 'local', label: '本地目录', description: '写入已配置的本地备份目录', icon: HardDrive },
  { id: 'openlist', label: 'OpenList', description: '上传至 OpenList 远端目录', icon: Cloud },
  { id: 's3', label: 'S3 对象存储', description: '上传至已配置的 S3 Bucket', icon: Database },
]

export interface ScheduledBackupDraftSnapshot {
  draft: ScheduledBackupDraft
  retentionInput: string
}

interface ScheduledBackupModalProps {
  open: boolean
  onClose: () => void
  refreshToken?: number
  preservedDraft?: ScheduledBackupDraftSnapshot | null
  localConfiguring?: boolean
  onRequestLocalConfig?: () => void
  onRequestOpenListConfig?: (draftSnapshot: ScheduledBackupDraftSnapshot) => void
  onRequestS3Config?: () => void
  onBusyChange?: (busy: boolean) => void
}

type ScheduledBackupField = 'dailyTime' | 'targets' | 'retentionCount'
type ScheduledBackupErrors = Partial<Record<ScheduledBackupField, string>>

const emptyDraft: ScheduledBackupDraft = {
  enabled: false,
  dailyTime: '02:00',
  targets: [],
  retentionCount: 0,
}

function isTargetConfigured(settings: ScheduledBackupSettings, target: ScheduledBackupTarget): boolean {
  if (target === 'local') return settings.localConfigured
  if (target === 'openlist') return settings.openlistConfigured
  return settings.s3Configured
}

function targetLabel(target: ScheduledBackupTarget): string {
  if (target === 'local') return '本地目录'
  if (target === 'openlist') return 'OpenList'
  return 'S3'
}

function statusLabel(settings: ScheduledBackupSettings) {
  switch (settings.status) {
    case 'running':
      return '执行中'
    case 'success':
      return settings.lastSuccessAt
        ? `上次成功：${formatLocalDateTime(settings.lastSuccessAt, { fallback: '', hour12: false, preserveInvalid: true })}`
        : '最近一次成功'
    case 'skipped':
      return settings.lastError ? `上次跳过：${settings.lastError}` : '上次跳过：等待维护锁'
    case 'failed':
      return settings.lastError ? `上次失败：${settings.lastError}` : '上次失败'
    default:
      return '尚未执行'
  }
}

export function ScheduledBackupModal({
  open,
  onClose,
  refreshToken = 0,
  preservedDraft = null,
  localConfiguring = false,
  onRequestLocalConfig,
  onRequestOpenListConfig,
  onRequestS3Config,
  onBusyChange,
}: ScheduledBackupModalProps) {
  const [draft, setDraft] = useState<ScheduledBackupDraft>(emptyDraft)
  const [retentionInput, setRetentionInput] = useState('0')
  const [settings, setSettings] = useState<ScheduledBackupSettings>(defaultScheduledBackupSettings)
  const [errors, setErrors] = useState<ScheduledBackupErrors>({})
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const wasOpenRef = useRef(false)

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false
      return
    }
    const wasAlreadyOpen = wasOpenRef.current
    wasOpenRef.current = true
    if (!wasAlreadyOpen && preservedDraft) {
      setDraft(preservedDraft.draft)
      setRetentionInput(preservedDraft.retentionInput)
    }
    const preserveDraft = wasAlreadyOpen || Boolean(preservedDraft)
    let active = true
    setLoading(true)
    setError('')
    setErrors({})
    void fetchScheduledBackupSettings()
      .then(next => {
        if (!active) return
        setSettings(next)
        if (!preserveDraft) {
          setDraft({
            enabled: next.enabled,
            dailyTime: next.dailyTime,
            targets: next.targets,
            retentionCount: next.retentionCount,
          })
          setRetentionInput(String(next.retentionCount))
        }
      })
      .catch((loadError: unknown) => {
        if (active) setError(extractErrorMessage(loadError, '读取定时备份设置失败'))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [open, refreshToken, preservedDraft])

  useEffect(() => {
    onBusyChange?.(loading || saving)
    return () => onBusyChange?.(false)
  }, [loading, saving, onBusyChange])

  const updateDraft = <K extends keyof ScheduledBackupDraft>(key: K, value: ScheduledBackupDraft[K]) => {
    setDraft(previous => ({ ...previous, [key]: value }))
    setErrors(previous => ({ ...previous, [key]: undefined }))
    setError('')
  }

  const toggleTarget = (target: ScheduledBackupTarget, checked: boolean) => {
    const nextTargets = checked
      ? Array.from(new Set([...draft.targets, target]))
      : draft.targets.filter(item => item !== target)
    updateDraft('targets', nextTargets)
  }

  const handleSave = async () => {
    const nextErrors: ScheduledBackupErrors = {}
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(draft.dailyTime.trim())) {
      nextErrors.dailyTime = '请输入有效的时间'
    }

    const trimmedRetention = retentionInput.trim()
    const parsedRetention = trimmedRetention === '' ? 0 : Number(trimmedRetention)
    if (!Number.isInteger(parsedRetention) || parsedRetention < 0 || parsedRetention > 100) {
      nextErrors.retentionCount = '请输入 0 到 100 之间的整数（0 表示不自动清理）'
    }

    if (draft.enabled && draft.targets.length === 0) {
      nextErrors.targets = '启用定时备份前请至少选择一个目标渠道'
    }

    if (Object.values(nextErrors).some(Boolean)) {
      setErrors(nextErrors)
      return
    }

    if (draft.enabled) {
      const unconfigured = draft.targets.filter(target => !isTargetConfigured(settings, target))
      if (unconfigured.length > 0) {
        setError(`请先配置所选备份渠道：${unconfigured.map(targetLabel).join('、')}`)
        return
      }
    }

    setSaving(true)
    setError('')
    try {
      const next = await saveScheduledBackupSettings({
        ...draft,
        retentionCount: parsedRetention,
      })
      setSettings(next)
      const targetsText = next.targets.length > 0 ? `（目标：${next.targets.map(targetLabel).join('、')}）` : ''
      toast.success(next.enabled ? `已设置每日 ${next.dailyTime} 自动备份${targetsText}` : '已关闭定时备份')
      onClose()
    } catch (saveError: unknown) {
      setError(extractErrorMessage(saveError, '保存定时备份设置失败'))
    } finally {
      setSaving(false)
    }
  }

  const busy = loading || saving || localConfiguring
  const [hourPart = '03', minutePart = '00'] = (draft.dailyTime || '03:00').split(':')
  const safeHour = /^\d{2}$/.test(hourPart) ? hourPart : '03'
  const safeMinute = /^\d{2}$/.test(minutePart) ? minutePart : '00'

  const getConfigAction = (target: ScheduledBackupTarget) => {
    if (target === 'local') return onRequestLocalConfig
    if (target === 'openlist') {
      return onRequestOpenListConfig ? () => onRequestOpenListConfig({ draft, retentionInput }) : undefined
    }
    return onRequestS3Config
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!busy) onClose()
      }}
      title="定时备份"
      size="md"
      minHeight="520px"
      closable={!busy}
      footer={(
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>取消</Button>
          <Button onClick={() => { void handleSave() }} loading={saving} disabled={busy && !saving}>
            保存设置
          </Button>
        </>
      )}
    >
      {loading ? (
        <div className="flex h-32 items-center justify-center text-sm text-[var(--color-text-muted)]">读取设置中...</div>
      ) : (
        <div className="space-y-4">
          <FormItem label="自动备份" hint="定时任务会自动跳过运行中实例，仅打包已停止实例与全局配置">
            <div className="flex items-center gap-3">
              <Switch checked={draft.enabled} onChange={value => updateDraft('enabled', value)} disabled={saving} />
              <span className="text-sm text-[var(--color-text-secondary)]">{draft.enabled ? '已启用' : '未启用'}</span>
            </div>
          </FormItem>

          <FormItem label="定时备份目标" required error={errors.targets}>
            <div className="space-y-2">
              {TARGET_META.map((item) => {
                const Icon = item.icon
                const selected = draft.targets.includes(item.id)
                const configured = isTargetConfigured(settings, item.id)
                const configAction = getConfigAction(item.id)
                return (
                  <div
                    key={item.id}
                    className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 transition-[border-color,background-color,box-shadow] duration-150 ease-[cubic-bezier(0.2,0,0,1)] ${
                      selected
                        ? 'border-[#2563EB] bg-[#EFF6FF]/60'
                        : !(saving || localConfiguring)
                          ? 'border-[var(--color-border-default)] bg-[var(--color-bg-surface)] hover:border-[var(--color-border-strong)] hover:bg-[var(--color-bg-row-hover)] hover:shadow-[0_1px_3px_rgba(16,24,40,0.06)]'
                          : 'border-[var(--color-border-default)] bg-[var(--color-bg-surface)]'
                    }`}
                  >
                    <label className={`flex min-w-0 flex-1 items-center gap-2.5 ${saving || localConfiguring ? 'cursor-not-allowed' : 'cursor-pointer'}`}>
                      <Checkbox
                        checked={selected}
                        onChange={(checked) => toggleTarget(item.id, checked)}
                        disabled={saving || localConfiguring}
                        aria-label={`选择定时备份目标 ${item.label}`}
                      />
                      <Icon className="h-4 w-4 shrink-0 text-[var(--color-text-secondary)]" />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[13px] font-medium text-[var(--color-text-primary)]">{item.label}</span>
                          <Badge variant={configured ? 'default' : 'warning'} size="sm">
                            {configured ? '已配置' : '未配置'}
                          </Badge>
                        </div>
                        <p className="truncate text-[12px] text-[var(--color-text-muted)]">{item.description}</p>
                      </div>
                    </label>
                    {!configured && configAction && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={configAction}
                        loading={item.id === 'local' && localConfiguring}
                        disabled={saving || localConfiguring}
                        className="shrink-0"
                      >
                        去配置
                      </Button>
                    )}
                  </div>
                )
              })}
            </div>
          </FormItem>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormItem label="每日执行时间" required error={errors.dailyTime}>
              <div className="flex items-center gap-2">
                <Select
                  aria-label="每日执行小时"
                  value={safeHour}
                  options={HOUR_OPTIONS}
                  onValueChange={(nextHour) => updateDraft('dailyTime', `${nextHour}:${safeMinute}`)}
                  disabled={saving}
                  error={Boolean(errors.dailyTime)}
                  className="flex-1"
                />
                <span className="shrink-0 font-mono-data text-sm text-[#667085]">:</span>
                <Select
                  aria-label="每日执行分钟"
                  value={safeMinute}
                  options={MINUTE_OPTIONS}
                  onValueChange={(nextMinute) => updateDraft('dailyTime', `${safeHour}:${nextMinute}`)}
                  disabled={saving}
                  error={Boolean(errors.dailyTime)}
                  className="flex-1"
                />
              </div>
            </FormItem>

            <FormItem
              label="保留最近备份份数"
              hint="仅按定时全量包名（ant-chrome-backup-*.zip）滚动清理各目标旧包；0 表示不自动清理，不影响单实例或手动命名备份"
              error={errors.retentionCount}
            >
              <Input
                type="number"
                min={0}
                max={100}
                step={1}
                value={retentionInput}
                onChange={(event) => {
                  const val = event.target.value
                  setRetentionInput(val)
                  setErrors(previous => ({ ...previous, retentionCount: undefined }))
                  setError('')
                  const parsed = val.trim() === '' ? 0 : Number(val)
                  if (Number.isInteger(parsed) && parsed >= 0) {
                    setDraft(previous => ({ ...previous, retentionCount: parsed }))
                  }
                }}
                disabled={saving}
                error={Boolean(errors.retentionCount)}
                placeholder="0（不自动清理）"
              />
            </FormItem>
          </div>

          <FormItem label="最近状态">
            <div className="flex min-h-9 items-center gap-2 rounded-[6px] border border-[#E4E7EC] bg-[#F9FAFB] px-3 py-1.5 text-sm text-[var(--color-text-secondary)]">
              {settings.status === 'success' && <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--color-success)]" />}
              {settings.status === 'failed' && <XCircle className="h-4 w-4 shrink-0 text-[var(--color-error)]" />}
              {settings.status !== 'success' && settings.status !== 'failed' && <Clock3 className="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" />}
              <span className="min-w-0 break-all text-[13px]" title={settings.lastError || statusLabel(settings)}>
                {statusLabel(settings)}
              </span>
            </div>
            {settings.status === 'success' && settings.lastError ? (
              <p className="text-xs text-[var(--color-warning)] break-words">{settings.lastError}</p>
            ) : null}
          </FormItem>

          <FormItem label="最近 3 次备份">
            <div className="rounded-lg border border-[var(--color-border-default)] px-3 py-2">
              {settings.recentBackupTimes.length > 0 ? (
                <div className="space-y-1.5">
                  {settings.recentBackupTimes.map((value, index) => (
                    <div key={`${value}-${index}`} className="flex items-center justify-between gap-3 text-sm">
                      <span className="text-[var(--color-text-muted)]">第 {index + 1} 次</span>
                      <span className="truncate font-mono-data text-right text-[var(--color-text-secondary)]" title={value}>
                        {formatLocalDateTime(value, { fallback: '', hour12: false, preserveInvalid: true })}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <span className="text-sm text-[var(--color-text-muted)]">暂无成功备份</span>
              )}
            </div>
          </FormItem>

          {error && <p role="alert" className="text-sm text-[var(--color-error)] break-words">{error}</p>}
        </div>
      )}
    </Modal>
  )
}
