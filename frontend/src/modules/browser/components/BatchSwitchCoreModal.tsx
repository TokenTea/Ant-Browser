import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { Button, FormItem, Modal, Select, toast } from '../../../shared/components'
import { extractErrorMessage } from '../../../shared/utils/errors'
import { batchUpdateProfileCore } from '../api/profiles'
import type { BrowserCore, BrowserProfile } from '../types'

interface BatchSwitchCoreModalProps {
  open: boolean
  profileIds: string[]
  profiles: BrowserProfile[]
  cores: BrowserCore[]
  onClose: () => void
  onUpdated: () => Promise<void> | void
}

export function BatchSwitchCoreModal({
  open,
  profileIds,
  profiles,
  cores,
  onClose,
  onUpdated,
}: BatchSwitchCoreModalProps) {
  const [targetCoreId, setTargetCoreId] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const defaultCore = useMemo(() => cores.find((c) => c.isDefault) || cores[0] || null, [cores])

  useEffect(() => {
    if (!open) return
    setTargetCoreId(defaultCore?.coreId || '')
  }, [open, defaultCore])

  const runningNames = useMemo(() => {
    const idSet = new Set(profileIds)
    return profiles
      .filter((profile) => idSet.has(profile.profileId) && profile.running)
      .map((profile) => profile.profileName || profile.profileId)
  }, [profileIds, profiles])

  const handleConfirm = async () => {
    if (profileIds.length === 0) return
    setSubmitting(true)
    try {
      const updatedCount = await batchUpdateProfileCore(profileIds, targetCoreId)
      toast.success(`已为 ${updatedCount} 个实例切换内核`)
      await onUpdated()
      onClose()
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '批量切换内核失败'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!submitting) onClose()
      }}
      title="批量切换内核"
      size="sm"
      closable={!submitting}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={submitting}>
            取消
          </Button>
          <Button
            onClick={() => void handleConfirm()}
            loading={submitting}
            disabled={cores.length === 0 || runningNames.length > 0}
          >
            切换内核
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="text-[13px] text-[var(--color-text-secondary)]">
          将为选中的 <span className="font-mono-data font-semibold text-[var(--color-text-primary)]">{profileIds.length}</span> 个实例统一切换内核。
        </div>

        {runningNames.length > 0 && (
          <div className="flex items-start gap-2 rounded-[6px] border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-[12px] text-[#92400E]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]" />
            <span>
              以下实例正在运行中，服务端将拒绝整批操作，请先停止后再试：
              {runningNames.slice(0, 3).join('、')}
              {runningNames.length > 3 ? ` 等 ${runningNames.length} 个` : ''}
            </span>
          </div>
        )}

        <FormItem label="目标内核">
          <Select
            value={targetCoreId}
            onValueChange={setTargetCoreId}
            options={
              cores.length > 0
                ? cores.map((core) => ({
                    value: core.coreId,
                    label: core.isDefault ? `${core.coreName}（默认）` : core.coreName,
                  }))
                : [{ value: '', label: '暂无可用内核' }]
            }
          />
        </FormItem>
      </div>
    </Modal>
  )
}
