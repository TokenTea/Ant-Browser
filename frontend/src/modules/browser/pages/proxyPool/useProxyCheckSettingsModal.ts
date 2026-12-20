import { useState } from 'react'
import { toast } from '../../../../shared/components'
import { extractErrorMessage } from '../../../../shared/utils/errors'
import { createDefaultProxyCheckSettings, fetchProxyCheckSettings, saveProxyCheckSettings } from '../../api'
import { notifyProxySpeedResultSettingsChanged } from '../../proxySpeedFreshness'
import type { ProxyCheckSettings, ProxyCheckTarget } from '../../types'

function normalizeParsedTargets(raw: unknown): ProxyCheckTarget[] {
  if (!Array.isArray(raw)) {
    throw new Error('Targets JSON 必须是数组')
  }
  return raw.map((item, idx) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error(`第 ${idx + 1} 个目标必须是 JSON 对象`)
    }
    const obj = item as Record<string, unknown>
    const typeRaw = typeof obj.type === 'string' ? obj.type.trim() : 'speed'
    const expectedStatus = Array.isArray(obj.expectedStatus)
      ? obj.expectedStatus
          .map(code => Number(code))
          .filter(code => Number.isInteger(code))
      : undefined
    const timeoutVal = obj.timeoutMs !== undefined && obj.timeoutMs !== null && obj.timeoutMs !== ''
      ? Number(obj.timeoutMs)
      : undefined
    return {
      id: typeof obj.id === 'string' ? obj.id : String(obj.id || ''),
      name: typeof obj.name === 'string' ? obj.name : String(obj.name || ''),
      type: typeRaw || 'speed',
      url: typeof obj.url === 'string' ? obj.url : String(obj.url || ''),
      parser: typeof obj.parser === 'string' && obj.parser.trim() ? obj.parser.trim() : undefined,
      timeoutMs: timeoutVal !== undefined && Number.isFinite(timeoutVal) ? timeoutVal : undefined,
      expectedStatus: expectedStatus && expectedStatus.length > 0 ? expectedStatus : undefined,
    }
  })
}

export function validateProxyCheckTargets(targets: ProxyCheckTarget[]): string {
  const seenIds = new Set<string>()
  for (let i = 0; i < targets.length; i += 1) {
    const t = targets[i]
    const label = t.name?.trim() || t.id?.trim() || `第 ${i + 1} 个目标`
    const id = (t.id || '').trim()
    const name = (t.name || '').trim()
    const url = (t.url || '').trim()

    if (!id) {
      return `${label}：目标 ID 不能为空`
    }
    const idLower = id.toLowerCase()
    if (seenIds.has(idLower)) {
      return `存在重复的目标 ID「${id}」`
    }
    seenIds.add(idLower)

    if (!name) {
      return `${label}：目标名称不能为空`
    }
    if (!url || (!url.startsWith('http://') && !url.startsWith('https://'))) {
      return `${label}：检测 URL 必须以 http:// 或 https:// 开头`
    }
    if (t.timeoutMs !== undefined && (!Number.isFinite(t.timeoutMs) || t.timeoutMs <= 0)) {
      return `${label}：超时时间必须大于 0 毫秒`
    }
    if (t.expectedStatus && t.expectedStatus.some(code => !Number.isInteger(code) || code < 100 || code > 599)) {
      return `${label}：期望状态码必须是 100~599 之间的整数`
    }
  }
  return ''
}

export function useProxyCheckSettingsModal() {
  const [checkSettingsOpen, setCheckSettingsOpen] = useState(false)
  const [checkSettings, setCheckSettings] = useState<ProxyCheckSettings>(() => createDefaultProxyCheckSettings())
  const [checkTargetsText, setCheckTargetsText] = useState('')
  const [rawJsonError, setRawJsonError] = useState('')
  const [targetsValidationError, setTargetsValidationError] = useState('')
  const [savingCheckSettings, setSavingCheckSettings] = useState(false)

  const openCheckSettings = async () => {
    try {
      const settings = await fetchProxyCheckSettings()
      setCheckSettings(settings)
      setCheckTargetsText(JSON.stringify(settings.targets || [], null, 2))
      setRawJsonError('')
      setTargetsValidationError('')
      setCheckSettingsOpen(true)
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '加载检测设置失败'))
    }
  }

  const updateStructuredTargets = (nextTargets: ProxyCheckTarget[]) => {
    setCheckSettings(prev => ({ ...prev, targets: nextTargets }))
    setCheckTargetsText(JSON.stringify(nextTargets, null, 2))
    setRawJsonError('')
    setTargetsValidationError('')
  }

  const handleRawTargetsTextChange = (value: string) => {
    setCheckTargetsText(value)
    setTargetsValidationError('')
    try {
      const parsed = JSON.parse(value || '[]')
      const normalized = normalizeParsedTargets(parsed)
      setCheckSettings(prev => ({ ...prev, targets: normalized }))
      setRawJsonError('')
    } catch (error: unknown) {
      setRawJsonError(extractErrorMessage(error, 'JSON 解析失败'))
    }
  }

  const saveCheckSettings = async (): Promise<boolean> => {
    if (rawJsonError) {
      toast.error(rawJsonError, undefined, { title: '原始 Targets JSON 无效', persistent: false })
      return false
    }

    const validationErr = validateProxyCheckTargets(checkSettings.targets || [])
    if (validationErr) {
      setTargetsValidationError(validationErr)
      toast.error(validationErr, undefined, { title: '检测目标校验失败', persistent: false })
      return false
    }

    setSavingCheckSettings(true)
    try {
      const cleanedTargets: ProxyCheckTarget[] = (checkSettings.targets || []).map(t => ({
        ...t,
        id: t.id.trim(),
        name: t.name.trim(),
        type: (t.type || 'speed').trim(),
        url: t.url.trim(),
        parser: t.parser?.trim() || undefined,
        timeoutMs: t.timeoutMs && t.timeoutMs > 0 ? Math.round(t.timeoutMs) : undefined,
        expectedStatus: t.expectedStatus && t.expectedStatus.length > 0 ? t.expectedStatus : undefined,
      }))
      await saveProxyCheckSettings({ ...checkSettings, targets: cleanedTargets })
      notifyProxySpeedResultSettingsChanged()
      toast.success('检测设置已保存')
      setCheckSettingsOpen(false)
      return true
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '检测设置保存失败'))
      return false
    } finally {
      setSavingCheckSettings(false)
    }
  }

  return {
    checkSettingsOpen,
    setCheckSettingsOpen,
    checkSettings,
    setCheckSettings,
    checkTargetsText,
    setCheckTargetsText: handleRawTargetsTextChange,
    updateStructuredTargets,
    rawJsonError,
    targetsValidationError,
    savingCheckSettings,
    openCheckSettings,
    saveCheckSettings,
  }
}
