import { createScoreScaleSvg } from './assets/spec-schematics.ts'
import { getTextPack, type FilterKey } from './i18n.ts'
import { createIcon, type IconName } from './icons.ts'
import {
  createAirGapShieldSvg,
  createEmptyReticleSvg,
  createSignalBlueprintStrip,
} from './illustrations.ts'
import type { CheckItem, CheckStatus, FullReport, LayerReport, RenderingProbeResult, ScoreTier, UILanguage } from './types.ts'

export interface RenderHandlers {
  onRerun: () => void
  onProbeNetwork: () => void
  onToggleLang: () => void
  onCopyJson: () => void
  onCopyText: (value: string, label?: string) => void
  onExportJson: () => void
  onSaveBaseline: () => void
  onClearBaseline: () => void
  onFilterChange: (filter: FilterKey) => void
  onJumpToLayer: (layerId: string, itemId?: string) => void
  onToggleCollapseAll: () => void
  onToggleLayer?: (layerId: string, collapsed: boolean) => void
}

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  if (className) el.className = className
  if (text !== undefined) el.textContent = text
  return el
}

function makeButton(
  label: string,
  options: { variant?: 'default' | 'primary'; size?: 'default' | 'sm'; className?: string; icon?: IconName; iconSpin?: boolean; disabled?: boolean; onClick?: () => void },
): HTMLButtonElement {
  const classes = ['btn']
  if (options.variant === 'primary') classes.push('btn-primary')
  if (options.size === 'sm') classes.push('btn-sm')
  if (options.className) classes.push(options.className)
  const btn = h('button', classes.join(' '))
  btn.type = 'button'
  if (options.disabled) btn.disabled = true
  if (options.icon) btn.append(createIcon(options.icon, options.size === 'sm' ? 13 : 14, options.iconSpin ? 'is-spinning' : ''))
  btn.append(document.createTextNode(label))
  if (options.onClick) btn.addEventListener('click', options.onClick)
  return btn
}

function stripLeadingIndex(title: string): string {
  return title.replace(/^\d+\.\s*/, '')
}

function makePageScaffold(): { shell: HTMLDivElement; canvas: HTMLElement; frame: HTMLDivElement } {
  const shell = h('div', 'page-shell')
  const canvas = h('main', 'page-canvas')
  const frame = h('div', 'sheet-frame')
  canvas.append(frame)
  return { shell, canvas, frame }
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function animateNumber(el: HTMLElement, from: number, to: number, durationMs = 460): void {
  if (from === to || typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function' || prefersReducedMotion()) {
    el.textContent = String(to)
    return
  }
  const start = typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now()
  el.textContent = String(from)
  const step = () => {
    const now = typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now()
    const t = Math.min(1, Math.max(0, (now - start) / durationMs))
    const eased = 1 - Math.pow(1 - t, 3)
    el.textContent = String(Math.round(from + (to - from) * eased))
    if (t < 1) {
      window.requestAnimationFrame(step)
    } else {
      el.textContent = String(to)
    }
  }
  window.requestAnimationFrame(step)
}

function makeBadge(
  status: CheckStatus,
  label: string,
  withIcon = false,
): HTMLSpanElement {
  if (status === 'pass' || status === 'info' || status === 'skip') {
    const span = h('span', `badge badge-spec badge-spec-${status}`)
    span.append(h('span', `status-dot dot-${status}`))
    span.append(document.createTextNode(label))
    return span
  }
  const span = h('span', `badge badge-${status}`)
  if (withIcon) {
    span.append(createIcon(status, 12))
  }
  span.append(document.createTextNode(label))
  return span
}

function tierToDotClass(tier: ScoreTier): string {
  if (tier === 'green') return 'dot-pass'
  if (tier === 'yellow') return 'dot-warn'
  if (tier === 'orange') return 'dot-orange'
  return 'dot-fail'
}

function makeTelemetryStatus(status: CheckStatus, label: string): HTMLSpanElement {
  const span = h('span', `telemetry-status telemetry-status-${status}`)
  span.append(h('span', `status-dot dot-${status}`))
  span.append(document.createTextNode(label))
  return span
}

export function isLayerAutoExpandedStatus(status: CheckStatus): boolean {
  return status === 'fail' || status === 'warn'
}

export function computeInitialCollapsedLayers(report: FullReport): Set<string> {
  const collapsed = new Set<string>()
  for (const layer of report.layers) {
    if (!isLayerAutoExpandedStatus(layer.summaryStatus)) {
      collapsed.add(layer.id)
    }
  }
  return collapsed
}

export function syncSmartCollapsedLayers(
  report: FullReport,
  collapsedLayers: Set<string>,
  userToggledLayers: Set<string>,
  reset: boolean,
): void {
  if (reset) {
    collapsedLayers.clear()
    userToggledLayers.clear()
  }
  for (const layer of report.layers) {
    if (!reset && userToggledLayers.has(layer.id)) continue
    if (isLayerAutoExpandedStatus(layer.summaryStatus)) {
      collapsedLayers.delete(layer.id)
    } else {
      collapsedLayers.add(layer.id)
    }
  }
}

export function parseBrowserLabel(ua: string, uaData: RenderingProbeResult['uaData']): string {
  const headlessUA = /HeadlessChrome\/(\d+)/i.exec(ua)
  if (headlessUA) return `HeadlessChrome ${headlessUA[1]}`
  const allBrands = [...(uaData?.brands ?? []), ...(uaData?.fullVersionList ?? [])]
  const headlessBrand = allBrands.find((b) => /headless/i.test(b.brand))
  if (headlessBrand) return `HeadlessChrome ${headlessBrand.version.split('.')[0] || ''}`.trim()
  const braveBrand = allBrands.find((b) => /\bBrave\b/i.test(b.brand))
  if (braveBrand) return `Brave ${braveBrand.version.split('.')[0] || ''}`.trim()
  const vivaldi = /Vivaldi\/(\d+)/i.exec(ua)
  if (vivaldi) return `Vivaldi ${vivaldi[1]}`
  const opera = /(?:OPR|Opera)\/(\d+)/i.exec(ua)
  if (opera) return `Opera ${opera[1]}`
  const edge = /Edg(?:A|iOS)?\/(\d+)/.exec(ua)
  if (edge) return `Edge ${edge[1]}`
  const chrome = /Chrome\/(\d+)/.exec(ua)
  if (chrome) return `Chrome ${chrome[1]}`
  const firefox = /Firefox\/(\d+)/.exec(ua)
  if (firefox) return `Firefox ${firefox[1]}`
  const safari = /Version\/(\d+).*Safari/.exec(ua)
  if (safari) return `Safari ${safari[1]}`
  return 'Browser'
}

function formatFriendlyOsLabel(rendering: RenderingProbeResult): string {
  const platform = rendering.uaData?.platform || ''
  const pv = rendering.uaData?.platformVersion || ''
  if (!platform) return rendering.platform || '-'
  if (!pv) return platform
  if (platform.toLowerCase() === 'windows') {
    const major = Number.parseInt(pv.split('.')[0] || '', 10)
    if (Number.isFinite(major)) {
      if (major >= 13) return `Windows 11 (${pv})`
      if (major >= 1) return `Windows 10 (${pv})`
    }
  }
  return `${platform} ${pv}`
}

export function shortGpuLabel(renderer: string): string {
  const raw = (renderer || '').trim()
  if (!raw) return '-'
  const angleMatch = /^ANGLE\s*\([^,]+,\s*(.+)\)$/i.exec(raw)
  let body = angleMatch ? angleMatch[1].trim() : raw
  body = body.replace(/,\s*(?:D3D\d+|OpenGL.*|Metal.*|Vulkan.*|SwiftShader.*)$/i, '').trim()
  body = body.replace(/\s+(?:Direct3D\d+|D3D\d+|OpenGL\s+ES|OpenGL|Metal).*$/i, '').trim()
  body = body.replace(/\s*\(0x[0-9a-fA-F]+\)/g, '').trim()
  const vulkanInner = /^Vulkan\s+[\d.]+\s*\((.+)\)$/i.exec(body)
  if (vulkanInner && vulkanInner[1]) {
    body = vulkanInner[1].replace(/\s*\(0x[0-9a-fA-F]+\)/g, '').trim()
  }
  return body || raw
}

function formatProxyLabel(report: FullReport, lang: UILanguage): string {
  const t = getTextPack(lang)
  const p = report.context.proxy
  if (p.direct) return t.proxyDirect
  if (!p.configured) return t.proxyUnconfigured
  const parts: string[] = []
  if (p.groupName && p.displayName) {
    parts.push(`${p.groupName} / ${p.displayName}`)
  } else if (p.displayName) {
    parts.push(p.displayName)
  } else if (p.groupName) {
    parts.push(p.groupName)
  }
  if (p.isChain) {
    parts.push(p.hopCount ? `chain(${p.hopCount})` : 'chain')
  } else if (p.protocol) {
    parts.push(p.protocol)
  }
  if (p.expectedCountry) parts.push(`[${p.expectedCountry}]`)
  if (p.expectedTimezone) parts.push(p.expectedTimezone)
  if (p.mode === 'dynamic') parts.push('(dynamic)')
  return parts.join(' · ') || t.proxyConfigured
}

function itemMatchesFilter(item: CheckItem, filter: FilterKey): boolean {
  if (filter === 'all') return true
  if (filter === 'issues') return item.status === 'fail' || item.status === 'warn'
  if (filter === 'pass') return item.status === 'pass'
  return item.status === 'info' || item.status === 'skip'
}

function findLayer(report: FullReport, id: string): LayerReport | undefined {
  return report.layers.find((l) => l.id === id)
}

function findItem(report: FullReport, id: string): CheckItem | undefined {
  for (const layer of report.layers) {
    const found = layer.items.find((i) => i.id === id)
    if (found) return found
  }
  return undefined
}

function mergeStatus(statuses: Array<CheckStatus | undefined>): CheckStatus {
  const defined = statuses.filter((s): s is CheckStatus => Boolean(s))
  if (defined.includes('fail')) return 'fail'
  if (defined.includes('warn')) return 'warn'
  if (defined.includes('pass')) return 'pass'
  if (defined.length > 0 && defined.every((s) => s === 'skip')) return 'skip'
  return 'info'
}

function isCopyableItem(item: CheckItem): boolean {
  if (item.copyValue) return true
  return [
    'net-ip',
    'net-geo',
    'hdr-ua',
    'hdr-ch-high',
    'hdr-accept-lang',
    'iso-lang',
    'iso-tz',
    'ren-ua',
    'ren-canvas',
    'ren-webgl',
    'ren-audio',
    'rtc-host',
    'rtc-srflx',
    'rtc-relay',
  ].includes(item.id)
}

function makeHashLink(label: string, full: string, hint: string, onCopy: (val: string, lbl?: string) => void): HTMLButtonElement {
  const btn = h('button', 'hash-link', label)
  btn.type = 'button'
  btn.title = `${full} · ${hint}`
  btn.addEventListener('click', () => onCopy(full, label))
  return btn
}

function makeTelemetryIndex(
  code: string,
  label: string,
  layerId: string,
  lang: UILanguage,
  onJump: (layerId: string) => void,
): HTMLButtonElement {
  const idx = h('button', 'telemetry-index')
  idx.type = 'button'
  idx.title = lang === 'en' ? `Jump to ${label}` : `点击跳转到 ${label}`
  idx.append(h('span', 'telemetry-index-code', code), document.createTextNode(` // ${label}`))
  idx.addEventListener('click', () => onJump(layerId))
  return idx
}

function splitBrandTitle(appTitle: string): [string, string] {
  const spaceIdx = appTitle.indexOf(' ')
  if (spaceIdx === -1) return [appTitle, '']
  return [appTitle.slice(0, spaceIdx), appTitle.slice(spaceIdx + 1)]
}

function makeBrandLockup(appTitle: string, modeLabel?: string): HTMLDivElement {
  const brand = h('div', 'brand-group')
  brand.append(createIcon('brand', 24, 'brand-logo'))
  const [primary, secondary] = splitBrandTitle(appTitle)
  const titleEl = h('h1', 'page-title')
  titleEl.append(h('span', 'brand-primary', primary))
  if (secondary) {
    titleEl.append(document.createTextNode(' '))
    titleEl.append(h('span', 'brand-secondary', secondary))
  }
  brand.append(titleEl)
  if (modeLabel) {
    const sep = h('span', 'brand-sep', '/')
    sep.setAttribute('aria-hidden', 'true')
    brand.append(sep)
    brand.append(h('span', 'brand-mode', modeLabel))
  }
  return brand
}

export function renderLoading(root: HTMLElement, lang: UILanguage): void {
  const t = getTextPack(lang)
  renderedStateMap.delete(root)
  root.replaceChildren()
  const { shell, canvas, frame } = makePageScaffold()

  const topbar = h('header', 'topbar')
  const topbarInner = h('div', 'topbar-inner')
  const actions = h('div', 'actions')
  actions.setAttribute('aria-hidden', 'true')
  for (const width of ['88px', '92px', '92px', '52px']) {
    const ph = h('div', 'skeleton-line topbar-action-placeholder')
    ph.style.width = width
    ph.style.height = '32px'
    ph.style.borderRadius = '4px'
    actions.append(ph)
  }
  topbarInner.append(makeBrandLockup(t.appTitle), actions)
  topbar.append(topbarInner)
  shell.append(topbar)

  // Tier 1 Contained Cobalt Verdict Skeleton Band (inside 1240px .sheet-frame)
  const verdictBand = h('section', 'verdict-band')

  const scoreInst = h('div', 'score-instrument')
  const scoreHead = h('div', 'score-instrument-head')
  const tierSkel = h('div', 'skeleton-line')
  tierSkel.style.width = '88px'
  tierSkel.style.height = '22px'
  scoreHead.append(tierSkel, h('span', 'score-label-tag', t.scoreLabel))
  scoreInst.append(scoreHead)

  const scoreNumSkel = h('div', 'skeleton-line')
  scoreNumSkel.style.width = '140px'
  scoreNumSkel.style.height = '48px'
  scoreInst.append(scoreNumSkel)

  const scaleSkel = h('div', 'skeleton-band')
  scaleSkel.style.height = '34px'
  scoreInst.append(scaleSkel)

  const verdictMain = h('div', 'verdict-main')
  const verdictHead = h('div', 'verdict-head')
  verdictHead.append(h('span', 'sec-eyebrow', t.secVerdict))
  verdictMain.append(verdictHead)

  const headlineSkel = h('div', 'skeleton-line')
  headlineSkel.style.width = '74%'
  headlineSkel.style.height = '26px'
  verdictMain.append(headlineSkel)
  verdictMain.append(h('div', 'page-subtitle', t.loadingTitle))
  verdictMain.append(h('div', 'page-subtitle', t.loadingSubtitle))

  const rowSkel1 = h('div', 'skeleton-band')
  const rowSkel2 = h('div', 'skeleton-band')
  verdictMain.append(rowSkel1, rowSkel2)

  verdictBand.append(scoreInst, verdictMain)
  frame.append(verdictBand)

  // Tier 2 Rectangular Telemetry Matrix Skeleton
  const sec2Block = h('div', 'section-block')
  const sec2Head = h('div', 'sec-band-head')
  sec2Head.append(h('span', 'sec-eyebrow', t.secTelemetry))
  sec2Block.append(sec2Head)

  const sec2Panel = h('div', 'section-panel')
  const tMatrix = h('div', 'telemetry-matrix')
  const teleEntries: Array<[string, string]> = [
    [t.telemetryCodes.network, t.cardNetwork],
    [t.telemetryCodes.headers, t.cardIdentity],
    [t.telemetryCodes.isolation, t.cardLocale],
    [t.telemetryCodes.hardware, t.cardHardware],
  ]
  for (const [code, label] of teleEntries) {
    const cell = h('div', 'telemetry-cell')
    const head = h('div', 'telemetry-head')
    const idx = h('div', 'telemetry-index')
    idx.append(h('span', 'telemetry-index-code', code), document.createTextNode(` // ${label}`))
    head.append(idx)
    cell.append(head)
    const l2 = h('div', 'skeleton-line')
    l2.style.width = '76%'
    l2.style.height = '18px'
    const l3 = h('div', 'skeleton-line')
    l3.style.width = '58%'
    cell.append(l2, l3)
    tMatrix.append(cell)
  }
  sec2Panel.append(tMatrix)
  sec2Block.append(sec2Panel)
  frame.append(sec2Block)
  shell.append(canvas)
  root.append(shell)
}

interface RenderedReportState {
  root: HTMLElement
  lang: UILanguage
  isOffline: boolean
  isBound: boolean
  activeFilter: FilterKey
  collapsedLayers: Set<string>
  visibleLayerIds: string[]
  handlers: RenderHandlers
  lastScore: number
  lastScoreTier: ScoreTier
  lastCoverageSig: string
  lastDeductionsSig: string
  lastNoticeSig: string
  lastSignalSig: string
  lastContextSig: string
  lastBaselineFooterSig: string
  lastProbingNetwork: boolean
}

const renderedStateMap = new WeakMap<HTMLElement, RenderedReportState>()

type TelemetryKind = 'network' | 'headers' | 'isolation' | 'hardware'

function getOfflineNoticeState(report: FullReport, t: ReturnType<typeof getTextPack>): { isFailed: boolean; text: string; sig: string } {
  const probing = report.probing
  const isInitialOffline = report.network.skippedOffline && !probing?.network
  const isFailed = !report.network.skippedOffline && !probing?.network && !report.network.ip
  const isProbingOffline = Boolean(probing?.network || probing?.webrtc)
  const text = isInitialOffline
    ? t.offlineNotice
    : isFailed
      ? t.offlineFailedNotice
      : isProbingOffline
        ? t.offlineProbingNotice
        : t.offlineDoneNotice
  return {
    isFailed,
    text,
    sig: `${isFailed ? '1' : '0'}\0${text}`,
  }
}

function buildVerdictDeductions(
  report: FullReport,
  lang: UILanguage,
  t: ReturnType<typeof getTextPack>,
  getHandlers: () => RenderHandlers,
): { sig: string; nodes: HTMLElement[] } {
  if (report.deductions.length === 0) {
    const nominal = h('div', 'nominal-confirm')
    nominal.append(h('span', 'status-dot dot-pass'))
    nominal.append(document.createTextNode(t.noDeductionsTitle))
    return {
      sig: `nominal\0${lang}\0${t.noDeductionsTitle}`,
      nodes: [nominal],
    }
  }

  const sig = report.deductions
    .map((d) => `${d.layerId}:${d.itemId}:${d.severity}:${d.points}:${d.sameBucket ? 1 : 0}:${lang === 'en' ? d.labelEn : d.labelZh}`)
    .join('|')

  const nodes: HTMLElement[] = []
  const deductionTable = h('div', 'deduction-table')
  const maxInitialRows = 4
  const extraRows: HTMLButtonElement[] = []

  report.deductions.forEach((d, idx) => {
    const row = h('button', 'deduction-row')
    row.type = 'button'
    row.style.setProperty('--stagger', String(idx))
    const label = lang === 'en' ? d.labelEn : d.labelZh
    row.title = lang === 'en'
      ? `${d.severity} · ${label} (-${d.points} pts${d.sameBucket ? ', same root-cause bucket' : ''}) · Click to inspect`
      : `${d.severity} · ${label}（-${d.points} 分${d.sameBucket ? '，同根因桶折减' : ''}）· 点击定位`

    row.append(h('span', `deduction-sev deduction-sev-${d.severity.toLowerCase()}`, d.severity))
    row.append(h('span', 'deduction-label', label))
    row.append(h('span', 'deduction-pts', `-${d.points}`))

    const inspectEl = h('span', 'deduction-inspect')
    inspectEl.style.display = 'inline-flex'
    inspectEl.style.alignItems = 'center'
    inspectEl.style.gap = '4px'
    inspectEl.append(document.createTextNode(t.inspectAction), createIcon('arrowRight', 12))
    row.append(inspectEl)

    row.addEventListener('click', () => getHandlers().onJumpToLayer(d.layerId, d.itemId))
    if (idx >= maxInitialRows) {
      row.style.display = 'none'
      extraRows.push(row)
    }
    deductionTable.append(row)
  })
  nodes.push(deductionTable)

  if (extraRows.length > 0) {
    const rest = report.deductions.slice(maxInitialRows)
    const restPoints = rest.reduce((sum, d) => sum + d.points, 0)
    let expanded = false
    const collapsedLabel = `${t.showMoreDeductions} (+${rest.length}, -${restPoints})`
    const moreBtn = h('button', 'deduction-more', collapsedLabel)
    moreBtn.type = 'button'
    moreBtn.setAttribute('aria-expanded', 'false')
    moreBtn.addEventListener('click', () => {
      expanded = !expanded
      for (const r of extraRows) {
        r.style.display = expanded ? '' : 'none'
      }
      moreBtn.setAttribute('aria-expanded', String(expanded))
      moreBtn.textContent = expanded ? t.showLessDeductions : collapsedLabel
    })
    nodes.push(moreBtn)
  }

  return { sig, nodes }
}

function buildTelemetryCellSpec(
  kind: TelemetryKind,
  report: FullReport,
  lang: UILanguage,
  t: ReturnType<typeof getTextPack>,
  getHandlers: () => RenderHandlers,
): { sig: string; render: (cell: HTMLDivElement) => void } {
  const probing = report.probing

  if (kind === 'network') {
    const netLayer = findLayer(report, 'network')
    let statusKind: CheckStatus
    let statusLabel: string
    if (probing?.network) {
      statusKind = 'info'
      statusLabel = t.probingShort
    } else if (report.network.skippedOffline) {
      statusKind = 'skip'
      statusLabel = t.statusLabels.skip
    } else {
      const netRisk = netLayer?.summaryStatus ?? (report.network.ip ? 'pass' : 'fail')
      const countryPrefix = report.network.country ? `${report.network.country} · ` : ''
      if (netRisk === 'fail' || netRisk === 'warn') {
        statusKind = netRisk
        statusLabel = `${countryPrefix}${t.statusLabels[netRisk]}`
      } else if (report.network.ip) {
        statusKind = 'pass'
        statusLabel = `${countryPrefix}${t.statusLabels.pass}`
      } else {
        statusKind = 'fail'
        statusLabel = t.statusLabels.fail
      }
    }

    const modeKey = probing?.network
      ? 'probing'
      : report.network.skippedOffline
        ? 'offline'
        : !report.network.ip
          ? 'failed'
          : 'ready'
    const geoLine1 = [
      report.network.city,
      report.network.region,
      report.network.timezone,
      report.network.asn ? `AS${report.network.asn}` : '',
      report.network.asOrganization,
    ].filter(Boolean).join(' · ')
    const geoLine2 = [report.network.httpProtocol, report.network.tlsVersion].filter(Boolean).join(' · ')
    const errText = report.network.errors[0] || t.cardNetworkFailedSub
    const errTitle = report.network.errors.join(' | ') || t.cardNetworkFailedSub
    const sig = [
      lang,
      modeKey,
      statusKind,
      statusLabel,
      report.network.ip,
      geoLine1,
      geoLine2,
      errText,
      errTitle,
    ].join('\0')

    return {
      sig,
      render: (cell) => {
        const head = h('div', 'telemetry-head')
        head.append(makeTelemetryIndex(t.telemetryCodes.network, t.cardNetwork, 'network', lang, (id) => getHandlers().onJumpToLayer(id)))
        head.append(makeTelemetryStatus(statusKind, statusLabel))
        cell.append(head)

        if (modeKey === 'probing') {
          const vWrap = h('div', 'telemetry-value-wrap')
          vWrap.append(h('div', 'telemetry-value', t.cardNetworkProbingTitle))
          cell.append(vWrap)
          const sub = h('div', 'telemetry-sub')
          sub.append(h('div', 'telemetry-sub-line', t.cardNetworkProbingSub))
          cell.append(sub)
        } else if (modeKey === 'offline') {
          const vWrap = h('div', 'telemetry-value-wrap')
          vWrap.append(h('div', 'telemetry-value', t.cardNetworkOfflineTitle))
          cell.append(vWrap)
          const sub = h('div', 'telemetry-sub')
          sub.append(h('div', 'telemetry-sub-line', t.cardNetworkOfflineSub))
          cell.append(sub)
        } else if (modeKey === 'failed') {
          const vWrap = h('div', 'telemetry-value-wrap')
          vWrap.append(h('div', 'telemetry-value', t.cardNetworkFailedTitle))
          cell.append(vWrap)
          const sub = h('div', 'telemetry-sub')
          const errLine = h('div', 'telemetry-sub-line', errText)
          errLine.title = errTitle
          sub.append(errLine)
          cell.append(sub)
        } else {
          const vWrap = h('div', 'telemetry-value-wrap')
          const ipEl = h('div', 'telemetry-value', report.network.ip || '-')
          ipEl.title = report.network.ip
          vWrap.append(ipEl)
          if (report.network.ip) {
            const cp = h('button', 'btn-icon')
            cp.type = 'button'
            cp.title = t.copyHint
            cp.setAttribute('aria-label', t.copyHint)
            cp.append(createIcon('copy', 13))
            cp.addEventListener('click', () => getHandlers().onCopyText(report.network.ip, report.network.ip))
            vWrap.append(cp)
          }
          cell.append(vWrap)

          const sub = h('div', 'telemetry-sub')
          const line1El = h('div', 'telemetry-sub-line', geoLine1 || '-')
          line1El.title = geoLine1
          sub.append(line1El)
          if (geoLine2) {
            const line2El = h('div', 'telemetry-sub-line', geoLine2)
            line2El.title = geoLine2
            sub.append(line2El)
          }
          cell.append(sub)
        }
      },
    }
  }

  if (kind === 'headers') {
    const hdrLayer = findLayer(report, 'headers')
    const renUaItem = findItem(report, 'ren-ua')
    const renAutoItem = findItem(report, 'ren-automation')
    const idCombinedStatus = mergeStatus([hdrLayer?.summaryStatus, renUaItem?.status, renAutoItem?.status])

    let statusKind: CheckStatus
    let statusLabel: string
    if (probing?.network && idCombinedStatus !== 'fail' && idCombinedStatus !== 'warn') {
      statusKind = 'info'
      statusLabel = t.probingShort
    } else if (idCombinedStatus === 'fail') {
      statusKind = 'fail'
      statusLabel = t.httpMismatch
    } else if (idCombinedStatus === 'warn') {
      statusKind = 'warn'
      statusLabel = t.httpWarning
    } else if (report.network.echoAvailable && idCombinedStatus === 'pass') {
      statusKind = 'pass'
      statusLabel = t.httpMatched
    } else if (report.network.echoAvailable) {
      statusKind = idCombinedStatus
      statusLabel = t.statusLabels[idCombinedStatus]
    } else if (report.network.skippedOffline) {
      const offStatus: CheckStatus = renAutoItem?.status === 'pass' ? 'pass' : 'skip'
      statusKind = offStatus
      statusLabel = t.statusLabels[offStatus]
    } else {
      statusKind = 'info'
      statusLabel = t.httpFallback
    }

    const browserLabel = parseBrowserLabel(report.rendering.userAgent, report.rendering.uaData)
    const osLabel = formatFriendlyOsLabel(report.rendering)
    const idMainVal = `${browserLabel} · ${osLabel}`
    const idSubText = renAutoItem && (renAutoItem.status === 'fail' || renAutoItem.status === 'warn')
      ? (lang === 'en' ? `Automation: ${renAutoItem.actualEn || renAutoItem.actual}` : `自动化异常：${renAutoItem.actual}`)
      : report.network.echoAvailable
        ? `Accept-Language: ${report.network.headers['accept-language'] || '-'}`
        : report.rendering.userAgent

    const sig = [lang, statusKind, statusLabel, idMainVal, idSubText].join('\0')
    return {
      sig,
      render: (cell) => {
        const idHead = h('div', 'telemetry-head')
        idHead.append(makeTelemetryIndex(t.telemetryCodes.headers, t.cardIdentity, 'headers', lang, (id) => getHandlers().onJumpToLayer(id)))
        idHead.append(makeTelemetryStatus(statusKind, statusLabel))
        cell.append(idHead)

        const idWrap = h('div', 'telemetry-value-wrap')
        const idMainEl = h('div', 'telemetry-value', idMainVal)
        idMainEl.title = idMainVal
        idWrap.append(idMainEl)
        cell.append(idWrap)

        const idSub = h('div', 'telemetry-sub')
        const idSubLine = h('div', 'telemetry-sub-line', idSubText)
        idSubLine.title = idSubText
        idSub.append(idSubLine)
        cell.append(idSub)
      },
    }
  }

  if (kind === 'isolation') {
    const isoLayer = findLayer(report, 'isolation')
    const rtcLayer = findLayer(report, 'webrtc')
    const rtcHostItem = findItem(report, 'rtc-host')
    const rtcSrflxItem = findItem(report, 'rtc-srflx')
    const isoTzItem = findItem(report, 'iso-tz')
    const isoLangItem = findItem(report, 'iso-lang')
    const isoIntlItem = findItem(report, 'iso-intl')
    const isoMediaItem = findItem(report, 'iso-media')

    const isoBadgeStatus = mergeStatus([isoLayer?.summaryStatus, rtcLayer?.summaryStatus])
    const isoMainText = `${report.hostIsolation.navigatorLanguage || '-'} · ${report.hostIsolation.intlTimeZone || '-'}`

    const isoSummaryParts: Array<{ text: string; priority: number }> = []
    if (isoTzItem?.status === 'fail') {
      const refTz = report.network.timezone || report.context.proxy.expectedTimezone || ''
      const isOffsetFail = isoTzItem.severity === 'P0'
      isoSummaryParts.push({
        text: isOffsetFail
          ? (lang === 'en' ? 'TZ offset conflict' : '时区偏移冲突')
          : (lang === 'en'
              ? (refTz ? `TZ ≠ ${refTz}` : 'TZ conflict')
              : (refTz ? `时区 ≠ ${refTz}` : '时区冲突')),
        priority: 0,
      })
    } else if (isoTzItem?.status === 'warn') {
      const refTz = report.network.timezone || report.context.proxy.expectedTimezone || ''
      isoSummaryParts.push({
        text: lang === 'en'
          ? (refTz ? `TZ ≠ ${refTz}` : 'TZ mismatch')
          : (refTz ? `时区偏离 ${refTz}` : '时区偏离出口'),
        priority: 1,
      })
    }
    if (isoLangItem?.status === 'fail') {
      isoSummaryParts.push({ text: lang === 'en' ? 'Locale leak' : '语言冲突/残留', priority: 0 })
    } else if (isoLangItem?.status === 'warn') {
      isoSummaryParts.push({ text: lang === 'en' ? 'Locale region diff' : '语言区域差异', priority: 1 })
    }
    if (isoIntlItem?.status === 'fail') {
      isoSummaryParts.push({ text: lang === 'en' ? 'Intl / Date leak' : 'Intl/Date 异常', priority: 0 })
    } else if (isoIntlItem?.status === 'warn') {
      isoSummaryParts.push({ text: lang === 'en' ? 'Intl region diff' : 'Intl 区域差异', priority: 1 })
    }
    if (isoMediaItem?.status === 'warn') {
      isoSummaryParts.push({ text: lang === 'en' ? 'Media CJK label' : '设备标签含东亚字符', priority: 1 })
    }

    if (probing?.webrtc) {
      isoSummaryParts.push({ text: lang === 'en' ? 'WebRTC probing' : 'WebRTC 探测中', priority: 2 })
    } else if (report.webrtc.skippedOffline) {
      isoSummaryParts.push({ text: lang === 'en' ? 'WebRTC skipped' : 'WebRTC 离线跳过', priority: 3 })
    } else if (!report.webrtc.supported) {
      isoSummaryParts.push({ text: lang === 'en' ? 'WebRTC unsupported' : 'WebRTC 不支持', priority: 3 })
    } else if (rtcSrflxItem?.status === 'fail') {
      isoSummaryParts.push({ text: lang === 'en' ? 'WebRTC public IP leak' : 'WebRTC 公网泄漏', priority: 0 })
    } else if (rtcHostItem?.status === 'fail') {
      isoSummaryParts.push({ text: lang === 'en' ? 'WebRTC LAN leak' : 'WebRTC 内网泄漏', priority: 0 })
    } else if (rtcSrflxItem?.status === 'warn' || rtcHostItem?.status === 'warn') {
      isoSummaryParts.push({ text: lang === 'en' ? 'WebRTC warning' : 'WebRTC 探测异常', priority: 1 })
    } else if (rtcSrflxItem?.status === 'info') {
      isoSummaryParts.push({ text: lang === 'en' ? 'WebRTC unverified' : 'WebRTC 未对照', priority: 2 })
    } else {
      isoSummaryParts.push({ text: lang === 'en' ? 'WebRTC clean' : 'WebRTC 无泄漏', priority: 3 })
    }

    const ttsLeakedCount = report.derived.ttsLeakedVoices.length
    if (!report.hostIsolation.ttsSupported) {
      isoSummaryParts.push({ text: lang === 'en' ? 'TTS unsupported' : 'TTS 不支持', priority: 3 })
    } else if (report.hostIsolation.ttsTotalCount === 0) {
      isoSummaryParts.push({ text: lang === 'en' ? 'TTS 0 voices' : 'TTS 0 语音', priority: 2 })
    } else if (ttsLeakedCount > 0) {
      isoSummaryParts.push({
        text: lang === 'en' ? `TTS ${ttsLeakedCount} leaked` : `TTS 泄漏 ${ttsLeakedCount}`,
        priority: 0,
      })
    } else {
      isoSummaryParts.push({
        text: lang === 'en'
          ? `TTS ${report.hostIsolation.ttsLocalVoices.length} local / 0 leaked`
          : `TTS ${report.hostIsolation.ttsLocalVoices.length} 本地 / 0 泄漏`,
        priority: 3,
      })
    }

    const fodLeakedCount = report.derived.fodLeakedFonts.length
    const fodCheckedCount = report.hostIsolation.fodCheckedFonts.length
    if (report.hostIsolation.measureTextAnomalous) {
      isoSummaryParts.push({ text: lang === 'en' ? 'measureText anomaly' : 'measureText 异常', priority: 0 })
    }
    if (fodLeakedCount > 0) {
      isoSummaryParts.push({
        text: lang === 'en'
          ? `Font leaks ${fodLeakedCount}/${fodCheckedCount}`
          : `字体泄漏 ${fodLeakedCount}/${fodCheckedCount}`,
        priority: 1,
      })
    } else if (!report.hostIsolation.measureTextAnomalous) {
      isoSummaryParts.push({
        text: lang === 'en'
          ? `Font leaks 0/${fodCheckedCount}`
          : `字体泄漏 0/${fodCheckedCount}`,
        priority: 3,
      })
    }

    isoSummaryParts.sort((a, b) => a.priority - b.priority)
    const isoTexts = isoSummaryParts.map((p) => p.text)
    const sig = [lang, isoBadgeStatus, t.statusLabels[isoBadgeStatus], isoMainText, ...isoTexts].join('\0')

    return {
      sig,
      render: (cell) => {
        const isoHead = h('div', 'telemetry-head')
        isoHead.append(makeTelemetryIndex(t.telemetryCodes.isolation, t.cardLocale, 'isolation', lang, (id) => getHandlers().onJumpToLayer(id)))
        isoHead.append(makeTelemetryStatus(isoBadgeStatus, t.statusLabels[isoBadgeStatus]))
        cell.append(isoHead)

        const isoWrap = h('div', 'telemetry-value-wrap')
        const isoMainEl = h('div', 'telemetry-value', isoMainText)
        isoMainEl.title = isoMainText
        isoWrap.append(isoMainEl)
        cell.append(isoWrap)

        const isoSub = h('div', 'telemetry-sub')
        if (isoTexts.length <= 2) {
          isoSub.append(h('div', 'telemetry-sub-line', isoTexts.join(' · ')))
        } else {
          const splitAt = Math.ceil(isoTexts.length / 2)
          isoSub.append(h('div', 'telemetry-sub-line', isoTexts.slice(0, splitAt).join(' · ')))
          isoSub.append(h('div', 'telemetry-sub-line', isoTexts.slice(splitAt).join(' · ')))
        }
        cell.append(isoSub)
      },
    }
  }

  // kind === 'hardware'
  const renLayer = findLayer(report, 'rendering')
  const wrkLayer = findLayer(report, 'workers')
  const hwCombinedStatus = mergeStatus([renLayer?.summaryStatus, wrkLayer?.summaryStatus])
  const webgpuItem = findItem(report, 'ren-webgpu')
  const rectsItem = findItem(report, 'ren-rects')
  const hasJitter =
    (!report.rendering.canvasError && !report.rendering.canvasStable) ||
    (report.rendering.webglSupported && (!report.rendering.webglStable || report.rendering.webglPixelsStable === false)) ||
    (report.rendering.audioSupported && !report.rendering.audioStable) ||
    rectsItem?.status === 'fail'
  const hasUnavailable = Boolean(report.rendering.canvasError || !report.rendering.webglSupported)

  let hwBadgeLabel = lang === 'en' ? 'Consistent' : '渲染一致'
  if (wrkLayer?.summaryStatus === 'fail') {
    hwBadgeLabel = lang === 'en' ? 'Worker drift' : 'Worker 不一致'
  } else if (webgpuItem?.status === 'fail') {
    hwBadgeLabel = lang === 'en' ? 'GPU mismatch' : 'GPU 厂商冲突'
  } else if (report.derived.webglVendorFamily === 'software') {
    hwBadgeLabel = lang === 'en' ? 'Software GPU' : '软件渲染'
  } else if (hasJitter) {
    hwBadgeLabel = lang === 'en' ? 'Render drift' : '存在抖动/畸变'
  } else if (hwCombinedStatus === 'fail') {
    hwBadgeLabel = t.statusLabels.fail
  } else if (hasUnavailable) {
    hwBadgeLabel = lang === 'en' ? 'Unavailable' : '部分不可用'
  } else if (hwCombinedStatus === 'warn') {
    hwBadgeLabel = t.statusLabels.warn
  }

  const hwSpec = `${report.rendering.hardwareConcurrency ?? '-'}C · ${report.rendering.deviceMemory ?? '-'}GB · ${report.rendering.screenWidth}×${report.rendering.screenHeight} @${report.rendering.devicePixelRatio}x`
  const gpuShort = report.rendering.webglSupported
    ? shortGpuLabel(report.rendering.webglRenderer || report.rendering.webglVendor)
    : (lang === 'en' ? 'WebGL unavailable' : 'WebGL 不可用')
  const gpuNoteSuffix = probing?.webgpu || report.rendering.webgpuPending
    ? (lang === 'en' ? ' · WebGPU probing...' : ' · WebGPU 探测中...')
    : report.rendering.webgpuTimedOut
      ? (lang === 'en' ? ' · WebGPU timeout' : ' · WebGPU 超时')
      : webgpuItem?.status === 'fail'
        ? (lang === 'en' ? ` · WebGPU≠${report.derived.webgpuVendorFamily}` : ` · WebGPU 冲突(${report.derived.webgpuVendorFamily})`)
        : ''
  const gpuLineText = `${gpuShort}${gpuNoteSuffix}`

  const hashChips: Array<[string, string]> = []
  if (report.rendering.canvasHash1) hashChips.push([`Canvas ${report.rendering.canvasHash1.slice(0, 8)}`, report.rendering.canvasHash1])
  if (report.rendering.webglHash1) hashChips.push([`WebGL ${report.rendering.webglHash1.slice(0, 8)}`, report.rendering.webglHash1])
  if (report.rendering.audioHash1) hashChips.push([`Audio ${report.rendering.audioHash1.slice(0, 8)}`, report.rendering.audioHash1])

  const sig = [
    lang,
    hwCombinedStatus,
    hwBadgeLabel,
    hwSpec,
    gpuLineText,
    report.rendering.webglRenderer,
    ...hashChips.map(([l, f]) => `${l}:${f}`),
  ].join('\0')

  return {
    sig,
    render: (cell) => {
      const hwHead = h('div', 'telemetry-head')
      hwHead.append(makeTelemetryIndex(t.telemetryCodes.hardware, t.cardHardware, 'rendering', lang, (id) => getHandlers().onJumpToLayer(id)))
      hwHead.append(makeTelemetryStatus(hwCombinedStatus, hwBadgeLabel))
      cell.append(hwHead)

      const hwWrap = h('div', 'telemetry-value-wrap')
      hwWrap.append(h('div', 'telemetry-value', hwSpec))
      cell.append(hwWrap)

      const hwSub = h('div', 'telemetry-sub')
      const gpuSubEl = h('div', 'telemetry-sub-line', gpuLineText)
      gpuSubEl.title = report.rendering.webglRenderer || gpuLineText
      hwSub.append(gpuSubEl)

      if (hashChips.length > 0) {
        const hashRow = h('div', 'hash-row')
        for (const [label, full] of hashChips) {
          hashRow.append(makeHashLink(label, full, t.copyHint, (val, lbl) => getHandlers().onCopyText(val, lbl)))
        }
        hwSub.append(hashRow)
      }
      cell.append(hwSub)
    },
  }
}

function getSignalStripSig(report: FullReport, lang: UILanguage): string {
  const layerIds = ['isolation', 'rendering', 'workers', 'network', 'headers', 'webrtc']
  const statuses = layerIds.map((id) => findLayer(report, id)?.summaryStatus ?? 'info').join(',')
  return [
    lang,
    statuses,
    report.network.skippedOffline ? '1' : '0',
    report.probing?.network ? '1' : '0',
    report.network.ip,
    report.network.country,
    report.network.colo,
  ].join('\0')
}

function buildContextBarSpec(
  report: FullReport,
  lang: UILanguage,
  isOffline: boolean,
  t: ReturnType<typeof getTextPack>,
  getHandlers: () => RenderHandlers,
): { sig: string; nodes: HTMLElement[] } {
  const pairs: Array<{ key: string; val: string; mono?: boolean; copy?: string }> = [
    { key: t.profileLabel, val: report.context.profileName || report.context.profileId || '-' },
    {
      key: t.engineLabel,
      val: `${report.context.engineType || 'auto'}${report.context.chromeMajor ? ` (${report.context.chromeMajor})` : ''}`,
      mono: true,
    },
  ]
  if (report.context.expected.seed) {
    pairs.push({
      key: t.seedLabel,
      val: report.context.expected.seed,
      mono: true,
      copy: report.context.expected.seed,
    })
  }
  pairs.push({ key: t.proxyLabel, val: formatProxyLabel(report, lang) })
  const spoofSkips = [
    report.context.expected.disableSpoofing || '',
    report.context.expected.gpuHost && !(report.context.expected.disableSpoofing || '').toLowerCase().includes('gpu') ? 'gpu' : '',
  ].filter(Boolean).join(',')
  if (spoofSkips) {
    pairs.push({ key: t.spoofSkipLabel, val: spoofSkips, mono: true })
  }
  if (!isOffline) {
    const blText = !report.storage.baseline
      ? t.baselineNone
      : report.storage.diffs.length === 0
        ? t.baselineClean
        : (lang === 'en' ? `${report.storage.diffs.length} diff` : `${report.storage.diffs.length} 项漂移`)
    pairs.push({ key: t.baselineLabel, val: blText, mono: true })
  }

  const hasBaseline = Boolean(report.storage.baseline)
  const sig = [
    lang,
    isOffline ? '1' : '0',
    hasBaseline ? '1' : '0',
    ...pairs.map((p) => `${p.key}=${p.val}:${p.copy || ''}`),
  ].join('\0')

  const nodes: HTMLElement[] = []
  const items = h('div', 'context-items')
  for (const pair of pairs) {
    const item = h('div', 'context-item')
    item.append(h('span', 'context-key', pair.key))
    if (pair.copy) {
      item.append(makeHashLink(pair.val, pair.copy, t.copyHint, (val) => getHandlers().onCopyText(val, `${pair.key} ${val}`)))
    } else {
      item.append(h('span', pair.mono ? 'context-val mono' : 'context-val', pair.val))
    }
    items.append(item)
  }
  nodes.push(items)
  if (!isOffline) {
    const blActions = h('div', 'actions')
    blActions.append(makeButton(t.saveBaseline, { size: 'sm', onClick: () => getHandlers().onSaveBaseline() }))
    if (hasBaseline) {
      blActions.append(makeButton(t.clearBaseline, { size: 'sm', onClick: () => getHandlers().onClearBaseline() }))
    }
    nodes.push(blActions)
  }
  return { sig, nodes }
}

function getBaselineFooterState(report: FullReport, lang: UILanguage, t: ReturnType<typeof getTextPack>): { sig: string; desc: string; hasBaseline: boolean } {
  const hasBaseline = Boolean(report.storage.baseline)
  const desc = !hasBaseline
    ? t.baselineEmpty
    : report.storage.diffs.length === 0
      ? t.baselineNoDiff
      : (lang === 'en'
          ? `${report.storage.diffs.length} field${report.storage.diffs.length > 1 ? 's' : ''} changed`
          : `检测到 ${report.storage.diffs.length} 项字段变化`)
  return {
    sig: `${lang}\0${hasBaseline ? '1' : '0'}\0${desc}`,
    desc,
    hasBaseline,
  }
}

function buildBaselineFooter(
  report: FullReport,
  lang: UILanguage,
  t: ReturnType<typeof getTextPack>,
  getHandlers: () => RenderHandlers,
): { sig: string; el: HTMLDivElement } {
  const bfState = getBaselineFooterState(report, lang, t)
  const bf = h('div', 'baseline-footer')
  const bInfo = h('div', 'baseline-info')
  bInfo.append(h('span', 'baseline-title', t.baselineTitle))
  bInfo.append(h('span', 'baseline-desc', bfState.desc))
  bf.append(bInfo)
  const bActions = h('div', 'actions')
  bActions.append(makeButton(t.saveBaseline, { size: 'sm', onClick: () => getHandlers().onSaveBaseline() }))
  if (bfState.hasBaseline) {
    bActions.append(makeButton(t.clearBaseline, { size: 'sm', onClick: () => getHandlers().onClearBaseline() }))
  }
  bf.append(bActions)
  return { sig: bfState.sig, el: bf }
}

interface ItemRowCellData {
  rowClass: string
  itemText: string
  statusSig: string
  expectedText: string
  actualText: string
  copyVal: string
  actualSig: string
  noteText: string
  rowSig: string
}

function computeItemRowData(
  item: CheckItem,
  lang: UILanguage,
  showExpectedCol: boolean,
  expectedHeaderLabel: string,
  t: ReturnType<typeof getTextPack>,
): ItemRowCellData {
  const rowClass = item.status === 'fail' ? 'row-fail' : item.status === 'warn' ? 'row-warn' : ''
  const itemText = lang === 'en' ? item.labelEn : item.labelZh
  const statusSig = `${item.status}\0${t.statusLabels[item.status]}`
  const expectedText = showExpectedCol
    ? (lang === 'en' ? (item.expectedEn || item.expected || '-') : (item.expected || '-'))
    : ''
  const actualText = lang === 'en' ? (item.actualEn || item.actual) : item.actual
  const canCopy = isCopyableItem(item) && Boolean(actualText) && actualText !== '-'
  const copyVal = canCopy ? (item.copyValue || actualText) : ''
  const actualSig = `${actualText}\0${copyVal}`
  const noteText = lang === 'en' ? (item.detailEn || item.detailZh || '') : (item.detailZh || item.detailEn || '')
  const rowSig = [
    rowClass,
    itemText,
    statusSig,
    showExpectedCol ? `${expectedHeaderLabel}:${expectedText}` : '',
    actualSig,
    noteText,
  ].join('\x01')
  return { rowClass, itemText, statusSig, expectedText, actualText, copyVal, actualSig, noteText, rowSig }
}

function populateActualInner(
  actualInner: HTMLDivElement,
  data: ItemRowCellData,
  t: ReturnType<typeof getTextPack>,
  getHandlers: () => RenderHandlers,
): void {
  actualInner.replaceChildren(h('span', 'actual-text', data.actualText))
  if (data.copyVal) {
    const copyVal = data.copyVal
    const copyBtn = h('button', 'btn-icon row-copy-btn')
    copyBtn.type = 'button'
    copyBtn.title = `${t.copyHint}: ${copyVal}`
    copyBtn.setAttribute('aria-label', t.copyHint)
    copyBtn.append(createIcon('copy', 13))
    copyBtn.addEventListener('click', () => getHandlers().onCopyText(copyVal, copyVal.slice(0, 32)))
    actualInner.append(copyBtn)
  }
}

function buildItemRow(
  item: CheckItem,
  lang: UILanguage,
  showExpectedCol: boolean,
  expectedHeaderLabel: string,
  t: ReturnType<typeof getTextPack>,
  getHandlers: () => RenderHandlers,
): HTMLTableRowElement {
  const data = computeItemRowData(item, lang, showExpectedCol, expectedHeaderLabel, t)
  const tr = h('tr', data.rowClass || undefined)
  tr.id = `item-${item.id}`
  tr.setAttribute('data-sig', data.rowSig)

  const itemTd = h('td', 'cell-item', data.itemText)
  itemTd.setAttribute('data-label', t.colItem)
  itemTd.setAttribute('data-cell-sig', data.itemText)
  tr.append(itemTd)

  const stTd = h('td', 'cell-status')
  stTd.setAttribute('data-label', t.colStatus)
  stTd.setAttribute('data-cell-sig', data.statusSig)
  stTd.append(makeBadge(item.status, t.statusLabels[item.status], item.status === 'fail' || item.status === 'warn'))
  tr.append(stTd)

  if (showExpectedCol) {
    const expTd = h('td', 'cell-expected mono', data.expectedText)
    expTd.setAttribute('data-label', expectedHeaderLabel)
    expTd.setAttribute('data-cell-sig', data.expectedText)
    tr.append(expTd)
  }

  const actualTd = h('td', 'cell-actual mono')
  actualTd.setAttribute('data-label', t.colActual)
  actualTd.setAttribute('data-cell-sig', data.actualSig)
  const actualInner = h('div', 'actual-inner')
  populateActualInner(actualInner, data, t, getHandlers)
  actualTd.append(actualInner)
  tr.append(actualTd)

  const noteTd = h('td', 'cell-note', data.noteText)
  noteTd.setAttribute('data-label', t.colNote)
  noteTd.setAttribute('data-cell-sig', data.noteText)
  tr.append(noteTd)

  return tr
}

function patchItemRow(
  tr: HTMLElement,
  item: CheckItem,
  lang: UILanguage,
  showExpectedCol: boolean,
  expectedHeaderLabel: string,
  t: ReturnType<typeof getTextPack>,
  getHandlers: () => RenderHandlers,
): void {
  const data = computeItemRowData(item, lang, showExpectedCol, expectedHeaderLabel, t)
  if (tr.getAttribute('data-sig') === data.rowSig) return

  if (tr.className !== data.rowClass) {
    tr.className = data.rowClass
  }

  const itemTd = tr.querySelector('.cell-item')
  if (itemTd && itemTd.getAttribute('data-cell-sig') !== data.itemText) {
    itemTd.textContent = data.itemText
    itemTd.setAttribute('data-cell-sig', data.itemText)
  }

  const stTd = tr.querySelector('.cell-status')
  if (stTd && stTd.getAttribute('data-cell-sig') !== data.statusSig) {
    stTd.replaceChildren(makeBadge(item.status, t.statusLabels[item.status], item.status === 'fail' || item.status === 'warn'))
    stTd.setAttribute('data-cell-sig', data.statusSig)
  }

  if (showExpectedCol) {
    const expTd = tr.querySelector('.cell-expected')
    if (expTd && expTd.getAttribute('data-cell-sig') !== data.expectedText) {
      expTd.textContent = data.expectedText
      expTd.setAttribute('data-cell-sig', data.expectedText)
    }
  }

  const actualTd = tr.querySelector('.cell-actual')
  if (actualTd && actualTd.getAttribute('data-cell-sig') !== data.actualSig) {
    const actualInner = actualTd.querySelector('.actual-inner')
    if (actualInner) {
      populateActualInner(actualInner as HTMLDivElement, data, t, getHandlers)
    } else {
      const nextInner = h('div', 'actual-inner')
      populateActualInner(nextInner, data, t, getHandlers)
      actualTd.replaceChildren(nextInner)
    }
    actualTd.setAttribute('data-cell-sig', data.actualSig)
  }

  const noteTd = tr.querySelector('.cell-note')
  if (noteTd && noteTd.getAttribute('data-cell-sig') !== data.noteText) {
    noteTd.textContent = data.noteText
    noteTd.setAttribute('data-cell-sig', data.noteText)
  }

  tr.setAttribute('data-sig', data.rowSig)
}

function buildCheckTable(
  visibleItems: CheckItem[],
  isBound: boolean,
  lang: UILanguage,
  t: ReturnType<typeof getTextPack>,
  getHandlers: () => RenderHandlers,
): HTMLTableElement {
  const showExpectedCol = isBound || visibleItems.some((item) => Boolean(item.expected || item.expectedEn))
  const expectedHeaderLabel = isBound ? t.colExpected : t.colReference
  const table = h('table', showExpectedCol ? 'check-table has-expected' : 'check-table')
  table.setAttribute('data-has-expected', String(showExpectedCol))
  table.setAttribute('data-expected-label', expectedHeaderLabel)

  const thead = h('thead')
  const htr = h('tr')
  htr.append(h('th', 'cell-item', t.colItem), h('th', 'cell-status', t.colStatus))
  if (showExpectedCol) htr.append(h('th', 'cell-expected', expectedHeaderLabel))
  htr.append(h('th', 'cell-actual', t.colActual), h('th', 'cell-note', t.colNote))
  thead.append(htr)
  table.append(thead)

  const tbody = h('tbody')
  for (const item of visibleItems) {
    tbody.append(buildItemRow(item, lang, showExpectedCol, expectedHeaderLabel, t, getHandlers))
  }
  table.append(tbody)
  return table
}

function patchCheckTable(
  table: HTMLElement,
  visibleItems: CheckItem[],
  showExpectedCol: boolean,
  expectedHeaderLabel: string,
  lang: UILanguage,
  t: ReturnType<typeof getTextPack>,
  getHandlers: () => RenderHandlers,
): void {
  const tbody = table.querySelector('tbody')
  if (!tbody) return

  const existingById = new Map<string, HTMLElement>()
  for (const child of tbody.children) {
    if (child.id) existingById.set(child.id, child as HTMLElement)
  }

  const orderedRows: HTMLElement[] = []
  for (const item of visibleItems) {
    const rowId = `item-${item.id}`
    const existing = existingById.get(rowId)
    if (existing) {
      existingById.delete(rowId)
      patchItemRow(existing, item, lang, showExpectedCol, expectedHeaderLabel, t, getHandlers)
      orderedRows.push(existing)
    } else {
      orderedRows.push(buildItemRow(item, lang, showExpectedCol, expectedHeaderLabel, t, getHandlers))
    }
  }

  for (const stale of existingById.values()) {
    stale.remove()
  }

  for (let i = 0; i < orderedRows.length; i += 1) {
    const row = orderedRows[i]
    const currentAtPos = tbody.children[i] ?? null
    if (currentAtPos !== row) {
      tbody.insertBefore(row, currentAtPos)
    }
  }
}

function buildLayerCard(
  report: FullReport,
  layer: LayerReport,
  idx: number,
  visibleItems: CheckItem[],
  isBound: boolean,
  isOffline: boolean,
  collapsed: boolean,
  lang: UILanguage,
  t: ReturnType<typeof getTextPack>,
  getState: () => RenderedReportState | undefined,
  initialCollapsed: Set<string>,
  initialHandlers: RenderHandlers,
): { card: HTMLElement; baselineFooterSig?: string } {
  const getHandlers = () => getState()?.handlers ?? initialHandlers
  const card = h('section', 'layer-card')
  card.id = `layer-${layer.id}`
  card.setAttribute('data-summary-status', layer.summaryStatus)

  const lh = h('button', `layer-header${collapsed ? ' collapsed' : ''}`)
  lh.type = 'button'
  lh.setAttribute('aria-expanded', String(!collapsed))

  const left = h('div', 'layer-left')
  const idxStr = String(idx + 1).padStart(2, '0')
  const idxTag = h('span', 'layer-index')
  idxTag.append(h('span', 'layer-index-num', idxStr))
  left.append(idxTag)

  const rawTitle = lang === 'en' ? layer.titleEn : layer.titleZh
  left.append(h('h2', 'layer-title', stripLeadingIndex(rawTitle)))
  left.append(h('span', 'layer-count', String(visibleItems.length)))

  const right = h('div', 'layer-right')
  right.append(makeBadge(layer.summaryStatus, t.statusLabels[layer.summaryStatus], layer.summaryStatus === 'fail' || layer.summaryStatus === 'warn'))
  const chev = createIcon('chevron', 15, `layer-chevron${collapsed ? ' collapsed' : ''}`)
  right.append(chev)
  lh.append(left, right)
  card.append(lh)

  const body = h('div', 'layer-body')
  if (collapsed) body.style.display = 'none'
  lh.addEventListener('click', () => {
    const st = getState()
    const collapsedSet = st ? st.collapsedLayers : initialCollapsed
    const nextCollapsed = !collapsedSet.has(layer.id)
    if (nextCollapsed) {
      collapsedSet.add(layer.id)
      body.classList.remove('is-revealing')
    } else {
      collapsedSet.delete(layer.id)
      body.classList.remove('is-revealing')
      void body.offsetWidth
      body.classList.add('is-revealing')
    }
    body.style.display = nextCollapsed ? 'none' : ''
    lh.classList.toggle('collapsed', nextCollapsed)
    lh.setAttribute('aria-expanded', String(!nextCollapsed))
    chev.classList.toggle('collapsed', nextCollapsed)
    if (st) {
      const collapseBtn = st.root.querySelector('.collapse-all-btn')
      if (collapseBtn) {
        const nowAllCollapsed = st.visibleLayerIds.length > 0 && st.visibleLayerIds.every((id) => collapsedSet.has(id))
        collapseBtn.textContent = nowAllCollapsed ? getTextPack(st.lang).expandAll : getTextPack(st.lang).collapseAll
      }
      st.handlers.onToggleLayer?.(layer.id, nextCollapsed)
    } else {
      initialHandlers.onToggleLayer?.(layer.id, nextCollapsed)
    }
  })

  body.append(buildCheckTable(visibleItems, isBound, lang, t, getHandlers))

  let baselineFooterSig: string | undefined
  if (layer.id === 'storage' && !isOffline && !isBound) {
    const bf = buildBaselineFooter(report, lang, t, getHandlers)
    baselineFooterSig = bf.sig
    body.append(bf.el)
  }

  card.append(body)
  return { card, baselineFooterSig }
}

function patchLayerCard(
  card: HTMLElement,
  report: FullReport,
  layer: LayerReport,
  visibleItems: CheckItem[],
  isBound: boolean,
  isOffline: boolean,
  collapsed: boolean,
  lang: UILanguage,
  t: ReturnType<typeof getTextPack>,
  state: RenderedReportState,
): void {
  const getHandlers = () => state.handlers
  const lh = card.querySelector<HTMLElement>('.layer-header')
  const body = card.querySelector<HTMLElement>('.layer-body')
  const chev = card.querySelector('.layer-chevron')

  if (lh && body && chev) {
    const wasCollapsed = lh.classList.contains('collapsed')
    if (wasCollapsed !== collapsed) {
      lh.classList.toggle('collapsed', collapsed)
      lh.setAttribute('aria-expanded', String(!collapsed))
      chev.classList.toggle('collapsed', collapsed)
      body.style.display = collapsed ? 'none' : ''
      if (!collapsed) {
        body.classList.remove('is-revealing')
        body.classList.add('is-revealing')
      } else {
        body.classList.remove('is-revealing')
      }
    }
  }

  const countEl = card.querySelector('.layer-count')
  const nextCount = String(visibleItems.length)
  if (countEl && countEl.textContent !== nextCount) {
    countEl.textContent = nextCount
  }

  if (card.getAttribute('data-summary-status') !== layer.summaryStatus) {
    const rightEl = card.querySelector('.layer-right')
    const oldBadge = rightEl?.querySelector('.badge')
    if (rightEl && oldBadge) {
      const nextBadge = makeBadge(layer.summaryStatus, t.statusLabels[layer.summaryStatus], layer.summaryStatus === 'fail' || layer.summaryStatus === 'warn')
      rightEl.insertBefore(nextBadge, oldBadge)
      oldBadge.remove()
    }
    card.setAttribute('data-summary-status', layer.summaryStatus)
  }

  const showExpectedCol = isBound || visibleItems.some((item) => Boolean(item.expected || item.expectedEn))
  const expectedHeaderLabel = isBound ? t.colExpected : t.colReference
  const table = body?.querySelector('table')
  if (body && table) {
    const tableHasExpected = table.getAttribute('data-has-expected') === String(showExpectedCol)
    const tableExpectedLabel = table.getAttribute('data-expected-label') === expectedHeaderLabel
    if (!tableHasExpected || !tableExpectedLabel) {
      const nextTable = buildCheckTable(visibleItems, isBound, lang, t, getHandlers)
      body.insertBefore(nextTable, table)
      table.remove()
    } else {
      patchCheckTable(table, visibleItems, showExpectedCol, expectedHeaderLabel, lang, t, getHandlers)
    }
  }

  if (body && layer.id === 'storage' && !isOffline && !isBound) {
    const nextBfSig = getBaselineFooterState(report, lang, t).sig
    if (nextBfSig !== state.lastBaselineFooterSig) {
      const oldBf = body.querySelector('.baseline-footer')
      const nextBf = buildBaselineFooter(report, lang, t, getHandlers)
      if (oldBf) {
        body.insertBefore(nextBf.el, oldBf)
        oldBf.remove()
      } else {
        body.append(nextBf.el)
      }
      state.lastBaselineFooterSig = nextBf.sig
    }
  }
}

function buildEmptyState(t: ReturnType<typeof getTextPack>): HTMLDivElement {
  const empty = h('div', 'empty-state')
  empty.append(createEmptyReticleSvg())
  empty.append(h('div', 'empty-state-text', t.filterEmpty))
  return empty
}

export function renderReport(
  root: HTMLElement,
  report: FullReport,
  lang: UILanguage,
  options: {
    probingNetwork: boolean
    collapsedLayers: Set<string>
    activeFilter: FilterKey
    animateEntrance?: boolean
    previousScore?: number
  },
  handlers: RenderHandlers,
): void {
  const t = getTextPack(lang)
  const isOffline = report.context.mode === 'offline-privacy'
  const isBound = !report.context.standalone
  const shouldAnimateEntrance = Boolean(options.animateEntrance)
  root.replaceChildren()
  const { shell, canvas, frame } = makePageScaffold()
  if (shouldAnimateEntrance) {
    shell.classList.add('is-entering')
    frame.classList.add('is-entering')
  }

  const getState = () => renderedStateMap.get(root)
  const getHandlers = () => getState()?.handlers ?? handlers

  // =========================================================================
  // Top Full-Bleed Header (.topbar > .topbar-inner)
  // =========================================================================
  const topbar = h('header', 'topbar')
  const topbarInner = h('div', 'topbar-inner')
  const modeLabel = isOffline ? t.modeOffline : isBound ? t.modeBound : undefined
  const brand = makeBrandLockup(t.appTitle, modeLabel)

  const actions = h('div', 'actions')
  if (isOffline) {
    actions.append(
      makeButton(options.probingNetwork ? t.runningNetwork : t.runNetworkNow, {
        variant: 'primary',
        className: 'btn-probe-network',
        icon: options.probingNetwork ? 'refresh' : 'wifi',
        iconSpin: options.probingNetwork,
        disabled: options.probingNetwork,
        onClick: () => getHandlers().onProbeNetwork(),
      }),
    )
  }
  actions.append(
    makeButton(t.rerun, {
      variant: isOffline ? 'default' : 'primary',
      className: 'btn-rerun',
      icon: 'refresh',
      iconSpin: !isOffline && options.probingNetwork,
      disabled: options.probingNetwork,
      onClick: () => getHandlers().onRerun(),
    }),
  )
  actions.append(makeButton(t.copyJson, { icon: 'copy', onClick: () => getHandlers().onCopyJson() }))
  actions.append(makeButton(t.exportJson, { icon: 'download', onClick: () => getHandlers().onExportJson() }))
  actions.append(makeButton(t.switchLang, { onClick: () => getHandlers().onToggleLang() }))
  topbarInner.append(brand, actions)
  topbar.append(topbarInner)
  shell.append(topbar)

  // =========================================================================
  // Air-Gapped Offline Banner (.notice > .notice-inner)
  // =========================================================================
  let lastNoticeSig = ''
  if (isOffline) {
    const noticeState = getOfflineNoticeState(report, t)
    lastNoticeSig = noticeState.sig
    const notice = h('div', noticeState.isFailed ? 'notice notice-error' : 'notice')
    const noticeInner = h('div', 'notice-inner')

    const noticeMain = h('div', 'notice-main')
    const noticeArt = h('div', 'notice-art')
    noticeArt.append(createAirGapShieldSvg(noticeState.isFailed))
    noticeMain.append(noticeArt)
    noticeMain.append(h('span', 'notice-text', noticeState.text))

    noticeInner.append(noticeMain)
    notice.append(noticeInner)
    shell.append(notice)
  }

  // =========================================================================
  // Tier 1 — Contained Cobalt Verdict Band & Score Instrument (inside .sheet-frame)
  // =========================================================================
  const verdictBand = h('section', 'verdict-band')

  const verdictMain = h('div', 'verdict-main')
  const verdictHead = h('div', 'verdict-head')
  verdictHead.append(h('span', 'sec-eyebrow', t.secVerdict))
  verdictHead.append(h('span', 'verdict-timestamp', `${t.checkedAt} · ${report.generatedAt.slice(0, 19).replace('T', ' ')} UTC`))
  verdictMain.append(verdictHead)

  verdictMain.append(h('h2', 'verdict-headline', lang === 'en' ? report.verdictEn : report.verdictZh))

  const deductionsBuilt = buildVerdictDeductions(report, lang, t, getHandlers)
  verdictMain.append(...deductionsBuilt.nodes)

  const scoreInstrument = h('div', 'score-instrument')
  const scoreHead = h('div', 'score-instrument-head')
  const tierBadge = h('span', `score-tier-badge tier-${report.scoreTier}`)
  tierBadge.append(h('span', `status-dot ${tierToDotClass(report.scoreTier)}`))
  tierBadge.append(document.createTextNode(t.tierLabels[report.scoreTier]))
  scoreHead.append(tierBadge)
  scoreHead.append(h('span', 'score-label-tag', t.scoreLabel))
  scoreInstrument.append(scoreHead)

  const scoreReadout = h('div', 'score-readout')
  const scoreNumberEl = h('span', 'score-number', String(report.score))
  scoreReadout.append(scoreNumberEl)
  scoreReadout.append(h('span', 'score-denom', t.scoreUnit))
  const totalDeducted = report.deductions.reduce((sum, d) => sum + d.points, 0)
  if (totalDeducted > 0) {
    scoreReadout.title = lang === 'en'
      ? `100 - ${totalDeducted} = ${report.score}${report.scoreCapped ? ' (floored at 0)' : ''}`
      : `100 - ${totalDeducted} = ${report.score}${report.scoreCapped ? '（触底 0 分）' : ''}`
  }
  scoreInstrument.append(scoreReadout)

  const shouldTransitionScore =
    shouldAnimateEntrance || (options.previousScore !== undefined && options.previousScore !== report.score)
  const scaleFromScore = shouldAnimateEntrance
    ? 0
    : options.previousScore !== undefined && options.previousScore !== report.score
      ? options.previousScore
      : undefined
  if (shouldTransitionScore) {
    animateNumber(scoreNumberEl, scaleFromScore ?? report.score, report.score)
  }

  const scaleWrap = h('div', 'score-scale-wrap')
  scaleWrap.append(createScoreScaleSvg(report.score, report.scoreTier, scaleFromScore))
  scoreInstrument.append(scaleWrap)

  const scoreFoot = h('div', 'score-instrument-foot')
  const covInline = h('div', 'coverage-inline')
  const covText = `${t.coverageLabel} ${report.coverage.covered}/${report.coverage.total}`
  covInline.append(h('span', undefined, covText))
  const coveredNames = report.coverage.dimensions
    .filter((d) => d.covered)
    .map((d) => (lang === 'en' ? d.labelEn : d.labelZh))
    .join(', ')
  const uncoveredNames = report.coverage.dimensions
    .filter((d) => !d.covered)
    .map((d) => (lang === 'en' ? d.labelEn : d.labelZh))
    .join(', ')
  const covTitle = lang === 'en'
    ? `Covered: ${coveredNames || '-'}${uncoveredNames ? ` | Uncovered: ${uncoveredNames}` : ''}`
    : `已覆盖：${coveredNames || '-'}${uncoveredNames ? ` ｜ 未覆盖：${uncoveredNames}` : ''}`
  covInline.title = covTitle
  scoreFoot.append(covInline)
  scoreInstrument.append(scoreFoot)

  verdictBand.append(scoreInstrument, verdictMain)
  frame.append(verdictBand)

  // =========================================================================
  // Tier 2 — Telemetry Snapshot, Topology & Context (.section-block > .section-panel)
  // =========================================================================
  const sec2Block = h('section', 'section-block')
  const sec2Head = h('div', 'sec-band-head')
  sec2Head.append(h('span', 'sec-eyebrow', t.secTelemetry))
  sec2Block.append(sec2Head)

  const sec2Panel = h('div', 'section-panel')
  const tGrid = h('div', 'telemetry-matrix')
  const telemetryKinds: TelemetryKind[] = ['network', 'headers', 'isolation', 'hardware']
  telemetryKinds.forEach((kind, staggerIdx) => {
    const cell = h('div', 'telemetry-cell')
    cell.style.setProperty('--stagger', String(staggerIdx))
    cell.setAttribute('data-telemetry', kind)
    const spec = buildTelemetryCellSpec(kind, report, lang, t, getHandlers)
    spec.render(cell)
    cell.setAttribute('data-sig', spec.sig)
    tGrid.append(cell)
  })
  sec2Panel.append(tGrid)

  // Signal Isolation Chain Topology (.signal-strip)
  const lastSignalSig = getSignalStripSig(report, lang)
  sec2Panel.append(createSignalBlueprintStrip(report, lang, (layerId) => getHandlers().onJumpToLayer(layerId)))

  // Bound Profile Context Bar (.context-bar)
  let lastContextSig = ''
  if (isBound) {
    const bar = h('div', 'context-bar')
    const ctxSpec = buildContextBarSpec(report, lang, isOffline, t, getHandlers)
    lastContextSig = ctxSpec.sig
    bar.append(...ctxSpec.nodes)
    sec2Panel.append(bar)
  }
  sec2Block.append(sec2Panel)
  frame.append(sec2Block)

  // =========================================================================
  // Tier 3 — Specification Layers (.section-block > .sec-band-head + .section-panel)
  // =========================================================================
  const visibleLayerIds = report.layers
    .filter((l) => l.items.some((i) => itemMatchesFilter(i, options.activeFilter)))
    .map((l) => l.id)
  const allCollapsed = visibleLayerIds.length > 0 && visibleLayerIds.every((id) => options.collapsedLayers.has(id))
  const collapseBtn = makeButton(allCollapsed ? t.expandAll : t.collapseAll, {
    size: 'sm',
    className: 'collapse-all-btn',
    disabled: visibleLayerIds.length === 0,
    onClick: () => getHandlers().onToggleCollapseAll(),
  })

  const sec3Block = h('section', 'section-block')
  const sec3Head = h('div', 'sec-band-head')
  sec3Head.append(h('span', 'sec-eyebrow', t.secLayers), collapseBtn)
  sec3Block.append(sec3Head)

  const sec3Panel = h('div', 'section-panel layers-panel')
  const toolbar = h('div', 'toolbar')
  const filterGroup = h('div', 'toolbar-group')
  filterGroup.append(h('span', 'toolbar-eyebrow', t.filterEyebrow))
  const seg = h('div', 'segmented')
  seg.setAttribute('role', 'tablist')
  const issueCount = report.counts.fail + report.counts.warn
  const otherCount = report.counts.info + report.counts.skip
  const totalCount = report.counts.pass + issueCount + otherCount
  const filterDefs: Array<{ key: FilterKey; label: string; count: number; alert?: boolean }> = [
    { key: 'all', label: t.filterAll, count: totalCount },
    { key: 'issues', label: t.filterIssues, count: issueCount, alert: issueCount > 0 },
    { key: 'pass', label: t.filterPass, count: report.counts.pass },
    { key: 'other', label: t.filterOther, count: otherCount },
  ]
  for (const def of filterDefs) {
    const btn = h('button', `seg-btn${options.activeFilter === def.key ? ' active' : ''}${def.alert ? ' has-alert' : ''}`)
    btn.type = 'button'
    btn.setAttribute('data-filter-key', def.key)
    btn.setAttribute('role', 'tab')
    btn.setAttribute('aria-selected', String(options.activeFilter === def.key))
    btn.append(document.createTextNode(def.label))
    btn.append(h('span', 'seg-count', String(def.count)))
    btn.addEventListener('click', () => getHandlers().onFilterChange(def.key))
    seg.append(btn)
  }
  filterGroup.append(seg)
  toolbar.append(filterGroup)

  const jumpGroup = h('div', 'toolbar-group toolbar-group-right')
  jumpGroup.append(h('span', 'toolbar-eyebrow', t.layersEyebrow))
  const jumps = h('div', 'layer-jumps')
  report.layers.forEach((layer, idx) => {
    const link = h('button', 'jump-link')
    link.type = 'button'
    link.setAttribute('data-jump-layer', layer.id)
    link.append(h('span', `status-dot dot-${layer.summaryStatus}`))
    link.append(h('span', 'jump-idx mono', String(idx + 1).padStart(2, '0')))
    link.append(document.createTextNode(t.layerShort[layer.id] || layer.id))
    link.addEventListener('click', () => getHandlers().onJumpToLayer(layer.id))
    jumps.append(link)
  })

  jumpGroup.append(jumps)
  toolbar.append(jumpGroup)
  sec3Panel.append(toolbar)

  let lastBaselineFooterSig = ''
  let renderedLayers = 0
  report.layers.forEach((layer, idx) => {
    const visibleItems = layer.items.filter((item) => itemMatchesFilter(item, options.activeFilter))
    if (visibleItems.length === 0) return
    renderedLayers += 1

    const collapsed = options.collapsedLayers.has(layer.id)
    const built = buildLayerCard(
      report,
      layer,
      idx,
      visibleItems,
      isBound,
      isOffline,
      collapsed,
      lang,
      t,
      getState,
      options.collapsedLayers,
      handlers,
    )
    if (built.baselineFooterSig !== undefined) {
      lastBaselineFooterSig = built.baselineFooterSig
    }
    sec3Panel.append(built.card)
  })

  if (renderedLayers === 0) {
    sec3Panel.append(buildEmptyState(t))
  }
  sec3Block.append(sec3Panel)
  frame.append(sec3Block)

  // =========================================================================
  // Contained Cobalt Footer inside .sheet-frame (.site-footer > .footer-inner)
  // =========================================================================
  const footer = h('footer', 'site-footer')
  const footerInner = h('div', 'footer-inner')
  const footerMeta = h('div', 'footer-meta')
  const footerBrand = h('div', 'footer-brand')
  footerBrand.append(createIcon('brandLight', 20, 'footer-logo'))
  const [fPrimary, fSecondary] = splitBrandTitle(t.appTitle)
  const footerBrandName = h('span', 'footer-brand-name')
  footerBrandName.append(h('span', 'footer-brand-primary', fPrimary))
  if (fSecondary) {
    footerBrandName.append(document.createTextNode(' '))
    footerBrandName.append(h('span', 'footer-brand-secondary', fSecondary))
  }
  footerBrand.append(footerBrandName)
  footerMeta.append(footerBrand)
  footerMeta.append(h('span', 'footer-copy', t.footerText))
  footerInner.append(footerMeta)

  const footerRight = h('div', 'footer-right')
  const link = h('a', 'footer-link')
  link.href = 'https://github.com/TokenTea/Ant-Browser'
  link.target = '_blank'
  link.rel = 'noopener noreferrer'
  link.append(document.createTextNode(t.footerLink))
  link.append(createIcon('external', 12))
  footerRight.append(link)
  footerInner.append(footerRight)
  footer.append(footerInner)
  frame.append(footer)

  shell.append(canvas)
  root.append(shell)

  renderedStateMap.set(root, {
    root,
    lang,
    isOffline,
    isBound,
    activeFilter: options.activeFilter,
    collapsedLayers: options.collapsedLayers,
    visibleLayerIds,
    handlers,
    lastScore: report.score,
    lastScoreTier: report.scoreTier,
    lastCoverageSig: `${covText}\0${covTitle}`,
    lastDeductionsSig: deductionsBuilt.sig,
    lastNoticeSig,
    lastSignalSig,
    lastContextSig,
    lastBaselineFooterSig,
    lastProbingNetwork: options.probingNetwork,
  })
}

export function patchReport(
  root: HTMLElement,
  report: FullReport,
  lang: UILanguage,
  options: {
    probingNetwork: boolean
    collapsedLayers: Set<string>
    activeFilter: FilterKey
    animateEntrance?: boolean
    previousScore?: number
  },
  handlers: RenderHandlers,
): boolean {
  const state = renderedStateMap.get(root)
  const isOffline = report.context.mode === 'offline-privacy'
  const isBound = !report.context.standalone

  if (
    !state ||
    state.lang !== lang ||
    state.isOffline !== isOffline ||
    state.isBound !== isBound ||
    state.activeFilter !== options.activeFilter
  ) {
    return false
  }

  const shell = root.querySelector('.page-shell')
  const verdictBand = root.querySelector('.verdict-band')
  const telemetryMatrix = root.querySelector('.telemetry-matrix')
  const sec3Panel = root.querySelector('.layers-panel')
  if (!shell || !verdictBand || !telemetryMatrix || !sec3Panel) {
    return false
  }

  state.handlers = handlers
  state.collapsedLayers = options.collapsedLayers
  const t = getTextPack(lang)
  const getHandlers = () => state.handlers
  const getState = () => renderedStateMap.get(root)

  // 1. Topbar buttons (probe & rerun)
  if (options.probingNetwork !== state.lastProbingNetwork) {
    if (isOffline) {
      const probeBtn = root.querySelector('.btn-probe-network') as HTMLButtonElement | null
      if (probeBtn) {
        probeBtn.disabled = options.probingNetwork
        probeBtn.replaceChildren(
          createIcon(options.probingNetwork ? 'refresh' : 'wifi', 14, options.probingNetwork ? 'is-spinning' : ''),
          document.createTextNode(options.probingNetwork ? t.runningNetwork : t.runNetworkNow),
        )
      }
    }
    const rerunBtn = root.querySelector('.btn-rerun') as HTMLButtonElement | null
    if (rerunBtn) {
      rerunBtn.disabled = options.probingNetwork
      const rerunSvg = rerunBtn.querySelector('svg')
      if (rerunSvg) {
        rerunSvg.classList.toggle('is-spinning', !isOffline && options.probingNetwork)
      }
    }
    state.lastProbingNetwork = options.probingNetwork
  }

  // 2. Offline notice banner
  if (isOffline) {
    const noticeState = getOfflineNoticeState(report, t)
    if (noticeState.sig !== state.lastNoticeSig) {
      const notice = shell.querySelector('.notice')
      if (notice) {
        notice.className = noticeState.isFailed ? 'notice notice-error' : 'notice'
        const noticeArt = notice.querySelector('.notice-art')
        noticeArt?.replaceChildren(createAirGapShieldSvg(noticeState.isFailed))
        const noticeTextEl = notice.querySelector('.notice-text')
        if (noticeTextEl) noticeTextEl.textContent = noticeState.text
      }
      state.lastNoticeSig = noticeState.sig
    }
  }

  // 3. Tier 1 Verdict Band & Score Instrument
  const tsEl = verdictBand.querySelector('.verdict-timestamp')
  const nextTs = `${t.checkedAt} · ${report.generatedAt.slice(0, 19).replace('T', ' ')} UTC`
  if (tsEl && tsEl.textContent !== nextTs) {
    tsEl.textContent = nextTs
  }

  const headlineEl = verdictBand.querySelector('.verdict-headline')
  const nextHeadline = lang === 'en' ? report.verdictEn : report.verdictZh
  if (headlineEl && headlineEl.textContent !== nextHeadline) {
    headlineEl.textContent = nextHeadline
  }

  const nextDeductions = buildVerdictDeductions(report, lang, t, getHandlers)
  if (nextDeductions.sig !== state.lastDeductionsSig) {
    const verdictMain = verdictBand.querySelector('.verdict-main')
    if (verdictMain) {
      for (const oldEl of [
        ...verdictMain.querySelectorAll('.deduction-table'),
        ...verdictMain.querySelectorAll('.deduction-more'),
        ...verdictMain.querySelectorAll('.nominal-confirm'),
      ]) {
        oldEl.remove()
      }
      verdictMain.append(...nextDeductions.nodes)
    }
    state.lastDeductionsSig = nextDeductions.sig
  }

  if (report.scoreTier !== state.lastScoreTier) {
    const tierBadge = verdictBand.querySelector('.score-tier-badge')
    if (tierBadge) {
      tierBadge.className = `score-tier-badge tier-${report.scoreTier}`
      tierBadge.replaceChildren(
        h('span', `status-dot ${tierToDotClass(report.scoreTier)}`),
        document.createTextNode(t.tierLabels[report.scoreTier]),
      )
    }
  }

  const scoreReadout = verdictBand.querySelector<HTMLElement>('.score-readout')
  if (scoreReadout) {
    const totalDeducted = report.deductions.reduce((sum, d) => sum + d.points, 0)
    if (totalDeducted > 0) {
      scoreReadout.title = lang === 'en'
        ? `100 - ${totalDeducted} = ${report.score}${report.scoreCapped ? ' (floored at 0)' : ''}`
        : `100 - ${totalDeducted} = ${report.score}${report.scoreCapped ? '（触底 0 分）' : ''}`
    } else {
      scoreReadout.removeAttribute('title')
    }
  }

  if (report.score !== state.lastScore || report.scoreTier !== state.lastScoreTier) {
    const fromScore = options.previousScore !== undefined ? options.previousScore : state.lastScore
    const scoreNumberEl = verdictBand.querySelector('.score-number') as HTMLElement | null
    if (scoreNumberEl) {
      if (fromScore !== report.score) {
        animateNumber(scoreNumberEl, fromScore, report.score)
      } else {
        scoreNumberEl.textContent = String(report.score)
      }
    }
    const scaleWrap = verdictBand.querySelector('.score-scale-wrap')
    scaleWrap?.replaceChildren(
      createScoreScaleSvg(report.score, report.scoreTier, fromScore !== report.score ? fromScore : undefined),
    )
    state.lastScore = report.score
    state.lastScoreTier = report.scoreTier
  }

  const covText = `${t.coverageLabel} ${report.coverage.covered}/${report.coverage.total}`
  const coveredNames = report.coverage.dimensions
    .filter((d) => d.covered)
    .map((d) => (lang === 'en' ? d.labelEn : d.labelZh))
    .join(', ')
  const uncoveredNames = report.coverage.dimensions
    .filter((d) => !d.covered)
    .map((d) => (lang === 'en' ? d.labelEn : d.labelZh))
    .join(', ')
  const covTitle = lang === 'en'
    ? `Covered: ${coveredNames || '-'}${uncoveredNames ? ` | Uncovered: ${uncoveredNames}` : ''}`
    : `已覆盖：${coveredNames || '-'}${uncoveredNames ? ` ｜ 未覆盖：${uncoveredNames}` : ''}`
  const nextCovSig = `${covText}\0${covTitle}`
  if (nextCovSig !== state.lastCoverageSig) {
    const covInline = verdictBand.querySelector<HTMLElement>('.coverage-inline')
    if (covInline) {
      covInline.replaceChildren(h('span', undefined, covText))
      covInline.title = covTitle
    }
    state.lastCoverageSig = nextCovSig
  }

  // 4. Tier 2 Telemetry Matrix, Signal Strip, Context Bar
  const telemetryKinds: TelemetryKind[] = ['network', 'headers', 'isolation', 'hardware']
  for (const kind of telemetryKinds) {
    const cell = telemetryMatrix.querySelector(`[data-telemetry="${kind}"]`) as HTMLDivElement | null
    if (!cell) continue
    const spec = buildTelemetryCellSpec(kind, report, lang, t, getHandlers)
    if (cell.getAttribute('data-sig') !== spec.sig) {
      cell.replaceChildren()
      spec.render(cell)
      cell.setAttribute('data-sig', spec.sig)
    }
  }

  const nextSignalSig = getSignalStripSig(report, lang)
  if (nextSignalSig !== state.lastSignalSig) {
    const strip = root.querySelector('.signal-strip')
    if (strip) {
      const nextStrip = createSignalBlueprintStrip(report, lang, (layerId) => getHandlers().onJumpToLayer(layerId))
      strip.replaceChildren(...nextStrip.children)
    }
    state.lastSignalSig = nextSignalSig
  }

  if (isBound) {
    const ctxSpec = buildContextBarSpec(report, lang, isOffline, t, getHandlers)
    if (ctxSpec.sig !== state.lastContextSig) {
      const bar = root.querySelector('.context-bar')
      bar?.replaceChildren(...ctxSpec.nodes)
      state.lastContextSig = ctxSpec.sig
    }
  }

  // 5. Tier 3 Toolbar & Layer Cards
  const issueCount = report.counts.fail + report.counts.warn
  const otherCount = report.counts.info + report.counts.skip
  const totalCount = report.counts.pass + issueCount + otherCount
  const filterCounts: Array<{ key: FilterKey; count: number; alert?: boolean }> = [
    { key: 'all', count: totalCount },
    { key: 'issues', count: issueCount, alert: issueCount > 0 },
    { key: 'pass', count: report.counts.pass },
    { key: 'other', count: otherCount },
  ]
  for (const def of filterCounts) {
    const btn = sec3Panel.querySelector(`[data-filter-key="${def.key}"]`)
    if (btn) {
      btn.classList.toggle('has-alert', Boolean(def.alert))
      const cntEl = btn.querySelector('.seg-count')
      if (cntEl && cntEl.textContent !== String(def.count)) {
        cntEl.textContent = String(def.count)
      }
    }
  }

  for (const layer of report.layers) {
    const link = sec3Panel.querySelector(`[data-jump-layer="${layer.id}"]`)
    const dot = link?.querySelector('.status-dot')
    const nextDotClass = `status-dot dot-${layer.summaryStatus}`
    if (dot && dot.className !== nextDotClass) {
      dot.className = nextDotClass
    }
  }

  const visibleEntries: Array<{ layer: LayerReport; idx: number; visibleItems: CheckItem[] }> = []
  report.layers.forEach((layer, idx) => {
    const visibleItems = layer.items.filter((item) => itemMatchesFilter(item, options.activeFilter))
    if (visibleItems.length > 0) {
      visibleEntries.push({ layer, idx, visibleItems })
    }
  })

  const visibleLayerIds = visibleEntries.map((e) => e.layer.id)
  state.visibleLayerIds = visibleLayerIds
  const allCollapsed = visibleLayerIds.length > 0 && visibleLayerIds.every((id) => options.collapsedLayers.has(id))
  const collapseBtn = root.querySelector('.collapse-all-btn') as HTMLButtonElement | null
  if (collapseBtn) {
    collapseBtn.disabled = visibleLayerIds.length === 0
    const nextLabel = allCollapsed ? t.expandAll : t.collapseAll
    if (collapseBtn.textContent !== nextLabel) {
      collapseBtn.textContent = nextLabel
    }
  }

  const existingCards = new Map<string, HTMLElement>()
  for (const card of sec3Panel.querySelectorAll<HTMLElement>('.layer-card')) {
    if (card.id) existingCards.set(card.id, card)
  }
  const existingEmpty = sec3Panel.querySelector('.empty-state')

  if (visibleEntries.length === 0) {
    for (const stale of existingCards.values()) {
      stale.remove()
    }
    if (!existingEmpty) {
      sec3Panel.append(buildEmptyState(t))
    }
  } else {
    existingEmpty?.remove()
    const orderedCards: HTMLElement[] = []
    for (const { layer, idx, visibleItems } of visibleEntries) {
      const cardId = `layer-${layer.id}`
      const collapsed = options.collapsedLayers.has(layer.id)
      const existing = existingCards.get(cardId)
      if (existing) {
        existingCards.delete(cardId)
        patchLayerCard(existing, report, layer, visibleItems, isBound, isOffline, collapsed, lang, t, state)
        orderedCards.push(existing)
      } else {
        const built = buildLayerCard(
          report,
          layer,
          idx,
          visibleItems,
          isBound,
          isOffline,
          collapsed,
          lang,
          t,
          getState,
          options.collapsedLayers,
          handlers,
        )
        if (built.baselineFooterSig !== undefined) {
          state.lastBaselineFooterSig = built.baselineFooterSig
        }
        orderedCards.push(built.card)
      }
    }

    for (const stale of existingCards.values()) {
      stale.remove()
    }

    // Index 0 of sec3Panel.children is .toolbar; layer cards occupy indices 1..N
    for (let i = 0; i < orderedCards.length; i += 1) {
      const card = orderedCards[i]
      const currentAtPos = sec3Panel.children[i + 1] ?? null
      if (currentAtPos !== card) {
        sec3Panel.insertBefore(card, currentAtPos)
      }
    }
  }

  return true
}
