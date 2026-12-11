import { Fragment, useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ChevronDown, ChevronUp, FolderOpen, HelpCircle, Layers } from 'lucide-react'
import { Button, Card, ConfirmModal, FormItem, Input, Modal, PageHeader, Select, Textarea, toast } from '../../../shared/components'
import type { BrowserCore, BrowserFingerprintCapabilityReport, BrowserFingerprintCapabilityRow, BrowserFingerprintCapabilityTable, BrowserProfileInput, BrowserProxy, BrowserGroup, ProxyLocationResolveResult } from '../types'
import { browserProxyResolveLocation, createBrowserProfile, fetchAllTags, fetchBrowserCores, fetchBrowserFingerprintCapabilityTable, fetchBrowserProfileFingerprintMatrix, fetchBrowserProfiles, fetchBrowserProxies, fetchBrowserSettings, fetchGroups, openBrowserFingerprintCheck, openUserDataDir, updateBrowserProfile, validateProxyConfig } from '../api'
import { FingerprintPanel } from '../components/FingerprintPanel'
import { applyLocaleToFingerprintArgs, validateFingerprintArgs, withAdaptiveDefaultWindowSize } from '../utils/fingerprintSerializer'
import { TagInput } from '../components/TagInput'
import { GroupSelector } from '../components/GroupSelector'
import { ProxyPickerModal } from '../components/ProxyPickerModal'
import { BrowserEditSelect } from '../components/BrowserEditSelect'

const fallbackLowLaunchArgs = ['--disable-sync', '--no-first-run']
const directProxyID = '__direct__'
const RESTORE_LAST_SESSION_OPTIONS = [
  { value: '', label: '跟随内核默认' },
  { value: 'enabled', label: '开启：恢复历史标签' },
  { value: 'disabled', label: '关闭：不恢复历史标签' },
]
type ProxySourceMode = 'fixed' | 'dynamic' | 'local'
type BrowserProfileEditForm = BrowserProfileInput & { lastLaunchArgs?: string[] }

function normalizeLaunchArgs(args: string[]): string[] {
  return (args || []).map(item => item.trim()).filter(Boolean)
}

function resolveDefaultLaunchArgs(args: string[]): string[] {
  const normalized = normalizeLaunchArgs(args)
  return normalized.length > 0 ? normalized : fallbackLowLaunchArgs
}

const matrixStatusLabels: Record<string, string> = {
  kept: '保留',
  injected: '补齐',
  inferred: '补齐',
  converted: '转换',
  removed: '清理',
  disabled: '关闭',
  overridden: '已覆盖',
  not_effective: '实测无效',
  pending: '待启动',
  kept_legacy: '旧版保留',
  kept_unconfirmed: '保守保留',
  kept_unknown: '原样保留',
}

function matrixStatusClass(status: string): string {
  if (status === 'removed' || status === 'not_effective') return 'bg-red-50 text-red-700 border-red-200'
  if (status === 'disabled') return 'bg-slate-50 text-slate-600 border-slate-200'
  if (status === 'overridden') return 'bg-slate-50 text-slate-600 border-slate-200'
  if (status === 'converted' || status === 'injected' || status === 'inferred') return 'bg-blue-50 text-blue-700 border-blue-200'
  if (status === 'kept_unconfirmed' || status === 'kept_unknown' || status === 'pending') return 'bg-amber-50 text-amber-700 border-amber-200'
  return 'bg-emerald-50 text-emerald-700 border-emerald-200'
}

function FingerprintMatrixRow({ row }: { row: BrowserFingerprintCapabilityRow }) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-[120px_88px_minmax(0,1fr)] gap-2 px-3 py-2 border-b border-[var(--color-border)] last:border-b-0 text-sm">
      <div className="font-medium text-[var(--color-text-primary)]">{row.capability}</div>
      <div>
        <span className={`inline-flex px-2 py-0.5 rounded border text-xs ${matrixStatusClass(row.status)}`}>
          {matrixStatusLabels[row.status] || row.status}
        </span>
      </div>
      <div className="min-w-0 space-y-1">
        <div className="text-xs text-[var(--color-text-secondary)]">{row.action || '-'}</div>
        {(row.inputArg || row.runtimeArg) && (
          <div className="font-mono text-xs break-all text-[var(--color-text-muted)]">
            {row.inputArg && <span>配置：{row.inputArg}</span>}
            {row.inputArg && row.runtimeArg && row.inputArg !== row.runtimeArg && <span className="mx-1">→</span>}
            {row.runtimeArg && row.inputArg !== row.runtimeArg && <span>运行：{row.runtimeArg}</span>}
          </div>
        )}
        {row.note && <div className="text-xs text-[var(--color-text-muted)]">{row.note}</div>}
      </div>
    </div>
  )
}

function FingerprintMatrixReport({ report }: { report: BrowserFingerprintCapabilityReport | null }) {
  if (!report) {
    return (
      <div className="mt-4 rounded-lg border border-[var(--color-border)] px-3 py-2 text-sm text-[var(--color-text-muted)]">
        正在读取指纹适配矩阵
      </div>
    )
  }
  const versionText = report.chromeVersion ? `Chrome ${report.chromeVersion}` : '内核版本未知'
  const rows = report.rows || []
  return (
    <div className="mt-4 rounded-lg border border-[var(--color-border)] overflow-hidden">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-1 px-3 py-2 border-b border-[var(--color-border)] bg-[var(--color-bg-hover)]">
        <div className="text-sm font-medium text-[var(--color-text-primary)]">版本适配矩阵</div>
        <div className="text-xs text-[var(--color-text-muted)]">
          {versionText} · 配置 {report.rawArgs?.length || 0} 项 · 运行 {report.launchArgs?.length || 0} 项
        </div>
      </div>
      {report.warnings?.length > 0 && (
        <div className="px-3 py-2 border-b border-[var(--color-border)] bg-amber-50 text-xs text-amber-700 space-y-1">
          {report.warnings.map((warning, index) => <div key={`${warning}-${index}`}>{warning}</div>)}
        </div>
      )}
      {rows.length > 0 ? (
        <div>
          {rows.map((row, index) => <FingerprintMatrixRow key={`${row.capability}-${row.inputArg}-${index}`} row={row} />)}
        </div>
      ) : (
        <div className="px-3 py-2 text-sm text-[var(--color-text-muted)]">没有需要转换的指纹参数</div>
      )}
    </div>
  )
}

const capabilitySupportLabels: Record<string, string> = {
  supported: '✓',
  supported_measured: '✓',
  supported_documented: '✓',
  supported_policy: '✓',
  unsupported: '✗',
  unsupported_measured: '✗',
  unsupported_documented: '✗',
  unsupported_policy: '✗',
  converted: '转',
  unknown: '?',
}

const capabilityEvidenceLabels: Record<string, string> = {
  supported: '实测',
  supported_measured: '实测',
  unsupported: '实测',
  unsupported_measured: '实测',
  supported_documented: '文档',
  unsupported_documented: '文档',
  supported_policy: '策略',
  unsupported_policy: '策略',
  unknown: '未验证',
}

function capabilitySupportClass(status: string) {
  if (status === 'supported' || status === 'supported_measured') return 'text-emerald-600'
  if (status === 'unsupported' || status === 'unsupported_measured') return 'text-rose-600'
  if (status === 'supported_documented' || status === 'unsupported_documented') return 'text-blue-600'
  if (status === 'converted') return 'text-amber-600'
  return 'text-slate-400'
}

function FingerprintCapabilityTableReport({ table }: { table: BrowserFingerprintCapabilityTable | null }) {
  if (!table) {
    return (
      <div className="mt-4 rounded-lg border border-[var(--color-border)] px-3 py-2 text-sm text-[var(--color-text-muted)]">
        正在读取内核能力表
      </div>
    )
  }
  const versions = table.versions || []
  if (versions.length === 0) {
    return (
      <div className="mt-4 rounded-lg border border-[var(--color-border)] px-3 py-2 text-sm text-[var(--color-text-muted)]">
        {table.warnings?.[0] || '暂无能力表数据'}
      </div>
    )
  }
  const currentVersion = versions.find((version) => version.key === table.currentVersionKey)
  return (
    <div className="mt-4 rounded-lg border border-[var(--color-border)] overflow-hidden">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-1 px-3 py-2 border-b border-[var(--color-border)] bg-[var(--color-bg-hover)]">
        <div className="text-sm font-medium text-[var(--color-text-primary)]">内核能力表</div>
        <div className="text-xs text-[var(--color-text-muted)]">
          当前内核：{currentVersion ? currentVersion.label : '未识别'} · 更新 {table.updatedAt || '-'}
        </div>
      </div>
      {(table.notes?.length > 0 || table.warnings?.length > 0) && (
        <div className="px-3 py-2 border-b border-[var(--color-border)] bg-amber-50 text-xs text-amber-700 space-y-1">
          {table.notes?.map((note, index) => <div key={`note-${index}`}>{note}</div>)}
          {table.warnings?.map((warning, index) => <div key={`warning-${index}`}>{warning}</div>)}
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-[var(--color-border)] bg-[var(--color-bg-hover)] text-xs text-[var(--color-text-muted)]">
              <th className="px-3 py-2 text-left font-medium min-w-[220px]">参数</th>
              {versions.map((version) => (
                <th
                  key={version.key}
                  className={`px-3 py-2 text-center font-medium ${version.key === table.currentVersionKey ? 'text-[var(--color-text-primary)]' : ''}`}
                >
                  {version.label}
                  {version.key === table.currentVersionKey && <div className="text-[12px] font-normal">当前</div>}
                  {version.key !== table.currentVersionKey && version.source && <div className="text-[12px] font-normal">{version.source}</div>}
                </th>
              ))}
              <th className="px-3 py-2 text-left font-medium min-w-[240px]">说明</th>
            </tr>
          </thead>
          <tbody>
            {table.groups.map((group) => (
              <Fragment key={group.key}>
                <tr className="border-b border-[var(--color-border)] bg-[var(--color-bg-hover)]">
                  <td colSpan={versions.length + 2} className="px-3 py-1.5 text-xs font-medium text-[var(--color-text-secondary)]">{group.label}</td>
                </tr>
                {group.items.map((item) => (
                  <tr key={item.arg} className="border-b border-[var(--color-border)] last:border-b-0">
                    <td className="px-3 py-2">
                      <div className="text-[var(--color-text-primary)]">{item.label}</div>
                      <div className="font-mono text-xs break-all text-[var(--color-text-muted)]" title={item.sample || item.arg}>{item.arg}</div>
                    </td>
                    {versions.map((version) => {
                      const status = item.support?.[version.key] || 'unknown'
                      return (
                        <td
                          key={version.key}
                          className={`px-3 py-2 text-center align-top ${version.key === table.currentVersionKey ? 'bg-[var(--color-bg-hover)]' : ''}`}
                        >
                          <span className={`text-base font-semibold ${capabilitySupportClass(status)}`}>{capabilitySupportLabels[status] || '?'}</span>
                          {capabilityEvidenceLabels[status] && (
                            <div className="mt-1 text-[12px] text-[var(--color-text-muted)]">{capabilityEvidenceLabels[status]}</div>
                          )}
                          {status === 'converted' && item.runtimeArg && (
                            <div className="mt-1 font-mono text-[12px] break-all text-[var(--color-text-muted)]">{item.runtimeArg}</div>
                          )}
                        </td>
                      )
                    })}
                    <td className="px-3 py-2 text-xs text-[var(--color-text-secondary)]">{item.note || '-'}</td>
                  </tr>
                ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      <div className="px-3 py-2 border-t border-[var(--color-border)] text-xs text-[var(--color-text-muted)]">
        <span className="text-emerald-600">✓</span> 实测生效 · <span className="text-rose-600">✗</span> 实测无效 · <span className="text-blue-600">✓/✗</span> 文档明确 · <span className="text-slate-400">✓/✗</span> 策略推断 · <span className="text-amber-600">转</span> 自动转换 · <span className="text-slate-400">?</span> 未验证
      </div>
    </div>
  )
}

function resolvePoolProxySelection(
  proxyId: string,
  proxyConfig: string,
  proxies: BrowserProxy[],
  allowDirectFallback = false,
): { mode: Exclude<ProxySourceMode, 'dynamic'>; proxyId: string; proxyConfig: string } {
  const normalizedProxyId = proxyId.trim()
  if (normalizedProxyId) {
    const matchedByID = proxies.find((proxy) => proxy.proxyId.trim() === normalizedProxyId)
    if (matchedByID?.proxyId) {
      return { mode: 'fixed', proxyId: matchedByID.proxyId, proxyConfig: '' }
    }
    return { mode: 'fixed', proxyId: normalizedProxyId, proxyConfig: '' }
  }

  const rawProxyConfig = proxyConfig.trim()
  const normalizedConfig = rawProxyConfig.toLowerCase()
  if (normalizedConfig) {
    const matchedByConfig = proxies.find((proxy) => (proxy.proxyConfig || '').trim().toLowerCase() === normalizedConfig)
    if (matchedByConfig?.proxyId) {
      return { mode: 'fixed', proxyId: matchedByConfig.proxyId, proxyConfig: '' }
    }
    // 从未绑定过池节点、只有配置快照：按本地代理配置原样展示，不改写。
    return { mode: 'local', proxyId: '', proxyConfig: rawProxyConfig }
  }

  // 未配置代理：不注入直连，交给用户显式选择。仅新建实例允许用直连作为初始默认值。
  if (!allowDirectFallback) {
    return { mode: 'fixed', proxyId: '', proxyConfig: '' }
  }
  const directProxy = proxies.find((proxy) => proxy.proxyId === directProxyID)
  return { mode: 'fixed', proxyId: directProxy?.proxyId || '', proxyConfig: '' }
}

function resolveProfileProxySelection(
  mode: string | undefined,
  proxyId: string,
  proxyConfig: string,
  proxyGroupName: string | undefined,
  proxies: BrowserProxy[],
): { mode: ProxySourceMode; proxyId: string; proxyConfig: string; proxyGroupName: string } {
  if (mode?.trim().toLowerCase() === 'dynamic') {
    return { mode: 'dynamic', proxyId: '', proxyConfig: '', proxyGroupName: (proxyGroupName || '').trim() }
  }
  if (mode?.trim().toLowerCase() === 'local') {
    return { mode: 'local', proxyId: '', proxyConfig: proxyConfig.trim(), proxyGroupName: '' }
  }
  const resolved = resolvePoolProxySelection(proxyId, proxyConfig, proxies)
  return { ...resolved, proxyGroupName: '' }
}

export function BrowserEditPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const isCreate = id === 'new'
  const [formData, setFormData] = useState<BrowserProfileEditForm>({
    profileName: '',
    userDataDir: '',
    coreId: '',
    restoreLastSession: '',
    fingerprintArgs: [],
    proxyMode: 'fixed',
    proxyId: directProxyID,
    proxyConfig: '',
    proxyGroupName: '',
    memoryLimitMb: 0,
    launchArgs: [],
    lastLaunchArgs: [],
    tags: [],
    keywords: [],
    groupId: '',
  })
  const [cores, setCores] = useState<BrowserCore[]>([])
  const [proxies, setProxies] = useState<BrowserProxy[]>([])
  const [groups, setGroups] = useState<BrowserGroup[]>([])
  const [launchArgsText, setLaunchArgsText] = useState('')
  const [allTags, setAllTags] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const [proxyPickerOpen, setProxyPickerOpen] = useState(false)
  const [proxyMode, setProxyMode] = useState<ProxySourceMode>('fixed')
  const [isDirty, setIsDirty] = useState(false)
  const [leaveConfirm, setLeaveConfirm] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [nameError, setNameError] = useState('')
  const [locationResolving, setLocationResolving] = useState(false)
  const [locationResult, setLocationResult] = useState<ProxyLocationResolveResult | null>(null)
  const [fingerprintPageOpening, setFingerprintPageOpening] = useState(false)
  const [fingerprintMatrix, setFingerprintMatrix] = useState<BrowserFingerprintCapabilityReport | null>(null)
  const [fingerprintMatrixOpen, setFingerprintMatrixOpen] = useState(false)
  const [capabilityTable, setCapabilityTable] = useState<BrowserFingerprintCapabilityTable | null>(null)
  const [launchArgsOpen, setLaunchArgsOpen] = useState(false)
  const [launchArgsHelpOpen, setLaunchArgsHelpOpen] = useState(false)

  useEffect(() => {
    const loadData = async () => {
      const [coreList, proxyList, tagList, groupList, settings] = await Promise.all([
        fetchBrowserCores(),
        fetchBrowserProxies(),
        fetchAllTags(),
        fetchGroups(),
        fetchBrowserSettings(),
      ])
      const resolvedDefaultLaunchArgs = resolveDefaultLaunchArgs(settings.defaultLaunchArgs || [])
      setCores(coreList)
      setProxies(proxyList)
      setAllTags(tagList)
      setGroups(groupList)

      if (isCreate) {
        const resolved = resolvePoolProxySelection('', '', proxyList, true)
        setProxyMode('fixed')
        setFormData((prev) => ({
          ...prev,
          proxyMode: 'fixed',
          proxyId: resolved.proxyId,
          proxyConfig: '',
          proxyGroupName: '',
          restoreLastSession: '',
          fingerprintArgs: withAdaptiveDefaultWindowSize(settings.defaultFingerprintArgs || []),
        }))
        setLaunchArgsText(resolvedDefaultLaunchArgs.join('\n'))
        return
      }
      const list = await fetchBrowserProfiles()
      const current = list.find(item => item.profileId === id)
      if (!current) return
      const currentLaunchArgs = normalizeLaunchArgs(current.launchArgs)
      const normalizedCoreId = !current.coreId || current.coreId.toLowerCase() === 'default'
        ? ''
        : current.coreId
      const resolvedProxy = resolveProfileProxySelection(current.proxyMode, current.proxyId || '', current.proxyConfig || '', current.proxyGroupName, proxyList)
      setProxyMode(resolvedProxy.mode)
      setFormData({
        profileName: current.profileName,
        userDataDir: current.userDataDir,
        coreId: normalizedCoreId,
        restoreLastSession: current.restoreLastSession || '',
        fingerprintArgs: current.fingerprintArgs,
        proxyMode: resolvedProxy.mode,
        proxyId: resolvedProxy.proxyId,
        proxyConfig: resolvedProxy.proxyConfig,
        proxyGroupName: resolvedProxy.proxyGroupName,
        memoryLimitMb: current.memoryLimitMb || 0,
        launchArgs: currentLaunchArgs,
        lastLaunchArgs: current.lastLaunchArgs || [],
        tags: current.tags,
        keywords: current.keywords || [],
        groupId: current.groupId || '',
      })
      setLaunchArgsText(currentLaunchArgs.join('\n'))
    }
    loadData()
  }, [id, isCreate])

  const fingerprintArgsKey = formData.fingerprintArgs.join('\n')

  useEffect(() => {
    let cancelled = false
    const loadMatrix = async () => {
      try {
        const report = await fetchBrowserProfileFingerprintMatrix(isCreate ? '' : id || '', formData.coreId, formData.fingerprintArgs)
        if (!cancelled) setFingerprintMatrix(report)
      } catch {
        if (!cancelled) setFingerprintMatrix(null)
      }
    }
    loadMatrix()
    return () => { cancelled = true }
  }, [id, isCreate, formData.coreId, fingerprintArgsKey])

  useEffect(() => {
    let cancelled = false
    const loadCapabilityTable = async () => {
      try {
        const table = await fetchBrowserFingerprintCapabilityTable(isCreate ? '' : id || '', formData.coreId)
        if (!cancelled) setCapabilityTable(table)
      } catch {
        if (!cancelled) setCapabilityTable(null)
      }
    }
    loadCapabilityTable()
    return () => { cancelled = true }
  }, [id, isCreate, formData.coreId])

  const handleChange = (field: keyof BrowserProfileInput, value: string | string[] | number | boolean) => {
    setIsDirty(true)
    if (field === 'profileName' && nameError) {
      setNameError('')
    }
    setFormData(prev => {
      if (field === 'proxyId') {
        return { ...prev, proxyId: typeof value === 'string' ? value : '' }
      }
      return { ...prev, [field]: value }
    })
  }

  const handleProxyModeChange = (mode: ProxySourceMode) => {
    setIsDirty(true)
    setProxyMode(mode)
    setLocationResult(null)
    setFormData(prev => ({
      ...prev,
      proxyMode: mode,
      proxyId: mode === 'fixed' ? prev.proxyId || directProxyID : '',
      proxyConfig: mode === 'local' ? prev.proxyConfig : '',
    }))
  }

  const handleSave = async () => {
    if (!formData.profileName.trim()) {
      setNameError('请输入实例名称')
      document.getElementById('profile-name-input')?.focus()
      return
    }
    setNameError('')
    const resolvedProxyId = proxyMode === 'fixed' ? (formData.proxyId || '').trim() : ''
    const resolvedProxyConfig = proxyMode === 'local' ? (formData.proxyConfig || '').trim() : ''
    if (proxyMode === 'local' && !resolvedProxyConfig) {
      setSaveError('请输入本地代理地址')
      return
    }

    const payload: BrowserProfileInput = {
      profileName: formData.profileName,
      userDataDir: formData.userDataDir,
      coreId: formData.coreId,
      restoreLastSession: formData.restoreLastSession || '',
      fingerprintArgs: formData.fingerprintArgs,
      proxyMode,
      tags: formData.tags,
      keywords: formData.keywords,
      groupId: formData.groupId,
      proxyId: resolvedProxyId,
      proxyConfig: resolvedProxyConfig,
      proxyGroupName: proxyMode === 'dynamic' ? (formData.proxyGroupName || '').trim() : '',
      memoryLimitMb: Math.max(0, Math.floor(Number(formData.memoryLimitMb) || 0)),
      launchArgs: normalizeLaunchArgs(launchArgsText.split('\n')),
    }
    const fingerprintValidation = validateFingerprintArgs(payload.fingerprintArgs)
    if (!fingerprintValidation.valid) {
      setSaveError(fingerprintValidation.issues.filter(issue => issue.level === 'error').map(issue => issue.message).join('\n'))
      return
    }
    if (proxyMode === 'fixed' && !resolvedProxyId) {
      // 不允许静默兜底直连：显式提示用户选择代理（直连需用户主动选择"直连"选项）
      setSaveError('请选择一个代理（或显式选择直连）后再保存')
      return
    }

    setSaving(true)
    try {
      if (proxyMode !== 'dynamic') {
        const validation = await validateProxyConfig(payload.proxyConfig, payload.proxyId)
        if (!validation.supported) {
          setSaveError(validation.errorMsg || '代理配置无效')
          return
        }
      }
      if (isCreate) {
        await createBrowserProfile(payload)
        toast.success('实例已创建')
      } else if (id) {
        await updateBrowserProfile(id, payload)
        toast.success('实例已更新')
      }
      setIsDirty(false)
      navigate('/browser/list')
    } catch (error: any) {
      setSaveError(typeof error === 'string' ? error : error?.message || '保存失败')
    } finally {
      setSaving(false)
    }
  }

  const handleBack = () => {
    if (isDirty) { setLeaveConfirm(true) } else { navigate('/browser/list') }
  }

  const handleApplyProxyLocation = async () => {
    if (proxyMode !== 'fixed' || !formData.proxyId || formData.proxyId === directProxyID) {
      toast.error('请选择代理池中的非直连节点')
      return
    }
    setLocationResolving(true)
    setLocationResult(null)
    try {
      const result = await browserProxyResolveLocation(formData.proxyId)
      setLocationResult(result)
      if (!result.ok || !result.lang || !result.timezone) {
        toast.error(result.error || '无法根据代理 IP 匹配定位')
        return
      }
      const nextArgs = applyLocaleToFingerprintArgs(formData.fingerprintArgs, result.lang, result.timezone)
      handleChange('fingerprintArgs', nextArgs)
      toast.success(`已设置 ${result.lang} / ${result.timezone}`)
    } catch (error: unknown) {
      toast.error((error as Error)?.message || '代理定位失败')
    } finally {
      setLocationResolving(false)
    }
  }

  const handleOpenFingerprintPage = async () => {
    if (isCreate || !id) {
      toast.warning('请先保存实例，再打开检测页')
      return
    }
    if (isDirty) {
      toast.warning('当前有未保存修改，请先保存后再检测')
      return
    }
    setFingerprintPageOpening(true)
    try {
      const profile = await openBrowserFingerprintCheck(id)
      if (profile?.lastLaunchArgs) {
        setFormData(prev => ({ ...prev, lastLaunchArgs: profile.lastLaunchArgs || [] }))
      }
      toast.success('已在目标浏览器打开指纹检测页')
    } catch (error: unknown) {
      toast.error((error as Error)?.message || '打开指纹检测页失败')
    } finally {
      setFingerprintPageOpening(false)
    }
  }

  const defaultCore = cores.find(c => c.isDefault)
  const dynamicProxyGroups = Array.from(new Set([
    ...proxies.map(proxy => (proxy.groupName || '').trim()),
    (formData.proxyGroupName || '').trim(),
  ].filter(Boolean)))
    .sort((left, right) => left.localeCompare(right, 'zh-CN'))

  const handleOpenUserDataDir = async () => {
    if (!formData.userDataDir.trim()) {
      toast.error('请先输入用户数据目录')
      return
    }
    try {
      await openUserDataDir(formData.userDataDir)
    } catch (error: unknown) {
      toast.error((error as Error)?.message || '打开目录失败')
    }
  }

  const handleProxyListUpdated = (nextProxies: BrowserProxy[]) => {
    setProxies(nextProxies)
  }

  const handleProxyDeleted = (deletedProxyId: string, nextProxies: BrowserProxy[]) => {
    setProxies(nextProxies)
    if (formData.proxyId !== deletedProxyId) {
      return
    }
    // 不自动改选直连：保留原 ID，表单会显示「绑定已失效」，保存时后端也会明确报错。
    toast.error('该实例绑定的代理已被删除，请重新选择代理（不会自动改为直连）')
  }

  return (
    <div className="w-full max-w-[1080px] space-y-5 animate-fade-in">
      <PageHeader
        title={isCreate ? '新建实例' : '编辑实例'}
        actions={(
          <>
            <Button variant="secondary" onClick={handleBack}>返回列表</Button>
            <Button onClick={handleSave} loading={saving}>保存实例</Button>
          </>
        )}
      />

      <Card title="基础配置">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <FormItem label="实例名称" required error={nameError || undefined}>
            <Input
              id="profile-name-input"
              value={formData.profileName}
              onChange={e => handleChange('profileName', e.target.value)}
              placeholder="请输入实例名称"
              error={Boolean(nameError)}
            />
          </FormItem>
          <FormItem label="用户数据目录（留空自动生成）">
            <div className="flex items-center gap-2">
              <Input
                value={formData.userDataDir}
                onChange={e => handleChange('userDataDir', e.target.value)}
                placeholder="留空自动生成"
                className="flex-1 min-w-0"
              />
              <Button variant="secondary" size="icon-md" onClick={handleOpenUserDataDir} title="在资源管理器中打开">
                <FolderOpen className="w-4 h-4" />
              </Button>
            </div>
          </FormItem>
          <FormItem label="内核">
            <Select
              value={formData.coreId}
              onChange={e => handleChange('coreId', e.target.value)}
              options={
                cores.length > 0 ? [
                  { value: '', label: defaultCore ? `使用默认 (${defaultCore.coreName})` : '使用默认内核' },
                  ...cores.map(c => ({ value: c.coreId, label: c.coreName })),
                ] : [
                  { value: '', label: '暂无内核，请添加内核' }
                ]
              }
            />
          </FormItem>
          <FormItem label="历史标签">
            <Select
              value={formData.restoreLastSession || ''}
              onChange={e => handleChange('restoreLastSession', e.target.value)}
              options={RESTORE_LAST_SESSION_OPTIONS}
            />
          </FormItem>
          <FormItem label="最大内存 MB">
            <Input
              type="number"
              min="0"
              step="128"
              value={String(formData.memoryLimitMb || 0)}
              onChange={e => handleChange('memoryLimitMb', Math.max(0, Math.floor(Number(e.target.value) || 0)))}
              placeholder="0 表示不限制"
            />
          </FormItem>
          <FormItem label="标签">
            <TagInput
              value={formData.tags}
              onChange={tags => handleChange('tags', tags)}
              suggestions={allTags}
              placeholder="输入标签后按回车，支持从已有标签选择"
            />
          </FormItem>
          <FormItem label="分组">
            <GroupSelector
              groups={groups}
              value={formData.groupId || ''}
              onChange={groupId => handleChange('groupId', groupId)}
              placeholder="未分组"
              className="w-full"
            />
          </FormItem>
        </div>
      </Card>

      <Card title="代理与定位">
        <div className="grid grid-cols-1 lg:grid-cols-[156px_minmax(0,1fr)] gap-4 items-start">
          <FormItem label="代理策略">
            <BrowserEditSelect
              label="代理策略"
              value={proxyMode}
              onChange={value => handleProxyModeChange(value as ProxySourceMode)}
              options={[
                { value: 'fixed', label: '固定代理' },
                { value: 'dynamic', label: '动态代理' },
                { value: 'local', label: '本地代理' },
              ]}
            />
          </FormItem>
          {proxyMode === 'dynamic' ? (
            <FormItem label="代理池分组">
              <BrowserEditSelect
                label="代理池分组"
                value={formData.proxyGroupName || ''}
                onChange={value => handleChange('proxyGroupName', value)}
                options={[
                  { value: '', label: '全部代理分组' },
                  ...dynamicProxyGroups.map(groupName => ({ value: groupName, label: groupName })),
                  ...(formData.proxyGroupName && !dynamicProxyGroups.includes(formData.proxyGroupName.trim())
                    ? [{ value: formData.proxyGroupName, label: `已保存：${formData.proxyGroupName}` }]
                    : []),
                ]}
              />
            </FormItem>
          ) : proxyMode === 'fixed' ? (
            <FormItem label="代理地址选择">
              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                <BrowserEditSelect
                  label="代理地址选择"
                  value={formData.proxyId}
                  onChange={value => { handleChange('proxyId', value); setLocationResult(null) }}
                  options={[
                    ...(proxies.length > 0
                      ? proxies.map(p => ({
                          value: p.proxyId,
                          label: (p.proxyConfig || '').trim().toLowerCase().startsWith('chain://')
                            ? `[代理链] ${p.proxyName || p.proxyId}`
                            : (p.proxyName || p.proxyId),
                        }))
                      : [{ value: '', label: '暂无代理，请先到代理池创建' }]),
                    ...(formData.proxyId.trim()
                      && formData.proxyId !== directProxyID
                      && !proxies.some(p => p.proxyId === formData.proxyId)
                      ? [{
                          value: formData.proxyId,
                          label: `⚠ 绑定已失效：${formData.proxyId}（代理池中不存在，请重新选择，启动会失败而非直连）`,
                        }]
                      : []),
                  ]}
                  className="flex-1 min-w-0"
                />
                <Button variant="secondary" size="icon-md" onClick={() => setProxyPickerOpen(true)} title="按分组选择代理">
                  <Layers className="w-4 h-4" />
                </Button>
                <Button
                  variant="secondary"
                  onClick={handleApplyProxyLocation}
                  loading={locationResolving}
                  disabled={!formData.proxyId || formData.proxyId === directProxyID}
                >
                  按代理匹配定位
                </Button>
              </div>
              {locationResult && (
                <div className="mt-2 text-xs text-[var(--color-text-muted)]">
                  {locationResult.ok
                    ? `出口 ${locationResult.ip || '-'} · ${[locationResult.country, locationResult.region, locationResult.city].filter(Boolean).join(' / ') || '-'} · ${locationResult.lang} · ${locationResult.timezone}${locationResult.timezoneSource && locationResult.timezoneSource !== 'ip' ? `（${locationResult.timezoneSource === 'city' ? '城市推断' : '国家推断'}）` : ''}`
                    : locationResult.error || '未匹配到定位'}
                </div>
              )}
            </FormItem>
          ) : (
            <FormItem label="本地代理地址" hint="支持 http://、https://、socks5://">
              <Input
                value={formData.proxyConfig}
                onChange={e => handleChange('proxyConfig', e.target.value)}
                placeholder="http://127.0.0.1:7890"
              />
            </FormItem>
          )}
        </div>
        {proxyMode === 'dynamic' && (
          <p className="mt-2 text-xs text-[var(--color-text-muted)]">
            启动时按测速结果依次尝试所选分组中的有效节点。
          </p>
        )}
      </Card>

      <ProxyPickerModal
        open={proxyPickerOpen}
        currentProxyId={formData.proxyId}
        onSelect={proxy => { handleChange('proxyId', proxy.proxyId); setLocationResult(null) }}
        onProxyListUpdated={handleProxyListUpdated}
        onProxyDeleted={handleProxyDeleted}
        onClose={() => setProxyPickerOpen(false)}
      />

      <Card
        title="指纹配置"
        actions={(
          <>
            <Button
              type="button"
              variant="secondary"
              size="icon-sm"
              onClick={() => setFingerprintMatrixOpen(true)}
              title="查看内核能力表"
              aria-label="查看内核能力表"
            >
              <HelpCircle className="w-4 h-4" />
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={handleOpenFingerprintPage}
              loading={fingerprintPageOpening}
              disabled={isCreate}
            >
              浏览器内检测
            </Button>
          </>
        )}
      >
        <FingerprintPanel
          value={formData.fingerprintArgs}
          onChange={args => handleChange('fingerprintArgs', args)}
        />
      </Card>

      <Card padding="none">
        <div className="flex items-center justify-between px-5 py-3.5 hover:bg-[#F9FAFB] transition-colors">
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              className="inline-flex items-center gap-2 text-left text-[15px] font-semibold tracking-tight text-[var(--color-text-primary)]"
              aria-expanded={launchArgsOpen}
              onClick={() => setLaunchArgsOpen(current => !current)}
            >
              <span>高级启动参数</span>
            </button>
            <button
              type="button"
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-bg-muted)] hover:text-[var(--color-text-primary)]"
              onClick={() => setLaunchArgsHelpOpen(true)}
              aria-label="查看高级启动参数说明"
              title="查看高级启动参数说明"
            >
              <HelpCircle className="h-4 w-4" />
            </button>
          </div>
          <button
            type="button"
            aria-expanded={launchArgsOpen}
            aria-label={launchArgsOpen ? '收起高级启动参数' : '展开高级启动参数'}
            onClick={() => setLaunchArgsOpen(current => !current)}
            className="p-1 text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]"
          >
            {launchArgsOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
        </div>
        {launchArgsOpen && (
          <div className="space-y-3 px-4 pb-4 border-t border-[var(--color-border-muted)] pt-3">
            <Textarea
              value={launchArgsText}
              onChange={e => { setLaunchArgsText(e.target.value); setIsDirty(true) }}
              rows={6}
              placeholder="--disable-sync"
            />
            {!isCreate && formData.lastLaunchArgs && formData.lastLaunchArgs.length > 0 && (
              <div className="rounded-lg border border-[var(--color-border)] overflow-hidden">
                <div className="px-3 py-2 text-xs font-medium text-[var(--color-text-muted)] border-b border-[var(--color-border)]">上次实际启动参数</div>
                <Textarea
                  value={formData.lastLaunchArgs.join('\n')}
                  readOnly
                  rows={6}
                  className="border-0 rounded-none bg-[var(--color-bg-hover)] font-mono text-xs"
                />
              </div>
            )}
          </div>
        )}
      </Card>

      <Modal
        open={launchArgsHelpOpen}
        onClose={() => setLaunchArgsHelpOpen(false)}
        title="高级启动参数说明"
        width="920px"
        footer={<Button variant="secondary" onClick={() => setLaunchArgsHelpOpen(false)}>关闭</Button>}
      >
        <div className="rounded-lg border border-[var(--color-border)] overflow-hidden">
          <div className="grid grid-cols-[220px_minmax(0,1fr)_minmax(180px,0.7fr)] gap-3 px-3 py-2 text-xs font-medium text-[var(--color-text-muted)] border-b border-[var(--color-border)] bg-[var(--color-bg-hover)]">
            <div>参数</div>
            <div>含义</div>
            <div>示例</div>
          </div>
          {[
            ['--disable-sync', '关闭 Chrome 同步，减少账号和同步服务干扰。', '--disable-sync'],
            ['--no-first-run', '跳过首次运行向导，启动更干净。', '--no-first-run'],
            ['--start-maximized', '启动后最大化窗口；会影响窗口大小检测口径。', '--start-maximized'],
            ['--disable-background-networking', '减少后台网络请求；可能影响部分 Chrome 服务。', '--disable-background-networking'],
            ['--disable-features=<list>', '关闭指定 Chromium Feature；仅在明确知道影响时使用。', '--disable-features=Translate'],
            ['--enable-features=<list>', '开启指定 Chromium Feature；仅在明确知道影响时使用。', '--enable-features=NetworkService'],
            ['不建议手填', '指纹、代理、用户数据目录属于托管参数，会由页面配置和后端启动流程生成；--remote-debugging-port 已默认禁用并自动剥离。', '--user-data-dir / --proxy-server / --remote-debugging-port'],
            ['上次实际启动参数', '只读记录，展示最终启动 Chrome 的完整参数，可用于排查后端自动补齐内容。', '下方只读区域'],
          ].map(([arg, meaning, example]) => (
            <div key={arg} className="grid grid-cols-[220px_minmax(0,1fr)_minmax(180px,0.7fr)] gap-3 px-3 py-2 text-xs border-b last:border-b-0 border-[var(--color-border)]">
              <code className="break-all text-[var(--color-text-primary)]">{arg}</code>
              <div className="text-[var(--color-text-secondary)]">{meaning}</div>
              <code className="break-all text-[var(--color-text-muted)]">{example}</code>
            </div>
          ))}
        </div>
      </Modal>

      <ConfirmModal
        open={leaveConfirm}
        onClose={() => setLeaveConfirm(false)}
        onConfirm={() => navigate('/browser/list')}
        title="放弃未保存的更改？"
        content="当前页面有未保存的修改，离开后将丢失这些更改。"
        confirmText="放弃并离开"
        cancelText="继续编辑"
        danger
      />

      <Modal
        open={fingerprintMatrixOpen}
        onClose={() => setFingerprintMatrixOpen(false)}
        title="内核能力表"
        width="1100px"
        footer={<Button variant="secondary" onClick={() => setFingerprintMatrixOpen(false)}>关闭</Button>}
      >
        <FingerprintCapabilityTableReport table={capabilityTable} />
        <FingerprintMatrixReport report={fingerprintMatrix} />
      </Modal>

      <Modal
        open={!!saveError}
        onClose={() => setSaveError('')}
        title="保存失败"
        width="420px"
        footer={<Button onClick={() => setSaveError('')}>知道了</Button>}
      >
        <div className="text-[var(--color-text-secondary)]">{saveError}</div>
      </Modal>
    </div>
  )
}
