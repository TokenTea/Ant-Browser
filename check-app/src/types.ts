export type CheckMode = 'online' | 'offline-privacy'
export type UILanguage = 'zh' | 'en'
export type CheckStatus = 'pass' | 'warn' | 'fail' | 'info' | 'skip'
export type EngineType = 'aliasmode-chromium' | 'fingerprint-chromium' | 'vanilla-chromium' | ''
export type SeverityLevel = 'P0' | 'P1' | 'P2' | 'P3'
export type ScoreTier = 'green' | 'yellow' | 'orange' | 'red'
export type EastAsianScript = 'zh' | 'ja' | 'ko'

export interface ExpectedFingerprint {
  seed?: string
  brand?: string
  brandVersion?: string
  platform?: string
  platformVersion?: string
  language?: string
  acceptLanguage?: string
  timezone?: string
  windowSize?: string
  deviceScaleFactor?: string
  hardwareConcurrency?: string
  webrtcPolicy?: string
  webrtcUdpMode?: string
  disableSpoofing?: string
  gpuHost?: boolean
  canvasNoise?: string
  clientRectsNoise?: string
}

export interface ProxySummary {
  configured: boolean
  direct: boolean
  mode?: string
  protocol?: string
  isChain?: boolean
  hopCount?: number
  displayName?: string
  groupName?: string
  expectedCountry?: string
  expectedTimezone?: string
}

export interface CheckContext {
  schemaVersion: number
  mode: CheckMode
  profileId?: string
  profileName?: string
  engineType: EngineType
  chromeMajor?: number
  uiLanguage: UILanguage
  generatedAt?: string
  expected: ExpectedFingerprint
  proxy: ProxySummary
  standalone: boolean
}

export interface EchoHeaders {
  [key: string]: string
}

export interface NetworkProbeResult {
  attempted: boolean
  skippedOffline: boolean
  echoAvailable: boolean
  source: string
  ip: string
  country: string
  region: string
  city: string
  timezone: string
  asn: string
  asOrganization: string
  httpProtocol: string
  tlsVersion: string
  tlsCipher: string
  colo: string
  headers: EchoHeaders
  errors: string[]
}

export interface WebRTCProbeResult {
  attempted: boolean
  skippedOffline: boolean
  supported: boolean
  rawHostIPs: string[]
  mdnsHosts: string[]
  srflxIPs: string[]
  relayIPs: string[]
  gatherState: string
  durationMs: number
  timedOut?: boolean
  error?: string
}

export interface TTSVoiceInfo {
  name: string
  lang: string
  localService: boolean
  default: boolean
}

export interface HostIsolationProbeResult {
  navigatorLanguage: string
  navigatorLanguages: string[]
  intlDateTimeLocale: string
  intlTimeZone: string
  intlNumberLocale: string
  intlRelativeLocale: string
  dateString: string
  dateStringHasCJK: boolean
  timezoneOffsetMinutes?: number
  intlExpectedOffsetMinutes?: number | null
  ttsSupported: boolean
  ttsTotalCount: number
  ttsLocalVoices: TTSVoiceInfo[]
  ttsCloudCount: number
  ttsLeakedLocalVoices?: TTSVoiceInfo[]
  fodDetectedFonts: string[]
  fodCheckedFonts: string[]
  fodDetectedByCanvas?: string[]
  fodDetectedByDom?: string[]
  measureTextAnomalous?: boolean
  measureTextAnomalyReason?: string
  mediaDevicesSupported: boolean
  mediaDeviceCount: number
  mediaDeviceLabels: string[]
  mediaLabelHasCJK: boolean
  keyboardSupported: boolean
  keyboardSample: string
  keyboardError?: string
}

export interface AutomationProbeSignals {
  webdriver: boolean
  headlessUA: boolean
  automationGlobals: string[]
  zeroOuterDimensions: boolean
  hasChromeObject: boolean
  hasChromeRuntime: boolean
  pluginsLength: number
  pdfViewerEnabled: boolean | null
}

export interface WebGPUProbeResult {
  webgpuSupported: boolean
  webgpuVendor: string
  webgpuArchitecture: string
  webgpuDescription: string
  webgpuTimedOut: boolean
  webgpuError?: string
}

export interface RenderingProbeResult {
  userAgent: string
  platform: string
  doNotTrack?: string
  globalPrivacyControl?: boolean | null
  automation?: AutomationProbeSignals
  uaData: {
    platform: string
    mobile: boolean
    brands: Array<{ brand: string; version: string }>
    platformVersion?: string
    architecture?: string
    bitness?: string
    model?: string
    fullVersionList?: Array<{ brand: string; version: string }>
  } | null
  screenWidth: number
  screenHeight: number
  availWidth: number
  availHeight: number
  colorDepth: number
  devicePixelRatio: number
  outerWidth: number
  outerHeight: number
  innerWidth: number
  innerHeight: number
  hardwareConcurrency: number | null
  deviceMemory: number | null
  maxTouchPoints: number
  canvasHash1: string
  canvasHash2: string
  canvasStable: boolean
  canvasError?: string
  webglSupported: boolean
  webglVendor: string
  webglRenderer: string
  webglHash1: string
  webglHash2: string
  webglStable: boolean
  webglPixelHash1?: string
  webglPixelHash2?: string
  webglPixelsStable?: boolean
  webglPixelError?: string
  webglError?: string
  audioSupported: boolean
  audioHash1: string
  audioHash2: string
  audioStable: boolean
  audioSampleRate?: number | null
  audioBaseLatency?: number | null
  audioError?: string
  webgpuSupported: boolean
  webgpuVendor: string
  webgpuArchitecture: string
  webgpuDescription: string
  webgpuTimedOut?: boolean
  webgpuPending?: boolean
  webgpuError?: string
  clientRectsCount: number
  clientRectsMinWidth: number
  clientRectsMinHeight: number
  clientRectsDistorted: boolean
  clientRectsStable?: boolean
}

export interface WorkerSnapshot {
  context: 'main' | 'dedicated-worker' | 'shared-worker' | 'service-worker'
  available: boolean
  skippedReason?: string
  userAgent: string
  language: string
  languages: string[]
  hardwareConcurrency: number | null
  deviceMemory: number | null
  timeZone: string
  uaDataPlatform: string
  error?: string
}

export interface WorkersProbeResult {
  main: WorkerSnapshot
  dedicated: WorkerSnapshot
  shared: WorkerSnapshot
  service: WorkerSnapshot
}

export interface BaselineSnapshot {
  savedAt: string
  canvasHash: string
  webglHash: string
  audioHash: string
  webglRenderer: string
  intlTimeZone: string
  navigatorLanguage: string
  hardwareConcurrency: number | null
  devicePixelRatio: number
  fodDetectedFonts: string[]
  exitCountry: string
}

export interface BaselineDiffEntry {
  field: string
  previous: string
  current: string
}

export interface StorageProbeResult {
  storageSupported: boolean
  localStorageWritable: boolean
  cookieSupported: boolean
  cookieWritable: boolean
  storageQuotaMB: number | null
  storageUsageMB: number | null
  baselineKey: string
  baseline: BaselineSnapshot | null
  diffs: BaselineDiffEntry[]
  error?: string
}

export interface CheckItem {
  id: string
  labelZh: string
  labelEn: string
  status: CheckStatus
  severity?: SeverityLevel
  bucket?: string
  points?: number
  sameBucketPoints?: number
  expected?: string
  expectedEn?: string
  actual: string
  actualEn?: string
  copyValue?: string
  detailZh?: string
  detailEn?: string
}

export interface LayerReport {
  id: string
  titleZh: string
  titleEn: string
  summaryStatus: CheckStatus
  items: CheckItem[]
}

export interface ScoreDeduction {
  itemId: string
  layerId: string
  labelZh: string
  labelEn: string
  severity: SeverityLevel
  bucket: string
  points: number
  sameBucket?: boolean
}

export interface CoverageDimension {
  id: 'network' | 'headers' | 'webrtc' | 'isolation' | 'rendering' | 'workers'
  labelZh: string
  labelEn: string
  covered: boolean
}

export interface CoverageSummary {
  covered: number
  total: number
  dimensions: CoverageDimension[]
}

export interface DerivedEvaluationMetrics {
  ttsLeakedVoices: TTSVoiceInfo[]
  fodLeakedFonts: string[]
  webglVendorFamily: string
  webgpuVendorFamily: string
}

export interface ProbingState {
  network: boolean
  webrtc: boolean
  webgpu: boolean
}

export interface FullReport {
  generatedAt: string
  context: CheckContext
  network: NetworkProbeResult
  webrtc: WebRTCProbeResult
  hostIsolation: HostIsolationProbeResult
  rendering: RenderingProbeResult
  workers: WorkersProbeResult
  storage: StorageProbeResult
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
  probing?: ProbingState
  verdictZh: string
  verdictEn: string
}
