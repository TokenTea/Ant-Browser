import { useEffect, useMemo, useState } from 'react'
import { Button, FormItem, Modal, Select, Switch, toast } from '../../../shared/components'
import { extractErrorMessage } from '../../../shared/utils/errors'
import { batchAssignIdleProxies } from '../api/profiles'
import type { BrowserProfile, BrowserProxy } from '../types'
import { isDirectProxyConfig } from '../utils/proxyStatusDisplay'

interface BatchAssignProxyModalProps {
  open: boolean
  profileIds: string[]
  profiles: BrowserProfile[]
  proxies: BrowserProxy[]
  onClose: () => void
  onAssigned: () => Promise<void> | void
}

export function BatchAssignProxyModal({
  open,
  profileIds,
  profiles,
  proxies,
  onClose,
  onAssigned,
}: BatchAssignProxyModalProps) {
  const [groupName, setGroupName] = useState('')
  const [preferLowLatency, setPreferLowLatency] = useState(true)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (!open) return
    setGroupName('')
    setPreferLowLatency(true)
  }, [open])

  const selectedProfiles = useMemo(() => {
    const idSet = new Set(profileIds)
    return profiles.filter((p) => idSet.has(p.profileId))
  }, [profileIds, profiles])

  const runningCount = useMemo(
    () => selectedProfiles.filter((p) => p.running).length,
    [selectedProfiles],
  )
  const stoppedCount = selectedProfiles.length - runningCount

  const boundProxyIds = useMemo(() => {
    const set = new Set<string>()
    for (const profile of profiles) {
      if (profile.proxyMode !== 'dynamic' && profile.proxyId) {
        set.add(profile.proxyId.trim())
      }
    }
    return set
  }, [profiles])

  const idleCount = useMemo(
    () =>
      proxies.filter((proxy) => {
        if (isDirectProxyConfig(proxy.proxyId, proxy.proxyConfig)) return false
        if (groupName && (proxy.groupName || '').trim() !== groupName) return false
        return !boundProxyIds.has(proxy.proxyId.trim())
      }).length,
    [proxies, groupName, boundProxyIds],
  )

  const proxyGroups = useMemo(
    () =>
      Array.from(new Set(proxies.map((proxy) => (proxy.groupName || '').trim()).filter(Boolean))).sort((a, b) =>
        a.localeCompare(b, 'zh-CN'),
      ),
    [proxies],
  )

  const handleConfirm = async () => {
    if (profileIds.length === 0) return
    setSubmitting(true)
    try {
      const result = await batchAssignIdleProxies(profileIds, groupName, preferLowLatency)
      const parts = [`成功分配 ${result.assignedCount} 个`]
      if (result.unassignedCount > 0) parts.push(`未分配 ${result.unassignedCount} 个`)
      if ((result.skippedRunningIds?.length || 0) > 0) parts.push(`跳过运行中 ${result.skippedRunningIds.length} 个`)
      if (result.assignedCount > 0 && result.unassignedCount === 0 && (result.skippedRunningIds?.length || 0) === 0) {
        toast.success(`1:1 分配空闲代理完成：${parts.join('，')}`)
      } else if (result.assignedCount > 0) {
        toast.warning(`1:1 分配空闲代理结果：${parts.join('，')}`)
      } else {
        toast.error(`未能分配任何代理：${parts.join('，')}`)
      }
      await onAssigned()
      onClose()
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '1:1 分配空闲代理失败'))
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
      title="1:1 分配空闲代理"
      size="md"
      closable={!submitting}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={submitting}>
            取消
          </Button>
          <Button
            onClick={() => void handleConfirm()}
            loading={submitting}
            disabled={stoppedCount === 0 || idleCount === 0}
          >
            开始分配
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="rounded-[6px] border border-[var(--color-border-muted)] bg-[var(--color-bg-primary)] px-3.5 py-2.5 text-[13px] text-[var(--color-text-secondary)] space-y-1">
          <div>
            已选实例 <span className="font-mono-data font-semibold text-[var(--color-text-primary)]">{selectedProfiles.length}</span> 个
            （可分配已停止 <span className="font-mono-data font-semibold text-[var(--color-text-primary)]">{stoppedCount}</span> 个
            {runningCount > 0 ? `，运行中 ${runningCount} 个将自动跳过` : ''}）
          </div>
          <div>
            当前可用空闲节点：<span className="font-mono-data font-semibold text-[var(--color-text-primary)]">{idleCount}</span> 个
            {idleCount < stoppedCount && idleCount > 0
              ? `（仅够分配前 ${idleCount} 个实例，其余将保持原样）`
              : ''}
          </div>
        </div>

        <FormItem label="候选代理范围">
          <Select
            value={groupName}
            onValueChange={setGroupName}
            options={[
              { value: '', label: '全部未占用节点' },
              ...proxyGroups.map((group) => ({ value: group, label: `分组：${group}` })),
            ]}
          />
        </FormItem>

        <FormItem label="分配优先级">
          <div className="flex items-center justify-between rounded-[6px] border border-[var(--color-border-default)] px-3 py-2">
            <span className="text-[13px] text-[var(--color-text-secondary)]">
              优先分配测速延迟最低的可用节点
            </span>
            <Switch
              aria-label="优先延迟最低"
              checked={preferLowLatency}
              onChange={setPreferLowLatency}
            />
          </div>
        </FormItem>
      </div>
    </Modal>
  )
}
