import { useEffect, useMemo, useState } from 'react'
import { AlertCircle } from 'lucide-react'
import { Button, FormItem, Input, Modal, Select, Switch, toast } from '../../../shared/components'
import { extractErrorMessage } from '../../../shared/utils/errors'
import { batchCreateProfiles } from '../api/profiles'
import type { BrowserCore, BrowserGroupWithCount, BrowserProfile, BrowserProxy, BrowserSettings } from '../types'
import { FINGERPRINT_PRESETS, buildFingerprintConfigFromPreset, serialize } from '../utils/fingerprintSerializer'
import { isDirectProxyConfig } from '../utils/proxyStatusDisplay'
import { GroupSelector } from './GroupSelector'
import { TagInput } from './TagInput'

interface BatchCreateProfileModalProps {
  open: boolean
  cores: BrowserCore[]
  groups: BrowserGroupWithCount[]
  proxies: BrowserProxy[]
  profiles: BrowserProfile[]
  allTags: string[]
  settings: BrowserSettings
  onClose: () => void
  onCreated: (created: BrowserProfile[]) => Promise<void> | void
}

export function BatchCreateProfileModal({
  open,
  cores,
  groups,
  proxies,
  profiles,
  allTags,
  settings,
  onClose,
  onCreated,
}: BatchCreateProfileModalProps) {
  const [namePrefix, setNamePrefix] = useState('Profile-')
  const [startIndex, setStartIndex] = useState('1')
  const [count, setCount] = useState('5')
  const [coreId, setCoreId] = useState('')
  const [groupId, setGroupId] = useState('')
  const [tags, setTags] = useState<string[]>([])
  const [proxyStrategy, setProxyStrategy] = useState<'direct' | 'dynamic' | 'idle_1to1'>('direct')
  const [proxyGroupName, setProxyGroupName] = useState('')
  const [presetId, setPresetId] = useState('')
  const [randomizeFingerprint, setRandomizeFingerprint] = useState(true)
  const [creating, setCreating] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')

  useEffect(() => {
    if (!open) return
    setNamePrefix('Profile-')
    setStartIndex('1')
    setCount('5')
    setCoreId('')
    setGroupId('')
    setTags([])
    setProxyStrategy('direct')
    setProxyGroupName('')
    setPresetId('')
    setRandomizeFingerprint(true)
    setErrorMsg('')
  }, [open])

  const parsedCount = Math.max(1, Math.min(50, Math.floor(Number(count) || 0)))
  const parsedStart = Math.max(0, Math.floor(Number(startIndex) || 0))

  const boundProxyIds = useMemo(() => {
    const set = new Set<string>()
    for (const profile of profiles) {
      if (profile.proxyMode !== 'dynamic' && profile.proxyId) {
        set.add(profile.proxyId.trim())
      }
    }
    return set
  }, [profiles])

  const idleProxies = useMemo(
    () =>
      proxies.filter((proxy) => {
        if (isDirectProxyConfig(proxy.proxyId, proxy.proxyConfig)) return false
        if (proxyGroupName && (proxy.groupName || '').trim() !== proxyGroupName) return false
        return !boundProxyIds.has(proxy.proxyId.trim())
      }),
    [proxies, proxyGroupName, boundProxyIds],
  )

  const proxyGroups = useMemo(
    () =>
      Array.from(new Set(proxies.map((proxy) => (proxy.groupName || '').trim()).filter(Boolean))).sort((a, b) =>
        a.localeCompare(b, 'zh-CN'),
      ),
    [proxies],
  )

  const previewNames = useMemo(() => {
    const prefix = namePrefix.trim()
    if (!prefix) return ''
    if (parsedCount === 1) return `${prefix}${parsedStart}`
    return `${prefix}${parsedStart} ~ ${prefix}${parsedStart + parsedCount - 1}`
  }, [namePrefix, parsedCount, parsedStart])

  const insufficientIdleProxies = proxyStrategy === 'idle_1to1' && idleProxies.length < parsedCount

  const handleSubmit = async () => {
    const trimmedPrefix = namePrefix.trim()
    if (!trimmedPrefix) {
      setErrorMsg('请输入名称前缀')
      return
    }
    const rawCount = Number(count)
    if (!Number.isInteger(rawCount) || rawCount < 1 || rawCount > 50) {
      setErrorMsg('批量数量必须在 1 到 50 之间')
      return
    }
    if (insufficientIdleProxies) {
      setErrorMsg(`可用空闲代理不足：需要 ${rawCount} 个，当前仅 ${idleProxies.length} 个`)
      return
    }

    setErrorMsg('')
    setCreating(true)
    try {
      const selectedPreset = presetId ? FINGERPRINT_PRESETS.find((item) => item.id === presetId) : undefined
      const baseFingerprintArgs = selectedPreset
        ? serialize(buildFingerprintConfigFromPreset(selectedPreset))
        : [...(settings.defaultFingerprintArgs || [])]

      const created = await batchCreateProfiles({
        namePrefix: trimmedPrefix,
        startIndex: parsedStart,
        count: rawCount,
        coreId,
        groupId,
        tags,
        baseFingerprintArgs,
        launchArgs: [...(settings.defaultLaunchArgs || [])],
        proxyStrategy,
        proxyGroupName: proxyStrategy === 'dynamic' || proxyStrategy === 'idle_1to1' ? proxyGroupName : '',
        randomizeFingerprint,
      })
      toast.success(`已批量创建 ${created.length} 个实例`)
      await onCreated(created)
      onClose()
    } catch (error: unknown) {
      const msg = extractErrorMessage(error, '批量创建实例失败')
      setErrorMsg(msg)
      toast.error(msg)
    } finally {
      setCreating(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!creating) onClose()
      }}
      title="批量创建实例"
      size="lg"
      closable={!creating}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={creating}>
            取消
          </Button>
          <Button
            onClick={() => void handleSubmit()}
            loading={creating}
            disabled={!namePrefix.trim() || insufficientIdleProxies}
          >
            确认创建（{parsedCount} 个）
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {errorMsg && (
          <div className="flex items-start gap-2 rounded-[6px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-[13px] text-[#B91C1C]">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span className="break-words">{errorMsg}</span>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_120px_120px] gap-3">
          <FormItem label="名称前缀" required>
            <Input
              value={namePrefix}
              onChange={(e) => setNamePrefix(e.target.value)}
              placeholder="例如：Shop-"
            />
          </FormItem>
          <FormItem label="起始编号">
            <Input
              type="number"
              min={0}
              value={startIndex}
              onChange={(e) => setStartIndex(e.target.value)}
            />
          </FormItem>
          <FormItem label="创建数量" hint="1 ~ 50">
            <Input
              type="number"
              min={1}
              max={50}
              value={count}
              onChange={(e) => setCount(e.target.value)}
            />
          </FormItem>
        </div>

        {previewNames && (
          <div className="rounded-[6px] border border-[var(--color-border-muted)] bg-[var(--color-bg-primary)] px-3 py-2 text-[12px] text-[var(--color-text-secondary)]">
            命名预览：<span className="font-mono-data font-medium text-[var(--color-text-primary)]">{previewNames}</span>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <FormItem label="浏览器内核">
            <Select
              value={coreId}
              onValueChange={setCoreId}
              options={[
                { value: '', label: '使用默认内核' },
                ...cores.map((core) => ({ value: core.coreId, label: core.coreName })),
              ]}
            />
          </FormItem>
          <FormItem label="目标分组">
            <GroupSelector groups={groups} value={groupId} onChange={setGroupId} placeholder="未分组" />
          </FormItem>
        </div>

        <FormItem label="指纹模板预设">
          <Select
            value={presetId}
            onValueChange={setPresetId}
            options={[
              { value: '', label: '使用全局默认指纹参数' },
              ...FINGERPRINT_PRESETS.map((preset) => ({ value: preset.id, label: preset.name })),
            ]}
          />
        </FormItem>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <FormItem label="代理分配策略">
            <Select
              value={proxyStrategy}
              onValueChange={(value) => setProxyStrategy(value as 'direct' | 'dynamic' | 'idle_1to1')}
              options={[
                { value: 'direct', label: '直连（不走代理）' },
                { value: 'dynamic', label: '动态代理分组' },
                { value: 'idle_1to1', label: '1:1 分配空闲代理' },
              ]}
            />
          </FormItem>
          {(proxyStrategy === 'dynamic' || proxyStrategy === 'idle_1to1') && (
            <FormItem label={proxyStrategy === 'dynamic' ? '动态代理分组' : '候选空闲代理分组'}>
              <Select
                value={proxyGroupName}
                onValueChange={setProxyGroupName}
                options={[
                  { value: '', label: '全部分组' },
                  ...proxyGroups.map((group) => ({ value: group, label: group })),
                ]}
              />
            </FormItem>
          )}
        </div>

        {proxyStrategy === 'idle_1to1' && (
          <div
            className={`rounded-[6px] border px-3 py-2 text-[12px] ${
              insufficientIdleProxies
                ? 'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]'
                : 'border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]'
            }`}
          >
            当前符合条件的未占用空闲代理：<span className="font-mono-data font-semibold">{idleProxies.length}</span> 个
            {insufficientIdleProxies
              ? `（不足 ${parsedCount} 个，无法整批 1:1 创建，请调整数量或补充代理）`
              : '，将按顺序一对一绑定到新实例'}
          </div>
        )}

        <FormItem label="批量标签">
          <TagInput value={tags} onChange={setTags} suggestions={allTags} placeholder="输入标签后按回车" />
        </FormItem>

        <FormItem label="防关联指纹随机化">
          <div className="flex items-center justify-between rounded-[6px] border border-[var(--color-border-default)] px-3 py-2">
            <span className="text-[13px] text-[var(--color-text-secondary)]">
              为每个新实例生成独立指纹种子（--fingerprint）
            </span>
            <Switch
              aria-label="为每个新实例生成独立指纹种子"
              checked={randomizeFingerprint}
              onChange={setRandomizeFingerprint}
            />
          </div>
        </FormItem>
      </div>
    </Modal>
  )
}
