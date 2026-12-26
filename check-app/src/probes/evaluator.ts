import type {
  CheckContext,
  CheckItem,
  CheckStatus,
  CoverageDimension,
  CoverageSummary,
  DerivedEvaluationMetrics,
  EastAsianScript,
  HostIsolationProbeResult,
  LayerReport,
  NetworkProbeResult,
  ProbingState,
  RenderingProbeResult,
  ScoreDeduction,
  ScoreTier,
  SeverityLevel,
  StorageProbeResult,
  TTSVoiceInfo,
  WebRTCProbeResult,
  WorkersProbeResult,
  WorkerSnapshot,
} from '../types.ts'
import { EAST_ASIAN_FOD_FONT_GROUPS } from './hostIsolation.ts'

export interface EvaluationInput {
  context: CheckContext
  network: NetworkProbeResult
  webrtc: WebRTCProbeResult
  hostIsolation: HostIsolationProbeResult
  rendering: RenderingProbeResult
  workers: WorkersProbeResult
  storage: StorageProbeResult
  probing?: ProbingState
}

export interface EvaluationOutput {
  layers: LayerReport[]
  counts: Record<CheckStatus, number>
  overallStatus: CheckStatus
  scoreTier: ScoreTier
  tierAnchor: number
  scoreCapped: boolean
  score: number
  deductions: ScoreDeduction[]
  coverage: CoverageSummary
  derived: DerivedEvaluationMetrics
  verdictZh: string
  verdictEn: string
}

const CJK_REGEX = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/
const SEVERITY_RANK: Record<SeverityLevel, number> = { P0: 0, P1: 1, P2: 2, P3: 3 }

const FONT_TO_SCRIPT = new Map<string, EastAsianScript>()
for (const script of ['zh', 'ja', 'ko'] as EastAsianScript[]) {
  for (const font of EAST_ASIAN_FOD_FONT_GROUPS[script]) {
    FONT_TO_SCRIPT.set(font.toLowerCase(), script)
  }
}

const CN_TIMEZONES = new Set([
  'asia/shanghai',
  'asia/chongqing',
  'asia/harbin',
  'asia/urumqi',
  'asia/taipei',
  'asia/hong_kong',
  'asia/macau',
])

function primaryLang(raw: string): string {
  return (raw || '').split(',')[0].split(';')[0].trim().toLowerCase().replace(/_/g, '-')
}

function baseLang(raw: string): string {
  return primaryLang(raw).split('-')[0] || ''
}

function parseLanguageList(raw: string): string[] {
  return (raw || '')
    .split(',')
    .map((part) => part.split(';')[0].trim())
    .filter(Boolean)
}

function scriptOfLang(raw: string): EastAsianScript | null {
  const b = baseLang(raw)
  if (b === 'zh' || b === 'ja' || b === 'ko') return b
  return null
}

function compareLanguageTag(expected: string, actual: string): 'exact' | 'base-only' | 'mismatch' {
  const exp = primaryLang(expected)
  const act = primaryLang(actual)
  if (!exp || !act) return 'mismatch'
  if (act === exp) return 'exact'
  const expParts = exp.split('-').filter(Boolean)
  const actParts = act.split('-').filter(Boolean)
  if (expParts[0] !== actParts[0]) return 'mismatch'
  // If expected has no region subtag (e.g. "en"), any regional variant ("en-US") is exact.
  if (expParts.length === 1) return 'exact'
  return 'base-only'
}

function resolveAllowedEastAsianScripts(
  ctx: CheckContext,
  network: NetworkProbeResult,
  host: HostIsolationProbeResult,
  probing?: ProbingState,
): Set<EastAsianScript> {
  const allowed = new Set<EastAsianScript>()
  const explicitExpectedLang = (ctx.expected.language || ctx.expected.acceptLanguage || '').trim()
  if (explicitExpectedLang) {
    const langScript = scriptOfLang(explicitExpectedLang)
    if (langScript) allowed.add(langScript)
    return allowed
  }

  // Standalone / unconfigured expected language: when online with known exit country,
  // allowed East Asian scripts follow ONLY network.country to prevent CJK hosts from self-exempting.
  const exitCountry = (network.country || '').trim().toUpperCase()
  if (!network.skippedOffline && !probing?.network && exitCountry) {
    if (exitCountry === 'CN' || exitCountry === 'HK' || exitCountry === 'MO' || exitCountry === 'TW') allowed.add('zh')
    else if (exitCountry === 'JP') allowed.add('ja')
    else if (exitCountry === 'KR') allowed.add('ko')
    return allowed
  }

  // Offline or unknown exit country: fall back to host navigator.language.
  const hostScript = scriptOfLang(host.navigatorLanguage || '')
  if (hostScript) allowed.add(hostScript)
  return allowed
}

function findForbiddenEastAsianTags(tags: string[], allowed: Set<EastAsianScript>): string[] {
  const leaked: string[] = []
  for (const tag of tags) {
    const s = scriptOfLang(tag)
    if (s && !allowed.has(s)) {
      leaked.push(tag)
    }
  }
  return leaked
}

function computeLeakedTTSVoices(voices: TTSVoiceInfo[], allowed: Set<EastAsianScript>): TTSVoiceInfo[] {
  return voices.filter((v) => {
    const s = scriptOfLang(v.lang)
    if (s) return !allowed.has(s)
    if (allowed.size === 0 && CJK_REGEX.test(v.name)) return true
    return false
  })
}

function computeLeakedFODFonts(detectedFonts: string[], allowed: Set<EastAsianScript>): string[] {
  return detectedFonts.filter((font) => {
    const s = FONT_TO_SCRIPT.get(font.toLowerCase())
    if (!s) return allowed.size === 0
    return !allowed.has(s)
  })
}

export function normalizeGpuVendorFamily(raw: string): string {
  const s = (raw || '').toLowerCase()
  if (!s) return ''
  if (/swiftshader|llvmpipe|microsoft basic render|warp|software/i.test(s)) return 'software'
  if (/nvidia|geforce|quadro|\brtx\b|\bgtx\b|tesla/i.test(s)) return 'nvidia'
  if (/\bamd\b|radeon|\bati\b|firepro|\brx\s*\d/i.test(s)) return 'amd'
  if (/intel|iris|uhd graphics|hd graphics|\barc\b/i.test(s)) return 'intel'
  if (/apple|\bm[1-5]\b/i.test(s)) return 'apple'
  if (/qualcomm|adreno/i.test(s)) return 'qualcomm'
  if (/\barm\b|mali/i.test(s)) return 'arm'
  return ''
}

function summarizeLayerStatus(items: CheckItem[]): CheckStatus {
  if (items.some((i) => i.status === 'fail')) return 'fail'
  if (items.some((i) => i.status === 'warn')) return 'warn'
  if (items.some((i) => i.status === 'pass')) return 'pass'
  if (items.every((i) => i.status === 'skip')) return 'skip'
  return 'info'
}

function parseExpectedWindowSize(raw?: string): { width: number; height: number } | null {
  if (!raw) return null
  const m = /^\s*(\d+)\s*[,xX]\s*(\d+)\s*$/.exec(raw)
  if (!m) return null
  return { width: Number(m[1]), height: Number(m[2]) }
}

const TIMEZONE_ALIASES: Record<string, string> = {
  'etc/utc': 'utc',
  'etc/gmt': 'utc',
  'gmt': 'utc',
  'asia/calcutta': 'asia/kolkata',
  'asia/saigon': 'asia/ho_chi_minh',
  'asia/chongqing': 'asia/shanghai',
  'asia/chungking': 'asia/shanghai',
  'asia/harbin': 'asia/shanghai',
  'asia/kashgar': 'asia/urumqi',
  'asia/macao': 'asia/macau',
  'asia/katmandu': 'asia/kathmandu',
  'asia/rangoon': 'asia/yangon',
  'europe/kiev': 'europe/kyiv',
  'us/eastern': 'america/new_york',
  'us/central': 'america/chicago',
  'us/mountain': 'america/denver',
  'us/pacific': 'america/los_angeles',
  'us/arizona': 'america/phoenix',
  'us/alaska': 'america/anchorage',
  'us/hawaii': 'pacific/honolulu',
  'canada/eastern': 'america/toronto',
  'canada/central': 'america/winnipeg',
  'canada/mountain': 'america/edmonton',
  'canada/pacific': 'america/vancouver',
  'canada/atlantic': 'america/halifax',
  'canada/newfoundland': 'america/st_johns',
  'america/montreal': 'america/toronto',
  'america/indianapolis': 'america/indiana/indianapolis',
  'america/fort_wayne': 'america/indiana/indianapolis',
  'america/louisville': 'america/kentucky/louisville',
  'america/knox_in': 'america/indiana/knox',
  'america/nipigon': 'america/toronto',
  'america/thunder_bay': 'america/toronto',
  'australia/canberra': 'australia/sydney',
}

// Canonical IANA timezone -> ISO 3166-1 alpha-2 country code for distinguishing
// same-country regional offsets (e.g. America/New_York vs America/Los_Angeles -> P2)
// from cross-country mismatches (e.g. US vs SG or CN vs US -> P1).
const TIMEZONE_TO_COUNTRY: Record<string, string> = {
  // United States
  'america/new_york': 'US',
  'america/detroit': 'US',
  'america/kentucky/louisville': 'US',
  'america/kentucky/monticello': 'US',
  'america/indiana/indianapolis': 'US',
  'america/indiana/vincennes': 'US',
  'america/indiana/winamac': 'US',
  'america/indiana/marengo': 'US',
  'america/indiana/petersburg': 'US',
  'america/indiana/vevay': 'US',
  'america/chicago': 'US',
  'america/indiana/tell_city': 'US',
  'america/indiana/knox': 'US',
  'america/menominee': 'US',
  'america/north_dakota/center': 'US',
  'america/north_dakota/new_salem': 'US',
  'america/north_dakota/beulah': 'US',
  'america/denver': 'US',
  'america/boise': 'US',
  'america/phoenix': 'US',
  'america/los_angeles': 'US',
  'america/anchorage': 'US',
  'america/juneau': 'US',
  'america/sitka': 'US',
  'america/metlakatla': 'US',
  'america/yakutat': 'US',
  'america/nome': 'US',
  'america/adak': 'US',
  'pacific/honolulu': 'US',
  // Canada
  'america/st_johns': 'CA',
  'america/halifax': 'CA',
  'america/glace_bay': 'CA',
  'america/moncton': 'CA',
  'america/goose_bay': 'CA',
  'america/toronto': 'CA',
  'america/iqaluit': 'CA',
  'america/winnipeg': 'CA',
  'america/resolute': 'CA',
  'america/rankin_inlet': 'CA',
  'america/regina': 'CA',
  'america/swift_current': 'CA',
  'america/edmonton': 'CA',
  'america/cambridge_bay': 'CA',
  'america/inuvik': 'CA',
  'america/dawson_creek': 'CA',
  'america/fort_nelson': 'CA',
  'america/whitehorse': 'CA',
  'america/dawson': 'CA',
  'america/yellowknife': 'CA',
  'america/vancouver': 'CA',
  // Australia
  'australia/lord_howe': 'AU',
  'australia/hobart': 'AU',
  'australia/melbourne': 'AU',
  'australia/sydney': 'AU',
  'australia/broken_hill': 'AU',
  'australia/brisbane': 'AU',
  'australia/lindeman': 'AU',
  'australia/adelaide': 'AU',
  'australia/darwin': 'AU',
  'australia/perth': 'AU',
  'australia/eucla': 'AU',
  // Russia
  'europe/kaliningrad': 'RU',
  'europe/moscow': 'RU',
  'europe/kirov': 'RU',
  'europe/volgograd': 'RU',
  'europe/astrakhan': 'RU',
  'europe/saratov': 'RU',
  'europe/ulyanovsk': 'RU',
  'europe/samara': 'RU',
  'asia/yekaterinburg': 'RU',
  'asia/omsk': 'RU',
  'asia/novosibirsk': 'RU',
  'asia/barnaul': 'RU',
  'asia/tomsk': 'RU',
  'asia/novokuznetsk': 'RU',
  'asia/krasnoyarsk': 'RU',
  'asia/irkutsk': 'RU',
  'asia/chita': 'RU',
  'asia/yakutsk': 'RU',
  'asia/khandyga': 'RU',
  'asia/vladivostok': 'RU',
  'asia/ust-nera': 'RU',
  'asia/magadan': 'RU',
  'asia/sakhalin': 'RU',
  'asia/srednekolymsk': 'RU',
  'asia/kamchatka': 'RU',
  'asia/anadyr': 'RU',
  // Brazil
  'america/noronha': 'BR',
  'america/belem': 'BR',
  'america/fortaleza': 'BR',
  'america/recife': 'BR',
  'america/araguaina': 'BR',
  'america/maceio': 'BR',
  'america/bahia': 'BR',
  'america/sao_paulo': 'BR',
  'america/campo_grande': 'BR',
  'america/cuiaba': 'BR',
  'america/santarem': 'BR',
  'america/porto_velho': 'BR',
  'america/boa_vista': 'BR',
  'america/manaus': 'BR',
  'america/eirunepe': 'BR',
  'america/rio_branco': 'BR',
  // Mexico
  'america/mexico_city': 'MX',
  'america/cancun': 'MX',
  'america/merida': 'MX',
  'america/monterrey': 'MX',
  'america/matamoros': 'MX',
  'america/chihuahua': 'MX',
  'america/ciudad_juarez': 'MX',
  'america/ojinaga': 'MX',
  'america/mazatlan': 'MX',
  'america/bahia_banderas': 'MX',
  'america/hermosillo': 'MX',
  'america/tijuana': 'MX',
  // Indonesia
  'asia/jakarta': 'ID',
  'asia/pontianak': 'ID',
  'asia/makassar': 'ID',
  'asia/jayapura': 'ID',
  // China & East/SE Asia
  'asia/shanghai': 'CN',
  'asia/urumqi': 'CN',
  'asia/hong_kong': 'HK',
  'asia/macau': 'MO',
  'asia/taipei': 'TW',
  'asia/tokyo': 'JP',
  'asia/seoul': 'KR',
  'asia/singapore': 'SG',
  'asia/kolkata': 'IN',
  'asia/bangkok': 'TH',
  'asia/ho_chi_minh': 'VN',
  'asia/manila': 'PH',
  'asia/kuala_lumpur': 'MY',
  'asia/kuching': 'MY',
  'asia/dubai': 'AE',
  'asia/riyadh': 'SA',
  'asia/jerusalem': 'IL',
  'asia/almaty': 'KZ',
  'asia/qyzylorda': 'KZ',
  'asia/aqtobe': 'KZ',
  'asia/aqtau': 'KZ',
  'asia/atyrau': 'KZ',
  'asia/oral': 'KZ',
  'asia/ulaanbaatar': 'MN',
  'asia/hovd': 'MN',
  // Europe
  'europe/london': 'GB',
  'europe/dublin': 'IE',
  'europe/lisbon': 'PT',
  'atlantic/madeira': 'PT',
  'atlantic/azores': 'PT',
  'europe/madrid': 'ES',
  'africa/ceuta': 'ES',
  'atlantic/canary': 'ES',
  'europe/paris': 'FR',
  'europe/berlin': 'DE',
  'europe/amsterdam': 'NL',
  'europe/brussels': 'BE',
  'europe/zurich': 'CH',
  'europe/vienna': 'AT',
  'europe/rome': 'IT',
  'europe/stockholm': 'SE',
  'europe/oslo': 'NO',
  'europe/copenhagen': 'DK',
  'europe/helsinki': 'FI',
  'europe/warsaw': 'PL',
  'europe/prague': 'CZ',
  'europe/bucharest': 'RO',
  'europe/athens': 'GR',
  'europe/istanbul': 'TR',
  'europe/kyiv': 'UA',
  // Oceania / South America / Africa
  'pacific/auckland': 'NZ',
  'pacific/chatham': 'NZ',
  'america/argentina/buenos_aires': 'AR',
  'america/santiago': 'CL',
  'america/punta_arenas': 'CL',
  'america/coyhaique': 'CL',
  'pacific/easter': 'CL',
  'america/bogota': 'CO',
  'america/lima': 'PE',
  'america/guayaquil': 'EC',
  'pacific/galapagos': 'EC',
  'africa/johannesburg': 'ZA',
  'africa/cairo': 'EG',
}

function normalizeTimezoneIgnoreSystem(raw?: string): string {
  const trimmed = (raw || '').trim()
  if (!trimmed) return ''
  const lower = trimmed.toLowerCase()
  if (lower === 'system' || lower === 'local') return ''
  return trimmed
}

function canonicalizeTimezone(raw?: string): string {
  const lower = normalizeTimezoneIgnoreSystem(raw).toLowerCase()
  return TIMEZONE_ALIASES[lower] || lower
}

function timezoneToCountry(raw?: string): string {
  const canon = canonicalizeTimezone(raw)
  if (!canon) return ''
  if (TIMEZONE_TO_COUNTRY[canon]) return TIMEZONE_TO_COUNTRY[canon]
  if (canon.startsWith('america/indiana/') || canon.startsWith('america/kentucky/') || canon.startsWith('america/north_dakota/')) {
    return 'US'
  }
  if (canon.startsWith('america/argentina/')) return 'AR'
  return ''
}

function isSameCountryTimezone(tzA: string, tzB: string, exitCountryHint?: string): boolean {
  const cA = timezoneToCountry(tzA)
  const cB = timezoneToCountry(tzB) || (exitCountryHint || '').trim().toUpperCase()
  return Boolean(cA && cB && cA === cB)
}

function extractUaFamily(ua: string): { os: string; browser: string } {
  const s = (ua || '').toLowerCase()
  let os = ''
  if (s.includes('windows')) os = 'windows'
  else if (s.includes('android')) os = 'android'
  else if (s.includes('iphone') || s.includes('ipad') || s.includes('cpu os')) os = 'ios'
  else if (s.includes('mac os x') || s.includes('macintosh')) os = 'macos'
  else if (s.includes('linux')) os = 'linux'

  let browser = ''
  if (s.includes('edg/') || s.includes('edga/') || s.includes('edgios/')) browser = 'edge'
  else if (s.includes('opr/') || s.includes('opera/')) browser = 'opera'
  else if (s.includes('firefox/')) browser = 'firefox'
  else if (s.includes('chrome/') || s.includes('chromium/') || s.includes('headlesschrome/')) browser = 'chrome'
  else if (s.includes('safari/')) browser = 'safari'
  return { os, browser }
}

function normalizeIpAddress(ip: string): string {
  return (ip || '').trim().toLowerCase()
}

function ipAddressFamily(ip: string): 'ipv4' | 'ipv6' {
  return ip.includes(':') ? 'ipv6' : 'ipv4'
}

function formatUtcOffset(offsetMinutes: number): string {
  // getTimezoneOffset() is UTC - local (e.g. -480 => UTC+08:00, +300 => UTC-05:00)
  const sign = offsetMinutes <= 0 ? '+' : '-'
  const abs = Math.abs(Math.round(offsetMinutes))
  const hh = String(Math.floor(abs / 60)).padStart(2, '0')
  const mm = String(abs % 60).padStart(2, '0')
  return `UTC${sign}${hh}:${mm}`
}

function parseDateStringGmtOffsetMinutes(dateString: string): number | null {
  const m = /GMT([+-])(\d{2})(\d{2})/i.exec(dateString)
  if (!m) return null
  const sign = m[1] === '+' ? -1 : 1
  return sign * (Number(m[2]) * 60 + Number(m[3]))
}

function detectDateStringHostLeak(
  dateString: string,
  allowed: Set<EastAsianScript>,
  intlTimeZone: string,
  networkTimeZone: string,
): { leaked: boolean; reasonZh: string; reasonEn: string } {
  const tzLower = (intlTimeZone || '').toLowerCase()
  const netTzLower = (networkTimeZone || '').toLowerCase()
  const tzIsCn = CN_TIMEZONES.has(tzLower) || CN_TIMEZONES.has(netTzLower)
  const tzIsJp = tzLower === 'asia/tokyo' || netTzLower === 'asia/tokyo'
  const tzIsKr = tzLower === 'asia/seoul' || netTzLower === 'asia/seoul'

  // Native localized timezone strings always indicate host locale leakage when their script is disallowed,
  // regardless of the active IANA timezone (e.g. a ja-JP browser in Asia/Shanghai renders "中国標準時", never "中国标准时间").
  if (!allowed.has('zh') && /(中国标准时间|台北标准时间|香港标准时间)/.test(dateString)) {
    return {
      leaked: true,
      reasonZh: `Date.toString() 暴露中文宿主机时区名称：${dateString}`,
      reasonEn: `Date.toString() exposes Chinese host timezone name: ${dateString}`,
    }
  }
  if (!allowed.has('ja') && /(日本標準時)/.test(dateString)) {
    return {
      leaked: true,
      reasonZh: `Date.toString() 暴露日文宿主机时区名称：${dateString}`,
      reasonEn: `Date.toString() exposes Japanese host timezone name: ${dateString}`,
    }
  }
  if (!allowed.has('ko') && /(대한민국 표준시)/.test(dateString)) {
    return {
      leaked: true,
      reasonZh: `Date.toString() 暴露韩文宿主机时区名称：${dateString}`,
      reasonEn: `Date.toString() exposes Korean host timezone name: ${dateString}`,
    }
  }

  if (!allowed.has('zh') && !tzIsCn && /(China Standard Time|Taipei Standard Time|Hong Kong Standard Time)/i.test(dateString)) {
    return {
      leaked: true,
      reasonZh: `Date.toString() 暴露中文宿主机时区名称：${dateString}`,
      reasonEn: `Date.toString() exposes Chinese host timezone name: ${dateString}`,
    }
  }
  if (!allowed.has('ja') && !tzIsJp && /(Japan Standard Time|日本标准时间)/i.test(dateString)) {
    return {
      leaked: true,
      reasonZh: `Date.toString() 暴露日文宿主机时区名称：${dateString}`,
      reasonEn: `Date.toString() exposes Japanese host timezone name: ${dateString}`,
    }
  }
  if (!allowed.has('ko') && !tzIsKr && /(Korean Standard Time|韩国标准时间)/i.test(dateString)) {
    return {
      leaked: true,
      reasonZh: `Date.toString() 暴露韩文宿主机时区名称：${dateString}`,
      reasonEn: `Date.toString() exposes Korean host timezone name: ${dateString}`,
    }
  }
  if (allowed.size === 0 && CJK_REGEX.test(dateString)) {
    return {
      leaked: true,
      reasonZh: `Date.toString() 含东亚字符：${dateString}`,
      reasonEn: `Date.toString() contains East Asian characters: ${dateString}`,
    }
  }
  return { leaked: false, reasonZh: '', reasonEn: '' }
}

function unquoteHeader(raw: string): string {
  return (raw || '').trim().replace(/^"(.*)"$/, '$1')
}

function parseBrandListHeader(raw: string): Array<{ brand: string; version: string }> {
  const out: Array<{ brand: string; version: string }> = []
  const re = /"([^"]+)"\s*;\s*v="([^"]*)"/g
  let m: RegExpExecArray | null = re.exec(raw || '')
  while (m) {
    out.push({ brand: m[1], version: m[2] })
    m = re.exec(raw || '')
  }
  return out
}

function filterRealBrands(list: Array<{ brand: string; version: string }>): Array<{ brand: string; version: string }> {
  return list.filter((b) => !/not[^a-z0-9]{0,3}a[^a-z0-9]{0,3}brand/i.test(b.brand))
}

function parseDisableSpoofingSet(raw?: string): Set<string> {
  return new Set(
    (raw || '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  )
}

function evaluateNetworkLayer(ctx: CheckContext, network: NetworkProbeResult, probing?: ProbingState): LayerReport {
  if (probing?.network) {
    return {
      id: 'network',
      titleZh: '1. 网络出口与地区对齐',
      titleEn: '1. Exit Network & Geo Alignment',
      summaryStatus: 'info',
      items: [
        {
          id: 'net-pending',
          labelZh: '外网出口探测',
          labelEn: 'Exit IP Probe',
          status: 'info',
          actual: '正在异步探测出口 IP 与地区...',
          actualEn: 'Probing exit IP and geolocation asynchronously...',
          detailZh: '本地隔离与渲染层已先行完成，网络结果返回后自动回填。',
          detailEn: 'Local probes finished first; network telemetry will backfill automatically.',
        },
      ],
    }
  }

  if (network.skippedOffline) {
    return {
      id: 'network',
      titleZh: '1. 网络出口与地区对齐',
      titleEn: '1. Exit Network & Geo Alignment',
      summaryStatus: 'skip',
      items: [
        {
          id: 'net-offline',
          labelZh: '外网出口探测',
          labelEn: 'Exit IP Probe',
          status: 'skip',
          actual: '未执行（离线隐私模式）',
          actualEn: 'Skipped (offline privacy mode)',
          detailZh: '默认零外联；如需核验代理出口 IP、地区与协议，可点击上方「按需联网探测」。',
          detailEn: 'Skipped to keep zero egress. Trigger "Probe IP / WebRTC" to inspect exit IP, geo, and protocol.',
        },
      ],
    }
  }

  const items: CheckItem[] = []
  const expectedCountry = (ctx.proxy.expectedCountry || '').trim().toUpperCase()
  const actualCountry = (network.country || '').trim().toUpperCase()
  let ipStatus: CheckStatus = network.ip ? 'pass' : 'fail'
  let ipSeverity: SeverityLevel | undefined = network.ip ? undefined : 'P0'
  let ipPoints: number | undefined = network.ip ? undefined : 70
  let ipDetailZh = network.source
    ? `数据源：${network.source}`
    : '出口网络不可达，未能获取出口 IP（代理可能失效或外网受阻）'
  let ipDetailEn = network.source
    ? `Source: ${network.source}`
    : 'Exit network unreachable; unable to determine exit IP (proxy may be down or egress blocked)'

  if (network.ip && expectedCountry) {
    if (actualCountry === expectedCountry) {
      ipStatus = 'pass'
      ipSeverity = undefined
      ipPoints = undefined
      ipDetailZh = `出口国家 ${actualCountry} 与代理预期一致（${network.source}）`
      ipDetailEn = `Exit country ${actualCountry} matches expected (${network.source})`
    } else if (actualCountry) {
      ipStatus = 'warn'
      ipSeverity = 'P2'
      ipPoints = undefined
      ipDetailZh = `代理预期 ${expectedCountry}，实测 ${actualCountry}，请核对节点是否已漂移`
      ipDetailEn = `Expected ${expectedCountry}, observed ${actualCountry}; verify proxy node.`
    }
  }

  items.push({
    id: 'net-ip',
    labelZh: '出口 IP 与国家',
    labelEn: 'Exit IP & Country',
    status: ipStatus,
    severity: ipSeverity,
    bucket: 'network',
    points: ipPoints,
    expected: expectedCountry || undefined,
    actual: network.ip ? `${network.ip}${actualCountry ? ` (${actualCountry})` : ''}` : '-',
    copyValue: network.ip || undefined,
    detailZh: ipDetailZh,
    detailEn: ipDetailEn,
  })

  const locParts = [network.city, network.region, actualCountry].filter(Boolean)
  const geoDisplay = [locParts.join(', '), network.asn ? `AS${network.asn}` : '', network.asOrganization].filter(Boolean).join(' · ') || '-'
  items.push({
    id: 'net-geo',
    labelZh: '地理位置与 ASN',
    labelEn: 'Location & ASN',
    status: 'info',
    actual: geoDisplay,
    copyValue: geoDisplay !== '-' ? geoDisplay : undefined,
    detailZh: [
      network.timezone ? `出口时区：${network.timezone}` : '',
      network.colo ? `边缘节点：${network.colo}` : '',
    ].filter(Boolean).join(' · ') || undefined,
    detailEn: [
      network.timezone ? `Exit TZ: ${network.timezone}` : '',
      network.colo ? `Edge colo: ${network.colo}` : '',
    ].filter(Boolean).join(' · ') || undefined,
  })

  const isH3 = network.httpProtocol.toLowerCase().includes('3') || network.httpProtocol.toLowerCase().includes('h3')
  items.push({
    id: 'net-proto',
    labelZh: '传输协议与 TLS',
    labelEn: 'Protocol & TLS',
    status: network.httpProtocol ? 'pass' : 'info',
    actual: [network.httpProtocol, network.tlsVersion, network.tlsCipher].filter(Boolean).join(' / ') || '-',
    detailZh: !network.httpProtocol ? '未获取到协议信息' : isH3 ? '已使用 HTTP/3 (QUIC)' : 'HTTP/2 或 HTTP/1.1 连接',
    detailEn: !network.httpProtocol ? 'Protocol metadata unavailable' : isH3 ? 'HTTP/3 (QUIC) active' : 'HTTP/2 or HTTP/1.1 active',
  })

  if (network.errors.length > 0 && !network.ip) {
    items.push({
      id: 'net-errors',
      labelZh: '探测异常明细',
      labelEn: 'Probe Error Details',
      status: 'info',
      actual: network.errors.join(' | '),
      detailZh: '代理不可达或第三方源限流，已在「出口 IP 与国家」计入不可达扣分，此处仅展示原始错误。',
      detailEn: 'Proxy unreachable or upstream rate-limited; scored under Exit IP & Country without double deduction.',
    })
  }

  return {
    id: 'network',
    titleZh: '1. 网络出口与地区对齐',
    titleEn: '1. Exit Network & Geo Alignment',
    summaryStatus: summarizeLayerStatus(items),
    items,
  }
}

function evaluateHeadersLayer(
  ctx: CheckContext,
  network: NetworkProbeResult,
  host: HostIsolationProbeResult,
  rendering: RenderingProbeResult,
  allowedScripts: Set<EastAsianScript>,
  probing?: ProbingState,
): LayerReport {
  if (probing?.network) {
    return {
      id: 'headers',
      titleZh: '2. HTTP 请求头真实回显',
      titleEn: '2. HTTP Request Header Echo',
      summaryStatus: 'info',
      items: [
        {
          id: 'hdr-pending',
          labelZh: 'HTTP 请求头回显',
          labelEn: 'HTTP Header Echo',
          status: 'info',
          actual: '正在请求同源 /api/echo...',
          actualEn: 'Fetching same-origin /api/echo...',
          detailZh: '等待边缘 Worker 回显原始请求头。',
          detailEn: 'Waiting for edge Worker to echo incoming HTTP headers.',
        },
      ],
    }
  }

  if (network.skippedOffline) {
    return {
      id: 'headers',
      titleZh: '2. HTTP 请求头真实回显',
      titleEn: '2. HTTP Request Header Echo',
      summaryStatus: 'skip',
      items: [
        {
          id: 'hdr-offline',
          labelZh: 'HTTP 请求头回显',
          labelEn: 'HTTP Header Echo',
          status: 'skip',
          actual: '未执行（离线 file:// 无 HTTP 请求）',
          actualEn: 'Skipped (file:// sends no HTTP headers)',
          detailZh: '本地静态页不发送 HTTP 请求；如需对比 Accept-Language / Sec-CH-UA-*，请使用在线完整模式。',
          detailEn: 'Offline file:// does not issue HTTP requests. Use Online Full mode to inspect incoming headers.',
        },
      ],
    }
  }

  if (!network.echoAvailable) {
    return {
      id: 'headers',
      titleZh: '2. HTTP 请求头真实回显',
      titleEn: '2. HTTP Request Header Echo',
      summaryStatus: 'info',
      items: [
        {
          id: 'hdr-fallback',
          labelZh: '同源 /api/echo 不可用',
          labelEn: 'Same-origin /api/echo unavailable',
          status: 'info',
          actual: '未连接同源 /api/echo',
          actualEn: 'Not connected to same-origin /api/echo',
          detailZh: '当前环境未连接到同源 /api/echo 服务，无法读取浏览器发出的原始 HTTP 请求头。',
          detailEn: 'Same-origin /api/echo is unavailable in this environment, so incoming HTTP headers cannot be echoed.',
        },
      ],
    }
  }

  const items: CheckItem[] = []
  const acceptLang = network.headers['accept-language'] || ''
  const expectedLang = ctx.expected.language || ctx.expected.acceptLanguage || ''
  const jsLang = host.navigatorLanguage || ''
  const jsLangScript = scriptOfLang(jsLang)
  const jsLangAllowed = !jsLangScript || allowedScripts.has(jsLangScript)
  const refLang = expectedLang || (jsLangAllowed ? jsLang : '')
  const alTags = parseLanguageList(acceptLang)

  let alStatus: CheckStatus = 'pass'
  let alSeverity: SeverityLevel | undefined
  let alNoteZh = 'HTTP Accept-Language 与 JS 及目标语言一致'
  let alNoteEn = 'HTTP Accept-Language aligns with JS and target language'

  if (!acceptLang) {
    alStatus = 'warn'
    alSeverity = 'P2'
    alNoteZh = '请求未携带 Accept-Language 请求头'
    alNoteEn = 'Request omitted the Accept-Language header'
  } else {
    const leakedTags = findForbiddenEastAsianTags(alTags, allowedScripts)
    const vsJs = jsLang ? compareLanguageTag(jsLang, acceptLang) : 'exact'
    const vsExpected = expectedLang ? compareLanguageTag(expectedLang, acceptLang) : 'exact'

    if (leakedTags.length > 0) {
      alStatus = 'fail'
      alSeverity = 'P1'
      alNoteZh = `Accept-Language 泄漏了非目标东亚语言：${leakedTags.join(', ')}`
      alNoteEn = `Accept-Language leaks non-target East Asian locale: ${leakedTags.join(', ')}`
    } else if (vsJs === 'mismatch') {
      alStatus = 'fail'
      alSeverity = 'P1'
      alNoteZh = `HTTP Accept-Language（${alTags[0] || acceptLang}）与 JS navigator.language（${jsLang}）主语言不一致`
      alNoteEn = `HTTP Accept-Language (${alTags[0] || acceptLang}) mismatches JS navigator.language (${jsLang})`
    } else if (expectedLang && vsExpected === 'mismatch') {
      alStatus = 'fail'
      alSeverity = 'P1'
      alNoteZh = `HTTP Accept-Language（${alTags[0] || acceptLang}）与实例预期语言（${expectedLang}）不一致`
      alNoteEn = `HTTP Accept-Language (${alTags[0] || acceptLang}) mismatches expected profile language (${expectedLang})`
    } else if (vsJs === 'base-only') {
      alStatus = 'warn'
      alSeverity = 'P2'
      alNoteZh = `HTTP Accept-Language（${alTags[0]}）与 JS（${jsLang}）同语种但区域子标签不同`
      alNoteEn = `HTTP Accept-Language (${alTags[0]}) and JS (${jsLang}) share base language but differ in region subtag`
    } else if (expectedLang && vsExpected === 'base-only') {
      alStatus = 'warn'
      alSeverity = 'P2'
      alNoteZh = `HTTP Accept-Language（${alTags[0]}）与预期（${expectedLang}）同语种但区域子标签不同`
      alNoteEn = `HTTP Accept-Language (${alTags[0]}) and expected (${expectedLang}) share base language but differ in region subtag`
    }
  }

  items.push({
    id: 'hdr-accept-lang',
    labelZh: 'Accept-Language',
    labelEn: 'Accept-Language',
    status: alStatus,
    severity: alSeverity,
    bucket: 'locale',
    expected: refLang || undefined,
    actual: acceptLang || '-',
    copyValue: acceptLang || undefined,
    detailZh: alNoteZh,
    detailEn: alNoteEn,
  })

  const uaHdr = network.headers['user-agent'] || ''
  const uaMatches = Boolean(uaHdr) && uaHdr === rendering.userAgent
  let hdrUaStatus: CheckStatus = !uaHdr ? 'info' : uaMatches ? 'pass' : 'warn'
  let hdrUaSeverity: SeverityLevel | undefined
  let hdrUaDetailZh = !uaHdr ? '未回显 User-Agent 请求头' : '与 JS navigator.userAgent 完全一致'
  let hdrUaDetailEn = !uaHdr ? 'User-Agent header not echoed' : 'Matches JS navigator.userAgent identically'
  if (uaHdr && !uaMatches) {
    const hdrFam = extractUaFamily(uaHdr)
    const jsFam = extractUaFamily(rendering.userAgent)
    const severeUaConflict = Boolean(
      (hdrFam.os && jsFam.os && hdrFam.os !== jsFam.os) ||
        (hdrFam.browser && jsFam.browser && hdrFam.browser !== jsFam.browser),
    )
    if (severeUaConflict) {
      hdrUaStatus = 'fail'
      hdrUaSeverity = 'P1'
      hdrUaDetailZh = 'HTTP User-Agent 与 JS navigator.userAgent 存在跨平台/跨浏览器矛盾'
      hdrUaDetailEn = 'HTTP User-Agent contradicts JS navigator.userAgent across OS or browser family'
    } else {
      hdrUaStatus = 'warn'
      hdrUaSeverity = 'P2'
      hdrUaDetailZh = 'HTTP User-Agent 与 JS navigator.userAgent 存在轻度差异（如版本号/缩减串不同）'
      hdrUaDetailEn = 'Minor difference between HTTP User-Agent and JS navigator.userAgent (e.g. version/reduced UA)'
    }
  }
  items.push({
    id: 'hdr-ua',
    labelZh: 'User-Agent',
    labelEn: 'User-Agent',
    status: hdrUaStatus,
    severity: hdrUaSeverity,
    bucket: 'headers',
    expected: rendering.userAgent || undefined,
    actual: uaHdr || '-',
    copyValue: uaHdr || undefined,
    detailZh: hdrUaDetailZh,
    detailEn: hdrUaDetailEn,
  })

  const chPlatform = unquoteHeader(network.headers['sec-ch-ua-platform'] || '')
  const jsPlatform = rendering.uaData?.platform || ''
  const chPlatformMatched = Boolean(chPlatform && jsPlatform) && chPlatform.toLowerCase() === jsPlatform.toLowerCase()
  const chPlatformStatus: CheckStatus = chPlatform && jsPlatform ? (chPlatformMatched ? 'pass' : 'fail') : 'info'
  items.push({
    id: 'hdr-ch-platform',
    labelZh: 'Sec-CH-UA-Platform',
    labelEn: 'Sec-CH-UA-Platform',
    status: chPlatformStatus,
    severity: chPlatformStatus === 'fail' ? 'P1' : undefined,
    bucket: 'headers',
    expected: jsPlatform || undefined,
    actual: chPlatform || '-',
    copyValue: chPlatform || undefined,
    detailZh: chPlatform && jsPlatform
      ? (chPlatformMatched ? 'HTTP 与 JS userAgentData.platform 一致' : `HTTP (${chPlatform}) 与 JS (${jsPlatform}) 平台冲突`)
      : '浏览器未发送 Sec-CH-UA-Platform 或无 userAgentData（Firefox / Safari 正常）',
    detailEn: chPlatform && jsPlatform
      ? (chPlatformMatched ? 'Matches JS userAgentData.platform' : `HTTP (${chPlatform}) contradicts JS (${jsPlatform})`)
      : 'Sec-CH-UA-Platform or userAgentData unavailable (normal on Firefox / Safari)',
  })

  // Cross-check Sec-CH-UA low + high-entropy headers against JS navigator.userAgentData
  const pvHdr = unquoteHeader(network.headers['sec-ch-ua-platform-version'] || '')
  const archHdr = unquoteHeader(network.headers['sec-ch-ua-arch'] || '')
  const bitsHdr = unquoteHeader(network.headers['sec-ch-ua-bitness'] || '')
  const modelHdr = unquoteHeader(network.headers['sec-ch-ua-model'] || '')
  const mobileHdr = (network.headers['sec-ch-ua-mobile'] || '').trim()
  const brandsHdr = network.headers['sec-ch-ua'] || ''
  const fvlHdr = network.headers['sec-ch-ua-full-version-list'] || ''

  const chMismatchesZh: string[] = []
  const chMismatchesEn: string[] = []
  let chCompared = 0

  if (rendering.uaData) {
    const hasHdr = (name: string): boolean => Object.prototype.hasOwnProperty.call(network.headers, name)
    if (hasHdr('sec-ch-ua-platform-version') && rendering.uaData.platformVersion !== undefined) {
      if (pvHdr || rendering.uaData.platformVersion) {
        chCompared += 1
        if (pvHdr !== rendering.uaData.platformVersion) {
          chMismatchesZh.push(`platformVersion(HTTP=${pvHdr || '""'} ≠ JS=${rendering.uaData.platformVersion || '""'})`)
          chMismatchesEn.push(`platformVersion(HTTP=${pvHdr || '""'} != JS=${rendering.uaData.platformVersion || '""'})`)
        }
      }
    }
    if (hasHdr('sec-ch-ua-arch') && rendering.uaData.architecture !== undefined) {
      if (archHdr || rendering.uaData.architecture) {
        chCompared += 1
        if (archHdr.toLowerCase() !== rendering.uaData.architecture.toLowerCase()) {
          chMismatchesZh.push(`arch(HTTP=${archHdr || '""'} ≠ JS=${rendering.uaData.architecture || '""'})`)
          chMismatchesEn.push(`arch(HTTP=${archHdr || '""'} != JS=${rendering.uaData.architecture || '""'})`)
        }
      }
    }
    if (hasHdr('sec-ch-ua-bitness') && rendering.uaData.bitness !== undefined) {
      if (bitsHdr || rendering.uaData.bitness) {
        chCompared += 1
        if (bitsHdr !== rendering.uaData.bitness) {
          chMismatchesZh.push(`bitness(HTTP=${bitsHdr || '""'} ≠ JS=${rendering.uaData.bitness || '""'})`)
          chMismatchesEn.push(`bitness(HTTP=${bitsHdr || '""'} != JS=${rendering.uaData.bitness || '""'})`)
        }
      }
    }
    if (hasHdr('sec-ch-ua-model') && rendering.uaData.model !== undefined) {
      if (modelHdr || rendering.uaData.model) {
        chCompared += 1
        if (modelHdr !== rendering.uaData.model) {
          chMismatchesZh.push(`model(HTTP=${modelHdr || '""'} ≠ JS=${rendering.uaData.model || '""'})`)
          chMismatchesEn.push(`model(HTTP=${modelHdr || '""'} != JS=${rendering.uaData.model || '""'})`)
        }
      }
    }
    if (mobileHdr) {
      chCompared += 1
      const hdrMobile = mobileHdr === '?1'
      if (hdrMobile !== rendering.uaData.mobile) {
        chMismatchesZh.push(`mobile(HTTP=${mobileHdr} ≠ JS=${String(rendering.uaData.mobile)})`)
        chMismatchesEn.push(`mobile(HTTP=${mobileHdr} != JS=${String(rendering.uaData.mobile)})`)
      }
    }
    if (brandsHdr && rendering.uaData.brands.length > 0) {
      chCompared += 1
      const hdrReal = filterRealBrands(parseBrandListHeader(brandsHdr)).map((b) => `${b.brand}/${b.version}`).sort().join(',')
      const jsReal = filterRealBrands(rendering.uaData.brands).map((b) => `${b.brand}/${b.version}`).sort().join(',')
      if (hdrReal && jsReal && hdrReal !== jsReal) {
        chMismatchesZh.push(`brands(HTTP=${hdrReal} ≠ JS=${jsReal})`)
        chMismatchesEn.push(`brands(HTTP=${hdrReal} != JS=${jsReal})`)
      }
    }
    if (fvlHdr && rendering.uaData.fullVersionList && rendering.uaData.fullVersionList.length > 0) {
      chCompared += 1
      const hdrFvl = filterRealBrands(parseBrandListHeader(fvlHdr)).map((b) => `${b.brand}/${b.version}`).sort().join(',')
      const jsFvl = filterRealBrands(rendering.uaData.fullVersionList).map((b) => `${b.brand}/${b.version}`).sort().join(',')
      if (hdrFvl && jsFvl && hdrFvl !== jsFvl) {
        chMismatchesZh.push(`fullVersionList 不一致`)
        chMismatchesEn.push(`fullVersionList mismatch`)
      }
    }
  }

  const highActual = [
    pvHdr ? `pv=${pvHdr}` : '',
    archHdr ? `arch=${archHdr}` : '',
    bitsHdr ? `bits=${bitsHdr}` : '',
    mobileHdr ? `mobile=${mobileHdr}` : '',
    modelHdr ? `model=${modelHdr}` : '',
    fvlHdr ? `fvl=${fvlHdr}` : brandsHdr ? `ua=${brandsHdr}` : '',
  ].filter(Boolean).join(' · ') || '-'

  const jsHighSummary = rendering.uaData
    ? [
        rendering.uaData.platformVersion ? `pv=${rendering.uaData.platformVersion}` : '',
        rendering.uaData.architecture ? `arch=${rendering.uaData.architecture}` : '',
        rendering.uaData.bitness ? `bits=${rendering.uaData.bitness}` : '',
        `mobile=${rendering.uaData.mobile ? '?1' : '?0'}`,
      ].filter(Boolean).join(' · ')
    : undefined

  const chHighStatus: CheckStatus = chMismatchesZh.length > 0 ? 'fail' : chCompared > 0 ? 'pass' : 'info'
  items.push({
    id: 'hdr-ch-high',
    labelZh: 'Sec-CH-UA 高熵头比对',
    labelEn: 'Client Hints Cross-Check',
    status: chHighStatus,
    severity: chHighStatus === 'fail' ? 'P1' : undefined,
    bucket: 'headers',
    expected: jsHighSummary,
    actual: highActual,
    copyValue: highActual !== '-' ? highActual : undefined,
    detailZh: chMismatchesZh.length > 0
      ? `HTTP 高熵头与 JS userAgentData 冲突：${chMismatchesZh.join('；')}`
      : chCompared > 0
        ? `已核验 ${chCompared} 项 Client Hints，HTTP 请求头与 JS userAgentData 完全一致`
        : '当前浏览器未发送高熵 Client Hints（首访或非 Chromium 浏览器正常）',
    detailEn: chMismatchesEn.length > 0
      ? `HTTP Client Hints contradict JS userAgentData: ${chMismatchesEn.join('; ')}`
      : chCompared > 0
        ? `Verified ${chCompared} Client Hints; HTTP headers match JS userAgentData`
        : 'High-entropy Client Hints not sent (normal on non-Chromium browsers or first request)',
  })

  // DNT & Sec-GPC header vs JS consistency
  const dntHdr = (network.headers['dnt'] || '').trim()
  const gpcHdr = (network.headers['sec-gpc'] || '').trim()
  const jsDnt = (rendering.doNotTrack || '').trim()
  const jsGpc = rendering.globalPrivacyControl
  const privacyMismatchesZh: string[] = []
  const privacyMismatchesEn: string[] = []
  const hasAnyPrivacySignal = Boolean(dntHdr || gpcHdr || (jsDnt && jsDnt !== 'unspecified') || jsGpc === true)

  if (dntHdr && jsDnt && jsDnt !== 'unspecified' && dntHdr !== jsDnt) {
    privacyMismatchesZh.push(`DNT(HTTP=${dntHdr} ≠ JS=${jsDnt})`)
    privacyMismatchesEn.push(`DNT(HTTP=${dntHdr} != JS=${jsDnt})`)
  } else if (dntHdr === '1' && (!jsDnt || jsDnt === 'unspecified')) {
    privacyMismatchesZh.push(`DNT(HTTP=1 但 JS=${jsDnt || 'null'})`)
    privacyMismatchesEn.push(`DNT(HTTP=1 but JS=${jsDnt || 'null'})`)
  } else if (!dntHdr && jsDnt === '1') {
    privacyMismatchesZh.push(`DNT(HTTP 未携带但 JS=1)`)
    privacyMismatchesEn.push(`DNT(HTTP absent but JS=1)`)
  }
  if (gpcHdr && jsGpc !== null && jsGpc !== undefined) {
    const hdrGpcBool = gpcHdr === '1'
    if (hdrGpcBool !== jsGpc) {
      privacyMismatchesZh.push(`Sec-GPC(HTTP=${gpcHdr} ≠ JS=${String(jsGpc)})`)
      privacyMismatchesEn.push(`Sec-GPC(HTTP=${gpcHdr} != JS=${String(jsGpc)})`)
    }
  } else if (gpcHdr === '1' && (jsGpc === null || jsGpc === undefined)) {
    privacyMismatchesZh.push(`Sec-GPC(HTTP=1 但 JS=undefined)`)
    privacyMismatchesEn.push(`Sec-GPC(HTTP=1 but JS=undefined)`)
  } else if (!gpcHdr && jsGpc === true) {
    privacyMismatchesZh.push(`Sec-GPC(HTTP 未携带但 JS=true)`)
    privacyMismatchesEn.push(`Sec-GPC(HTTP absent but JS=true)`)
  }

  const privActual = `DNT=${dntHdr || 'none'} · Sec-GPC=${gpcHdr || 'none'}`
  const privExpected = hasAnyPrivacySignal
    ? `JS DNT=${jsDnt || 'none'} · GPC=${jsGpc === null || jsGpc === undefined ? 'none' : String(jsGpc)}`
    : undefined
  items.push({
    id: 'hdr-privacy',
    labelZh: 'DNT / Sec-GPC 隐私头',
    labelEn: 'DNT / Sec-GPC Headers',
    status: privacyMismatchesZh.length > 0 ? 'warn' : hasAnyPrivacySignal ? 'pass' : 'info',
    severity: privacyMismatchesZh.length > 0 ? 'P2' : undefined,
    bucket: 'headers',
    expected: privExpected,
    actual: privActual,
    detailZh: privacyMismatchesZh.length > 0
      ? `HTTP 隐私头与 JS 属性不一致：${privacyMismatchesZh.join('；')}`
      : hasAnyPrivacySignal
        ? 'HTTP DNT / Sec-GPC 与 JS 属性一致'
        : '均未启用 DNT 与 Sec-GPC（常规桌面浏览器默认状态）',
    detailEn: privacyMismatchesEn.length > 0
      ? `HTTP privacy headers diverge from JS: ${privacyMismatchesEn.join('; ')}`
      : hasAnyPrivacySignal
        ? 'HTTP DNT / Sec-GPC align with JS properties'
        : 'Neither DNT nor Sec-GPC is set (standard desktop browser default)',
  })

  return {
    id: 'headers',
    titleZh: '2. HTTP 请求头真实回显',
    titleEn: '2. HTTP Request Header Echo',
    summaryStatus: summarizeLayerStatus(items),
    items,
  }
}

function evaluateWebRTCLayer(
  ctx: CheckContext,
  network: NetworkProbeResult,
  webrtc: WebRTCProbeResult,
  probing?: ProbingState,
): LayerReport {
  if (probing?.webrtc) {
    return {
      id: 'webrtc',
      titleZh: '3. WebRTC 泄漏防护',
      titleEn: '3. WebRTC Leak Protection',
      summaryStatus: 'info',
      items: [
        {
          id: 'rtc-pending',
          labelZh: 'WebRTC ICE 采集',
          labelEn: 'WebRTC ICE Gathering',
          status: 'info',
          actual: '正在异步采集 STUN / ICE 候选...',
          actualEn: 'Gathering WebRTC STUN / ICE candidates...',
          detailZh: '最多等待 4 秒完成 ICE 收集后自动刷新。',
          detailEn: 'Waiting up to 4s for ICE gathering to finish.',
        },
      ],
    }
  }

  if (webrtc.skippedOffline) {
    return {
      id: 'webrtc',
      titleZh: '3. WebRTC 泄漏防护',
      titleEn: '3. WebRTC Leak Protection',
      summaryStatus: 'skip',
      items: [
        {
          id: 'rtc-offline',
          labelZh: 'WebRTC ICE 采集',
          labelEn: 'WebRTC ICE Gathering',
          status: 'skip',
          actual: '未执行（离线隐私模式）',
          actualEn: 'Skipped (offline privacy mode)',
          detailZh: '跳过外网 STUN 探测；点击「按需联网探测」可验证是否存在公网或内网泄漏。',
          detailEn: 'Skipped external STUN probe in offline mode. Use "Probe IP / WebRTC" to inspect leaks.',
        },
      ],
    }
  }

  if (!webrtc.supported) {
    return {
      id: 'webrtc',
      titleZh: '3. WebRTC 泄漏防护',
      titleEn: '3. WebRTC Leak Protection',
      summaryStatus: 'info',
      items: [
        {
          id: 'rtc-unsupported',
          labelZh: 'RTCPeerConnection',
          labelEn: 'RTCPeerConnection',
          status: 'info',
          actual: '不支持',
          actualEn: 'Not supported',
          detailZh: '当前浏览器禁用或不支持 WebRTC API。',
          detailEn: 'WebRTC API is disabled or unsupported in this browser.',
        },
      ],
    }
  }

  const items: CheckItem[] = []
  const hasProbeError = Boolean(webrtc.error)
  const hasRawHost = webrtc.rawHostIPs.length > 0

  let hostStatus: CheckStatus = 'pass'
  let hostSeverity: SeverityLevel | undefined
  let hostDetailZh = '未暴露真实局域网 IP'
  let hostDetailEn = 'No raw private LAN IPs exposed'
  if (hasRawHost) {
    hostStatus = 'fail'
    hostSeverity = 'P1'
    hostDetailZh = '检测到真实局域网 IP，存在内网拓扑泄漏风险'
    hostDetailEn = 'Exposed raw private LAN IP address.'
  } else if (hasProbeError) {
    hostStatus = 'warn'
    hostSeverity = 'P2'
    hostDetailZh = `WebRTC 探测异常（${webrtc.error}），无法确认内网候选状态`
    hostDetailEn = `WebRTC probe error (${webrtc.error}); cannot confirm LAN candidate isolation.`
  }

  items.push({
    id: 'rtc-host',
    labelZh: '真实内网 IP (raw host)',
    labelEn: 'Raw Local Host IPs',
    status: hostStatus,
    severity: hostSeverity,
    bucket: hasRawHost ? 'rtc-host' : 'webrtc',
    actual: hasRawHost ? webrtc.rawHostIPs.join(', ') : hasProbeError ? '探测异常' : '未暴露（0 个）',
    actualEn: hasRawHost ? webrtc.rawHostIPs.join(', ') : hasProbeError ? 'Probe error' : 'None (0)',
    copyValue: hasRawHost ? webrtc.rawHostIPs.join(', ') : undefined,
    detailZh: hostDetailZh,
    detailEn: hostDetailEn,
  })

  items.push({
    id: 'rtc-mdns',
    labelZh: 'mDNS 隐私占位 (.local)',
    labelEn: 'mDNS Privacy Hosts (.local)',
    status: webrtc.mdnsHosts.length > 0 ? 'pass' : 'info',
    actual: webrtc.mdnsHosts.length > 0 ? `${webrtc.mdnsHosts.length} 个（${webrtc.mdnsHosts[0]}）` : '0 个',
    actualEn: webrtc.mdnsHosts.length > 0 ? `${webrtc.mdnsHosts.length} (${webrtc.mdnsHosts[0]})` : '0',
    detailZh: 'Chromium 默认以随机 .local 地址隐藏内网 IP，属于隐私保护正常行为（不构成泄漏）',
    detailEn: 'Chromium masks private IPs with random .local mDNS names (privacy protection, not a leak).',
  })

  const udpMode = (ctx.expected.webrtcUdpMode || '').toLowerCase()
  const policy = (ctx.expected.webrtcPolicy || '').toLowerCase()
  const isStrictBlocked = udpMode === 'block' || policy === 'disable_non_proxied_udp'
  let srflxStatus: CheckStatus = 'info'
  let srflxSeverity: SeverityLevel | undefined
  let srflxPoints: number | undefined
  let srflxDetailZh = ''
  let srflxDetailEn = ''

  if (hasProbeError) {
    srflxStatus = 'warn'
    srflxSeverity = 'P2'
    srflxDetailZh = `WebRTC 探测报错（${webrtc.error}），不能判定为安全通过`
    srflxDetailEn = `WebRTC probe failed (${webrtc.error}); cannot treat as passed.`
  } else if (webrtc.srflxIPs.length === 0) {
    if (!network.ip) {
      srflxStatus = 'info'
      srflxSeverity = undefined
      srflxDetailZh = `出口网络不可达${webrtc.timedOut ? `（ICE 采集超时 ${webrtc.durationMs}ms）` : ''}，无法完成公网反射对照`
      srflxDetailEn = `Exit network unreachable${webrtc.timedOut ? ` (ICE gather timed out after ${webrtc.durationMs}ms)` : ''}; unable to cross-check reflexive IP.`
    } else if (webrtc.timedOut && webrtc.gatherState === 'new') {
      srflxStatus = 'warn'
      srflxSeverity = 'P2'
      srflxDetailZh = `ICE 采集超时且未启动（${webrtc.durationMs}ms，state=new），无法确认 WebRTC 行为`
      srflxDetailEn = `ICE gathering timed out before starting (${webrtc.durationMs}ms, state=new).`
    } else {
      srflxStatus = 'pass'
      srflxDetailZh = isStrictBlocked
        ? `无公网反射候选${webrtc.timedOut ? '（STUN 超时被拦截）' : ''}：UDP 已阻断或代理不支持 UDP 被内核安全拦截`
        : `未暴露公网反射候选（srflx${webrtc.timedOut ? '，STUN 采集超时' : ''}）`
      srflxDetailEn = isStrictBlocked
        ? `No public srflx candidate${webrtc.timedOut ? ' (STUN timed out safely)' : ''}: UDP blocked or safely refused without leaking host IP.`
        : `No public srflx candidates exposed${webrtc.timedOut ? ' (STUN gather timed out)' : ''}.`
    }
  } else if (network.ip) {
    // Compare against exit IP FIRST so misconfigured udp=direct over a proxy is strictly P0 fail,
    // while genuine direct:// (including dual-stack IPv4/IPv6) passes cleanly without false alarms.
    const netIpNorm = normalizeIpAddress(network.ip)
    const netFamily = ipAddressFamily(netIpNorm)
    const mismatched = webrtc.srflxIPs.filter((ip) => normalizeIpAddress(ip) !== netIpNorm)
    if (mismatched.length > 0) {
      const sameFamilyMismatch = mismatched.filter((ip) => ipAddressFamily(ip) === netFamily)
      const isCrossFamilyOnly = sameFamilyMismatch.length === 0

      if (ctx.proxy.direct) {
        if (isCrossFamilyOnly) {
          srflxStatus = 'pass'
          srflxDetailZh = `直连模式（direct://）：检测到双栈 IPv4/IPv6 候选（出口 ${network.ip}），无代理绕过风险`
          srflxDetailEn = `Direct mode (direct://): dual-stack IPv4/IPv6 candidate observed (exit ${network.ip}); no proxy to bypass.`
        } else {
          srflxStatus = 'info'
          srflxDetailZh = `直连模式（direct://）：公网反射 IP（${mismatched.join(', ')}）与出口 IP（${network.ip}）不同，多出口 / CGNAT 或系统级代理环境下常见`
          srflxDetailEn = `Direct mode (direct://): srflx IP (${mismatched.join(', ')}) differs from exit IP (${network.ip}), common under CGNAT/multi-WAN or OS-level VPN.`
        }
      } else if (ctx.proxy.configured) {
        srflxStatus = 'fail'
        srflxSeverity = 'P0'
        srflxPoints = 45
        const directHintZh = udpMode === 'direct' ? '（当前配置了 --fingerprint-webrtc-udp=direct 导致 UDP 绕过代理）' : ''
        const directHintEn = udpMode === 'direct' ? ' (--fingerprint-webrtc-udp=direct allowed UDP to bypass proxy)' : ''
        const stackHintZh = isCrossFamilyOnly ? `（疑似代理仅承载 ${netFamily.toUpperCase()} 而 WebRTC 泄漏了另一协议族公网 IP）` : ''
        const stackHintEn = isCrossFamilyOnly ? ` (proxy appears ${netFamily.toUpperCase()}-only while WebRTC leaked the other IP stack)` : ''
        srflxDetailZh = `WebRTC 绕过代理泄漏真实公网 IP：${mismatched.join(', ')} ≠ 出口 ${network.ip}${directHintZh}${stackHintZh}`
        srflxDetailEn = `WebRTC leaks non-proxy public IP: ${mismatched.join(', ')} != exit ${network.ip}${directHintEn}${stackHintEn}`
      } else if (isCrossFamilyOnly) {
        srflxStatus = 'warn'
        srflxSeverity = 'P2'
        srflxDetailZh = `WebRTC 返回了不同协议族公网 IP（${mismatched.join(', ')} vs 出口 ${network.ip}）：双栈直连网络下属正常现象；若已启用单栈代理/VPN，则可能存在 IPv4/IPv6 分流泄漏`
        srflxDetailEn = `WebRTC returned a different IP family (${mismatched.join(', ')} vs exit ${network.ip}): normal on dual-stack direct connections, or an IPv4/IPv6 split leak if behind a single-stack proxy/VPN.`
      } else {
        srflxStatus = 'fail'
        srflxSeverity = 'P0'
        srflxPoints = 45
        srflxDetailZh = `WebRTC 绕过代理/VPN 泄漏真实公网 IP：${sameFamilyMismatch.join(', ')} ≠ 出口 ${network.ip}`
        srflxDetailEn = `WebRTC leaks non-proxy public IP: ${sameFamilyMismatch.join(', ')} != exit ${network.ip}`
      }
    } else if (ctx.proxy.direct) {
      srflxStatus = 'pass'
      srflxDetailZh = '直连模式（direct://）：公网反射 IP 与直连出口 IP 一致'
      srflxDetailEn = 'Direct mode (direct://): srflx IP matches direct exit IP.'
    } else if (ctx.proxy.configured) {
      srflxStatus = 'pass'
      srflxDetailZh = '公网反射 IP 与代理出口 IP 完全一致（已成功经代理转发 UDP）'
      srflxDetailEn = 'srflx IP matches proxy exit IP cleanly (proxied over UDP).'
    } else {
      srflxStatus = 'pass'
      srflxDetailZh = '公网反射 IP 与当前出口 IP 一致'
      srflxDetailEn = 'srflx IP aligns with current exit IP.'
    }
  } else {
    if (ctx.proxy.direct) {
      srflxStatus = 'info'
      srflxDetailZh = '直连模式已获取 srflx 候选，但未能拿到出口 IP 做交叉核验'
      srflxDetailEn = 'Direct mode gathered srflx candidate; exit IP unavailable for cross-check.'
    } else {
      srflxStatus = 'warn'
      srflxSeverity = 'P2'
      srflxDetailZh = udpMode === 'direct'
        ? '已配置 udp=direct 且检测到 srflx 候选，但缺少出口 IP 无法核验是否泄漏真实 IP'
        : '已获取 srflx 候选，但未能拿到出口 IP 用于比对'
      srflxDetailEn = udpMode === 'direct'
        ? 'udp=direct active with srflx candidate, but exit IP unavailable to verify leak.'
        : 'srflx candidate present, but exit IP unavailable for comparison.'
    }
  }

  items.push({
    id: 'rtc-srflx',
    labelZh: '公网反射 IP (srflx)',
    labelEn: 'Public Reflexive IP (srflx)',
    status: srflxStatus,
    severity: srflxSeverity,
    bucket: 'webrtc',
    points: srflxPoints,
    expected: network.ip || (isStrictBlocked ? '无或等于代理 IP' : undefined),
    expectedEn: network.ip || (isStrictBlocked ? 'None or equal to proxy IP' : undefined),
    actual: webrtc.srflxIPs.length > 0 ? webrtc.srflxIPs.join(', ') : hasProbeError ? '探测异常' : '无（0 个）',
    actualEn: webrtc.srflxIPs.length > 0 ? webrtc.srflxIPs.join(', ') : hasProbeError ? 'Probe error' : 'None (0)',
    copyValue: webrtc.srflxIPs.length > 0 ? webrtc.srflxIPs.join(', ') : undefined,
    detailZh: srflxDetailZh,
    detailEn: srflxDetailEn,
  })

  if (webrtc.relayIPs.length > 0) {
    items.push({
      id: 'rtc-relay',
      labelZh: '中继候选 IP (relay)',
      labelEn: 'TURN Relay IPs (relay)',
      status: 'info',
      actual: webrtc.relayIPs.join(', '),
      copyValue: webrtc.relayIPs.join(', '),
      detailZh: '检测到 TURN 中继候选地址；relay IP 指向中继服务器而非宿主机真实 IP。',
      detailEn: 'TURN relay candidate detected; relay IPs belong to the relay server rather than the host.',
    })
  }

  if (ctx.engineType === 'aliasmode-chromium') {
    items.push({
      id: 'rtc-mode',
      labelZh: 'Aliasmode UDP 策略',
      labelEn: 'Aliasmode UDP Mode',
      status: 'info',
      actual: udpMode || 'automatic（省略开关，默认 SOCKS5 自动转发）',
      actualEn: udpMode || 'automatic (default SOCKS5 UDP relay)',
      detailZh: `采集耗时 ${webrtc.durationMs}ms，状态 ${webrtc.gatherState}${webrtc.timedOut ? '（超时结束）' : ''}`,
      detailEn: `Gathered in ${webrtc.durationMs}ms (${webrtc.gatherState}${webrtc.timedOut ? ', timed out' : ''})`,
    })
  }

  return {
    id: 'webrtc',
    titleZh: '3. WebRTC 泄漏防护',
    titleEn: '3. WebRTC Leak Protection',
    summaryStatus: summarizeLayerStatus(items),
    items,
  }
}

function evaluateHostIsolationLayer(
  ctx: CheckContext,
  network: NetworkProbeResult,
  host: HostIsolationProbeResult,
  allowedScripts: Set<EastAsianScript>,
  leakedTTSVoices: TTSVoiceInfo[],
  leakedFODFonts: string[],
  probing?: ProbingState,
): LayerReport {
  const items: CheckItem[] = []
  const expectedLang = ctx.expected.language || ctx.expected.acceptLanguage || ''
  const navLangScriptInit = scriptOfLang(host.navigatorLanguage)
  const targetLocale = expectedLang || (!navLangScriptInit || allowedScripts.has(navLangScriptInit) ? host.navigatorLanguage : '')
  const isVanilla = ctx.engineType === 'vanilla-chromium'
  const disabledSpoofing = parseDisableSpoofingSet(ctx.expected.disableSpoofing)

  // 1) Navigator Language + navigator.languages residual check
  const onlineExitCountry = !network.skippedOffline && !probing?.network ? (network.country || '').trim().toUpperCase() : ''
  const navLangScript = scriptOfLang(host.navigatorLanguage)
  const navLangForbidden = Boolean(navLangScript && !allowedScripts.has(navLangScript))
  const leakedNavLangs = findForbiddenEastAsianTags(host.navigatorLanguages, allowedScripts)
  const firstLangMismatch =
    host.navigatorLanguages.length > 0 &&
    Boolean(host.navigatorLanguage) &&
    compareLanguageTag(host.navigatorLanguage, host.navigatorLanguages[0]) === 'mismatch'

  let langStatus: CheckStatus = 'info'
  let langSeverity: SeverityLevel | undefined
  let langDetailZh = `languages: ${host.navigatorLanguages.join(', ') || '-'}`
  let langDetailEn = `languages: ${host.navigatorLanguages.join(', ') || '-'}`

  if (!expectedLang && onlineExitCountry && navLangForbidden) {
    langStatus = 'fail'
    langSeverity = 'P1'
    langDetailZh = `出口国家为 ${onlineExitCountry}，但 navigator.language (${host.navigatorLanguage}) 暴露非目标东亚语言（languages: ${host.navigatorLanguages.join(', ') || '-'}）`
    langDetailEn = `Exit country is ${onlineExitCountry}, but navigator.language (${host.navigatorLanguage}) exposes non-target East Asian locale (languages: ${host.navigatorLanguages.join(', ') || '-'})`
  } else if (leakedNavLangs.length > 0 || navLangForbidden) {
    langStatus = 'fail'
    langSeverity = 'P1'
    const leakedDisplay = leakedNavLangs.length > 0 ? leakedNavLangs.join(', ') : host.navigatorLanguage
    langDetailZh = `navigator.languages 残留非目标东亚语言：${leakedDisplay}（完整列表：${host.navigatorLanguages.join(', ') || '-'}）`
    langDetailEn = `navigator.languages retains non-target East Asian locale: ${leakedDisplay} (full: ${host.navigatorLanguages.join(', ') || '-'})`
  } else if (expectedLang) {
    const cmp = compareLanguageTag(expectedLang, host.navigatorLanguage)
    if (cmp === 'mismatch') {
      langStatus = 'fail'
      langSeverity = 'P1'
      langDetailZh = `预期主语言 ${expectedLang}，实测 ${host.navigatorLanguage}（languages: ${host.navigatorLanguages.join(', ') || '-'}）`
      langDetailEn = `Expected ${expectedLang}, observed ${host.navigatorLanguage} (languages: ${host.navigatorLanguages.join(', ') || '-'})`
    } else if (cmp === 'base-only') {
      langStatus = 'warn'
      langSeverity = 'P2'
      langDetailZh = `预期区域 ${expectedLang}，实测 ${host.navigatorLanguage}（同语种但区域子标签不同）`
      langDetailEn = `Expected ${expectedLang}, observed ${host.navigatorLanguage} (regional subtag differs)`
    } else if (firstLangMismatch) {
      langStatus = 'warn'
      langSeverity = 'P2'
      langDetailZh = `navigator.languages[0] (${host.navigatorLanguages[0]}) 与 navigator.language (${host.navigatorLanguage}) 不一致`
      langDetailEn = `navigator.languages[0] (${host.navigatorLanguages[0]}) disagrees with navigator.language (${host.navigatorLanguage})`
    } else {
      langStatus = 'pass'
    }
  } else if (firstLangMismatch) {
    langStatus = 'warn'
    langSeverity = 'P2'
    langDetailZh = `navigator.languages[0] (${host.navigatorLanguages[0]}) 与 navigator.language (${host.navigatorLanguage}) 不一致`
    langDetailEn = `navigator.languages[0] (${host.navigatorLanguages[0]}) disagrees with navigator.language (${host.navigatorLanguage})`
  } else if (host.navigatorLanguage) {
    langStatus = 'pass'
  }

  items.push({
    id: 'iso-lang',
    labelZh: 'Navigator 语言',
    labelEn: 'Navigator Language',
    status: langStatus,
    severity: langSeverity,
    bucket: 'locale',
    expected: expectedLang || undefined,
    actual: host.navigatorLanguage || '-',
    copyValue: host.navigatorLanguage || undefined,
    detailZh: langDetailZh,
    detailEn: langDetailEn,
  })

  // 2) Intl TimeZone + Date.getTimezoneOffset() + Exit IP / Proxy expected timezone (no short-circuit!)
  const expectedTz = normalizeTimezoneIgnoreSystem(ctx.expected.timezone)
  const liveExitTz = !network.skippedOffline && !probing?.network ? normalizeTimezoneIgnoreSystem(network.timezone) : ''
  const cachedProxyTz = normalizeTimezoneIgnoreSystem(ctx.proxy.expectedTimezone)
  const referenceExitTz = liveExitTz || cachedProxyTz

  const offsetAvailable =
    typeof host.timezoneOffsetMinutes === 'number' &&
    Number.isFinite(host.timezoneOffsetMinutes) &&
    typeof host.intlExpectedOffsetMinutes === 'number' &&
    Number.isFinite(host.intlExpectedOffsetMinutes)
  const offsetMismatch =
    offsetAvailable &&
    Math.abs((host.timezoneOffsetMinutes as number) - (host.intlExpectedOffsetMinutes as number)) > 1
  const dateGmtOffset = parseDateStringGmtOffsetMinutes(host.dateString)
  const dateOffsetMismatch =
    dateGmtOffset !== null &&
    typeof host.intlExpectedOffsetMinutes === 'number' &&
    Number.isFinite(host.intlExpectedOffsetMinutes) &&
    Math.abs(dateGmtOffset - host.intlExpectedOffsetMinutes) > 1

  const offsetSuffix =
    typeof host.timezoneOffsetMinutes === 'number' && Number.isFinite(host.timezoneOffsetMinutes)
      ? ` (${formatUtcOffset(host.timezoneOffsetMinutes)})`
      : ''

  let tzStatus: CheckStatus = 'info'
  let tzSeverity: SeverityLevel | undefined
  let tzPoints: number | undefined
  let tzDetailZh = ''
  let tzDetailEn = ''

  const browserTzCanon = canonicalizeTimezone(host.intlTimeZone)
  const expectedTzCanon = canonicalizeTimezone(expectedTz)
  const liveExitTzCanon = canonicalizeTimezone(liveExitTz)
  const cachedProxyTzCanon = canonicalizeTimezone(cachedProxyTz)
  const refExitTzCanon = canonicalizeTimezone(referenceExitTz)

  const exitCountryHint = onlineExitCountry || (ctx.proxy.expectedCountry || '').trim().toUpperCase()

  if (offsetMismatch || dateOffsetMismatch) {
    tzStatus = 'fail'
    tzSeverity = 'P0'
    tzPoints = 40
    const actualOff = formatUtcOffset(offsetMismatch ? (host.timezoneOffsetMinutes as number) : (dateGmtOffset as number))
    const expOff = formatUtcOffset(host.intlExpectedOffsetMinutes as number)
    tzDetailZh = `Date.getTimezoneOffset() 偏移 ${actualOff} 与 Intl 时区 ${host.intlTimeZone}（${expOff}）冲突，属于不完整时区伪装`
    tzDetailEn = `Date.getTimezoneOffset() (${actualOff}) contradicts Intl timezone ${host.intlTimeZone} (${expOff}); incomplete timezone spoofing.`
  } else if (!isVanilla && expectedTz) {
    if (browserTzCanon !== expectedTzCanon) {
      tzStatus = 'fail'
      tzSeverity = 'P1'
      tzDetailZh = `预期时区 ${expectedTz}，实测 ${host.intlTimeZone}`
      tzDetailEn = `Expected ${expectedTz}, observed ${host.intlTimeZone}`
    } else if (liveExitTz && browserTzCanon !== liveExitTzCanon) {
      const sameCountry = isSameCountryTimezone(browserTzCanon, liveExitTzCanon, onlineExitCountry)
      tzStatus = sameCountry ? 'warn' : 'fail'
      tzSeverity = sameCountry ? 'P2' : 'P1'
      tzDetailZh = sameCountry
        ? `已生效配置时区 ${expectedTz}，与当前出口 IP 时区 ${liveExitTz} 存在同国跨区偏移`
        : `已生效配置时区 ${expectedTz}，但与当前出口 IP 时区 ${liveExitTz} 存在跨国时区错配`
      tzDetailEn = sameCountry
        ? `Matches configured timezone ${expectedTz}; same-country offset from live exit IP timezone ${liveExitTz}`
        : `Matches configured timezone ${expectedTz}, but cross-country mismatch with live exit IP timezone ${liveExitTz}`
    } else if (!liveExitTz && cachedProxyTz && browserTzCanon !== cachedProxyTzCanon) {
      const sameCountry = isSameCountryTimezone(browserTzCanon, cachedProxyTzCanon, ctx.proxy.expectedCountry)
      tzStatus = sameCountry ? 'warn' : 'fail'
      tzSeverity = sameCountry ? 'P2' : 'P1'
      tzDetailZh = sameCountry
        ? `已生效配置时区 ${expectedTz}，与代理节点预期时区 ${cachedProxyTz} 存在同国跨区偏移`
        : `已生效配置时区 ${expectedTz}，但与代理节点预期时区 ${cachedProxyTz} 存在跨国时区错配`
      tzDetailEn = sameCountry
        ? `Matches configured timezone ${expectedTz}; same-country offset from proxy timezone ${cachedProxyTz}`
        : `Matches configured timezone ${expectedTz}, but cross-country mismatch with proxy timezone ${cachedProxyTz}`
    } else {
      tzStatus = 'pass'
      tzDetailZh = liveExitTz
        ? `配置时区、出口 IP 时区与 Date 偏移三方一致`
        : `与实例预期时区及 Date 偏移一致`
      tzDetailEn = liveExitTz
        ? `Configured timezone, exit IP timezone, and Date offset all align.`
        : `Matches configured timezone and Date offset.`
    }
  } else if (referenceExitTz) {
    if (browserTzCanon === refExitTzCanon) {
      tzStatus = 'pass'
      tzDetailZh = liveExitTz ? '与出口 IP 所在时区及 Date 偏移一致' : '与代理节点缓存时区及 Date 偏移一致'
      tzDetailEn = liveExitTz ? 'Matches exit IP timezone and Date offset.' : 'Matches proxy cached timezone and Date offset.'
    } else {
      const sameCountry = isSameCountryTimezone(browserTzCanon, refExitTzCanon, exitCountryHint)
      tzStatus = sameCountry ? 'warn' : 'fail'
      tzSeverity = sameCountry ? 'P2' : 'P1'
      const scopeZh = sameCountry ? '同国跨区偏移' : '跨国时区错配'
      const scopeEn = sameCountry ? 'same-country offset' : 'cross-country mismatch'
      tzDetailZh = isVanilla
        ? `Vanilla 原生模式继承宿主时区 ${host.intlTimeZone}，与出口时区 ${referenceExitTz} 存在${scopeZh}`
        : `${liveExitTz ? '出口 IP 时区' : '代理预期时区'} ${referenceExitTz}，浏览器时区 ${host.intlTimeZone}（${scopeZh}）`
      tzDetailEn = isVanilla
        ? `Vanilla mode inherits host timezone ${host.intlTimeZone} (${scopeEn} vs exit timezone ${referenceExitTz})`
        : `${liveExitTz ? 'Exit IP timezone' : 'Proxy expected timezone'} ${referenceExitTz} vs browser ${host.intlTimeZone} (${scopeEn})`
    }
  } else if (host.intlTimeZone) {
    tzStatus = 'pass'
    tzDetailZh = offsetAvailable ? 'Intl 时区与 Date.getTimezoneOffset() 自洽' : '已读取 Intl 时区'
    tzDetailEn = offsetAvailable ? 'Intl timezone aligns with Date.getTimezoneOffset().' : 'Intl timezone detected.'
  }

  const tzExpectedDisplay = expectedTz && liveExitTz && expectedTzCanon !== liveExitTzCanon
    ? `${expectedTz} / exit: ${liveExitTz}`
    : expectedTz || referenceExitTz || undefined

  items.push({
    id: 'iso-tz',
    labelZh: 'Intl 时区与偏移',
    labelEn: 'Intl TimeZone & Offset',
    status: tzStatus,
    severity: tzSeverity,
    bucket: 'timezone',
    points: tzPoints,
    expected: tzExpectedDisplay,
    actual: host.intlTimeZone ? `${host.intlTimeZone}${offsetSuffix}` : '-',
    copyValue: host.intlTimeZone || undefined,
    detailZh: tzDetailZh || undefined,
    detailEn: tzDetailEn || undefined,
  })

  // 3) Intl DT/Num/Rel locale alignment + Date.toString() CJK / English host timezone check
  const dateLeak = detectDateStringHostLeak(host.dateString, allowedScripts, host.intlTimeZone, liveExitTz || cachedProxyTz)
  const intlTriples: Array<[string, string]> = [
    ['DT', host.intlDateTimeLocale],
    ['Num', host.intlNumberLocale],
    ['Rel', host.intlRelativeLocale],
  ]
  const intlLeaks: string[] = []
  const intlMismatches: string[] = []
  const intlRegionDiffs: string[] = []

  for (const [k, loc] of intlTriples) {
    if (!loc) continue
    const s = scriptOfLang(loc)
    if (s && !allowedScripts.has(s)) {
      intlLeaks.push(`${k}=${loc}`)
    } else if (targetLocale) {
      const cmp = compareLanguageTag(targetLocale, loc)
      if (cmp === 'mismatch') intlMismatches.push(`${k}=${loc}`)
      else if (cmp === 'base-only') intlRegionDiffs.push(`${k}=${loc}`)
    }
  }

  let intlStatus: CheckStatus = 'pass'
  let intlSeverity: SeverityLevel | undefined
  let intlDetailZh = `Date.toString()：${host.dateString}`
  let intlDetailEn = `Date.toString(): ${host.dateString}`

  if (dateLeak.leaked) {
    intlStatus = 'fail'
    intlSeverity = 'P1'
    intlDetailZh = dateLeak.reasonZh
    intlDetailEn = dateLeak.reasonEn
  } else if (intlLeaks.length > 0) {
    intlStatus = 'fail'
    intlSeverity = 'P1'
    intlDetailZh = `Intl API 泄漏非目标东亚区域：${intlLeaks.join(', ')} · Date：${host.dateString}`
    intlDetailEn = `Intl API leaks non-target East Asian locale: ${intlLeaks.join(', ')} · Date: ${host.dateString}`
  } else if (intlMismatches.length > 0) {
    intlStatus = 'fail'
    intlSeverity = 'P1'
    intlDetailZh = `Intl Locale 与目标语言 ${targetLocale} 不一致：${intlMismatches.join(', ')}`
    intlDetailEn = `Intl locales mismatch target language ${targetLocale}: ${intlMismatches.join(', ')}`
  } else if (intlRegionDiffs.length > 0) {
    intlStatus = 'warn'
    intlSeverity = 'P2'
    intlDetailZh = `Intl 区域子标签与 ${targetLocale} 略有差异：${intlRegionDiffs.join(', ')}`
    intlDetailEn = `Intl regional subtag differs from ${targetLocale}: ${intlRegionDiffs.join(', ')}`
  }

  items.push({
    id: 'iso-intl',
    labelZh: 'Intl 全套与 Date 文案',
    labelEn: 'Intl Locales & Date String',
    status: intlStatus,
    severity: intlSeverity,
    bucket: 'locale',
    expected: targetLocale || undefined,
    actual: `DT=${host.intlDateTimeLocale || '-'} · Num=${host.intlNumberLocale || '-'} · Rel=${host.intlRelativeLocale || '-'}`,
    detailZh: intlDetailZh,
    detailEn: intlDetailEn,
  })

  // 4) TTS Local Voice Isolation (computed strictly here from raw ttsLocalVoices + allowedScripts)
  let ttsStatus: CheckStatus = 'info'
  let ttsSeverity: SeverityLevel | undefined
  let ttsPoints: number | undefined
  let ttsActualZh = ''
  let ttsActualEn = ''
  let ttsDetailZh = ''
  let ttsDetailEn = ''

  if (!host.ttsSupported) {
    ttsStatus = 'info'
    ttsActualZh = '不支持 speechSynthesis'
    ttsActualEn = 'speechSynthesis unsupported'
    ttsDetailZh = '当前浏览器未暴露 Web Speech API'
    ttsDetailEn = 'Web Speech API is not exposed in this browser'
  } else if (host.ttsTotalCount === 0) {
    // 0 total voices (empty or timed out) MUST NOT falsely pass.
    ttsStatus = 'info'
    ttsActualZh = '0 个语音（列表为空或加载超时）'
    ttsActualEn = '0 voices (empty list or load timeout)'
    ttsDetailZh = '未读取到任何本地或云端语音，无法确认本地语音包隔离状态'
    ttsDetailEn = 'No local or cloud voices returned; cannot confirm local OS voice isolation.'
  } else if (host.ttsLocalVoices.length === 0) {
    ttsStatus = 'pass'
    ttsActualZh = `0 个本地语音（已忽略 ${host.ttsCloudCount} 个云端语音）`
    ttsActualEn = `0 local voices (${host.ttsCloudCount} cloud voices ignored)`
    ttsDetailZh = '无本地宿主机 TTS 语音暴露（Edge 等浏览器的微软云端语音不构成宿主泄漏）'
    ttsDetailEn = 'Zero local OS voices exposed (cloud voices ignored to eliminate false positives).'
  } else if (leakedTTSVoices.length > 0) {
    ttsStatus = isVanilla ? 'warn' : 'fail'
    ttsSeverity = isVanilla ? 'P2' : 'P1'
    ttsPoints = isVanilla ? 10 : 16
    ttsActualZh = `${host.ttsLocalVoices.length} 个本地语音（含 ${leakedTTSVoices.length} 个非目标东亚语音）`
    ttsActualEn = `${host.ttsLocalVoices.length} local voices (${leakedTTSVoices.length} leaked East Asian)`
    const names = leakedTTSVoices.slice(0, 4).map((v) => `${v.name} [${v.lang}]`).join(', ')
    ttsDetailZh = isVanilla
      ? `Vanilla 模式透传宿主本地语音：${names}`
      : `检测到宿主机非目标东亚本地语音泄漏：${names}`
    ttsDetailEn = isVanilla
      ? `Vanilla exposes host local voices: ${names}`
      : `Detected host non-target East Asian local TTS voices: ${names}`
  } else {
    ttsStatus = 'pass'
    ttsActualZh = `${host.ttsLocalVoices.length} 个本地语音（0 个泄漏，云端 ${host.ttsCloudCount} 个）`
    ttsActualEn = `${host.ttsLocalVoices.length} local voices (0 leaked, ${host.ttsCloudCount} cloud)`
    ttsDetailZh = '已过滤云端语音，仅核验 localService=true 的本地语音包并按 zh/ja/ko 语种隔离判定'
    ttsDetailEn = 'Filtered cloud voices; all localService=true voices align with target language script.'
  }

  items.push({
    id: 'iso-tts',
    labelZh: 'TTS 本地语音隔离',
    labelEn: 'TTS Local Voice Isolation',
    status: ttsStatus,
    severity: ttsSeverity,
    bucket: 'host-os',
    points: ttsPoints,
    actual: ttsActualZh,
    actualEn: ttsActualEn,
    detailZh: ttsDetailZh || undefined,
    detailEn: ttsDetailEn || undefined,
  })

  // 5) East Asian FOD Fonts (Canvas + DOM dual-channel, split by zh/ja/ko)
  const hasFontSpoofingDisabled = disabledSpoofing.has('font')
  let fodStatus: CheckStatus = 'pass'
  let fodSeverity: SeverityLevel | undefined
  let fodBucket = 'host-os'
  let fodPoints: number | undefined
  let fodSameBucketPoints: number | undefined
  let fodDetailZh = 'Canvas + DOM 双通道探测东亚 FOD 可选包字体（含中/日/韩，已排除美区 Windows 原生自带字体）'
  let fodDetailEn = 'Canvas + DOM dual-channel check for optional East Asian (zh/ja/ko) FOD fonts (US base fonts excluded).'

  if (host.measureTextAnomalous) {
    fodStatus = 'fail'
    fodSeverity = 'P1'
    fodBucket = 'render'
    const domLeakNoteZh = leakedFODFonts.length > 0 ? `；DOM 通道同时检出非目标 FOD 字体：${leakedFODFonts.join(', ')}` : ''
    const domLeakNoteEn = leakedFODFonts.length > 0 ? `; DOM channel also detected non-target FOD fonts: ${leakedFODFonts.join(', ')}` : ''
    fodDetailZh = `检测到 Canvas measureText 异常（${host.measureTextAnomalyReason || '负宽或不稳定'}），已自动降级以 DOM 通道为准${domLeakNoteZh}`
    fodDetailEn = `Anomalous Canvas measureText detected (${host.measureTextAnomalyReason || 'invalid/unstable width'}); fell back to DOM channel${domLeakNoteEn}.`
  } else if (leakedFODFonts.length > 0) {
    if (isVanilla) {
      fodStatus = 'info'
      fodDetailZh = 'Vanilla 模式不隔离系统字体'
      fodDetailEn = 'Vanilla mode does not isolate OS fonts.'
    } else if (hasFontSpoofingDisabled) {
      fodStatus = 'info'
      fodDetailZh = '当前已启用 --disable-spoofing=font（跨平台字体透传防缺字），检测到宿主机东亚 FOD 字体'
      fodDetailEn = '--disable-spoofing=font is active (cross-platform font passthrough); host East Asian FOD fonts visible.'
    } else {
      fodStatus = 'warn'
      fodSeverity = 'P2'
      fodPoints = leakedFODFonts.length >= 3 ? 10 : 8
      fodSameBucketPoints = leakedFODFonts.length >= 3 ? 6 : 4
      fodDetailZh = `检测到非目标语种的东亚可选 FOD 字体（${leakedFODFonts.join(', ')}），可能暴露宿主机地区特征`
      fodDetailEn = `Detected non-target East Asian optional FOD fonts (${leakedFODFonts.join(', ')}), indicative of host OS locale.`
    }
  } else if (host.fodDetectedFonts.length > 0) {
    fodStatus = 'pass'
    fodDetailZh = `检出字体（${host.fodDetectedFonts.join(', ')}）均与目标语种一致，无跨语种泄漏`
    fodDetailEn = `Detected FOD fonts (${host.fodDetectedFonts.join(', ')}) match target language script.`
  }

  const fodCount = host.fodCheckedFonts.length
  const fodBaseActualZh = leakedFODFonts.length > 0
    ? leakedFODFonts.join(', ')
    : host.fodDetectedFonts.length > 0
      ? `${host.fodDetectedFonts.join(', ')}（与目标语种一致）`
      : `0 / ${fodCount} 命中`
  const fodBaseActualEn = leakedFODFonts.length > 0
    ? leakedFODFonts.join(', ')
    : host.fodDetectedFonts.length > 0
      ? `${host.fodDetectedFonts.join(', ')} (aligned)`
      : `0 / ${fodCount} detected`
  items.push({
    id: 'iso-fonts',
    labelZh: '东亚 FOD 字体隔离',
    labelEn: 'East Asian FOD Fonts',
    status: fodStatus,
    severity: fodSeverity,
    bucket: fodBucket,
    points: fodPoints,
    sameBucketPoints: fodSameBucketPoints,
    actual: host.measureTextAnomalous ? `measureText 异常 · ${fodBaseActualZh}` : fodBaseActualZh,
    actualEn: host.measureTextAnomalous ? `measureText anomaly · ${fodBaseActualEn}` : fodBaseActualEn,
    detailZh: fodDetailZh,
    detailEn: fodDetailEn,
  })

  // 6) Media labels & Keyboard layout
  const mediaLeak = allowedScripts.size === 0 && host.mediaLabelHasCJK
  items.push({
    id: 'iso-media',
    labelZh: '媒体设备标签与键盘',
    labelEn: 'Media Labels & Keyboard',
    status: mediaLeak ? 'warn' : 'info',
    severity: mediaLeak ? 'P2' : undefined,
    bucket: 'host-media',
    actual: `设备 ${host.mediaDeviceCount} 个（有标签 ${host.mediaDeviceLabels.length} 个）${host.keyboardSample ? ` · ${host.keyboardSample}` : ''}`,
    actualEn: `${host.mediaDeviceCount} device${host.mediaDeviceCount === 1 ? '' : 's'} (${host.mediaDeviceLabels.length} labeled)${host.keyboardSample ? ` · ${host.keyboardSample}` : ''}`,
    detailZh: mediaLeak
      ? `设备标签含东亚字符：${host.mediaDeviceLabels.slice(0, 3).join(', ')}`
      : host.keyboardError || '无标签通常表示未授予麦克风/摄像头权限（隐私正常）',
    detailEn: mediaLeak
      ? `Media labels contain CJK text: ${host.mediaDeviceLabels.slice(0, 3).join(', ')}`
      : host.keyboardError || 'Empty labels normally indicate permission has not been granted.',
  })

  return {
    id: 'isolation',
    titleZh: '4. 宿主环境隔离',
    titleEn: '4. Host Environment Isolation',
    summaryStatus: summarizeLayerStatus(items),
    items,
  }
}

function evaluateRenderingLayer(
  ctx: CheckContext,
  r: RenderingProbeResult,
  probing?: ProbingState,
): { layer: LayerReport; webglVendorFamily: string; webgpuVendorFamily: string } {
  const items: CheckItem[] = []
  const isAliasmode = ctx.engineType === 'aliasmode-chromium'
  const isVanilla = ctx.engineType === 'vanilla-chromium'
  const disabledSpoofing = parseDisableSpoofingSet(ctx.expected.disableSpoofing)
  const gpuPassthrough = ctx.expected.gpuHost || disabledSpoofing.has('gpu')

  // 1) UA / Platform / Brand / PlatformVersion
  let uaStatus: CheckStatus = 'info'
  let uaSeverity: SeverityLevel | undefined
  const uaIssuesZh: string[] = []
  const uaIssuesEn: string[] = []
  let uaCheckedCount = 0

  if (!isAliasmode && !isVanilla) {
    if (ctx.expected.platform) {
      uaCheckedCount += 1
      const exp = ctx.expected.platform.toLowerCase()
      const act = (r.uaData?.platform || r.platform || '').toLowerCase()
      const ok = act.includes(exp) || (exp === 'macos' && act.includes('mac')) || (exp === 'windows' && act.includes('win'))
      if (!ok) {
        uaIssuesZh.push(`预期平台 ${ctx.expected.platform}，实测 ${r.uaData?.platform || r.platform || '-'}`)
        uaIssuesEn.push(`Expected platform ${ctx.expected.platform}, observed ${r.uaData?.platform || r.platform || '-'}`)
      }
    }
    if (ctx.expected.platformVersion && r.uaData?.platformVersion) {
      uaCheckedCount += 1
      const expMajor = ctx.expected.platformVersion.split('.')[0]
      const actMajor = r.uaData.platformVersion.split('.')[0]
      if (expMajor && actMajor && expMajor !== actMajor && r.uaData.platformVersion !== ctx.expected.platformVersion) {
        uaIssuesZh.push(`预期系统版本 ${ctx.expected.platformVersion}，实测 ${r.uaData.platformVersion}`)
        uaIssuesEn.push(`Expected platformVersion ${ctx.expected.platformVersion}, observed ${r.uaData.platformVersion}`)
      }
    }
    if (ctx.expected.brand) {
      uaCheckedCount += 1
      const expBrand = ctx.expected.brand.toLowerCase()
      const brands = r.uaData?.brands ?? []
      let brandHit = false
      if (expBrand === 'chrome' || expBrand === 'google chrome') {
        brandHit = brands.length > 0
          ? brands.some((b) => /google chrome/i.test(b.brand))
          : /Chrome\//i.test(r.userAgent) && !/Edg\/|OPR\/|Vivaldi\/|HeadlessChrome\//i.test(r.userAgent)
      } else if (expBrand === 'edge' || expBrand === 'microsoft edge') {
        brandHit = /Edg\//i.test(r.userAgent) || brands.some((b) => /edge/i.test(b.brand))
      } else if (expBrand === 'opera') {
        brandHit = /(?:OPR|Opera)\//i.test(r.userAgent) || brands.some((b) => /opera/i.test(b.brand))
      } else {
        brandHit =
          r.userAgent.toLowerCase().includes(expBrand) ||
          brands.some((b) => b.brand.toLowerCase().includes(expBrand))
      }
      if (!brandHit) {
        uaIssuesZh.push(`预期品牌 ${ctx.expected.brand} 未出现在 UA / Brands 中`)
        uaIssuesEn.push(`Expected brand ${ctx.expected.brand} absent from UA / Brands`)
      }
    }
    if (ctx.expected.brandVersion) {
      uaCheckedCount += 1
      const expMajor = ctx.expected.brandVersion.split('.')[0]
      const verHit =
        r.userAgent.includes(ctx.expected.brandVersion) ||
        (expMajor ? r.userAgent.includes(`/${expMajor}.`) : false) ||
        Boolean(r.uaData?.fullVersionList?.some((b) => b.version === ctx.expected.brandVersion || b.version.startsWith(`${expMajor}.`)))
      if (!verHit) {
        uaIssuesZh.push(`预期品牌版本 ${ctx.expected.brandVersion} 未匹配实测版本`)
        uaIssuesEn.push(`Expected brandVersion ${ctx.expected.brandVersion} does not match observed version`)
      }
    }
  }

  if (uaIssuesZh.length > 0) {
    uaStatus = 'warn'
    uaSeverity = 'P2'
  } else if (uaCheckedCount > 0) {
    uaStatus = 'pass'
  }

  const uaExpectedParts = !isAliasmode && !isVanilla
    ? [
        ctx.expected.brand ? `${ctx.expected.brand}${ctx.expected.brandVersion ? ` ${ctx.expected.brandVersion}` : ''}` : '',
        ctx.expected.platform ? `${ctx.expected.platform}${ctx.expected.platformVersion ? ` ${ctx.expected.platformVersion}` : ''}` : '',
      ].filter(Boolean)
    : []

  items.push({
    id: 'ren-ua',
    labelZh: 'UA / 平台与 UA-CH',
    labelEn: 'UA / Platform & UA-CH',
    status: uaStatus,
    severity: uaSeverity,
    bucket: 'identity',
    expected: uaExpectedParts.join(' · ') || undefined,
    actual: r.uaData
      ? `${r.uaData.platform} (${r.uaData.platformVersion || 'n/a'}) · ${r.uaData.architecture || ''}${r.uaData.bitness ? '/' + r.uaData.bitness : ''}`
      : r.platform || '-',
    copyValue: r.userAgent || undefined,
    detailZh: uaIssuesZh.length > 0
      ? `${uaIssuesZh.join('；')} · ${r.userAgent}`
      : `navigator.platform=${r.platform || '-'} · ${r.userAgent}`,
    detailEn: uaIssuesEn.length > 0
      ? `${uaIssuesEn.join('; ')} · ${r.userAgent}`
      : `navigator.platform=${r.platform || '-'} · ${r.userAgent}`,
  })

  // 2) Automation / Headless Probe (NEW!)
  const auto = r.automation
  const isChromiumUA = /Chrome\/|Chromium\/|Edg\/|OPR\//i.test(r.userAgent)
  const isMobileUA = Boolean(r.uaData?.mobile) || /Mobile|Android|iPhone|iPad/i.test(r.userAgent)
  if (auto) {
    const p0ReasonsZh: string[] = []
    const p0ReasonsEn: string[] = []
    const warnReasonsZh: string[] = []
    const warnReasonsEn: string[] = []

    if (auto.webdriver) {
      p0ReasonsZh.push('navigator.webdriver=true')
      p0ReasonsEn.push('navigator.webdriver=true')
    }
    if (auto.headlessUA) {
      p0ReasonsZh.push('UA/Brands 含 Headless/自动化标识')
      p0ReasonsEn.push('UA/Brands contains Headless/automation marker')
    }
    if (auto.automationGlobals.length > 0) {
      p0ReasonsZh.push(`发现注入全局变量：${auto.automationGlobals.slice(0, 3).join(', ')}`)
      p0ReasonsEn.push(`Injected automation globals: ${auto.automationGlobals.slice(0, 3).join(', ')}`)
    }
    if (auto.zeroOuterDimensions) {
      warnReasonsZh.push(`窗口外框为 0 (${r.outerWidth}×${r.outerHeight})`)
      warnReasonsEn.push(`Zero outer window dimensions (${r.outerWidth}x${r.outerHeight})`)
    }
    if (isChromiumUA && !isMobileUA && !auto.hasChromeObject) {
      warnReasonsZh.push('Chromium 环境下缺失 window.chrome 对象')
      warnReasonsEn.push('window.chrome object missing under Chromium UA')
    }

    const autoStatus: CheckStatus = p0ReasonsZh.length > 0 ? 'fail' : warnReasonsZh.length > 0 ? 'warn' : 'pass'
    const autoSeverity: SeverityLevel | undefined = p0ReasonsZh.length > 0 ? 'P0' : warnReasonsZh.length > 0 ? 'P2' : undefined
    let autoPoints: number | undefined
    if (p0ReasonsZh.length > 0) {
      autoPoints =
        (auto.webdriver ? 38 : 0) +
        (auto.headlessUA ? 36 : 0) +
        (auto.automationGlobals.length > 0 ? 26 : 0)
    }

    items.push({
      id: 'ren-automation',
      labelZh: '自动化与 Headless 特征',
      labelEn: 'Automation & Headless',
      status: autoStatus,
      severity: autoSeverity,
      bucket: 'automation',
      points: autoPoints,
      expected: 'webdriver=false · 非 Headless',
      expectedEn: 'webdriver=false · non-Headless',
      actual: autoStatus === 'pass'
        ? `webdriver=false · window.chrome=${auto.hasChromeObject ? (auto.hasChromeRuntime ? 'runtime' : 'present') : 'absent'} · plugins=${auto.pluginsLength}`
        : [...p0ReasonsZh, ...warnReasonsZh].join(' · '),
      actualEn: autoStatus === 'pass'
        ? `webdriver=false · window.chrome=${auto.hasChromeObject ? (auto.hasChromeRuntime ? 'runtime' : 'present') : 'absent'} · plugins=${auto.pluginsLength}`
        : [...p0ReasonsEn, ...warnReasonsEn].join(' · '),
      detailZh: p0ReasonsZh.length > 0
        ? `检测到强自动化/无头特征：${p0ReasonsZh.join('；')}`
        : warnReasonsZh.length > 0
          ? `检测到可疑无头窗口特征：${warnReasonsZh.join('；')}`
          : `未检测到 webdriver、HeadlessChrome 或 Selenium/Playwright 注入痕迹（outer=${r.outerWidth}×${r.outerHeight}）`,
      detailEn: p0ReasonsEn.length > 0
        ? `Critical automation/headless markers detected: ${p0ReasonsEn.join('; ')}`
        : warnReasonsEn.length > 0
          ? `Suspicious headless window cues: ${warnReasonsEn.join('; ')}`
          : `No webdriver, HeadlessChrome, or CDP/Selenium/Playwright globals found (outer=${r.outerWidth}x${r.outerHeight}).`,
    })
  }

  // 3) Screen / Window / DPR + Geometry Invariants + Zoom DPR P3 Downgrade + full detailEn
  const winExpected = parseExpectedWindowSize(ctx.expected.windowSize)
  const expectedDpr = ctx.expected.deviceScaleFactor ? Number.parseFloat(ctx.expected.deviceScaleFactor) : null
  let screenStatus: CheckStatus = 'pass'
  let screenSeverity: SeverityLevel | undefined
  const screenNotesZh: string[] = []
  const screenNotesEn: string[] = []

  const geomErrorsZh: string[] = []
  const geomErrorsEn: string[] = []
  if (r.screenWidth <= 0 || r.screenHeight <= 0) {
    geomErrorsZh.push(`屏幕分辨率非法 (${r.screenWidth}×${r.screenHeight})`)
    geomErrorsEn.push(`Invalid screen dimensions (${r.screenWidth}x${r.screenHeight})`)
  }
  if (r.availWidth > r.screenWidth || r.availHeight > r.screenHeight) {
    geomErrorsZh.push(`可用区 (${r.availWidth}×${r.availHeight}) 大于屏幕 (${r.screenWidth}×${r.screenHeight})`)
    geomErrorsEn.push(`availSize (${r.availWidth}x${r.availHeight}) exceeds screen (${r.screenWidth}x${r.screenHeight})`)
  }
  if (r.outerWidth > 0 && r.innerWidth > r.outerWidth + 2) {
    geomErrorsZh.push(`视口宽 innerWidth(${r.innerWidth}) 大于窗口外宽 outerWidth(${r.outerWidth})`)
    geomErrorsEn.push(`innerWidth (${r.innerWidth}) exceeds outerWidth (${r.outerWidth})`)
  }
  if (r.outerHeight > 0 && r.innerHeight > r.outerHeight + 2) {
    geomErrorsZh.push(`视口高 innerHeight(${r.innerHeight}) 大于窗口外高 outerHeight(${r.outerHeight})`)
    geomErrorsEn.push(`innerHeight (${r.innerHeight}) exceeds outerHeight (${r.outerHeight})`)
  }
  if (r.colorDepth > 0 && r.colorDepth < 16) {
    geomErrorsZh.push(`色深异常 (${r.colorDepth}bit)`)
    geomErrorsEn.push(`Unusual colorDepth (${r.colorDepth}bit)`)
  }

  if (geomErrorsZh.length > 0) {
    screenStatus = 'fail'
    screenSeverity = 'P1'
    screenNotesZh.push(`几何不变量冲突：${geomErrorsZh.join('；')}`)
    screenNotesEn.push(`Geometry invariant violated: ${geomErrorsEn.join('; ')}`)
  } else {
    if (expectedDpr && Number.isFinite(expectedDpr)) {
      if (Math.abs(r.devicePixelRatio - expectedDpr) < 0.05) {
        screenNotesZh.push(`DPR 与 --force-device-scale-factor=${expectedDpr} 对齐`)
        screenNotesEn.push(`DPR matches --force-device-scale-factor=${expectedDpr}`)
      } else {
        // Downgrade DPR mismatch to P3 hint because browser page zoom (Ctrl+/Ctrl-) alters devicePixelRatio.
        screenStatus = 'warn'
        screenSeverity = 'P3'
        screenNotesZh.push(`预期 DPR ${expectedDpr}，实测 ${r.devicePixelRatio}（页面缩放 Ctrl+/Ctrl- 亦会改变 DPR，按 P3 轻提示处理）`)
        screenNotesEn.push(`Expected DPR ${expectedDpr}, observed ${r.devicePixelRatio} (browser page zoom Ctrl+/Ctrl- also changes DPR; P3 hint)`)
      }
    }
    if (winExpected) {
      const dw = Math.abs(r.outerWidth - winExpected.width)
      const dh = Math.abs(r.outerHeight - winExpected.height)
      if (dw <= 40 && dh <= 60) {
        screenNotesZh.push(`窗口外框贴近 ${winExpected.width}×${winExpected.height}`)
        screenNotesEn.push(`Outer window aligns with ${winExpected.width}x${winExpected.height}`)
      } else {
        screenNotesZh.push(`当前窗口 ${r.outerWidth}×${r.outerHeight}（可能被手动调整或最大化）`)
        screenNotesEn.push(`Current window ${r.outerWidth}x${r.outerHeight} (may have been manually resized or maximized)`)
      }
    }
    if (screenNotesZh.length === 0) {
      screenNotesZh.push(`几何不变量正常（avail ${r.availWidth}×${r.availHeight}，inner ${r.innerWidth}×${r.innerHeight}）`)
      screenNotesEn.push(`Geometry invariants healthy (avail ${r.availWidth}x${r.availHeight}, inner ${r.innerWidth}x${r.innerHeight})`)
    }
  }

  items.push({
    id: 'ren-screen',
    labelZh: '屏幕 / 窗口 / DPR',
    labelEn: 'Screen / Window / DPR',
    status: screenStatus,
    severity: screenSeverity,
    bucket: 'hardware',
    expected: [ctx.expected.windowSize, expectedDpr ? `dpr=${expectedDpr}` : ''].filter(Boolean).join(' ') || undefined,
    actual: `screen ${r.screenWidth}×${r.screenHeight} · outer ${r.outerWidth}×${r.outerHeight} · dpr=${r.devicePixelRatio} · ${r.colorDepth}bit`,
    detailZh: screenNotesZh.join('；'),
    detailEn: screenNotesEn.join('; '),
  })

  // 4) Hardware concurrency / RAM / Touch
  let hwStatus: CheckStatus = 'info'
  let hwSeverity: SeverityLevel | undefined
  const expCores = !isAliasmode && !isVanilla && ctx.expected.hardwareConcurrency ? Number(ctx.expected.hardwareConcurrency) : null
  let hwDetailZh: string | undefined
  let hwDetailEn: string | undefined
  if (expCores && Number.isFinite(expCores)) {
    if (r.hardwareConcurrency === expCores) {
      hwStatus = 'pass'
      hwDetailZh = `CPU 逻辑线程数与配置 (${expCores}) 一致`
      hwDetailEn = `CPU logical core count matches expected (${expCores})`
    } else {
      hwStatus = 'fail'
      hwSeverity = 'P1'
      hwDetailZh = `预期 CPU 线程数 ${expCores}，实测 ${r.hardwareConcurrency ?? '-'}`
      hwDetailEn = `Expected ${expCores} CPU threads, observed ${r.hardwareConcurrency ?? '-'}`
    }
  }
  items.push({
    id: 'ren-hw',
    labelZh: '硬件线程 / 内存 / 触控',
    labelEn: 'CPU / Memory / Touch',
    status: hwStatus,
    severity: hwSeverity,
    bucket: 'hardware',
    expected: expCores ? `${expCores} threads` : undefined,
    actual: `CPU=${r.hardwareConcurrency ?? '-'} · RAM=${r.deviceMemory ?? '-'}GB · Touch=${r.maxTouchPoints}`,
    detailZh: hwDetailZh,
    detailEn: hwDetailEn,
  })

  // 5) Canvas 2D double-read stability
  items.push({
    id: 'ren-canvas',
    labelZh: 'Canvas 2D 双读稳定性',
    labelEn: 'Canvas 2D Stability',
    status: r.canvasError ? 'warn' : r.canvasStable ? 'pass' : 'fail',
    severity: r.canvasError ? 'P2' : !r.canvasStable ? 'P1' : undefined,
    bucket: 'render',
    actual: r.canvasError ? `Error: ${r.canvasError}` : `${r.canvasHash1} (${r.canvasStable ? '双读一致' : '抖动'})`,
    actualEn: r.canvasError ? `Error: ${r.canvasError}` : `${r.canvasHash1} (${r.canvasStable ? 'stable' : 'jitter'})`,
    copyValue: r.canvasHash1 || undefined,
    detailZh: r.canvasError
      ? `Canvas 2D 采集失败：${r.canvasError}`
      : r.canvasStable
        ? '同次两次采样哈希完全一致'
        : `同次采样结果不一致（${r.canvasHash1} ≠ ${r.canvasHash2}），可能触发反作弊噪声异常`,
    detailEn: r.canvasError
      ? `Canvas 2D probe failed: ${r.canvasError}`
      : r.canvasStable
        ? 'Two consecutive reads matched identically.'
        : `Read mismatch (${r.canvasHash1} != ${r.canvasHash2}) indicates unstable noise injection.`,
  })

  // 6) WebGL renderer + shader draw & readPixels stability + software renderer (SwiftShader) check
  const webglVendorFamily = normalizeGpuVendorFamily(`${r.webglRenderer} ${r.webglVendor}`)
  const webgpuVendorFamily = normalizeGpuVendorFamily(`${r.webgpuVendor} ${r.webgpuDescription} ${r.webgpuArchitecture}`)
  const isSoftwareWebgl = r.webglSupported && webglVendorFamily === 'software'
  const webglPixelsUnstable = r.webglPixelsStable === false
  const webglAnyUnstable = !r.webglStable || webglPixelsUnstable
  const webglStatus: CheckStatus = !r.webglSupported ? 'warn' : (webglAnyUnstable || isSoftwareWebgl) ? 'fail' : 'pass'
  const webglSeverity: SeverityLevel | undefined = !r.webglSupported ? 'P2' : (webglAnyUnstable || isSoftwareWebgl) ? 'P1' : undefined
  // Keep software WebGL in the 'gpu' bucket even when pixels also jitter so adding jitter never reduces total deduction.
  const webglBucket = isSoftwareWebgl ? 'gpu' : 'render'
  const webglNotesZh: string[] = []
  const webglNotesEn: string[] = []
  if (!r.webglSupported) {
    webglNotesZh.push(`WebGL 不可用：${r.webglError || '未知原因'}`)
    webglNotesEn.push(`WebGL unavailable: ${r.webglError || 'unknown error'}`)
  } else {
    if (isSoftwareWebgl) {
      webglNotesZh.push(`检测到软件渲染器（${r.webglRenderer || r.webglVendor}），常见于无头浏览器或无 GPU 容器，易触发风控`)
      webglNotesEn.push(`Software WebGL renderer detected (${r.webglRenderer || r.webglVendor}), a strong headless/VM risk signal.`)
    }
    if (webglAnyUnstable) {
      webglNotesZh.push(webglPixelsUnstable ? '着色器绘制 readPixels 双读不一致，存在 WebGL 像素抖动' : 'WebGL 双读哈希不一致')
      webglNotesEn.push(webglPixelsUnstable ? 'Shader draw readPixels differed across two reads (pixel jitter).' : 'WebGL hash differed across two reads.')
    } else if (!isSoftwareWebgl) {
      webglNotesZh.push(r.webglPixelHash1 ? `参数与着色器 readPixels (${r.webglPixelHash1.slice(0, 8)}) 双读一致` : 'WebGL 参数双读一致')
      webglNotesEn.push(r.webglPixelHash1 ? `Params and shader readPixels (${r.webglPixelHash1.slice(0, 8)}) matched across two reads.` : 'WebGL params matched across two reads.')
    }
  }
  if (r.webglPixelError) {
    webglNotesZh.push(`着色器像素探测降级：${r.webglPixelError}`)
    webglNotesEn.push(`Shader pixel readback fallback: ${r.webglPixelError}`)
  }
  if (gpuPassthrough) {
    webglNotesZh.push('已启用真实 GPU 透传（--fingerprint-gpu-host / --disable-spoofing=gpu）')
    webglNotesEn.push('Host GPU passthrough active (--fingerprint-gpu-host / --disable-spoofing=gpu).')
  }

  items.push({
    id: 'ren-webgl',
    labelZh: 'WebGL 渲染器与绘制稳定性',
    labelEn: 'WebGL Renderer & ReadPixels',
    status: webglStatus,
    severity: webglSeverity,
    bucket: webglBucket,
    actual: r.webglSupported ? `${r.webglHash1} · ${r.webglRenderer || r.webglVendor || '-'}` : `不可用: ${r.webglError || ''}`,
    actualEn: r.webglSupported ? `${r.webglHash1} · ${r.webglRenderer || r.webglVendor || '-'}` : `Unavailable: ${r.webglError || ''}`,
    copyValue: r.webglSupported ? (r.webglRenderer || r.webglHash1) : undefined,
    detailZh: webglNotesZh.join('；'),
    detailEn: webglNotesEn.join('; '),
  })

  // 7) AudioContext IEEE-754 double-read stability + sampleRate / baseLatency
  const audioMetaParts = [
    typeof r.audioSampleRate === 'number' ? `${r.audioSampleRate}Hz` : '',
    typeof r.audioBaseLatency === 'number' ? `lat=${(r.audioBaseLatency * 1000).toFixed(2)}ms` : '',
  ].filter(Boolean)
  const audioMetaSuffix = audioMetaParts.length > 0 ? ` · ${audioMetaParts.join(' · ')}` : ''
  items.push({
    id: 'ren-audio',
    labelZh: 'AudioContext 精度稳定性',
    labelEn: 'AudioContext Precision & Stability',
    status: !r.audioSupported ? 'info' : r.audioStable ? 'pass' : 'fail',
    severity: r.audioSupported && !r.audioStable ? 'P1' : undefined,
    bucket: 'render',
    actual: r.audioSupported ? `${r.audioHash1} (${r.audioStable ? '双读一致' : '抖动'})${audioMetaSuffix}` : `不可用: ${r.audioError || ''}`,
    actualEn: r.audioSupported ? `${r.audioHash1} (${r.audioStable ? 'stable' : 'jitter'})${audioMetaSuffix}` : `Unavailable: ${r.audioError || ''}`,
    copyValue: r.audioHash1 || undefined,
    detailZh: !r.audioSupported
      ? `OfflineAudioContext 不可用：${r.audioError || ''}`
      : r.audioStable
        ? '已按完整 IEEE-754 float32 精度（500 采样点）核验双读一致'
        : `同次音频渲染 float32 哈希不一致（${r.audioHash1} ≠ ${r.audioHash2}），存在不稳定音频噪声`,
    detailEn: !r.audioSupported
      ? `OfflineAudioContext unavailable: ${r.audioError || ''}`
      : r.audioStable
        ? 'Verified full IEEE-754 float32 precision (500 samples) across two renders.'
        : `Audio float32 render mismatch (${r.audioHash1} != ${r.audioHash2}) indicates unstable audio noise.`,
  })

  // 8) WebGPU Adapter + WebGL↔WebGPU Cross-API GPU Vendor Check (4500ms timeout explicitly annotated)
  const webgpuPending = Boolean(probing?.webgpu || r.webgpuPending)

  let gpuStatus: CheckStatus = 'info'
  let gpuSeverity: SeverityLevel | undefined
  let gpuActualZh = ''
  let gpuActualEn = ''
  let gpuDetailZh = ''
  let gpuDetailEn = ''

  if (webgpuPending) {
    gpuStatus = 'info'
    gpuActualZh = '正在异步探测 WebGPU 适配器...'
    gpuActualEn = 'Probing WebGPU adapter...'
    gpuDetailZh = '超时阈值 4500ms，返回后自动与 WebGL 显卡厂商交叉核验。'
    gpuDetailEn = '4500ms timeout; will cross-check GPU vendor against WebGL once ready.'
  } else if (r.webgpuTimedOut) {
    gpuStatus = 'info'
    gpuActualZh = '探测超时 (4500ms)'
    gpuActualEn = 'Timed out (4500ms)'
    gpuDetailZh = `WebGPU 适配器请求在 4500ms 内未返回（${r.webgpuError || 'timeout'}），部分受限环境或虚拟显卡下属正常现象。`
    gpuDetailEn = `WebGPU adapter request timed out after 4500ms (${r.webgpuError || 'timeout'}); common in restricted GPU sandboxes.`
  } else if (!r.webgpuSupported) {
    gpuStatus = 'info'
    gpuActualZh = r.webgpuError ? `不可用 (${r.webgpuError})` : '不可用 / 受 Origin 限制'
    gpuActualEn = r.webgpuError ? `Unavailable (${r.webgpuError})` : 'Unavailable / Origin-restricted'
    gpuDetailZh = '当前环境未启用 WebGPU 或非安全上下文，跳过跨 API 厂商交叉比对。'
    gpuDetailEn = 'WebGPU unavailable or non-secure context; skipping cross-API GPU vendor comparison.'
  } else {
    const adapterText = [r.webgpuVendor, r.webgpuArchitecture, r.webgpuDescription].filter(Boolean).join(' · ') || 'available'
    gpuActualZh = adapterText
    gpuActualEn = adapterText
    if (r.webglSupported && webglVendorFamily && webgpuVendorFamily) {
      if (webglVendorFamily !== webgpuVendorFamily) {
        gpuStatus = 'fail'
        gpuSeverity = 'P1'
        gpuDetailZh = `WebGL 厂商（${webglVendorFamily}）与 WebGPU 厂商（${webgpuVendorFamily}）跨 API 矛盾！独显物理机建议开启真实 GPU 透传（--fingerprint-gpu-host / --disable-spoofing=gpu）。`
        gpuDetailEn = `Cross-API GPU vendor mismatch: WebGL (${webglVendorFamily}) != WebGPU (${webgpuVendorFamily}). Consider host GPU passthrough (--fingerprint-gpu-host / --disable-spoofing=gpu).`
      } else if (webgpuVendorFamily === 'software') {
        gpuStatus = 'info'
        gpuDetailZh = 'WebGL 与 WebGPU 均为软件渲染器（已在 WebGL 项记录风险，不重复扣分）'
        gpuDetailEn = 'Both WebGL and WebGPU report software rendering (already scored under WebGL).'
      } else {
        gpuStatus = 'pass'
        gpuDetailZh = `WebGL 与 WebGPU 显卡厂商一致（${webgpuVendorFamily}）`
        gpuDetailEn = `WebGL and WebGPU GPU vendor aligned (${webgpuVendorFamily}).`
      }
    } else if (webgpuVendorFamily === 'software' && !isSoftwareWebgl) {
      gpuStatus = 'fail'
      gpuSeverity = 'P1'
      gpuDetailZh = 'WebGPU 适配器为软件渲染器（SwiftShader / WARP），易触发无头或虚拟机风控'
      gpuDetailEn = 'WebGPU adapter reports software rendering (SwiftShader/WARP), a headless/VM risk signal.'
    } else {
      gpuStatus = 'pass'
      gpuDetailZh = 'WebGPU 适配器可用'
      gpuDetailEn = 'WebGPU adapter available.'
    }
  }

  items.push({
    id: 'ren-webgpu',
    labelZh: 'WebGPU 与跨 API 显卡一致',
    labelEn: 'WebGPU & Cross-API GPU',
    status: gpuStatus,
    severity: gpuSeverity,
    bucket: 'gpu',
    expected: r.webglSupported && webglVendorFamily ? `WebGL vendor: ${webglVendorFamily}` : undefined,
    actual: gpuActualZh,
    actualEn: gpuActualEn,
    detailZh: gpuDetailZh,
    detailEn: gpuDetailEn,
  })

  // 9) ClientRects (child spans + Range + double-read stability)
  const rectsUnstable = r.clientRectsStable === false
  const rectsFail = r.clientRectsDistorted || rectsUnstable
  items.push({
    id: 'ren-rects',
    labelZh: 'ClientRects 几何健康度',
    labelEn: 'ClientRects Integrity',
    status: rectsFail ? 'fail' : 'pass',
    severity: rectsFail ? 'P1' : undefined,
    bucket: 'render',
    actual: `count=${r.clientRectsCount} · min=${r.clientRectsMinWidth}×${r.clientRectsMinHeight}px${rectsUnstable ? ' · 抖动' : ''}`,
    actualEn: `count=${r.clientRectsCount} · min=${r.clientRectsMinWidth}x${r.clientRectsMinHeight}px${rectsUnstable ? ' · jitter' : ''}`,
    detailZh: r.clientRectsDistorted
      ? '检测到 <0.1px 畸变矩形（子 span / Range），通常由旧版 --fingerprinting-client-rects-noise 冲突导致'
      : rectsUnstable
        ? '同一 DOM 节点两次 getClientRects() 尺寸不一致，存在噪声抖动'
        : '子元素 span 与 Range 几何尺寸稳定且正常，未出现噪声畸变',
    detailEn: r.clientRectsDistorted
      ? 'Detected <0.1px distorted inline/Range rects (often caused by legacy client-rects noise flag).'
      : rectsUnstable
        ? 'Two consecutive getClientRects() reads differed (unstable noise jitter).'
        : 'Inline span and Range ClientRects geometry is healthy and stable.',
  })

  return {
    layer: {
      id: 'rendering',
      titleZh: '5. 渲染与硬件指纹',
      titleEn: '5. Rendering & Hardware',
      summaryStatus: summarizeLayerStatus(items),
      items,
    },
    webglVendorFamily,
    webgpuVendorFamily,
  }
}

function compareWorker(main: WorkerSnapshot, worker: WorkerSnapshot, labelZh: string, labelEn: string, id: string): CheckItem {
  if (!worker.available) {
    const isOfflineSkip = worker.skippedReason === 'offline-null-origin'
    return {
      id,
      labelZh,
      labelEn,
      status: isOfflineSkip ? 'skip' : 'info',
      actual: isOfflineSkip ? '跳过（离线 file:// null Origin）' : `不可用 (${worker.skippedReason || worker.error || 'unknown'})`,
      actualEn: isOfflineSkip ? 'Skipped (offline file:// null origin)' : `Unavailable (${worker.skippedReason || worker.error || 'unknown'})`,
      detailZh: isOfflineSkip ? 'Chromium 禁止 file:// 创建 SharedWorker / ServiceWorker' : worker.error || '当前上下文未启用该 Worker 类型',
      detailEn: isOfflineSkip ? 'Chromium disables SharedWorker and ServiceWorker under file:// null origin.' : worker.error || 'Worker type unavailable in this context.',
    }
  }

  const diffs: string[] = []
  if (worker.userAgent !== main.userAgent) diffs.push('UA')
  if (worker.language !== main.language) diffs.push(`lang(${worker.language}≠${main.language})`)
  const mainLangs = (main.languages || []).join(',')
  const wrkLangs = (worker.languages || []).join(',')
  if (wrkLangs !== mainLangs) {
    diffs.push(`languages(${wrkLangs || '-'}≠${mainLangs || '-'})`)
  }
  if (worker.timeZone !== main.timeZone) diffs.push(`tz(${worker.timeZone}≠${main.timeZone})`)
  if (worker.hardwareConcurrency !== main.hardwareConcurrency) {
    diffs.push(`cpu(${worker.hardwareConcurrency}≠${main.hardwareConcurrency})`)
  }
  if ((worker.deviceMemory !== null || main.deviceMemory !== null) && worker.deviceMemory !== main.deviceMemory) {
    diffs.push(`ram(${worker.deviceMemory ?? '-'}≠${main.deviceMemory ?? '-'})`)
  }
  if (worker.uaDataPlatform && main.uaDataPlatform && worker.uaDataPlatform !== main.uaDataPlatform) {
    diffs.push(`platform(${worker.uaDataPlatform}≠${main.uaDataPlatform})`)
  }

  const summaryTuple = `${worker.language} / ${worker.timeZone} / ${worker.hardwareConcurrency ?? '-'}C${worker.deviceMemory !== null ? ` / ${worker.deviceMemory}GB` : ''}`
  const expectedTuple = `${main.language} / ${main.timeZone} / ${main.hardwareConcurrency ?? '-'}C${main.deviceMemory !== null ? ` / ${main.deviceMemory}GB` : ''}`

  if (diffs.length === 0) {
    return {
      id,
      labelZh,
      labelEn,
      status: 'pass',
      expected: expectedTuple,
      actual: `与主线程完全一致 (${summaryTuple})`,
      actualEn: `Aligned with main thread (${summaryTuple})`,
      detailZh: 'UA、语言列表、时区、CPU、内存与平台均与主窗口一致',
      detailEn: 'UA, languages, timezone, CPU, memory, and platform match main window.',
    }
  }
  return {
    id,
    labelZh,
    labelEn,
    status: 'fail',
    severity: 'P1',
    bucket: 'workers',
    expected: expectedTuple,
    actual: `不一致：${diffs.join(', ')}`,
    actualEn: `Diverged: ${diffs.join(', ')}`,
    detailZh: '后台 Worker 线程与主线程指纹不一致是显著风控穿帮点',
    detailEn: 'Worker thread fingerprint diverges from main window.',
  }
}

function evaluateWorkersLayer(w: WorkersProbeResult): LayerReport {
  const items: CheckItem[] = [
    compareWorker(w.main, w.dedicated, 'DedicatedWorker 对齐', 'DedicatedWorker Alignment', 'wrk-dedicated'),
    compareWorker(w.main, w.shared, 'SharedWorker 对齐', 'SharedWorker Alignment', 'wrk-shared'),
    compareWorker(w.main, w.service, 'ServiceWorker 对齐', 'ServiceWorker Alignment', 'wrk-service'),
  ]
  return {
    id: 'workers',
    titleZh: '6. 多上下文线程对齐',
    titleEn: '6. Multi-Context Worker Alignment',
    summaryStatus: summarizeLayerStatus(items),
    items,
  }
}

function evaluateStorageLayer(ctx: CheckContext, s: StorageProbeResult): LayerReport {
  if (ctx.mode === 'offline-privacy') {
    return {
      id: 'storage',
      titleZh: '7. 存储与跨重启基线',
      titleEn: '7. Storage & Baseline Drift',
      summaryStatus: 'skip',
      items: [
        {
          id: 'sto-offline',
          labelZh: 'Cookie 与持久化基线',
          labelEn: 'Cookie & Persistent Baseline',
          status: 'skip',
          actual: '跳过（离线 file:// null Origin）',
          actualEn: 'Skipped (offline file:// null origin)',
          detailZh: 'file:// 下 Cookie 不可用且无法跨重启稳定持久化基线；请使用在线完整模式跟踪配置前后漂移。',
          detailEn: 'Cookies and persistent baselines are unavailable under file:// null origin.',
        },
      ],
    }
  }

  const items: CheckItem[] = [
    {
      id: 'sto-ls',
      labelZh: 'localStorage 与 Cookie',
      labelEn: 'localStorage & Cookie',
      status: s.localStorageWritable && s.cookieWritable ? 'pass' : 'warn',
      severity: s.localStorageWritable && s.cookieWritable ? undefined : 'P2',
      bucket: 'storage',
      actual: `localStorage=${s.localStorageWritable ? '可写' : '不可写'} · Cookie=${s.cookieWritable ? '可写' : '不可写'}${s.storageQuotaMB ? ` · Quota=${s.storageQuotaMB}MB` : ''}`,
      actualEn: `localStorage=${s.localStorageWritable ? 'writable' : 'blocked'} · Cookie=${s.cookieWritable ? 'writable' : 'blocked'}${s.storageQuotaMB ? ` · Quota=${s.storageQuotaMB}MB` : ''}`,
      detailZh: s.error || (s.localStorageWritable && s.cookieWritable ? '存储读写正常' : 'localStorage 或 Cookie 不可写，可能处于严格隐私拦截策略'),
      detailEn: s.error || (s.localStorageWritable && s.cookieWritable ? 'Storage read/write healthy' : 'localStorage or Cookie blocked by strict privacy policy'),
    },
    {
      id: 'sto-baseline',
      labelZh: '基线漂移比对',
      labelEn: 'Baseline Drift Diff',
      status: !s.baseline ? 'info' : s.diffs.length === 0 ? 'pass' : 'warn',
      severity: s.baseline && s.diffs.length > 0 ? 'P2' : undefined,
      bucket: 'storage',
      actual: !s.baseline
        ? '未建立基线'
        : s.diffs.length === 0
          ? `0 项漂移（基线时间 ${s.baseline.savedAt.slice(0, 19).replace('T', ' ')}）`
          : `检测到 ${s.diffs.length} 项变化`,
      actualEn: !s.baseline
        ? 'Not saved'
        : s.diffs.length === 0
          ? `0 drift (saved ${s.baseline.savedAt.slice(0, 19).replace('T', ' ')})`
          : `${s.diffs.length} field${s.diffs.length > 1 ? 's' : ''} changed`,
      detailZh: s.diffs.length > 0
        ? s.diffs.map((d) => `${d.field}: ${d.previous} → ${d.current}`).join('；')
        : s.baseline
          ? '核心指纹与上次保存基线一致'
          : '保存基线后可在重启或改配置后自动检测漂移',
      detailEn: s.diffs.length > 0
        ? s.diffs.map((d) => `${d.field}: ${d.previous} -> ${d.current}`).join('; ')
        : s.baseline
          ? 'Core fingerprint matches the saved baseline'
          : 'Save a baseline snapshot to detect drift across restarts or profile changes',
    },
  ]

  return {
    id: 'storage',
    titleZh: '7. 存储与跨重启基线',
    titleEn: '7. Storage & Baseline Drift',
    summaryStatus: summarizeLayerStatus(items),
    items,
  }
}

function computeCoverage(
  network: NetworkProbeResult,
  webrtc: WebRTCProbeResult,
  workers: WorkersProbeResult,
  probing?: ProbingState,
): CoverageSummary {
  const dimensions: CoverageDimension[] = [
    {
      id: 'network',
      labelZh: '网络出口',
      labelEn: 'Exit Network',
      covered: !network.skippedOffline && !probing?.network && Boolean(network.ip),
    },
    {
      id: 'headers',
      labelZh: 'HTTP 请求头',
      labelEn: 'HTTP Headers',
      covered: !network.skippedOffline && !probing?.network && network.echoAvailable,
    },
    {
      id: 'webrtc',
      labelZh: 'WebRTC 防护',
      labelEn: 'WebRTC',
      covered: !webrtc.skippedOffline && !probing?.webrtc && webrtc.supported && !webrtc.error && !(webrtc.timedOut && webrtc.gatherState === 'new') && Boolean(network.ip),
    },
    {
      id: 'isolation',
      labelZh: '宿主隔离',
      labelEn: 'Host Isolation',
      covered: true,
    },
    {
      id: 'rendering',
      labelZh: '渲染与硬件',
      labelEn: 'Render & HW',
      covered: true,
    },
    {
      id: 'workers',
      labelZh: '多上下文 Worker',
      labelEn: 'Workers',
      covered: workers.dedicated.available || workers.shared.available || workers.service.available,
    },
  ]
  const covered = dimensions.filter((d) => d.covered).length
  return { covered, total: dimensions.length, dimensions }
}

function scoreToTier(score: number): ScoreTier {
  if (score >= 85) return 'green'
  if (score >= 65) return 'yellow'
  if (score >= 40) return 'orange'
  return 'red'
}

function computeV21Score(layers: LayerReport[]): {
  score: number
  tierAnchor: number
  scoreTier: ScoreTier
  overallStatus: CheckStatus
  scoreCapped: boolean
  deductions: ScoreDeduction[]
} {
  interface IssueEntry {
    item: CheckItem
    layerId: string
    severity: SeverityLevel
    bucket: string
    order: number
  }

  const issues: IssueEntry[] = []
  let order = 0
  for (const layer of layers) {
    for (const item of layer.items) {
      if (item.status !== 'fail' && item.status !== 'warn') continue
      const severity: SeverityLevel = item.severity || (item.status === 'fail' ? 'P1' : 'P2')
      const bucket = item.bucket || layer.id
      issues.push({ item, layerId: layer.id, severity, bucket, order })
      order += 1
    }
  }

  issues.sort((a, b) => {
    const rankDiff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]
    return rankDiff !== 0 ? rankDiff : a.order - b.order
  })

  const tierAnchor = 100

  const deductions: ScoreDeduction[] = []
  const seenBuckets = new Set<string>()
  let totalDeducted = 0
  let p3Deducted = 0

  for (const entry of issues) {
    const isP3 = entry.severity === 'P3'
    const sameBucket = !isP3 && seenBuckets.has(entry.bucket)
    if (!isP3) {
      seenBuckets.add(entry.bucket)
    }

    let pts = 0
    if (isP3) {
      const remaining = Math.max(0, 9 - p3Deducted)
      pts = Math.min(entry.item.points ?? 3, remaining)
      p3Deducted += pts
    } else if (sameBucket) {
      if (typeof entry.item.sameBucketPoints === 'number') {
        pts = entry.item.sameBucketPoints
      } else if (entry.severity === 'P0') {
        pts = 15
      } else if (entry.severity === 'P1') {
        pts = 7
      } else {
        pts = 3
      }
    } else if (typeof entry.item.points === 'number') {
      pts = entry.item.points
    } else if (entry.severity === 'P0') {
      pts = 40
    } else if (entry.severity === 'P1') {
      pts = 22
    } else {
      pts = 8
    }

    if (pts <= 0) continue

    totalDeducted += pts
    deductions.push({
      itemId: entry.item.id,
      layerId: entry.layerId,
      labelZh: entry.item.labelZh,
      labelEn: entry.item.labelEn,
      severity: entry.severity,
      bucket: entry.bucket,
      points: pts,
      sameBucket,
    })
  }

  const rawScore = tierAnchor - totalDeducted
  const score = Math.max(0, rawScore)
  const scoreTier = scoreToTier(score)
  const overallStatus: CheckStatus =
    scoreTier === 'green' ? 'pass' : scoreTier === 'yellow' ? 'warn' : 'fail'

  return {
    score,
    tierAnchor,
    scoreTier,
    overallStatus,
    scoreCapped: rawScore < 0,
    deductions,
  }
}

export function evaluateReport(input: EvaluationInput): EvaluationOutput {
  const allowedScripts = resolveAllowedEastAsianScripts(input.context, input.network, input.hostIsolation, input.probing)
  const leakedTTSVoices = computeLeakedTTSVoices(input.hostIsolation.ttsLocalVoices, allowedScripts)
  const leakedFODFonts = computeLeakedFODFonts(input.hostIsolation.fodDetectedFonts, allowedScripts)

  const renderEval = evaluateRenderingLayer(input.context, input.rendering, input.probing)
  const layers: LayerReport[] = [
    evaluateNetworkLayer(input.context, input.network, input.probing),
    evaluateHeadersLayer(input.context, input.network, input.hostIsolation, input.rendering, allowedScripts, input.probing),
    evaluateWebRTCLayer(input.context, input.network, input.webrtc, input.probing),
    evaluateHostIsolationLayer(
      input.context,
      input.network,
      input.hostIsolation,
      allowedScripts,
      leakedTTSVoices,
      leakedFODFonts,
      input.probing,
    ),
    renderEval.layer,
    evaluateWorkersLayer(input.workers),
    evaluateStorageLayer(input.context, input.storage),
  ]

  const counts: Record<CheckStatus, number> = {
    pass: 0,
    warn: 0,
    fail: 0,
    info: 0,
    skip: 0,
  }
  for (const layer of layers) {
    for (const item of layer.items) {
      counts[item.status] += 1
    }
  }

  const { score, tierAnchor, scoreTier, overallStatus, scoreCapped, deductions } = computeV21Score(layers)
  const coverage = computeCoverage(input.network, input.webrtc, input.workers, input.probing)
  const derived: DerivedEvaluationMetrics = {
    ttsLeakedVoices: leakedTTSVoices,
    fodLeakedFonts: leakedFODFonts,
    webglVendorFamily: renderEval.webglVendorFamily,
    webgpuVendorFamily: renderEval.webgpuVendorFamily,
  }

  const p0Count = deductions.filter((d) => d.severity === 'P0').length
  const p1Count = deductions.filter((d) => d.severity === 'P1').length
  const p2Count = deductions.filter((d) => d.severity === 'P2').length
  const p3Count = deductions.filter((d) => d.severity === 'P3').length
  const isPendingAny = Boolean(input.probing?.network || input.probing?.webrtc || input.probing?.webgpu)
  const isDeadProxy = !input.network.skippedOffline && !input.probing?.network && !input.network.ip

  let verdictZh = '环境一致性良好'
  let verdictEn = 'Consistent environment'

  if (isDeadProxy) {
    const otherHighCount = Math.max(0, p0Count - 1) + p1Count
    if (otherHighCount > 0) {
      verdictZh = `出口网络不可达，且发现 ${otherHighCount} 项本地高危风险`
      verdictEn = `Exit network unreachable, plus ${otherHighCount} local high-risk issue${otherHighCount > 1 ? 's' : ''}`
    } else {
      verdictZh = `出口网络不可达，仅完成本地 ${coverage.covered}/${coverage.total} 维探测`
      verdictEn = `Exit network unreachable; local ${coverage.covered}/${coverage.total} dimensions checked`
    }
  } else if (scoreTier === 'red') {
    if (p0Count > 0) {
      verdictZh = `发现 ${p0Count} 项致命泄漏或强风控风险`
      verdictEn = `${p0Count} critical leak${p0Count > 1 ? 's' : ''} or bot signal${p0Count > 1 ? 's' : ''} found`
    } else {
      const highCount = p1Count > 0 ? p1Count : p2Count
      verdictZh = `发现 ${highCount} 项严重宿主/一致性泄漏（综合高危）`
      verdictEn = `${highCount} severe host/consistency leak${highCount > 1 ? 's' : ''} (critical risk)`
    }
  } else if (scoreTier === 'orange') {
    if (p0Count > 0) {
      verdictZh = `发现 ${p0Count} 项高危风控信号`
      verdictEn = `${p0Count} high-risk automation/leak signal${p0Count > 1 ? 's' : ''} found`
    } else if (p1Count > 0) {
      verdictZh = `发现 ${p1Count} 项显著一致性风险`
      verdictEn = `${p1Count} significant consistency risk${p1Count > 1 ? 's' : ''} found`
    } else {
      verdictZh = `累计 ${p2Count} 项中度警告，整体一致性偏低`
      verdictEn = `${p2Count} moderate warnings accumulated; low consistency`
    }
  } else if (scoreTier === 'yellow') {
    if (p0Count > 0) {
      verdictZh = `发现 ${p0Count} 项高危风控信号`
      verdictEn = `${p0Count} high-risk automation/leak signal${p0Count > 1 ? 's' : ''} found`
    } else if (p1Count > 0 && p2Count > 0) {
      verdictZh = `发现 ${p1Count} 项一致性风险与 ${p2Count} 项警告`
      verdictEn = `${p1Count} consistency risk${p1Count > 1 ? 's' : ''} and ${p2Count} warning${p2Count > 1 ? 's' : ''} found`
    } else if (p1Count > 0) {
      verdictZh = `发现 ${p1Count} 项一致性风险`
      verdictEn = `${p1Count} consistency risk${p1Count > 1 ? 's' : ''} found`
    } else {
      verdictZh = `整体可用，存在 ${p2Count} 项中度警告`
      verdictEn = `Usable with ${p2Count} moderate warning${p2Count > 1 ? 's' : ''}`
    }
  } else if (isPendingAny) {
    verdictZh = `本地隔离通过，正在异步回填网络/WebGPU`
    verdictEn = `Local checks passed; backfilling network/WebGPU`
  } else if (input.context.mode === 'offline-privacy' && input.network.skippedOffline && p2Count === 0 && p3Count === 0) {
    verdictZh = `本地隔离层通过（零外联 · ${coverage.covered}/${coverage.total} 维）`
    verdictEn = `Local isolation passed (zero egress · ${coverage.covered}/${coverage.total})`
  } else if (input.context.mode === 'offline-privacy' && !input.network.skippedOffline && p2Count === 0 && p3Count === 0) {
    verdictZh = `本地与按需联网探测通过（${coverage.covered}/${coverage.total} 维）`
    verdictEn = `Local & on-demand network passed (${coverage.covered}/${coverage.total})`
  } else if (p2Count > 0) {
    verdictZh = `整体良好，存在 ${p2Count} 项提醒`
    verdictEn = `Good overall with ${p2Count} notice${p2Count > 1 ? 's' : ''}`
  } else if (p3Count > 0) {
    verdictZh = `核心一致通过（含 ${p3Count} 项轻度提示）`
    verdictEn = `Core checks passed (${p3Count} minor hint${p3Count > 1 ? 's' : ''})`
  }

  return {
    layers,
    counts,
    overallStatus,
    scoreTier,
    tierAnchor,
    scoreCapped,
    score,
    deductions,
    coverage,
    derived,
    verdictZh,
    verdictEn,
  }
}
