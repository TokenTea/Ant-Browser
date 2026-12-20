import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronRight, Plus, Trash2 } from 'lucide-react'
import { Button, Combobox, FormItem, Input, Modal, Select, Switch, Textarea, Tooltip } from '../../../../shared/components'
import type { ProxyCheckSettings, ProxyCheckTarget } from '../../types'

interface ProxyPoolCheckSettingsModalProps {
  open: boolean
  checkSettings: ProxyCheckSettings
  checkTargetsText: string
  rawJsonError?: string
  targetsValidationError?: string
  filterAvailableOnly: boolean
  saving: boolean
  onClose: () => void
  onSave: () => void
  onFilterAvailableOnlyChange: (checked: boolean) => void
  onCheckSettingsChange: (updater: (current: ProxyCheckSettings) => ProxyCheckSettings) => void
  onTargetsChange?: (nextTargets: ProxyCheckTarget[]) => void
  onCheckTargetsTextChange: (value: string) => void
}

function parseExpectedStatusInput(raw: string): { codes: number[]; invalidToken: string } {
  const trimmed = raw.trim()
  if (!trimmed) return { codes: [], invalidToken: '' }
  const parts = trimmed.split(/[,，\s]+/).map(item => item.trim()).filter(Boolean)
  const codes: number[] = []
  for (const part of parts) {
    if (!/^\d+$/.test(part)) {
      return { codes: [], invalidToken: part }
    }
    const num = Number(part)
    if (!Number.isInteger(num) || num < 100 || num > 599) {
      return { codes: [], invalidToken: part }
    }
    if (!codes.includes(num)) {
      codes.push(num)
    }
  }
  return { codes, invalidToken: '' }
}

function TargetRowEditor({
  target,
  index,
  onChange,
  onDelete,
}: {
  target: ProxyCheckTarget
  index: number
  onChange: (patch: Partial<ProxyCheckTarget>) => void
  onDelete: () => void
}) {
  const serializedCodes = (target.expectedStatus || []).join(', ')
  const [statusInput, setStatusInput] = useState(serializedCodes)
  const [statusError, setStatusError] = useState('')

  useEffect(() => {
    const parsedLocal = parseExpectedStatusInput(statusInput)
    if (parsedLocal.invalidToken || parsedLocal.codes.join(', ') !== serializedCodes) {
      setStatusInput(serializedCodes)
      setStatusError('')
    }
  }, [serializedCodes])

  const handleStatusChange = (value: string) => {
    setStatusInput(value)
    const { codes, invalidToken } = parseExpectedStatusInput(value)
    if (invalidToken) {
      setStatusError(`无效状态码「${invalidToken}」（需为 100~599 整数）`)
      return
    }
    setStatusError('')
    onChange({ expectedStatus: codes.length > 0 ? codes : undefined })
  }

  return (
    <div className="rounded-[8px] border border-[var(--color-border-muted)] bg-[var(--color-bg-surface)] p-3 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-mono-data text-[12px] font-medium text-[#667085] shrink-0">
            #{index + 1}
          </span>
          <span className="text-[13px] font-semibold text-[#101828] truncate">
            {target.name.trim() || target.id.trim() || '未命名检测目标'}
          </span>
        </div>
        <Tooltip content="删除此目标" side="top">
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label={`删除目标 ${target.name || target.id || index + 1}`}
            className="text-[#DC2626] hover:bg-[#FEF2F2] hover:text-[#B91C1C] shrink-0"
            onClick={onDelete}
          >
            <Trash2 className="w-3.5 h-3.5" />
          </Button>
        </Tooltip>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <FormItem label="目标名称" required>
          <Input
            value={target.name}
            onChange={(e) => onChange({ name: e.target.value })}
            placeholder="例如：Cloudflare 测速"
          />
        </FormItem>
        <FormItem label="目标 ID" required>
          <Input
            value={target.id}
            onChange={(e) => onChange({ id: e.target.value })}
            placeholder="例如：cf_204"
            className="font-mono-data"
          />
        </FormItem>
        <FormItem label="目标类型" required>
          <Select
            aria-label={`目标 ${index + 1} 类型`}
            value={target.type || 'speed'}
            onValueChange={(value) => onChange({ type: value })}
            options={[
              { value: 'speed', label: '测速目标 (speed)' },
              { value: 'ip_health', label: 'IP 健康目标 (ip_health)' },
            ]}
          />
        </FormItem>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_160px_120px] gap-2.5">
        <FormItem label="检测 URL" required>
          <Input
            value={target.url}
            onChange={(e) => onChange({ url: e.target.value })}
            placeholder="https://cp.cloudflare.com/generate_204"
            className="font-mono-data"
          />
        </FormItem>
        <FormItem label="响应解析器（可选）">
          <Combobox
            value={target.parser || ''}
            onChange={(value) => onChange({ parser: value.trim() || undefined })}
            options={[
              { value: '', label: '默认（自动）' },
              { value: 'json', label: 'json' },
              { value: 'cloudflare_trace', label: 'cloudflare_trace' },
            ]}
            placeholder="默认或输入解析器"
          />
        </FormItem>
        <FormItem label="超时 (ms)">
          <Input
            type="number"
            min={500}
            step={500}
            value={target.timeoutMs ?? ''}
            onChange={(e) => {
              const raw = e.target.value.trim()
              onChange({ timeoutMs: raw ? Number(raw) : undefined })
            }}
            placeholder={target.type === 'ip_health' ? '10000' : '3000'}
            className="font-mono-data"
          />
        </FormItem>
      </div>

      <FormItem label="期望 HTTP 状态码（可选，逗号分隔）" error={statusError || undefined}>
        <Input
          value={statusInput}
          onChange={(e) => handleStatusChange(e.target.value)}
          placeholder="例如：200, 204（留空按默认 2xx）"
          error={Boolean(statusError)}
          className="font-mono-data"
        />
      </FormItem>
    </div>
  )
}

type NumericSettingField =
  | 'bridgeStartTimeoutMs'
  | 'speedIntervalMinutes'
  | 'failureRetryMinutes'
  | 'speedConcurrency'

type NumericSettingErrors = Partial<Record<NumericSettingField, string>>

function parseNumericSettingDraft(
  raw: string,
  min: number,
  max?: number,
): { valid: true; value: number } | { valid: false; error: string } {
  const trimmed = raw.trim()
  if (!/^\d+$/.test(trimmed)) {
    return {
      valid: false,
      error: max !== undefined ? `请输入 ${min} 到 ${max} 之间的整数` : `请输入大于等于 ${min} 的整数`,
    }
  }
  const parsed = Number(trimmed)
  if (!Number.isInteger(parsed) || parsed < min || (max !== undefined && parsed > max)) {
    return {
      valid: false,
      error: max !== undefined ? `请输入 ${min} 到 ${max} 之间的整数` : `请输入大于等于 ${min} 的整数`,
    }
  }
  return { valid: true, value: parsed }
}

export function ProxyPoolCheckSettingsModal({
  open,
  checkSettings,
  checkTargetsText,
  rawJsonError = '',
  targetsValidationError = '',
  filterAvailableOnly,
  saving,
  onClose,
  onSave,
  onFilterAvailableOnlyChange,
  onCheckSettingsChange,
  onTargetsChange,
  onCheckTargetsTextChange,
}: ProxyPoolCheckSettingsModalProps) {
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [bridgeStartTimeoutInput, setBridgeStartTimeoutInput] = useState(() => String(checkSettings.bridgeStartTimeoutMs))
  const [speedIntervalInput, setSpeedIntervalInput] = useState(() => String(checkSettings.speedIntervalMinutes))
  const [failureRetryInput, setFailureRetryInput] = useState(() => String(checkSettings.failureRetryMinutes))
  const [speedConcurrencyInput, setSpeedConcurrencyInput] = useState(() => String(checkSettings.speedConcurrency))
  const [numericErrors, setNumericErrors] = useState<NumericSettingErrors>({})
  const wasOpenRef = useRef(false)

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false
      return
    }
    if (!wasOpenRef.current) {
      wasOpenRef.current = true
      setAdvancedOpen(false)
      setBridgeStartTimeoutInput(String(checkSettings.bridgeStartTimeoutMs))
      setSpeedIntervalInput(String(checkSettings.speedIntervalMinutes))
      setFailureRetryInput(String(checkSettings.failureRetryMinutes))
      setSpeedConcurrencyInput(String(checkSettings.speedConcurrency))
      setNumericErrors({})
    }
  }, [open, checkSettings])

  const handleNumericDraftChange = (
    field: NumericSettingField,
    raw: string,
    setDraft: (value: string) => void,
    min: number,
    max?: number,
  ) => {
    setDraft(raw)
    setNumericErrors(prev => (prev[field] ? { ...prev, [field]: undefined } : prev))
    const parsed = parseNumericSettingDraft(raw, min, max)
    if (parsed.valid) {
      onCheckSettingsChange(prev => ({ ...prev, [field]: parsed.value }))
    }
  }

  const handleNumericDraftBlur = (
    field: NumericSettingField,
    raw: string,
    min: number,
    max?: number,
  ) => {
    const parsed = parseNumericSettingDraft(raw, min, max)
    setNumericErrors(prev => ({
      ...prev,
      [field]: parsed.valid ? undefined : parsed.error,
    }))
  }

  const handleSaveClick = () => {
    const nextErrors: NumericSettingErrors = {}
    const bridgeResult = parseNumericSettingDraft(bridgeStartTimeoutInput, 1)
    if (!bridgeResult.valid) nextErrors.bridgeStartTimeoutMs = bridgeResult.error
    const speedIntervalResult = parseNumericSettingDraft(speedIntervalInput, 1, 1440)
    if (!speedIntervalResult.valid) nextErrors.speedIntervalMinutes = speedIntervalResult.error
    const failureRetryResult = parseNumericSettingDraft(failureRetryInput, 1, 1440)
    if (!failureRetryResult.valid) nextErrors.failureRetryMinutes = failureRetryResult.error
    const concurrencyResult = parseNumericSettingDraft(speedConcurrencyInput, 1, 10)
    if (!concurrencyResult.valid) nextErrors.speedConcurrency = concurrencyResult.error

    if (Object.values(nextErrors).some(Boolean)) {
      setNumericErrors(nextErrors)
      return
    }

    onSave()
  }

  const targets = checkSettings.targets || []

  const commitTargets = (nextTargets: ProxyCheckTarget[]) => {
    if (onTargetsChange) {
      onTargetsChange(nextTargets)
    } else {
      onCheckSettingsChange(prev => ({ ...prev, targets: nextTargets }))
      onCheckTargetsTextChange(JSON.stringify(nextTargets, null, 2))
    }
  }

  const handleAddTarget = () => {
    const newId = `target-${Date.now().toString(36)}`
    const next: ProxyCheckTarget[] = [
      ...targets,
      {
        id: newId,
        name: '新检测目标',
        type: 'speed',
        url: 'https://www.gstatic.com/generate_204',
        timeoutMs: 3000,
        expectedStatus: [204],
      },
    ]
    commitTargets(next)
  }

  const handleUpdateTarget = (index: number, patch: Partial<ProxyCheckTarget>) => {
    const next = targets.map((item, idx) => (idx === index ? { ...item, ...patch } : item))
    commitTargets(next)
  }

  const handleDeleteTarget = (index: number) => {
    const next = targets.filter((_, idx) => idx !== index)
    commitTargets(next)
  }

  const speedTargetOptions = useMemo(() => {
    const opts = targets
      .filter(t => (t.type || 'speed').toLowerCase() === 'speed' && t.id.trim())
      .map(t => ({ value: t.id, label: `${t.name || t.id} (${t.id})` }))
    const current = (checkSettings.speedTargetId || '').trim()
    if (current && !opts.some(o => o.value === current)) {
      opts.unshift({ value: current, label: `${current}（当前配置）` })
    }
    return [{ value: '', label: '自动选择首个测速目标' }, ...opts]
  }, [targets, checkSettings.speedTargetId])

  const ipHealthTargetOptions = useMemo(() => {
    const opts = targets
      .filter(t => (t.type || '').toLowerCase() === 'ip_health' && t.id.trim())
      .map(t => ({ value: t.id, label: `${t.name || t.id} (${t.id})` }))
    const current = (checkSettings.ipHealthTargetId || '').trim()
    if (current && !opts.some(o => o.value === current)) {
      opts.unshift({ value: current, label: `${current}（当前配置）` })
    }
    return [{ value: '', label: '自动选择首个 IP 健康目标' }, ...opts]
  }, [targets, checkSettings.ipHealthTargetId])

  return (
    <Modal
      open={open}
      onClose={() => { if (!saving) onClose() }}
      closable={!saving}
      title="检测设置"
      size="lg"
      height="min(680px, 86vh)"
      footer={(
        <>
          <Button variant="secondary" onClick={() => { if (!saving) onClose() }} disabled={saving}>取消</Button>
          <Button onClick={handleSaveClick} loading={saving} disabled={Boolean(rawJsonError)}>保存</Button>
        </>
      )}
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-3 rounded-lg border border-[var(--color-border-muted)] bg-[var(--color-bg-primary)] px-3.5 py-2.5">
          <div className="min-w-0">
            <div className="text-sm font-medium text-[var(--color-text-primary)]">仅显示可用</div>
            <div className="text-xs text-[var(--color-text-muted)]">代理列表中只展示测速可用的节点（与表格“仅显示可用”联动）</div>
          </div>
          <Switch
            aria-label="仅显示可用"
            checked={filterAvailableOnly}
            onChange={onFilterAvailableOnlyChange}
          />
        </div>

        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
          <FormItem label="桥接启动等待" hint="毫秒" error={numericErrors.bridgeStartTimeoutMs}>
            <Input
              type="number"
              min={1}
              value={bridgeStartTimeoutInput}
              disabled={saving}
              error={Boolean(numericErrors.bridgeStartTimeoutMs)}
              onChange={(e) => handleNumericDraftChange('bridgeStartTimeoutMs', e.target.value, setBridgeStartTimeoutInput, 1)}
              onBlur={() => handleNumericDraftBlur('bridgeStartTimeoutMs', bridgeStartTimeoutInput, 1)}
              className="font-mono-data"
            />
          </FormItem>
          <FormItem label="成功节点重测间隔" hint="分钟" error={numericErrors.speedIntervalMinutes}>
            <Input
              type="number"
              min={1}
              max={1440}
              value={speedIntervalInput}
              disabled={saving}
              error={Boolean(numericErrors.speedIntervalMinutes)}
              onChange={(e) => handleNumericDraftChange('speedIntervalMinutes', e.target.value, setSpeedIntervalInput, 1, 1440)}
              onBlur={() => handleNumericDraftBlur('speedIntervalMinutes', speedIntervalInput, 1, 1440)}
              className="font-mono-data"
            />
          </FormItem>
          <FormItem label="失败重试间隔" hint="分钟" error={numericErrors.failureRetryMinutes}>
            <Input
              type="number"
              min={1}
              max={1440}
              value={failureRetryInput}
              disabled={saving}
              error={Boolean(numericErrors.failureRetryMinutes)}
              onChange={(e) => handleNumericDraftChange('failureRetryMinutes', e.target.value, setFailureRetryInput, 1, 1440)}
              onBlur={() => handleNumericDraftBlur('failureRetryMinutes', failureRetryInput, 1, 1440)}
              className="font-mono-data"
            />
          </FormItem>
          <FormItem label="测速并发上限" hint="手动测速最多同时运行的代理数" error={numericErrors.speedConcurrency}>
            <Input
              type="number"
              min={1}
              max={10}
              value={speedConcurrencyInput}
              disabled={saving}
              error={Boolean(numericErrors.speedConcurrency)}
              onChange={(e) => handleNumericDraftChange('speedConcurrency', e.target.value, setSpeedConcurrencyInput, 1, 10)}
              onBlur={() => handleNumericDraftBlur('speedConcurrency', speedConcurrencyInput, 1, 10)}
              className="font-mono-data"
            />
          </FormItem>
          <FormItem label="默认测速目标">
            <Select
              aria-label="默认测速目标"
              value={checkSettings.speedTargetId}
              onValueChange={(value) => onCheckSettingsChange(prev => ({ ...prev, speedTargetId: value }))}
              options={speedTargetOptions}
            />
          </FormItem>
          <FormItem label="默认 IP 健康目标">
            <Select
              aria-label="默认 IP 健康目标"
              value={checkSettings.ipHealthTargetId}
              onValueChange={(value) => onCheckSettingsChange(prev => ({ ...prev, ipHealthTargetId: value }))}
              options={ipHealthTargetOptions}
            />
          </FormItem>
        </div>

        <div className="space-y-2.5 pt-1">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-[14px] font-medium text-[#101828]">检测目标列表（{targets.length}）</div>
              <div className="text-[12px] text-[#667085]">配置测速与出口 IP 健康检查所使用的端点与超时</div>
            </div>
            <Button type="button" size="sm" variant="secondary" onClick={handleAddTarget}>
              <Plus className="w-3.5 h-3.5" />
              新增目标
            </Button>
          </div>

          {targetsValidationError && (
            <div className="rounded-[6px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-[12px] text-[#B91C1C]">
              {targetsValidationError}
            </div>
          )}

          {targets.length === 0 ? (
            <div className="rounded-[8px] border border-dashed border-[var(--color-border-default)] bg-[var(--color-bg-primary)] px-4 py-6 text-center text-[13px] text-[#667085]">
              暂无自定义目标，保存时将使用内置默认目标，或点击右上角「新增目标」添加。
            </div>
          ) : (
            <div className="space-y-2.5">
              {targets.map((target, index) => (
                <TargetRowEditor
                  key={index}
                  target={target}
                  index={index}
                  onChange={(patch) => handleUpdateTarget(index, patch)}
                  onDelete={() => handleDeleteTarget(index)}
                />
              ))}
            </div>
          )}
        </div>

        <details
          open={advancedOpen}
          onToggle={(event) => setAdvancedOpen((event.currentTarget as HTMLDetailsElement).open)}
          className="rounded-[8px] border border-[var(--color-border-muted)] bg-[var(--color-bg-surface)] overflow-hidden"
        >
          <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-2.5 text-[13px] font-medium text-[#475467] hover:bg-[var(--color-bg-row-hover)] hover:text-[#101828] transition-colors">
            <span className="inline-flex items-center gap-1.5">
              <ChevronRight className={`w-4 h-4 transition-transform duration-150 ${advancedOpen ? 'rotate-90' : ''}`} />
              高级：原始 Targets JSON 编辑
            </span>
            <span className="text-[12px] text-[#667085]">与上方表单双向同步</span>
          </summary>
          <div className="border-t border-[var(--color-border-muted)] p-3 space-y-2 bg-[var(--color-bg-primary)]">
            <Textarea
              aria-label="原始 Targets JSON"
              value={checkTargetsText}
              onChange={(e) => onCheckTargetsTextChange(e.target.value)}
              rows={10}
              error={Boolean(rawJsonError)}
              className="font-mono-data text-xs"
            />
            {rawJsonError && (
              <p className="text-[12px] text-[#DC2626]">{rawJsonError}</p>
            )}
          </div>
        </details>
      </div>
    </Modal>
  )
}
