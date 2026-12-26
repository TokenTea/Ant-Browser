import type { CheckStatus, ScoreTier, UILanguage } from './types.ts'

export type FilterKey = 'all' | 'issues' | 'pass' | 'other'

export interface TextPack {
  appTitle: string
  secVerdict: string
  secTelemetry: string
  secLayers: string
  signalBlueprintTitle: string
  filterEyebrow: string
  layersEyebrow: string
  modeBound: string
  modeOffline: string
  scoreLabel: string
  scoreUnit: string
  tierLabels: Record<ScoreTier, string>
  coverageLabel: string
  inspectAction: string
  noDeductionsTitle: string
  showMoreDeductions: string
  showLessDeductions: string
  rerun: string
  runNetworkNow: string
  runningNetwork: string
  copyJson: string
  exportJson: string
  copied: string
  copiedValue: string
  copyFailed: string
  saveBaseline: string
  clearBaseline: string
  baselineSaved: string
  baselineCleared: string
  baselineTitle: string
  baselineEmpty: string
  baselineNoDiff: string
  offlineNotice: string
  offlineProbingNotice: string
  offlineDoneNotice: string
  offlineFailedNotice: string
  loadingTitle: string
  loadingSubtitle: string
  probingShort: string
  colItem: string
  colStatus: string
  colExpected: string
  colReference: string
  colActual: string
  colNote: string
  statusLabels: Record<CheckStatus, string>
  filterAll: string
  filterIssues: string
  filterPass: string
  filterOther: string
  filterEmpty: string
  expandAll: string
  collapseAll: string
  cardNetwork: string
  cardIdentity: string
  cardLocale: string
  cardHardware: string
  cardNetworkOfflineTitle: string
  cardNetworkOfflineSub: string
  cardNetworkProbingTitle: string
  cardNetworkProbingSub: string
  cardNetworkFailedTitle: string
  cardNetworkFailedSub: string
  httpMatched: string
  httpWarning: string
  httpMismatch: string
  httpFallback: string
  profileLabel: string
  engineLabel: string
  seedLabel: string
  proxyLabel: string
  spoofSkipLabel: string
  proxyDirect: string
  proxyUnconfigured: string
  proxyConfigured: string
  baselineLabel: string
  baselineNone: string
  baselineClean: string
  checkedAt: string
  switchLang: string
  footerText: string
  footerLink: string
  layerShort: Record<string, string>
  telemetryCodes: Record<string, string>
  copyHint: string
}

const ZH: TextPack = {
  appTitle: 'TokenT Fingerprint',
  secVerdict: '核验结论',
  secTelemetry: '核心遥测与隔离链路',
  secLayers: '分层技术规格',
  signalBlueprintTitle: '信号隔离链路',
  filterEyebrow: '状态筛选',
  layersEyebrow: '规格分层',
  modeBound: '实例比对',
  modeOffline: '离线隐私',
  scoreLabel: '环境健康分',
  scoreUnit: '/ 100',
  tierLabels: {
    green: '低风险',
    yellow: '轻度风险',
    orange: '风险偏高',
    red: '极高风险',
  },
  coverageLabel: '覆盖维度',
  inspectAction: '定位',
  noDeductionsTitle: '0 项扣分 · 已评估信号全部一致',
  showMoreDeductions: '展开其余扣分项',
  showLessDeductions: '收起扣分项',
  rerun: '重新检测',
  runNetworkNow: '按需联网探测',
  runningNetwork: '探测中...',
  copyJson: '复制 JSON',
  exportJson: '导出报告',
  copied: '已复制完整报告 JSON',
  copiedValue: '已复制：',
  copyFailed: '复制失败，请使用导出报告',
  saveBaseline: '设为新基线',
  clearBaseline: '清除基线',
  baselineSaved: '已更新当前基线快照',
  baselineCleared: '已清除当前基线快照',
  baselineTitle: '跨重启稳定性基线',
  baselineEmpty: '当前 Origin 尚未保存基线，点击「设为新基线」后可在重启或改配置后自动比对漂移。',
  baselineNoDiff: '与已保存基线一致，未发现核心指纹漂移。',
  offlineNotice: '当前处于本地离线隐私模式，未发起任何外部网络请求。宿主隔离、TTS、字体、渲染与 Blob Worker 已完成检测；如需核验出口 IP、地区一致性与 WebRTC，可点击「按需联网探测」。',
  offlineProbingNotice: '正在按需探测出口 IP 与 WebRTC，请稍候；本地 file:// 下 ServiceWorker、SharedWorker 与 HTTP 请求头回显受 Origin 策略限制。',
  offlineDoneNotice: '已按需完成出口 IP 与 WebRTC 联网探测；本地 file:// 下 ServiceWorker、SharedWorker 与 HTTP 请求头回显受 Origin 策略限制。',
  offlineFailedNotice: '按需联网探测未能获取出口 IP（代理可能不可达或外网受限），请检查代理连通性后重试。',
  loadingTitle: '正在采集本地环境信号...',
  loadingSubtitle: '本地隔离、渲染与 Worker 优先出结果，网络与 WebGPU 异步回填',
  probingShort: '探测中',
  colItem: '检测项',
  colStatus: '状态',
  colExpected: '预期',
  colReference: '参照基准',
  colActual: '实测值',
  colNote: '说明',
  statusLabels: {
    pass: '通过',
    warn: '警告',
    fail: '未通过',
    info: '信息',
    skip: '跳过',
  },
  filterAll: '全部',
  filterIssues: '仅看异常',
  filterPass: '通过',
  filterOther: '信息与跳过',
  filterEmpty: '当前筛选条件下无匹配项',
  expandAll: '展开全部',
  collapseAll: '折叠全部',
  cardNetwork: '出口网络',
  cardIdentity: '身份与请求头',
  cardLocale: '语言时区与隔离',
  cardHardware: '硬件与渲染指纹',
  cardNetworkOfflineTitle: '零外联保护中',
  cardNetworkOfflineSub: '未发起 IP / STUN 请求，保护敏感账号足迹',
  cardNetworkProbingTitle: '正在探测出口 IP...',
  cardNetworkProbingSub: '本地检测已就绪，边缘回显返回后自动回填',
  cardNetworkFailedTitle: '出口网络不可达',
  cardNetworkFailedSub: '未能获取出口 IP，请检查代理连通性',
  httpMatched: 'HTTP / JS 一致',
  httpWarning: '存在身份提醒',
  httpMismatch: '存在身份冲突',
  httpFallback: '未连接 /api/echo',
  profileLabel: '实例',
  engineLabel: '驱动内核',
  seedLabel: '指纹种子',
  proxyLabel: '代理摘要',
  spoofSkipLabel: '透传项',
  proxyDirect: '直连（direct://）',
  proxyUnconfigured: '未配置',
  proxyConfigured: '已配置代理',
  baselineLabel: '稳定性基线',
  baselineNone: '未建立基线',
  baselineClean: '0 项漂移',
  checkedAt: '检测时间',
  switchLang: 'EN',
  footerText: 'TokenT Fingerprint · Powered by Cloudflare Edge · Zero Server-Side Logging',
  footerLink: 'GitHub',
  layerShort: {
    network: '网络',
    headers: '请求头',
    webrtc: 'WebRTC',
    isolation: '隔离',
    rendering: '渲染',
    workers: 'Worker',
    storage: '基线',
  },
  telemetryCodes: {
    network: 'NET-01',
    headers: 'HDR-02',
    isolation: 'ISO-03',
    hardware: 'GPU-04',
  },
  copyHint: '点击复制',
}

const EN: TextPack = {
  appTitle: 'TokenT Fingerprint',
  secVerdict: 'Audit Verdict',
  secTelemetry: 'Telemetry & Isolation',
  secLayers: 'Specification Layers',
  signalBlueprintTitle: 'Signal Isolation Chain',
  filterEyebrow: 'FILTER',
  layersEyebrow: 'SPEC LAYERS',
  modeBound: 'Profile Diff',
  modeOffline: 'Offline Privacy',
  scoreLabel: 'Health Score',
  scoreUnit: '/ 100',
  tierLabels: {
    green: 'LOW RISK',
    yellow: 'MOD RISK',
    orange: 'HIGH RISK',
    red: 'CRITICAL',
  },
  coverageLabel: 'COVERAGE',
  inspectAction: 'Inspect',
  noDeductionsTitle: '0 DEDUCTIONS · ALL EVALUATED SIGNALS CONSISTENT',
  showMoreDeductions: 'Show remaining',
  showLessDeductions: 'Show fewer',
  rerun: 'Re-run',
  runNetworkNow: 'Probe IP / WebRTC',
  runningNetwork: 'Probing...',
  copyJson: 'Copy JSON',
  exportJson: 'Export JSON',
  copied: 'Full report JSON copied',
  copiedValue: 'Copied: ',
  copyFailed: 'Copy failed; please export JSON',
  saveBaseline: 'Save Baseline',
  clearBaseline: 'Clear Baseline',
  baselineSaved: 'Baseline snapshot updated',
  baselineCleared: 'Baseline snapshot cleared',
  baselineTitle: 'Cross-Restart Baseline',
  baselineEmpty: 'No baseline saved for this origin yet. Save a snapshot to diff drift across restarts.',
  baselineNoDiff: 'Matches saved baseline with no core fingerprint drift.',
  offlineNotice: 'Offline privacy mode active (zero external requests). Host isolation, TTS, fonts, rendering & Blob Worker checks done. Click "Probe IP / WebRTC" to inspect exit IP & WebRTC.',
  offlineProbingNotice: 'Running on-demand exit IP and WebRTC probe. ServiceWorker, SharedWorker, and HTTP header echo remain restricted under file:// origin.',
  offlineDoneNotice: 'On-demand exit IP and WebRTC probe complete. ServiceWorker, SharedWorker, and HTTP header echo remain restricted under file:// origin.',
  offlineFailedNotice: 'On-demand network probe failed to obtain an exit IP (proxy may be unreachable or external egress blocked). Check proxy connectivity and retry.',
  loadingTitle: 'Collecting local environment signals...',
  loadingSubtitle: 'Local isolation, rendering, and Worker checks render first; network & WebGPU backfill asynchronously',
  probingShort: 'Probing',
  colItem: 'Check',
  colStatus: 'Status',
  colExpected: 'Expected',
  colReference: 'Reference',
  colActual: 'Actual',
  colNote: 'Notes',
  statusLabels: {
    pass: 'PASS',
    warn: 'WARN',
    fail: 'FAIL',
    info: 'INFO',
    skip: 'SKIP',
  },
  filterAll: 'All',
  filterIssues: 'Issues',
  filterPass: 'Passed',
  filterOther: 'Info & Skip',
  filterEmpty: 'No checks match the selected filter',
  expandAll: 'Expand all',
  collapseAll: 'Collapse all',
  cardNetwork: 'Exit Network',
  cardIdentity: 'Identity & Headers',
  cardLocale: 'Locale, TZ & Isolation',
  cardHardware: 'Hardware & Render',
  cardNetworkOfflineTitle: 'Zero Egress Active',
  cardNetworkOfflineSub: 'No IP / STUN requests issued',
  cardNetworkProbingTitle: 'Probing exit IP...',
  cardNetworkProbingSub: 'Local checks ready; edge telemetry will backfill',
  cardNetworkFailedTitle: 'Exit Unreachable',
  cardNetworkFailedSub: 'Unable to obtain exit IP; check proxy connectivity',
  httpMatched: 'HTTP / JS aligned',
  httpWarning: 'Identity notice',
  httpMismatch: 'Identity conflict',
  httpFallback: '/api/echo unavailable',
  profileLabel: 'Profile',
  engineLabel: 'Engine',
  seedLabel: 'Seed',
  proxyLabel: 'Proxy',
  spoofSkipLabel: 'Passthrough',
  proxyDirect: 'Direct (direct://)',
  proxyUnconfigured: 'Not configured',
  proxyConfigured: 'Configured',
  baselineLabel: 'Baseline',
  baselineNone: 'Not saved',
  baselineClean: '0 drift',
  checkedAt: 'Checked at',
  switchLang: '中文',
  footerText: 'TokenT Fingerprint · Powered by Cloudflare Edge · Zero Server-Side Logging',
  footerLink: 'GitHub',
  layerShort: {
    network: 'Network',
    headers: 'Headers',
    webrtc: 'WebRTC',
    isolation: 'Isolation',
    rendering: 'Render',
    workers: 'Workers',
    storage: 'Baseline',
  },
  telemetryCodes: {
    network: 'NET-01',
    headers: 'HDR-02',
    isolation: 'ISO-03',
    hardware: 'GPU-04',
  },
  copyHint: 'Click to copy',
}

export function getTextPack(lang: UILanguage): TextPack {
  return lang === 'en' ? EN : ZH
}
