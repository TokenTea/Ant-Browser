import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { ChevronDown, ChevronUp, FolderOpen, HelpCircle, Layers, RotateCcw, Save, Shield, ShieldCheck } from 'lucide-react'
import { Button, Card, ConfirmModal, FormItem, Input, Modal, PageHeader, Select, Textarea, Tooltip, toast } from '../../../shared/components'
import { extractErrorMessage } from '../../../shared/utils/errors'
import { useLayoutStore } from '../../../store/layoutStore'
import type { BrowserCore, BrowserCoreExtended, BrowserFingerprintCapabilityReport, BrowserFingerprintCapabilityRow, BrowserFingerprintCapabilityTable, BrowserGroup, BrowserProfile, BrowserProfileInput, BrowserProxy, ProxyIPHealthResult, ProxyLocationResolveResult } from '../types'
import { browserProxyResolveLocation, createBrowserProfile, fetchAllTags, fetchBrowserCores, fetchBrowserFingerprintCapabilityTable, fetchBrowserProfileFingerprintMatrix, fetchBrowserProfiles, fetchBrowserProxies, fetchBrowserSettings, fetchCoreExtendedInfo, fetchGroups, openBrowserFingerprintCheck, openBrowserFingerprintCheckOffline, openUserDataDir, updateBrowserProfile, validateProxyConfig } from '../api'
import { FingerprintPanel } from '../components/FingerprintPanel'
import { applyLocaleToFingerprintArgs, deserialize, validateFingerprintArgs, withAdaptiveDefaultWindowSize } from '../utils/fingerprintSerializer'
import { TagInput } from '../components/TagInput'
import { GroupSelector } from '../components/GroupSelector'
import { ProxyPickerModal } from '../components/ProxyPickerModal'
import { BrowserEditSelect } from '../components/BrowserEditSelect'

const fallbackLowLaunchArgs = ['--disable-sync', '--no-first-run']
const directProxyID = '__direct__'
const RESTORE_LAST_SESSION_OPTIONS = [
  { value: '', label: '跟随全局默认' },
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
  return normalized.length > 0 ? normalized : [...fallbackLowLaunchArgs]
}

interface EditDirtySnapshot {
  profileName: string
  userDataDir: string
  coreId: string
  restoreLastSession: string
  fingerprintArgs: string[]
  proxyMode: ProxySourceMode
  proxyId: string
  proxyConfig: string
  proxyGroupName: string
  memoryLimitMb: number
  launchArgs: string[]
  tags: string[]
  keywords: string[]
  groupId: string
}

function canonicalizeSetSlice(values?: string[]): string[] {
  const seen = new Set<string>()
  const output: string[] = []
  for (const raw of values || []) {
    const item = String(raw || '').trim()
    if (!item || seen.has(item)) continue
    seen.add(item)
    output.push(item)
  }
  return output.sort()
}

function canonicalizeFingerprintArg(arg: string): string {
  const trimmed = String(arg || '').trim()
  if (!trimmed) return ''
  const eqIndex = trimmed.indexOf('=')
  if (eqIndex > 0) {
    const key = trimmed.slice(0, eqIndex).toLowerCase()
    const val = trimmed.slice(eqIndex + 1)
    if (key === '--disable-spoofing') {
      const items = Array.from(new Set(val.split(',').map(item => item.trim().toLowerCase()).filter(Boolean))).sort()
      return items.length > 0 ? `--disable-spoofing=${items.join(',')}` : ''
    }
    return `${key}=${val}`
  }
  return trimmed.startsWith('--') ? trimmed.toLowerCase() : trimmed
}

function canonicalizeFingerprintArgs(args?: string[]): string[] {
  return (args || [])
    .map(canonicalizeFingerprintArg)
    .filter(Boolean)
    .sort()
}

function areStringArraysEqual(left: string[], right: string[]): boolean {
  if (left.length !== right.length) return false
  for (let i = 0; i < left.length; i += 1) {
    if (left[i] !== right[i]) return false
  }
  return true
}

function buildEditDirtySnapshot(
  form: Pick<BrowserProfileInput, 'profileName' | 'userDataDir' | 'coreId' | 'restoreLastSession' | 'fingerprintArgs' | 'proxyId' | 'proxyConfig' | 'proxyGroupName' | 'memoryLimitMb' | 'tags' | 'keywords' | 'groupId'>,
  mode: ProxySourceMode,
  launchArgsTextValue: string,
): EditDirtySnapshot {
  return {
    profileName: form.profileName || '',
    userDataDir: form.userDataDir || '',
    coreId: form.coreId || '',
    restoreLastSession: form.restoreLastSession || '',
    fingerprintArgs: canonicalizeFingerprintArgs(form.fingerprintArgs),
    proxyMode: mode,
    proxyId: mode === 'fixed' ? (form.proxyId || '').trim() : '',
    proxyConfig: mode === 'local' ? (form.proxyConfig || '').trim() : '',
    proxyGroupName: mode === 'dynamic' ? (form.proxyGroupName || '').trim() : '',
    memoryLimitMb: Math.max(0, Math.floor(Number(form.memoryLimitMb) || 0)),
    launchArgs: normalizeLaunchArgs(launchArgsTextValue.split('\n')),
    tags: canonicalizeSetSlice(form.tags),
    keywords: canonicalizeSetSlice(form.keywords),
    groupId: form.groupId || '',
  }
}

function areEditSnapshotsEqual(left: EditDirtySnapshot, right: EditDirtySnapshot): boolean {
  return left.profileName === right.profileName
    && left.userDataDir === right.userDataDir
    && left.coreId === right.coreId
    && left.restoreLastSession === right.restoreLastSession
    && left.proxyMode === right.proxyMode
    && left.proxyId === right.proxyId
    && left.proxyConfig === right.proxyConfig
    && left.proxyGroupName === right.proxyGroupName
    && left.memoryLimitMb === right.memoryLimitMb
    && left.groupId === right.groupId
    && areStringArraysEqual(left.fingerprintArgs, right.fingerprintArgs)
    && areStringArraysEqual(left.launchArgs, right.launchArgs)
    && areStringArraysEqual(left.tags, right.tags)
    && areStringArraysEqual(left.keywords, right.keywords)
}

function hasRestartRequiredChanges(left: EditDirtySnapshot, right: EditDirtySnapshot): boolean {
  return left.coreId !== right.coreId
    || left.restoreLastSession !== right.restoreLastSession
    || left.proxyMode !== right.proxyMode
    || left.proxyId !== right.proxyId
    || left.proxyConfig !== right.proxyConfig
    || left.proxyGroupName !== right.proxyGroupName
    || left.memoryLimitMb !== right.memoryLimitMb
    || !areStringArraysEqual(left.fingerprintArgs, right.fingerprintArgs)
    || !areStringArraysEqual(left.launchArgs, right.launchArgs)
}

function extractLangRegionCode(lang?: string): string {
  const parts = (lang || '').trim().split(/[-_]/)
  for (let i = parts.length - 1; i >= 1; i -= 1) {
    const token = parts[i].trim()
    if (/^[a-zA-Z]{2}$/.test(token)) {
      return token.toUpperCase()
    }
  }
  return ''
}

function extractRawHealthMeta(proxy: BrowserProxy | undefined): { countryCode: string; timezone: string; countryLabel: string; ip: string } | null {
  const rawJson = (proxy?.lastIPHealthJson || '').trim()
  if (!rawJson) return null
  try {
    const parsed = JSON.parse(rawJson) as ProxyIPHealthResult & { rawData?: Record<string, unknown> }
    if (!parsed?.ok) return null
    const rawData = parsed.rawData || {}
    const codeCandidate = String(rawData.countryCode || rawData.country_code || rawData.countryISO || rawData.country_iso_code || rawData.cc || '').trim().toUpperCase()
    const nestedLoc = (rawData.location || rawData.geo || rawData.geolocation) as Record<string, unknown> | undefined
    const tzCandidate = String(
      rawData.timezone || rawData.timeZone || rawData.time_zone
      || nestedLoc?.timezone || nestedLoc?.timeZone || nestedLoc?.time_zone
      || '',
    ).trim()
    const countryLabel = [codeCandidate, parsed.country].filter(Boolean).join(' / ') || parsed.country || ''
    return {
      countryCode: /^[A-Z]{2}$/.test(codeCandidate) ? codeCandidate : '',
      timezone: tzCandidate,
      countryLabel,
      ip: (parsed.ip || '').trim(),
    }
  } catch {
    return null
  }
}

const TIMEZONE_ALIAS_MAP: Record<string, string> = {
  'asia/saigon': 'asia/ho_chi_minh',
  'europe/kiev': 'europe/kyiv',
  'asia/calcutta': 'asia/kolkata',
}

function normalizeIanaTimezone(value: string): string {
  const lower = value.trim().toLowerCase()
  return TIMEZONE_ALIAS_MAP[lower] || lower
}

const MULTI_TIMEZONE_COUNTRY_TIMEZONES: Record<string, ReadonlySet<string>> = {
  US: new Set([
    'america/new_york',
    'america/detroit',
    'america/kentucky/louisville',
    'america/kentucky/monticello',
    'america/indiana/indianapolis',
    'america/indiana/vincennes',
    'america/indiana/winamac',
    'america/indiana/marengo',
    'america/indiana/petersburg',
    'america/indiana/vevay',
    'america/chicago',
    'america/indiana/tell_city',
    'america/indiana/knox',
    'america/menominee',
    'america/north_dakota/center',
    'america/north_dakota/new_salem',
    'america/north_dakota/beulah',
    'america/denver',
    'america/boise',
    'america/phoenix',
    'america/los_angeles',
    'america/anchorage',
    'america/juneau',
    'america/sitka',
    'america/metlakatla',
    'america/yakutat',
    'america/nome',
    'america/adak',
    'pacific/honolulu',
  ]),
  CA: new Set([
    'america/st_johns',
    'america/halifax',
    'america/glace_bay',
    'america/moncton',
    'america/goose_bay',
    'america/toronto',
    'america/nipigon',
    'america/thunder_bay',
    'america/iqaluit',
    'america/pangnirtung',
    'america/atikokan',
    'america/winnipeg',
    'america/rainy_river',
    'america/resolute',
    'america/rankin_inlet',
    'america/regina',
    'america/swift_current',
    'america/edmonton',
    'america/cambridge_bay',
    'america/yellowknife',
    'america/inuvik',
    'america/creston',
    'america/dawson_creek',
    'america/fort_nelson',
    'america/whitehorse',
    'america/dawson',
    'america/vancouver',
  ]),
  BR: new Set([
    'america/noronha',
    'america/belem',
    'america/fortaleza',
    'america/recife',
    'america/araguaina',
    'america/maceio',
    'america/bahia',
    'america/sao_paulo',
    'america/campo_grande',
    'america/cuiaba',
    'america/santarem',
    'america/porto_velho',
    'america/boa_vista',
    'america/manaus',
    'america/eirunepe',
    'america/rio_branco',
  ]),
  RU: new Set([
    'europe/kaliningrad',
    'europe/moscow',
    'europe/kirov',
    'europe/volgograd',
    'europe/astrakhan',
    'europe/saratov',
    'europe/ulyanovsk',
    'europe/samara',
    'asia/yekaterinburg',
    'asia/omsk',
    'asia/novosibirsk',
    'asia/barnaul',
    'asia/tomsk',
    'asia/novokuznetsk',
    'asia/krasnoyarsk',
    'asia/irkutsk',
    'asia/chita',
    'asia/yakutsk',
    'asia/khandyga',
    'asia/vladivostok',
    'asia/ust-nera',
    'asia/magadan',
    'asia/sakhalin',
    'asia/srednekolymsk',
    'asia/kamchatka',
    'asia/anadyr',
  ]),
  AU: new Set([
    'australia/lord_howe',
    'australia/hobart',
    'australia/melbourne',
    'australia/sydney',
    'australia/broken_hill',
    'australia/brisbane',
    'australia/lindeman',
    'australia/adelaide',
    'australia/darwin',
    'australia/perth',
    'australia/eucla',
  ]),
  MX: new Set([
    'america/mexico_city',
    'america/cancun',
    'america/merida',
    'america/monterrey',
    'america/matamoros',
    'america/mazatlan',
    'america/chihuahua',
    'america/ojinaga',
    'america/ciudad_juarez',
    'america/hermosillo',
    'america/tijuana',
    'america/bahia_banderas',
  ]),
  ID: new Set(['asia/jakarta', 'asia/pontianak', 'asia/makassar', 'asia/jayapura']),
  KZ: new Set(['asia/almaty', 'asia/qyzylorda', 'asia/qostanay', 'asia/aqtobe', 'asia/aqtau', 'asia/atyrau', 'asia/oral']),
  ES: new Set(['europe/madrid', 'africa/ceuta', 'atlantic/canary']),
  PT: new Set(['europe/lisbon', 'atlantic/madeira', 'atlantic/azores']),
  CL: new Set(['america/santiago', 'america/punta_arenas', 'pacific/easter']),
  EC: new Set(['america/guayaquil', 'pacific/galapagos']),
  NZ: new Set(['pacific/auckland', 'pacific/chatham']),
  MY: new Set(['asia/kuala_lumpur', 'asia/kuching']),
  CN: new Set(['asia/shanghai', 'asia/urumqi', 'asia/chongqing', 'asia/harbin']),
}

function buildEditConsistencyNotices(
  proxyMode: ProxySourceMode,
  proxyId: string,
  proxyConfig: string,
  profileId: string | undefined,
  fingerprintArgs: string[],
  proxies: BrowserProxy[],
  allProfiles: BrowserProfile[],
  locationResult: ProxyLocationResolveResult | null,
  engineType?: string,
): string[] {
  const isVanilla = engineType === 'vanilla-chromium'
  const parsedFP = deserialize(fingerprintArgs)
  const currentTimezone = (parsedFP.fingerprintTimezone || parsedFP.timezone || '').trim()
  const currentLang = (parsedFP.fingerprintLocale || parsedFP.lang || '').trim() || ((parsedFP.acceptLang || '').split(',')[0] || '').trim()
  const missingTimezone = !currentTimezone || currentTimezone.toLowerCase() === 'system' || currentTimezone.toLowerCase() === 'local'
  const missingLang = !currentLang

  if (proxyMode === 'dynamic') {
    const notices: string[] = []
    if (!isVanilla && missingTimezone) {
      notices.push('动态代理未锁定目标时区，运行中可能透出宿主机系统时区，建议在下方指纹配置显式设定。')
    }
    if (missingLang) {
      notices.push('动态代理未设置实例语言，运行中可能透出宿主机系统语言，建议在下方指纹配置显式设定。')
    }
    return notices
  }

  if (proxyMode === 'local') {
    const cfg = proxyConfig.trim().toLowerCase()
    if (!cfg || cfg === 'direct://') {
      return []
    }
    const notices: string[] = []
    if (!isVanilla && missingTimezone) {
      notices.push('本地非直连代理未锁定目标时区，可能透出宿主机系统时区，建议显式设置与代理出口一致的时区。')
    }
    if (missingLang) {
      notices.push('本地非直连代理未设置实例语言，可能透出宿主机系统语言，建议显式设置与代理出口一致的语言。')
    }
    return notices
  }

  const trimmedProxyId = proxyId.trim()
  if (!trimmedProxyId || trimmedProxyId === directProxyID) {
    return []
  }

  const notices: string[] = []
  if (!isVanilla && missingTimezone) {
    notices.push('当前未锁定目标时区，非直连实例可能透出宿主机系统时区，建议点击「按代理匹配定位」。')
  }
  if (missingLang) {
    notices.push('当前未设置实例语言，非直连实例可能透出宿主机系统语言，建议点击「按代理匹配定位」。')
  }

  const selectedProxy = proxies.find(p => p.proxyId === trimmedProxyId)
  const cachedMeta = extractRawHealthMeta(selectedProxy)
  const matchedLocation = locationResult && locationResult.proxyId === trimmedProxyId ? locationResult : null
  const expectedCountryCode = (
    matchedLocation?.ok
      ? extractLangRegionCode(matchedLocation.lang) || cachedMeta?.countryCode || ''
      : cachedMeta?.countryCode || ''
  ).toUpperCase()
  const expectedTimezone = matchedLocation?.ok ? (matchedLocation.timezone || '').trim() : (cachedMeta?.timezone || '')
  const expectedLang = matchedLocation?.ok ? (matchedLocation.lang || '').trim() : ''

  if (expectedCountryCode && currentLang) {
    const actualRegion = extractLangRegionCode(currentLang)
    const actualPrimary = currentLang.split(/[-_]/)[0].toLowerCase()
    const expectedPrimary = expectedLang ? expectedLang.split(/[-_]/)[0].toLowerCase() : ''
    if (actualRegion && actualRegion !== expectedCountryCode) {
      notices.push(`当前语言（${currentLang}）与代理出口地区（${expectedCountryCode}${expectedLang ? `，建议 ${expectedLang}` : ''}）不一致。`)
    } else if (!actualRegion && expectedPrimary && actualPrimary && actualPrimary !== expectedPrimary) {
      notices.push(`当前语言（${currentLang}）与代理建议语言（${expectedLang}）不一致。`)
    }
  } else if (expectedLang && currentLang && currentLang.split(/[-_]/)[0].toLowerCase() !== expectedLang.split(/[-_]/)[0].toLowerCase()) {
    notices.push(`当前语言（${currentLang}）与代理建议语言（${expectedLang}）不一致。`)
  }

  if (!isVanilla && expectedTimezone && !missingTimezone) {
    const normalizedCurrent = normalizeIanaTimezone(currentTimezone)
    const normalizedExpected = normalizeIanaTimezone(expectedTimezone)
    if (normalizedCurrent !== normalizedExpected) {
      const isCountryFallback = Boolean(matchedLocation?.ok && matchedLocation.timezoneSource === 'country')
      const countryZones = expectedCountryCode ? MULTI_TIMEZONE_COUNTRY_TIMEZONES[expectedCountryCode] : undefined
      if (isCountryFallback && countryZones) {
        if (!countryZones.has(normalizedCurrent)) {
          notices.push(`当前时区（${currentTimezone}）不属于代理出口国家（${expectedCountryCode}）的常见时区范围，建议对齐。`)
        }
      } else if (countryZones && countryZones.has(normalizedCurrent)) {
        notices.push(`当前时区（${currentTimezone}）与代理定位时区（${expectedTimezone}）不同，建议对齐以减少地区特征差异。`)
      } else {
        notices.push(`当前时区（${currentTimezone}）与代理出口地区时区（${expectedTimezone}）不一致，建议对齐。`)
      }
    }
  }

  const peerNames = allProfiles
    .filter(item => item.profileId !== profileId && item.proxyMode !== 'dynamic' && item.proxyId === trimmedProxyId)
    .map(item => (item.profileName || item.profileId).trim())
    .filter(Boolean)
  if (peerNames.length > 0) {
    const summary = peerNames.length <= 3
      ? peerNames.join('、')
      : `${peerNames.slice(0, 3).join('、')} 等 ${peerNames.length} 个实例`
    notices.push(`防关联提示：另有 ${peerNames.length} 个实例（${summary}）也绑定了同一代理节点。`)
  }

  return notices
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
  unsupported_by_driver: '驱动忽略',
  applied_to_prefs: '写入偏好',
  pending: '待启动',
  kept_legacy: '旧版保留',
  kept_unconfirmed: '保守保留',
  kept_unknown: '原样保留',
}

function matrixStatusClass(status: string): string {
  if (status === 'removed' || status === 'not_effective') return 'bg-red-50 text-red-700 border-red-200'
  if (status === 'disabled' || status === 'overridden' || status === 'unsupported_by_driver') return 'bg-slate-50 text-slate-600 border-slate-200'
  if (status === 'converted' || status === 'injected' || status === 'inferred' || status === 'applied_to_prefs') return 'bg-blue-50 text-blue-700 border-blue-200'
  if (status === 'kept_unconfirmed' || status === 'kept_unknown' || status === 'pending') return 'bg-amber-50 text-amber-700 border-amber-200'
  return 'bg-emerald-50 text-emerald-700 border-emerald-200'
}

function driverDisplayLabel(engineType?: string): string {
  switch (engineType) {
    case 'aliasmode-chromium':
      return 'Aliasmode Chromium'
    case 'vanilla-chromium':
      return 'Vanilla Chromium (原生)'
    default:
      return 'Fingerprint Chromium'
  }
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
  const driverText = report.engineType ? `${driverDisplayLabel(report.engineType)} · ` : ''
  const versionText = report.chromeVersion ? `Chrome ${report.chromeVersion}` : '内核版本未知'
  const rows = report.rows || []
  return (
    <div className="mt-4 rounded-lg border border-[var(--color-border)] overflow-hidden">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-1 px-3 py-2 border-b border-[var(--color-border)] bg-[var(--color-bg-elevated)]">
        <div className="text-sm font-medium text-[var(--color-text-primary)]">版本适配矩阵</div>
        <div className="text-xs text-[var(--color-text-muted)]">
          {driverText}{versionText} · 配置 {report.rawArgs?.length || 0} 项 · 运行 {report.launchArgs?.length || 0} 项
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

function FingerprintCapabilityTableReport({
  table,
  hideTitle = false,
}: {
  table: BrowserFingerprintCapabilityTable | null
  hideTitle?: boolean
}) {
  if (!table) {
    return (
      <div className="rounded-lg border border-[var(--color-border)] px-3 py-2 text-sm text-[var(--color-text-muted)]">
        正在读取内核能力表
      </div>
    )
  }
  const versions = table.versions || []
  if (versions.length === 0) {
    return (
      <div className="rounded-lg border border-[var(--color-border)] px-3 py-2 text-sm text-[var(--color-text-muted)]">
        {table.warnings?.[0] || '暂无能力表数据'}
      </div>
    )
  }
  const currentVersion = versions.find((version) => version.key === table.currentVersionKey)
  return (
    <div className="rounded-lg border border-[var(--color-border)] overflow-hidden">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-1 px-3 py-2 border-b border-[var(--color-border)] bg-[var(--color-bg-elevated)]">
        {!hideTitle && <div className="text-sm font-medium text-[var(--color-text-primary)]">内核能力表</div>}
        <div className="text-xs text-[var(--color-text-muted)]">
          {table.engineLabel ? `${table.engineLabel} · ` : ''}当前内核：{currentVersion ? currentVersion.label : '未识别'} · 更新 {table.updatedAt || '-'}
        </div>
      </div>
      {table.notes?.length > 0 && (
        <div className="px-3 py-2 border-b border-[var(--color-border)] bg-[var(--color-bg-elevated)] text-xs text-[var(--color-text-secondary)] space-y-1">
          {table.notes.map((note, index) => <div key={`note-${index}`}>{note}</div>)}
        </div>
      )}
      {table.warnings?.length > 0 && (
        <div className="px-3 py-2 border-b border-[var(--color-border)] bg-[#FFFBEB] text-xs text-[#B45309] space-y-1">
          {table.warnings.map((warning, index) => <div key={`warning-${index}`}>{warning}</div>)}
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-[var(--color-border)] bg-[var(--color-bg-elevated)] text-xs text-[var(--color-text-muted)]">
              <th className="px-3 py-2 text-left font-medium min-w-[220px]">参数</th>
              {versions.map((version) => (
                <th
                  key={version.key}
                  className={`px-3 py-2 text-center font-medium ${versions.length === 1 ? 'min-w-[280px]' : 'min-w-[88px]'} ${version.key === table.currentVersionKey ? 'text-[var(--color-text-primary)]' : ''}`}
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
                <tr className="border-b border-[var(--color-border)] bg-[var(--color-bg-elevated)]">
                  <td colSpan={versions.length + 2} className="px-3 py-1.5 text-xs font-medium text-[var(--color-text-secondary)]">{group.label}</td>
                </tr>
                {group.items.map((item) => (
                  <tr key={item.arg} className="border-b border-[var(--color-border)] last:border-b-0">
                    <td className="px-3 py-2">
                      <div className="text-[var(--color-text-primary)]">{item.label}</div>
                      <div className="font-mono text-xs break-words text-[var(--color-text-muted)]" title={item.sample || item.arg}>{item.arg}</div>
                    </td>
                    {versions.map((version) => {
                      const status = item.support?.[version.key] || 'unknown'
                      return (
                        <td
                          key={version.key}
                          className={`px-3 py-2 text-center align-top ${version.key === table.currentVersionKey ? 'bg-[var(--color-bg-elevated)]' : ''}`}
                        >
                          <span className={`text-base font-semibold ${capabilitySupportClass(status)}`}>{capabilitySupportLabels[status] || '?'}</span>
                          {capabilityEvidenceLabels[status] && (
                            <div className="mt-1 text-[12px] text-[var(--color-text-muted)]">{capabilityEvidenceLabels[status]}</div>
                          )}
                          {status === 'converted' && item.runtimeArg && (
                            <div className="mt-1 font-mono text-[12px] break-words text-[var(--color-text-muted)]">{item.runtimeArg}</div>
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
  const location = useLocation()
  const locationState = location.state as { from?: unknown } | null
  const returnPath = typeof locationState?.from === 'string' && locationState.from.startsWith('/browser/')
    ? locationState.from
    : '/browser/list'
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
  const [coreExtendedMap, setCoreExtendedMap] = useState<Record<string, BrowserCoreExtended>>({})
  const [proxies, setProxies] = useState<BrowserProxy[]>([])
  const [groups, setGroups] = useState<BrowserGroup[]>([])
  const [launchArgsText, setLaunchArgsText] = useState('')
  const [allTags, setAllTags] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const [proxyPickerOpen, setProxyPickerOpen] = useState(false)
  const [proxyMode, setProxyMode] = useState<ProxySourceMode>('fixed')
  const [initialSnapshot, setInitialSnapshot] = useState<EditDirtySnapshot | null>(null)
  const [savedInitialState, setSavedInitialState] = useState<{
    formData: BrowserProfileEditForm
    proxyMode: ProxySourceMode
    launchArgsText: string
  } | null>(null)
  const setDirtyNavigationActive = useLayoutStore((state) => state.setDirtyNavigationActive)
  const requestNavigation = useLayoutStore((state) => state.requestNavigation)
  const pendingNavigationAction = useLayoutStore((state) => state.pendingNavigationAction)
  const confirmPendingNavigation = useLayoutStore((state) => state.confirmPendingNavigation)
  const cancelPendingNavigation = useLayoutStore((state) => state.cancelPendingNavigation)
  const [saveError, setSaveError] = useState('')
  const [nameError, setNameError] = useState('')
  const [localProxyError, setLocalProxyError] = useState('')
  const pendingFocusIdRef = useRef<string | null>(null)
  const [locationResolving, setLocationResolving] = useState(false)
  const [locationResult, setLocationResult] = useState<ProxyLocationResolveResult | null>(null)
  const [fingerprintPageOpening, setFingerprintPageOpening] = useState<'online' | 'offline' | null>(null)
  const [saveAndCheckMode, setSaveAndCheckMode] = useState<'online' | 'offline' | null>(null)
  const [fingerprintMatrix, setFingerprintMatrix] = useState<BrowserFingerprintCapabilityReport | null>(null)
  const [fingerprintMatrixOpen, setFingerprintMatrixOpen] = useState(false)
  const [capabilityTable, setCapabilityTable] = useState<BrowserFingerprintCapabilityTable | null>(null)
  const [allProfiles, setAllProfiles] = useState<BrowserProfile[]>([])
  const [launchArgsOpen, setLaunchArgsOpen] = useState(false)
  const [launchArgsHelpOpen, setLaunchArgsHelpOpen] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [isProfileRunning, setIsProfileRunning] = useState(false)
  const locationReqSeqRef = useRef(0)
  const fingerprintArgsRef = useRef(formData.fingerprintArgs)
  fingerprintArgsRef.current = formData.fingerprintArgs

  const isDirty = useMemo(() => {
    if (!initialSnapshot) return false
    const currentSnapshot = buildEditDirtySnapshot(formData, proxyMode, launchArgsText)
    return !areEditSnapshotsEqual(initialSnapshot, currentSnapshot)
  }, [initialSnapshot, formData, proxyMode, launchArgsText])

  useEffect(() => {
    let cancelled = false
    setLoadError('')
    setIsProfileRunning(false)
    setLocationResult(null)
    setSaveError('')
    setNameError('')
    setLocalProxyError('')
    pendingFocusIdRef.current = null
    setInitialSnapshot(null)
    locationReqSeqRef.current += 1

    const loadData = async () => {
      try {
        const [coreList, coreExtendedList, proxyList, tagList, groupList, settings, profileList] = await Promise.all([
          fetchBrowserCores(),
          fetchCoreExtendedInfo().catch(() => [] as BrowserCoreExtended[]),
          fetchBrowserProxies(),
          fetchAllTags(),
          fetchGroups(),
          fetchBrowserSettings(),
          fetchBrowserProfiles().catch((error: unknown) => {
            console.warn('加载实例列表用于重名校验失败:', error)
            return null
          }),
        ])
        if (cancelled) return
        const resolvedDefaultLaunchArgs = resolveDefaultLaunchArgs(settings.defaultLaunchArgs || [])
        const nextExtendedMap: Record<string, BrowserCoreExtended> = {}
        coreExtendedList.forEach(item => { nextExtendedMap[item.coreId] = item })
        setCores(coreList)
        setCoreExtendedMap(nextExtendedMap)
        setProxies(proxyList)
        setAllTags(tagList)
        setGroups(groupList)
        setAllProfiles(profileList ?? [])

        if (isCreate) {
          const resolved = resolvePoolProxySelection('', '', proxyList, true)
          const initialFingerprintArgs = withAdaptiveDefaultWindowSize(settings.defaultFingerprintArgs || [])
          const initialLaunchArgs = [...resolvedDefaultLaunchArgs]
          const initialLaunchArgsText = initialLaunchArgs.join('\n')
          const initialFormData: BrowserProfileEditForm = {
            profileName: '',
            userDataDir: '',
            coreId: '',
            restoreLastSession: '',
            fingerprintArgs: initialFingerprintArgs,
            proxyMode: 'fixed',
            proxyId: resolved.proxyId,
            proxyConfig: '',
            proxyGroupName: '',
            memoryLimitMb: 0,
            launchArgs: initialLaunchArgs,
            lastLaunchArgs: [],
            tags: [],
            keywords: [],
            groupId: '',
          }
          setProxyMode('fixed')
          setFormData(initialFormData)
          setLaunchArgsText(initialLaunchArgsText)
          setSavedInitialState({ formData: initialFormData, proxyMode: 'fixed', launchArgsText: initialLaunchArgsText })
          setInitialSnapshot(buildEditDirtySnapshot(initialFormData, 'fixed', initialLaunchArgsText))
          return
        }
        if (profileList === null) {
          setLoadError('加载实例列表失败，请返回重试')
          return
        }
        const current = profileList.find(item => item.profileId === id)
        if (!current) {
          setLoadError('未找到该实例，可能已被删除')
          return
        }
        const currentLaunchArgs = normalizeLaunchArgs(current.launchArgs || [])
        const currentLaunchArgsText = currentLaunchArgs.join('\n')
        const normalizedCoreId = !current.coreId || current.coreId.toLowerCase() === 'default'
          ? ''
          : current.coreId
        const resolvedProxy = resolveProfileProxySelection(current.proxyMode, current.proxyId || '', current.proxyConfig || '', current.proxyGroupName, proxyList)
        const initialFormData: BrowserProfileEditForm = {
          profileName: current.profileName,
          userDataDir: current.userDataDir,
          coreId: normalizedCoreId,
          restoreLastSession: current.restoreLastSession || '',
          fingerprintArgs: [...(current.fingerprintArgs || [])],
          proxyMode: resolvedProxy.mode,
          proxyId: resolvedProxy.proxyId,
          proxyConfig: resolvedProxy.proxyConfig,
          proxyGroupName: resolvedProxy.proxyGroupName,
          memoryLimitMb: current.memoryLimitMb || 0,
          launchArgs: currentLaunchArgs,
          lastLaunchArgs: [...(current.lastLaunchArgs || [])],
          tags: [...(current.tags || [])],
          keywords: [...(current.keywords || [])],
          groupId: current.groupId || '',
        }
        setProxyMode(resolvedProxy.mode)
        setFormData(initialFormData)
        setLaunchArgsText(currentLaunchArgsText)
        setIsProfileRunning(Boolean(current.running))
        setSavedInitialState({ formData: initialFormData, proxyMode: resolvedProxy.mode, launchArgsText: currentLaunchArgsText })
        setInitialSnapshot(buildEditDirtySnapshot(initialFormData, resolvedProxy.mode, currentLaunchArgsText))
      } catch (error: unknown) {
        if (!cancelled) {
          setLoadError(extractErrorMessage(error, '加载实例配置失败'))
        }
      }
    }
    loadData()
    return () => { cancelled = true }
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
    if (field === 'profileName' && nameError) {
      setNameError('')
    }
    if (field === 'proxyConfig' && localProxyError) {
      setLocalProxyError('')
    }
    const nextValue = Array.isArray(value) ? [...value] : value
    setFormData(prev => {
      if (field === 'proxyId') {
        locationReqSeqRef.current += 1
        return { ...prev, proxyId: typeof nextValue === 'string' ? nextValue : '' }
      }
      return { ...prev, [field]: nextValue }
    })
  }

  const handleProxyModeChange = (mode: ProxySourceMode) => {
    locationReqSeqRef.current += 1
    setProxyMode(mode)
    setLocationResult(null)
    if (localProxyError) setLocalProxyError('')
    setFormData(prev => ({
      ...prev,
      proxyMode: mode,
      proxyId: mode === 'fixed' ? prev.proxyId || directProxyID : '',
      proxyConfig: mode === 'local' ? prev.proxyConfig : '',
      proxyGroupName: mode === 'dynamic' ? prev.proxyGroupName : '',
    }))
  }

  const focusAndScrollField = (elementId: string) => {
    const el = document.getElementById(elementId)
    if (!el) return
    el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    el.focus()
  }

  const closeSaveErrorModal = () => {
    const focusId = pendingFocusIdRef.current
    pendingFocusIdRef.current = null
    setSaveError('')
    if (focusId) {
      requestAnimationFrame(() => {
        focusAndScrollField(focusId)
      })
    }
  }

  const saveProfileCore = async (options: { navigateAfterSave: boolean }): Promise<boolean> => {
    if (!formData.profileName.trim()) {
      setNameError('请输入实例名称')
      focusAndScrollField('profile-name-input')
      return false
    }
    setNameError('')
    setLocalProxyError('')
    const resolvedProxyId = proxyMode === 'fixed' ? (formData.proxyId || '').trim() : ''
    const resolvedProxyConfig = proxyMode === 'local' ? (formData.proxyConfig || '').trim() : ''
    if (proxyMode === 'local' && !resolvedProxyConfig) {
      setLocalProxyError('请输入本地代理地址')
      pendingFocusIdRef.current = 'local-proxy-input'
      document.getElementById('local-proxy-input')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      setSaveError('请输入本地代理地址')
      return false
    }

    const payload: BrowserProfileInput = {
      profileName: formData.profileName,
      userDataDir: formData.userDataDir,
      coreId: formData.coreId,
      restoreLastSession: formData.restoreLastSession || '',
      fingerprintArgs: [...(formData.fingerprintArgs || [])],
      proxyMode,
      tags: [...(formData.tags || [])],
      keywords: [...(formData.keywords || [])],
      groupId: formData.groupId,
      proxyId: resolvedProxyId,
      proxyConfig: resolvedProxyConfig,
      proxyGroupName: proxyMode === 'dynamic' ? (formData.proxyGroupName || '').trim() : '',
      memoryLimitMb: Math.max(0, Math.floor(Number(formData.memoryLimitMb) || 0)),
      launchArgs: normalizeLaunchArgs(launchArgsText.split('\n')),
    }
    const fingerprintValidation = validateFingerprintArgs(payload.fingerprintArgs)
    if (!fingerprintValidation.valid) {
      document.getElementById('fingerprint-section-card')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      setSaveError(fingerprintValidation.issues.filter(issue => issue.level === 'error').map(issue => issue.message).join('\n'))
      return false
    }
    if (proxyMode === 'fixed' && !resolvedProxyId) {
      // 不允许静默兜底直连：显式提示用户选择代理（直连需用户主动选择"直连"选项）
      document.getElementById('proxy-section-card')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      setSaveError('请选择一个代理（或显式选择直连）后再保存')
      return false
    }

    setSaving(true)
    try {
      if (proxyMode !== 'dynamic') {
        const validation = await validateProxyConfig(payload.proxyConfig, payload.proxyId)
        if (!validation.supported) {
          if (proxyMode === 'local') {
            setLocalProxyError(validation.errorMsg || '代理配置无效')
            pendingFocusIdRef.current = 'local-proxy-input'
            document.getElementById('local-proxy-input')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
          }
          setSaveError(validation.errorMsg || '代理配置无效')
          return false
        }
      }
      const nextSnapshot = buildEditDirtySnapshot(payload, proxyMode, payload.launchArgs.join('\n'))
      if (isCreate) {
        await createBrowserProfile(payload)
        toast.success('实例已创建')
      } else if (id) {
        const updated = await updateBrowserProfile(id, payload)
        const stillRunning = Boolean(updated?.running ?? isProfileRunning)
        const needsRestart = stillRunning && initialSnapshot !== null && hasRestartRequiredChanges(initialSnapshot, nextSnapshot)
        toast.success(needsRestart ? '实例已更新，部分启动配置将在下次重启实例后生效' : '实例已更新')
      }
      const nextLaunchArgsText = payload.launchArgs.join('\n')
      const nextSavedFormData: BrowserProfileEditForm = {
        ...payload,
        lastLaunchArgs: [...(formData.lastLaunchArgs || [])],
      }
      setFormData(nextSavedFormData)
      setLaunchArgsText(nextLaunchArgsText)
      setSavedInitialState({ formData: nextSavedFormData, proxyMode, launchArgsText: nextLaunchArgsText })
      setInitialSnapshot(nextSnapshot)
      setDirtyNavigationActive(false)
      if (options.navigateAfterSave) {
        navigate(returnPath)
      }
      return true
    } catch (error: unknown) {
      setSaveError(extractErrorMessage(error, '保存失败'))
      return false
    } finally {
      setSaving(false)
    }
  }

  const handleSave = async () => {
    await saveProfileCore({ navigateAfterSave: true })
  }

  const handleSaveRef = useRef(handleSave)
  handleSaveRef.current = handleSave

  useEffect(() => {
    setDirtyNavigationActive(isDirty)
    return () => {
      setDirtyNavigationActive(false)
    }
  }, [isDirty, setDirtyNavigationActive])

  useEffect(() => {
    if (!isDirty) return
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => window.removeEventListener('beforeunload', handleBeforeUnload)
  }, [isDirty])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 's') return
      event.preventDefault()
      if (isDirty && !saving && !loadError) {
        void handleSaveRef.current()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isDirty, saving, loadError])

  const handleDiscardChanges = () => {
    if (!savedInitialState) return
    setFormData(prev => ({ ...savedInitialState.formData, lastLaunchArgs: prev.lastLaunchArgs }))
    setProxyMode(savedInitialState.proxyMode)
    setLaunchArgsText(savedInitialState.launchArgsText)
    setNameError('')
    setLocalProxyError('')
    setSaveError('')
    setLocationResult(null)
    toast.info('已放弃未保存的修改')
  }

  const handleBack = () => {
    if (isDirty) {
      setDirtyNavigationActive(true)
      requestNavigation(() => navigate(returnPath))
      return
    }
    navigate(returnPath)
  }

  const handleApplyProxyLocation = async () => {
    const targetProxyId = formData.proxyId
    if (proxyMode !== 'fixed' || !targetProxyId || targetProxyId === directProxyID) {
      toast.error('请选择代理池中的非直连节点', undefined, { title: '操作提示', persistent: false })
      return
    }
    const reqSeq = ++locationReqSeqRef.current
    setLocationResolving(true)
    setLocationResult(null)
    try {
      const result = await browserProxyResolveLocation(targetProxyId)
      if (locationReqSeqRef.current !== reqSeq) {
        return
      }
      setLocationResult(result)
      if (!result.ok || !result.lang || !result.timezone) {
        toast.error(result.error || '无法根据代理 IP 匹配定位', undefined, { title: '代理定位失败' })
        return
      }
      const nextArgs = applyLocaleToFingerprintArgs([...(fingerprintArgsRef.current || [])], result.lang, result.timezone)
      handleChange('fingerprintArgs', nextArgs)
      toast.success(`已设置 ${result.lang} / ${result.timezone}`)
    } catch (error: unknown) {
      if (locationReqSeqRef.current === reqSeq) {
        toast.error(extractErrorMessage(error, '代理定位失败'), undefined, { title: '代理定位失败' })
      }
    } finally {
      if (locationReqSeqRef.current === reqSeq) {
        setLocationResolving(false)
      }
    }
  }

  const launchFingerprintCheck = async (mode: 'online' | 'offline') => {
    if (!id) return
    setFingerprintPageOpening(mode)
    try {
      const profile = mode === 'offline'
        ? await openBrowserFingerprintCheckOffline(id)
        : await openBrowserFingerprintCheck(id)
      if (profile?.lastLaunchArgs) {
        setFormData(prev => ({ ...prev, lastLaunchArgs: [...(profile.lastLaunchArgs || [])] }))
      }
      toast.success(mode === 'offline' ? '已在目标浏览器打开本地离线隐私体检' : '已在目标浏览器打开环境体检页')
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, mode === 'offline' ? '打开离线隐私体检失败' : '打开环境体检页失败'))
    } finally {
      setFingerprintPageOpening(null)
    }
  }

  const handleOpenFingerprintPage = (mode: 'online' | 'offline' = 'online') => {
    if (isCreate || !id) {
      toast.warning('请先保存实例，再打开环境体检')
      return
    }
    if (isDirty) {
      setSaveAndCheckMode(mode)
      return
    }
    void launchFingerprintCheck(mode)
  }

  const handleConfirmSaveAndCheck = async () => {
    const mode = saveAndCheckMode
    if (!mode) return
    const saved = await saveProfileCore({ navigateAfterSave: false })
    setSaveAndCheckMode(null)
    if (saved) {
      await launchFingerprintCheck(mode)
    }
  }

  const defaultCore = cores.find(c => c.isDefault)
  const formatCoreOptionLabel = (core: BrowserCore) => {
    const effective = coreExtendedMap[core.coreId]?.effectiveEngineType || core.engineType || ''
    if (effective === 'aliasmode-chromium') return `${core.coreName} [Aliasmode]`
    if (effective === 'vanilla-chromium') return `${core.coreName} [Vanilla 原生]`
    return core.coreName
  }
  const activeCoreId = formData.coreId || defaultCore?.coreId || ''
  const effectiveEngineType = fingerprintMatrix?.engineType || coreExtendedMap[activeCoreId]?.effectiveEngineType || ''
  const activeCoreVersion = (coreExtendedMap[activeCoreId]?.chromeVersion || '').trim()
  const parsedCoreMajor = Number.parseInt(activeCoreVersion.split('.')[0] || '', 10)
  const activeChromeMajor = fingerprintMatrix?.chromeMajor || (Number.isFinite(parsedCoreMajor) ? parsedCoreMajor : 0)
  const isFingerprint144To149 = effectiveEngineType === 'fingerprint-chromium' && activeChromeMajor >= 144 && activeChromeMajor <= 149
  const consistencyNotices = buildEditConsistencyNotices(
    proxyMode,
    formData.proxyId,
    formData.proxyConfig,
    isCreate ? undefined : id,
    formData.fingerprintArgs,
    proxies,
    allProfiles,
    locationResult,
    effectiveEngineType,
  )
  const dynamicProxyGroups = Array.from(new Set([
    ...proxies.map(proxy => (proxy.groupName || '').trim()),
    (formData.proxyGroupName || '').trim(),
  ].filter(Boolean)))
    .sort((left, right) => left.localeCompare(right, 'zh-CN'))

  const handleOpenUserDataDir = async () => {
    if (!formData.userDataDir.trim()) {
      toast.error('请先输入用户数据目录', undefined, { title: '输入校验', persistent: false })
      return
    }
    try {
      await openUserDataDir(formData.userDataDir)
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '打开目录失败'), undefined, { title: '打开目录失败' })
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
    locationReqSeqRef.current += 1
    setLocationResult(null)
    // 不自动改选直连：保留原 ID，表单会显示「绑定已失效」，保存时后端也会明确报错。
    toast.error('该实例绑定的代理已被删除，请重新选择代理（不会自动改为直连）', undefined, { title: '代理绑定失效' })
  }

  return (
    <div className="w-full max-w-[1440px] space-y-5 animate-fade-in">
      <PageHeader
        title={isCreate ? '新建实例' : '编辑实例'}
        onBack={handleBack}
        backLabel={returnPath === '/browser/list' ? '返回列表' : '返回详情'}
        actions={(
          <Button onClick={handleSave} loading={saving} disabled={Boolean(loadError)}>保存实例</Button>
        )}
      />

      {!isCreate && isProfileRunning && (
        <div className="rounded-[6px] border border-[#D97706]/30 bg-[#FFFBEB] px-4 py-2.5 text-xs text-[#92400E]">
          当前实例正在运行：名称、标签、分组修改将立即生效；内核、代理、指纹、历史标签恢复、内存上限与启动参数将在下次重启实例后生效。用户数据目录运行中不可修改。
        </div>
      )}

      {loadError && (
        <div className="rounded-[6px] border border-[var(--color-error)]/30 bg-[#FEF2F2] px-4 py-3 text-xs text-[var(--color-error)]">
          {loadError}
        </div>
      )}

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
          <FormItem label={isProfileRunning ? '用户数据目录（运行中不可修改）' : '用户数据目录（留空自动生成）'}>
            <div className="flex items-center gap-2">
              <Input
                value={formData.userDataDir}
                onChange={e => handleChange('userDataDir', e.target.value)}
                placeholder="留空自动生成"
                disabled={isProfileRunning}
                className="flex-1 min-w-0"
              />
              <Tooltip content="在资源管理器中打开" side="top">
                <Button type="button" variant="secondary" size="icon-md" aria-label="在资源管理器中打开" onClick={handleOpenUserDataDir}>
                  <FolderOpen className="w-4 h-4" />
                </Button>
              </Tooltip>
            </div>
          </FormItem>
          <FormItem label="内核">
            <Select
              value={formData.coreId}
              onChange={e => handleChange('coreId', e.target.value)}
              options={
                cores.length > 0 ? [
                  { value: '', label: defaultCore ? `使用默认 (${formatCoreOptionLabel(defaultCore)})` : '使用默认内核' },
                  ...cores.map(c => ({ value: c.coreId, label: formatCoreOptionLabel(c) })),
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

      <div id="proxy-section-card">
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
                          label: `[绑定失效] ${formData.proxyId}（代理池中不存在，请重新选择，启动会失败而非直连）`,
                        }]
                      : []),
                  ]}
                  className="flex-1 min-w-0"
                />
                <Button
                  type="button"
                  variant="secondary"
                  className="shrink-0 whitespace-nowrap"
                  onClick={() => setProxyPickerOpen(true)}
                >
                  <Layers className="w-4 h-4" />
                  选择代理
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
              {locationResult && locationResult.proxyId === formData.proxyId.trim() && (
                <div className={`mt-2 text-xs ${locationResult.ok ? 'text-[var(--color-text-muted)]' : 'text-[var(--color-error)]'}`}>
                  {locationResult.ok ? (
                    <>
                      出口 <span className="font-mono-data text-[var(--color-text-primary)]">{locationResult.ip || '-'}</span>
                      {` · ${[locationResult.country, locationResult.region, locationResult.city].filter(Boolean).join(' / ') || '-'} · ${locationResult.lang} · ${locationResult.timezone}${locationResult.timezoneSource && locationResult.timezoneSource !== 'ip' ? `（${locationResult.timezoneSource === 'city' ? '城市推断' : locationResult.timezoneSource === 'region' ? '州/省推断' : '国家推断'}）` : ''}`}
                    </>
                  ) : (
                    locationResult.error || '未匹配到定位'
                  )}
                </div>
              )}
              {consistencyNotices.length > 0 && (
                <div className="mt-2 rounded-[6px] border border-[var(--color-warning)]/30 bg-[#FFFBEB] px-3 py-2 text-xs text-[#92400E] space-y-1">
                  {consistencyNotices.map((notice, index) => (
                    <div key={`${notice}-${index}`} className="leading-relaxed">
                      {consistencyNotices.length > 1 ? `• ${notice}` : notice}
                    </div>
                  ))}
                </div>
              )}
            </FormItem>
          ) : (
            <FormItem label="本地代理地址" hint="支持 http://、https://、socks5://、socks5h://" error={localProxyError || undefined}>
              <Input
                id="local-proxy-input"
                value={formData.proxyConfig}
                onChange={e => handleChange('proxyConfig', e.target.value)}
                placeholder="http://127.0.0.1:7890"
                error={Boolean(localProxyError)}
              />
              {consistencyNotices.length > 0 && (
                <div className="mt-2 rounded-[6px] border border-[var(--color-warning)]/30 bg-[#FFFBEB] px-3 py-2 text-xs text-[#92400E] space-y-1">
                  {consistencyNotices.map((notice, index) => (
                    <div key={`${notice}-${index}`} className="leading-relaxed">
                      {consistencyNotices.length > 1 ? `• ${notice}` : notice}
                    </div>
                  ))}
                </div>
              )}
            </FormItem>
          )}
        </div>
        {proxyMode === 'dynamic' && (
          <div className="mt-2 space-y-2">
            <p className="text-xs text-[var(--color-text-muted)]">
              启动时按测速结果依次尝试所选分组中的有效节点。
            </p>
            {consistencyNotices.length > 0 && (
              <div className="rounded-[6px] border border-[var(--color-warning)]/30 bg-[#FFFBEB] px-3 py-2 text-xs text-[#92400E] space-y-1">
                {consistencyNotices.map((notice, index) => (
                  <div key={`${notice}-${index}`} className="leading-relaxed">
                    {consistencyNotices.length > 1 ? `• ${notice}` : notice}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Card>
      </div>

      <ProxyPickerModal
        open={proxyPickerOpen}
        currentProxyId={formData.proxyId}
        onSelect={proxy => { handleChange('proxyId', proxy.proxyId); setLocationResult(null) }}
        onProxyListUpdated={handleProxyListUpdated}
        onProxyDeleted={handleProxyDeleted}
        onClose={() => setProxyPickerOpen(false)}
      />

      <div id="fingerprint-section-card">
      <Card
        title="指纹配置"
        actions={(
          <>
            <Tooltip content="查看内核能力表" side="top">
              <Button
                type="button"
                variant="secondary"
                size="icon-sm"
                onClick={() => setFingerprintMatrixOpen(true)}
                aria-label="查看内核能力表"
              >
                <HelpCircle className="w-4 h-4" />
              </Button>
            </Tooltip>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => handleOpenFingerprintPage('online')}
              loading={fingerprintPageOpening === 'online'}
              disabled={isCreate || saving || fingerprintPageOpening === 'offline'}
            >
              {fingerprintPageOpening !== 'online' && <ShieldCheck className="w-3.5 h-3.5" />}
              环境体检
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => handleOpenFingerprintPage('offline')}
              loading={fingerprintPageOpening === 'offline'}
              disabled={isCreate || saving || fingerprintPageOpening === 'online'}
            >
              {fingerprintPageOpening !== 'offline' && <Shield className="w-3.5 h-3.5" />}
              离线体检
            </Button>
          </>
        )}
      >
        {effectiveEngineType === 'aliasmode-chromium' && (
          <div className="mb-4 rounded-[6px] border border-[#2563EB]/25 bg-[#EFF6FF] px-3 py-2 text-xs leading-relaxed text-[#1D4ED8]">
            当前内核使用 Aliasmode 驱动：仅映射种子、语言、时区、WebRTC UDP 与 GPU 使用模式；其余设备与渲染特征将根据种子自动生成保持一致，并启用语音与系统字体隔离，可点右上角「?」查看运行参数映射。
          </div>
        )}
        {effectiveEngineType === 'vanilla-chromium' && (
          <div className="mb-4 rounded-[6px] border border-[#2563EB]/25 bg-[#EFF6FF] px-3 py-2 text-xs leading-relaxed text-[#1D4ED8]">
            当前内核使用 Vanilla 原生模式：不启用指纹伪装参数，仅保留语言、窗口大小与常规 WebRTC 策略，依赖独立用户目录与代理实现隔离。
          </div>
        )}
        {isFingerprint144To149 && (
          <div className="mb-4 rounded-[6px] border border-[#D97706]/30 bg-[#FFFBEB] px-3 py-2 text-xs leading-relaxed text-[#92400E]">
            {`当前使用 Fingerprint Chromium ${activeChromeMajor}：严格 Cloudflare 验证站点易出现循环校验，建议切换 Aliasmode 或 Vanilla。`}
          </div>
        )}
        <FingerprintPanel
          value={formData.fingerprintArgs}
          onChange={args => handleChange('fingerprintArgs', args)}
          engineType={effectiveEngineType}
        />
      </Card>
      </div>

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
            <Tooltip content="查看高级启动参数说明" side="top">
              <button
                type="button"
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-bg-muted)] hover:text-[var(--color-text-primary)]"
                onClick={() => setLaunchArgsHelpOpen(true)}
                aria-label="查看高级启动参数说明"
              >
                <HelpCircle className="h-4 w-4" />
              </button>
            </Tooltip>
          </div>
          <button
            type="button"
            aria-expanded={launchArgsOpen}
            aria-label={launchArgsOpen ? '收起高级启动参数' : '展开高级启动参数'}
            onClick={() => setLaunchArgsOpen(current => !current)}
            className="p-1 rounded-[4px] text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]"
          >
            {launchArgsOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
        </div>
        {launchArgsOpen && (
          <div className="space-y-3 px-5 pb-4 border-t border-[var(--color-border-muted)] pt-3">
            <Textarea
              value={launchArgsText}
              onChange={e => setLaunchArgsText(e.target.value)}
              rows={6}
              placeholder="--disable-sync"
            />
            {!isCreate && formData.lastLaunchArgs && formData.lastLaunchArgs.length > 0 && (
              <div className="rounded-lg border border-[var(--color-border-muted)] bg-[var(--color-bg-primary)] overflow-hidden">
                <div className="px-3 py-2 text-xs font-medium text-[var(--color-text-muted)] border-b border-[var(--color-border-muted)]">上次实际启动参数</div>
                <Textarea
                  value={formData.lastLaunchArgs.join('\n')}
                  readOnly
                  rows={6}
                  className="border-0 rounded-none bg-[var(--color-bg-primary)] font-mono text-xs"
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
          <div className="grid grid-cols-[220px_minmax(0,1fr)_minmax(180px,0.7fr)] gap-3 px-3 py-2 text-xs font-medium text-[var(--color-text-muted)] border-b border-[var(--color-border)] bg-[var(--color-bg-elevated)]">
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
            ['不建议手填', '指纹、代理、用户数据目录由页面配置自动生成，不建议手动填写；--remote-debugging-port 已默认禁用并自动剥离。', '--user-data-dir / --proxy-server / --remote-debugging-port'],
            ['上次实际启动参数', '只读记录，展示最终启动 Chrome 的完整参数，可用于查看程序自动补充的参数。', '下方只读区域'],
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
        open={pendingNavigationAction !== null}
        onClose={cancelPendingNavigation}
        onConfirm={() => {
          confirmPendingNavigation()
        }}
        preventAutoClose
        title="放弃未保存的更改？"
        content="有未保存的指纹/配置修改，确认放弃并离开？"
        confirmText="放弃并离开"
        cancelText="继续编辑"
        danger
      />

      {isDirty && !loadError && (
        <div className="sticky bottom-3 z-20 flex items-center justify-between gap-3 rounded-[8px] border border-[#BFDBFE] bg-[#EFF6FF] px-4 py-2.5 shadow-[0_6px_16px_rgba(16,24,40,0.08)]">
          <div className="text-[13px] font-medium text-[#1D4ED8]">
            当前页面有未保存的更改（可按 Ctrl+S 快速保存）
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button size="sm" variant="secondary" onClick={handleDiscardChanges} disabled={saving}>
              <RotateCcw className="w-3.5 h-3.5" />
              放弃更改
            </Button>
            <Button size="sm" onClick={() => void handleSave()} loading={saving}>
              <Save className="w-3.5 h-3.5" />
              保存实例
            </Button>
          </div>
        </div>
      )}

      <Modal
        open={fingerprintMatrixOpen}
        onClose={() => setFingerprintMatrixOpen(false)}
        title="内核能力表"
        width="1100px"
        height="min(620px, 84vh)"
        footer={<Button variant="secondary" onClick={() => setFingerprintMatrixOpen(false)}>关闭</Button>}
      >
        <FingerprintCapabilityTableReport table={capabilityTable} hideTitle />
        <FingerprintMatrixReport report={fingerprintMatrix} />
      </Modal>

      <ConfirmModal
        open={saveAndCheckMode !== null}
        onClose={() => {
          if (!saving && !fingerprintPageOpening) {
            setSaveAndCheckMode(null)
          }
        }}
        onConfirm={() => { void handleConfirmSaveAndCheck() }}
        loading={saving || fingerprintPageOpening !== null}
        preventAutoClose
        title="保存并打开环境体检"
        content="当前有未保存的修改，是否先保存配置再打开环境体检？（若实例已在运行，部分启动参数需重启实例后生效）"
        confirmText={saveAndCheckMode === 'offline' ? '保存并离线体检' : '保存并体检'}
        cancelText="取消"
      />

      <Modal
        open={!!saveError}
        onClose={closeSaveErrorModal}
        title="保存失败"
        width="420px"
        footer={<Button onClick={closeSaveErrorModal}>知道了</Button>}
      >
        <div className="text-[var(--color-text-secondary)]">{saveError}</div>
      </Modal>
    </div>
  )
}
