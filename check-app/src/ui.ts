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
  options: { variant?: 'default' | 'primary'; size?: 'default' | 'sm'; icon?: IconName; iconSpin?: boolean; disabled?: boolean; onClick?: () => void },
): HTMLButtonElement {
  const classes = ['btn']
  if (options.variant === 'primary') classes.push('btn-primary')
  if (options.size === 'sm') classes.push('btn-sm')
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
  status: CheckStatus | 'neutral' | 'orange',
  label: string,
  withIcon = false,
  specQuiet = false,
): HTMLSpanElement {
  if (specQuiet && (status === 'pass' || status === 'info' || status === 'skip')) {
    const span = h('span', `badge badge-spec badge-spec-${status}`)
    span.append(h('span', `status-dot dot-${status}`))
    span.append(document.createTextNode(label))
    return span
  }
  const span = h('span', `badge badge-${status}`)
  if (withIcon && status !== 'neutral') {
    const iconName: IconName = status === 'orange' ? 'warn' : status
    span.append(createIcon(iconName, 12))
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
  root.replaceChildren()
  const { shell, canvas, frame } = makePageScaffold()

  const topbar = h('header', 'topbar')
  const topbarInner = h('div', 'topbar-inner')
  topbarInner.append(makeBrandLockup(t.appTitle))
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
  const probing = report.probing
  const shouldAnimateEntrance = Boolean(options.animateEntrance)
  root.replaceChildren()
  const { shell, canvas, frame } = makePageScaffold()
  if (shouldAnimateEntrance) {
    shell.classList.add('is-entering')
    frame.classList.add('is-entering')
  }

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
        icon: options.probingNetwork ? 'refresh' : 'wifi',
        iconSpin: options.probingNetwork,
        disabled: options.probingNetwork,
        onClick: handlers.onProbeNetwork,
      }),
    )
  }
  actions.append(
    makeButton(t.rerun, {
      variant: isOffline ? 'default' : 'primary',
      icon: 'refresh',
      iconSpin: !isOffline && options.probingNetwork,
      disabled: options.probingNetwork,
      onClick: handlers.onRerun,
    }),
  )
  actions.append(makeButton(t.copyJson, { icon: 'copy', onClick: handlers.onCopyJson }))
  actions.append(makeButton(t.exportJson, { icon: 'download', onClick: handlers.onExportJson }))
  actions.append(makeButton(t.switchLang, { onClick: handlers.onToggleLang }))
  topbarInner.append(brand, actions)
  topbar.append(topbarInner)
  shell.append(topbar)

  // =========================================================================
  // Air-Gapped Offline Banner (.notice > .notice-inner)
  // =========================================================================
  if (isOffline) {
    const isInitialOffline = report.network.skippedOffline && !probing?.network
    const isFailedOfflineProbe = !report.network.skippedOffline && !probing?.network && !report.network.ip
    const isProbingOffline = Boolean(probing?.network || probing?.webrtc)
    const notice = h('div', isFailedOfflineProbe ? 'notice notice-error' : 'notice')
    const noticeInner = h('div', 'notice-inner')

    const noticeMain = h('div', 'notice-main')
    const noticeArt = h('div', 'notice-art')
    noticeArt.append(createAirGapShieldSvg(isFailedOfflineProbe))
    noticeMain.append(noticeArt)

    const noticeText = isInitialOffline
      ? t.offlineNotice
      : isFailedOfflineProbe
        ? t.offlineFailedNotice
        : isProbingOffline
          ? t.offlineProbingNotice
          : t.offlineDoneNotice
    noticeMain.append(h('span', 'notice-text', noticeText))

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

  if (report.deductions.length > 0) {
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

      row.addEventListener('click', () => handlers.onJumpToLayer(d.layerId, d.itemId))
      if (idx >= maxInitialRows) {
        row.style.display = 'none'
        extraRows.push(row)
      }
      deductionTable.append(row)
    })
    verdictMain.append(deductionTable)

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
      verdictMain.append(moreBtn)
    }
  } else {
    const nominal = h('div', 'nominal-confirm')
    nominal.append(h('span', 'status-dot dot-pass'))
    nominal.append(document.createTextNode(t.noDeductionsTitle))
    verdictMain.append(nominal)
  }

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
  covInline.append(h('span', undefined, `${t.coverageLabel} ${report.coverage.covered}/${report.coverage.total}`))
  const coveredNames = report.coverage.dimensions
    .filter((d) => d.covered)
    .map((d) => (lang === 'en' ? d.labelEn : d.labelZh))
    .join(', ')
  const uncoveredNames = report.coverage.dimensions
    .filter((d) => !d.covered)
    .map((d) => (lang === 'en' ? d.labelEn : d.labelZh))
    .join(', ')
  covInline.title = lang === 'en'
    ? `Covered: ${coveredNames || '-'}${uncoveredNames ? ` | Uncovered: ${uncoveredNames}` : ''}`
    : `已覆盖：${coveredNames || '-'}${uncoveredNames ? ` ｜ 未覆盖：${uncoveredNames}` : ''}`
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

  // Cell 1: Exit Network (NET-01)
  const netLayer = findLayer(report, 'network')
  const netCell = h('div', 'telemetry-cell')
  netCell.style.setProperty('--stagger', '0')
  const netHead = h('div', 'telemetry-head')
  netHead.append(makeTelemetryIndex(t.telemetryCodes.network, t.cardNetwork, 'network', lang, handlers.onJumpToLayer))

  if (probing?.network) {
    netHead.append(makeTelemetryStatus('info', t.probingShort))
  } else if (report.network.skippedOffline) {
    netHead.append(makeTelemetryStatus('skip', t.statusLabels.skip))
  } else {
    const netRisk = netLayer?.summaryStatus ?? (report.network.ip ? 'pass' : 'fail')
    const countryPrefix = report.network.country ? `${report.network.country} · ` : ''
    if (netRisk === 'fail' || netRisk === 'warn') {
      netHead.append(makeTelemetryStatus(netRisk, `${countryPrefix}${t.statusLabels[netRisk]}`))
    } else if (report.network.ip) {
      netHead.append(makeTelemetryStatus('pass', `${countryPrefix}${t.statusLabels.pass}`))
    } else {
      netHead.append(makeTelemetryStatus('fail', t.statusLabels.fail))
    }
  }
  netCell.append(netHead)

  if (probing?.network) {
    const vWrap = h('div', 'telemetry-value-wrap')
    vWrap.append(h('div', 'telemetry-value', t.cardNetworkProbingTitle))
    netCell.append(vWrap)
    const sub = h('div', 'telemetry-sub')
    sub.append(h('div', 'telemetry-sub-line', t.cardNetworkProbingSub))
    netCell.append(sub)
  } else if (report.network.skippedOffline) {
    const vWrap = h('div', 'telemetry-value-wrap')
    vWrap.append(h('div', 'telemetry-value', t.cardNetworkOfflineTitle))
    netCell.append(vWrap)
    const sub = h('div', 'telemetry-sub')
    sub.append(h('div', 'telemetry-sub-line', t.cardNetworkOfflineSub))
    netCell.append(sub)
  } else if (!report.network.ip) {
    const vWrap = h('div', 'telemetry-value-wrap')
    vWrap.append(h('div', 'telemetry-value', t.cardNetworkFailedTitle))
    netCell.append(vWrap)
    const sub = h('div', 'telemetry-sub')
    const errText = report.network.errors[0] || t.cardNetworkFailedSub
    const errLine = h('div', 'telemetry-sub-line', errText)
    errLine.title = report.network.errors.join(' | ') || t.cardNetworkFailedSub
    sub.append(errLine)
    netCell.append(sub)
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
      cp.addEventListener('click', () => handlers.onCopyText(report.network.ip, report.network.ip))
      vWrap.append(cp)
    }
    netCell.append(vWrap)

    const sub = h('div', 'telemetry-sub')
    const geoLine1 = [
      report.network.city,
      report.network.region,
      report.network.timezone,
      report.network.asn ? `AS${report.network.asn}` : '',
      report.network.asOrganization,
    ].filter(Boolean).join(' · ')
    const geoLine2 = [report.network.httpProtocol, report.network.tlsVersion].filter(Boolean).join(' · ')
    const line1El = h('div', 'telemetry-sub-line', geoLine1 || '-')
    line1El.title = geoLine1
    sub.append(line1El)
    if (geoLine2) {
      const line2El = h('div', 'telemetry-sub-line', geoLine2)
      line2El.title = geoLine2
      sub.append(line2El)
    }
    netCell.append(sub)
  }
  tGrid.append(netCell)

  // Cell 2: Identity & HTTP Headers (HDR-02)
  const hdrLayer = findLayer(report, 'headers')
  const renUaItem = findItem(report, 'ren-ua')
  const renAutoItem = findItem(report, 'ren-automation')
  const idCell = h('div', 'telemetry-cell')
  idCell.style.setProperty('--stagger', '1')
  const idHead = h('div', 'telemetry-head')
  idHead.append(makeTelemetryIndex(t.telemetryCodes.headers, t.cardIdentity, 'headers', lang, handlers.onJumpToLayer))

  const idCombinedStatus = mergeStatus([hdrLayer?.summaryStatus, renUaItem?.status, renAutoItem?.status])
  if (probing?.network && idCombinedStatus !== 'fail' && idCombinedStatus !== 'warn') {
    idHead.append(makeTelemetryStatus('info', t.probingShort))
  } else if (idCombinedStatus === 'fail') {
    idHead.append(makeTelemetryStatus('fail', t.httpMismatch))
  } else if (idCombinedStatus === 'warn') {
    idHead.append(makeTelemetryStatus('warn', t.httpWarning))
  } else if (report.network.echoAvailable && idCombinedStatus === 'pass') {
    idHead.append(makeTelemetryStatus('pass', t.httpMatched))
  } else if (report.network.echoAvailable) {
    idHead.append(makeTelemetryStatus(idCombinedStatus, t.statusLabels[idCombinedStatus]))
  } else if (report.network.skippedOffline) {
    const offStatus: CheckStatus = renAutoItem?.status === 'pass' ? 'pass' : 'skip'
    idHead.append(makeTelemetryStatus(offStatus, t.statusLabels[offStatus]))
  } else {
    idHead.append(makeTelemetryStatus('info', t.httpFallback))
  }
  idCell.append(idHead)

  const browserLabel = parseBrowserLabel(report.rendering.userAgent, report.rendering.uaData)
  const osLabel = formatFriendlyOsLabel(report.rendering)
  const idMainVal = `${browserLabel} · ${osLabel}`
  const idWrap = h('div', 'telemetry-value-wrap')
  const idMainEl = h('div', 'telemetry-value', idMainVal)
  idMainEl.title = idMainVal
  idWrap.append(idMainEl)
  idCell.append(idWrap)

  const idSub = h('div', 'telemetry-sub')
  const idSubText = renAutoItem && (renAutoItem.status === 'fail' || renAutoItem.status === 'warn')
    ? (lang === 'en' ? `Automation: ${renAutoItem.actualEn || renAutoItem.actual}` : `自动化异常：${renAutoItem.actual}`)
    : report.network.echoAvailable
      ? `Accept-Language: ${report.network.headers['accept-language'] || '-'}`
      : report.rendering.userAgent
  const idSubLine = h('div', 'telemetry-sub-line', idSubText)
  idSubLine.title = idSubText
  idSub.append(idSubLine)
  idCell.append(idSub)
  tGrid.append(idCell)

  // Cell 3: Locale & Host Isolation (ISO-03)
  const isoLayer = findLayer(report, 'isolation')
  const rtcLayer = findLayer(report, 'webrtc')
  const rtcHostItem = findItem(report, 'rtc-host')
  const rtcSrflxItem = findItem(report, 'rtc-srflx')
  const isoTzItem = findItem(report, 'iso-tz')
  const isoLangItem = findItem(report, 'iso-lang')
  const isoIntlItem = findItem(report, 'iso-intl')
  const isoMediaItem = findItem(report, 'iso-media')
  const isoCell = h('div', 'telemetry-cell')
  isoCell.style.setProperty('--stagger', '2')
  const isoHead = h('div', 'telemetry-head')
  isoHead.append(makeTelemetryIndex(t.telemetryCodes.isolation, t.cardLocale, 'isolation', lang, handlers.onJumpToLayer))

  const isoBadgeStatus = mergeStatus([isoLayer?.summaryStatus, rtcLayer?.summaryStatus])
  isoHead.append(makeTelemetryStatus(isoBadgeStatus, t.statusLabels[isoBadgeStatus]))
  isoCell.append(isoHead)

  const isoMainText = `${report.hostIsolation.navigatorLanguage || '-'} · ${report.hostIsolation.intlTimeZone || '-'}`
  const isoWrap = h('div', 'telemetry-value-wrap')
  const isoMainEl = h('div', 'telemetry-value', isoMainText)
  isoMainEl.title = isoMainText
  isoWrap.append(isoMainEl)
  isoCell.append(isoWrap)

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
  const isoSub = h('div', 'telemetry-sub')
  const isoTexts = isoSummaryParts.map((p) => p.text)
  if (isoTexts.length <= 2) {
    isoSub.append(h('div', 'telemetry-sub-line', isoTexts.join(' · ')))
  } else {
    const splitAt = Math.ceil(isoTexts.length / 2)
    isoSub.append(h('div', 'telemetry-sub-line', isoTexts.slice(0, splitAt).join(' · ')))
    isoSub.append(h('div', 'telemetry-sub-line', isoTexts.slice(splitAt).join(' · ')))
  }
  isoCell.append(isoSub)
  tGrid.append(isoCell)

  // Cell 4: Hardware & Render (GPU-04)
  const renLayer = findLayer(report, 'rendering')
  const wrkLayer = findLayer(report, 'workers')
  const hwCell = h('div', 'telemetry-cell')
  hwCell.style.setProperty('--stagger', '3')
  const hwHead = h('div', 'telemetry-head')
  hwHead.append(makeTelemetryIndex(t.telemetryCodes.hardware, t.cardHardware, 'rendering', lang, handlers.onJumpToLayer))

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
  hwHead.append(makeTelemetryStatus(hwCombinedStatus, hwBadgeLabel))
  hwCell.append(hwHead)

  const hwSpec = `${report.rendering.hardwareConcurrency ?? '-'}C · ${report.rendering.deviceMemory ?? '-'}GB · ${report.rendering.screenWidth}×${report.rendering.screenHeight} @${report.rendering.devicePixelRatio}x`
  const hwWrap = h('div', 'telemetry-value-wrap')
  hwWrap.append(h('div', 'telemetry-value', hwSpec))
  hwCell.append(hwWrap)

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

  const hwSub = h('div', 'telemetry-sub')
  const gpuSubEl = h('div', 'telemetry-sub-line', gpuLineText)
  gpuSubEl.title = report.rendering.webglRenderer || gpuLineText
  hwSub.append(gpuSubEl)

  const hashChips: Array<[string, string]> = []
  if (report.rendering.canvasHash1) hashChips.push([`Canvas ${report.rendering.canvasHash1.slice(0, 8)}`, report.rendering.canvasHash1])
  if (report.rendering.webglHash1) hashChips.push([`WebGL ${report.rendering.webglHash1.slice(0, 8)}`, report.rendering.webglHash1])
  if (report.rendering.audioHash1) hashChips.push([`Audio ${report.rendering.audioHash1.slice(0, 8)}`, report.rendering.audioHash1])
  if (hashChips.length > 0) {
    const hashRow = h('div', 'hash-row')
    for (const [label, full] of hashChips) {
      hashRow.append(makeHashLink(label, full, t.copyHint, handlers.onCopyText))
    }
    hwSub.append(hashRow)
  }
  hwCell.append(hwSub)
  tGrid.append(hwCell)
  sec2Panel.append(tGrid)

  // Signal Isolation Chain Topology (.signal-strip)
  sec2Panel.append(createSignalBlueprintStrip(report, lang, (layerId) => handlers.onJumpToLayer(layerId)))

  // Bound Profile Context Bar (.context-bar)
  if (isBound) {
    const bar = h('div', 'context-bar')
    const items = h('div', 'context-items')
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

    for (const pair of pairs) {
      const item = h('div', 'context-item')
      item.append(h('span', 'context-key', pair.key))
      if (pair.copy) {
        item.append(makeHashLink(pair.val, pair.copy, t.copyHint, (val) => handlers.onCopyText(val, `${pair.key} ${val}`)))
      } else {
        item.append(h('span', pair.mono ? 'context-val mono' : 'context-val', pair.val))
      }
      items.append(item)
    }
    bar.append(items)
    if (!isOffline) {
      const blActions = h('div', 'actions')
      blActions.append(makeButton(t.saveBaseline, { size: 'sm', onClick: handlers.onSaveBaseline }))
      if (report.storage.baseline) {
        blActions.append(makeButton(t.clearBaseline, { size: 'sm', onClick: handlers.onClearBaseline }))
      }
      bar.append(blActions)
    }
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
    disabled: visibleLayerIds.length === 0,
    onClick: handlers.onToggleCollapseAll,
  })
  collapseBtn.classList.add('collapse-all-btn')
  const syncCollapseAllBtn = () => {
    const nowAllCollapsed = visibleLayerIds.length > 0 && visibleLayerIds.every((id) => options.collapsedLayers.has(id))
    collapseBtn.textContent = nowAllCollapsed ? t.expandAll : t.collapseAll
  }

  const sec3Block = h('section', 'section-block')
  const sec3Head = h('div', 'sec-band-head')
  sec3Head.append(h('span', 'sec-eyebrow', t.secLayers), collapseBtn)
  sec3Block.append(sec3Head)

  const sec3Panel = h('div', 'section-panel')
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
    btn.setAttribute('role', 'tab')
    btn.setAttribute('aria-selected', String(options.activeFilter === def.key))
    btn.append(document.createTextNode(def.label))
    btn.append(h('span', 'seg-count', String(def.count)))
    btn.addEventListener('click', () => handlers.onFilterChange(def.key))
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
    link.append(h('span', `status-dot dot-${layer.summaryStatus}`))
    link.append(h('span', 'jump-idx mono', String(idx + 1).padStart(2, '0')))
    link.append(document.createTextNode(t.layerShort[layer.id] || layer.id))
    link.addEventListener('click', () => handlers.onJumpToLayer(layer.id))
    jumps.append(link)
  })

  jumpGroup.append(jumps)
  toolbar.append(jumpGroup)
  sec3Panel.append(toolbar)

  // 7 Spec Sheet Layer Sections
  let renderedLayers = 0
  report.layers.forEach((layer, idx) => {
    const visibleItems = layer.items.filter((item) => itemMatchesFilter(item, options.activeFilter))
    if (visibleItems.length === 0) return
    renderedLayers += 1

    const card = h('section', 'layer-card')
    card.id = `layer-${layer.id}`
    const collapsed = options.collapsedLayers.has(layer.id)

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
    right.append(makeBadge(layer.summaryStatus, t.statusLabels[layer.summaryStatus], layer.summaryStatus === 'fail' || layer.summaryStatus === 'warn', true))
    const chev = createIcon('chevron', 15, `layer-chevron${collapsed ? ' collapsed' : ''}`)
    right.append(chev)
    lh.append(left, right)
    card.append(lh)

    const body = h('div', 'layer-body')
    if (collapsed) body.style.display = 'none'
    lh.addEventListener('click', () => {
      const nextCollapsed = !options.collapsedLayers.has(layer.id)
      if (nextCollapsed) {
        options.collapsedLayers.add(layer.id)
        body.classList.remove('is-revealing')
      } else {
        options.collapsedLayers.delete(layer.id)
        body.classList.remove('is-revealing')
        void body.offsetWidth
        body.classList.add('is-revealing')
      }
      body.style.display = nextCollapsed ? 'none' : ''
      lh.classList.toggle('collapsed', nextCollapsed)
      lh.setAttribute('aria-expanded', String(!nextCollapsed))
      chev.classList.toggle('collapsed', nextCollapsed)
      syncCollapseAllBtn()
      handlers.onToggleLayer?.(layer.id, nextCollapsed)
    })

    const showExpectedCol = isBound || visibleItems.some((item) => Boolean(item.expected || item.expectedEn))
    const expectedHeaderLabel = isBound ? t.colExpected : t.colReference
    const table = h('table', showExpectedCol ? 'check-table has-expected' : 'check-table')
    const thead = h('thead')
    const htr = h('tr')
    htr.append(h('th', 'cell-item', t.colItem), h('th', 'cell-status', t.colStatus))
    if (showExpectedCol) htr.append(h('th', 'cell-expected', expectedHeaderLabel))
    htr.append(h('th', 'cell-actual', t.colActual), h('th', 'cell-note', t.colNote))
    thead.append(htr)
    table.append(thead)

    const tbody = h('tbody')
    for (const item of visibleItems) {
      const rowClasses = [
        item.status === 'fail' ? 'row-fail' : item.status === 'warn' ? 'row-warn' : '',
      ].filter(Boolean).join(' ')
      const tr = h('tr', rowClasses || undefined)
      tr.id = `item-${item.id}`

      const itemTd = h('td', 'cell-item', lang === 'en' ? item.labelEn : item.labelZh)
      itemTd.setAttribute('data-label', t.colItem)
      tr.append(itemTd)

      const stTd = h('td', 'cell-status')
      stTd.setAttribute('data-label', t.colStatus)
      stTd.append(makeBadge(item.status, t.statusLabels[item.status], item.status === 'fail' || item.status === 'warn', true))
      tr.append(stTd)

      if (showExpectedCol) {
        const expText = lang === 'en' ? (item.expectedEn || item.expected || '-') : (item.expected || '-')
        const expTd = h('td', 'cell-expected mono', expText)
        expTd.setAttribute('data-label', expectedHeaderLabel)
        tr.append(expTd)
      }

      const actualText = lang === 'en' ? (item.actualEn || item.actual) : item.actual
      const actualTd = h('td', 'cell-actual mono')
      actualTd.setAttribute('data-label', t.colActual)
      const actualInner = h('div', 'actual-inner')
      actualInner.append(h('span', 'actual-text', actualText))
      if (isCopyableItem(item) && actualText && actualText !== '-') {
        const copyVal = item.copyValue || actualText
        const copyBtn = h('button', 'btn-icon row-copy-btn')
        copyBtn.type = 'button'
        copyBtn.title = `${t.copyHint}: ${copyVal}`
        copyBtn.setAttribute('aria-label', t.copyHint)
        copyBtn.append(createIcon('copy', 13))
        copyBtn.addEventListener('click', () => handlers.onCopyText(copyVal, copyVal.slice(0, 32)))
        actualInner.append(copyBtn)
      }
      actualTd.append(actualInner)
      tr.append(actualTd)

      const note = lang === 'en' ? (item.detailEn || item.detailZh || '') : (item.detailZh || item.detailEn || '')
      const noteTd = h('td', 'cell-note', note)
      noteTd.setAttribute('data-label', t.colNote)
      tr.append(noteTd)
      tbody.append(tr)
    }
    table.append(tbody)
    body.append(table)

    if (layer.id === 'storage' && !isOffline && !isBound) {
      const bf = h('div', 'baseline-footer')
      const bInfo = h('div', 'baseline-info')
      bInfo.append(h('span', 'baseline-title', t.baselineTitle))
      bInfo.append(
        h(
          'span',
          'baseline-desc',
          !report.storage.baseline
            ? t.baselineEmpty
            : report.storage.diffs.length === 0
              ? t.baselineNoDiff
              : (lang === 'en'
                  ? `${report.storage.diffs.length} field${report.storage.diffs.length > 1 ? 's' : ''} changed`
                  : `检测到 ${report.storage.diffs.length} 项字段变化`),
        ),
      )
      bf.append(bInfo)
      const bActions = h('div', 'actions')
      bActions.append(makeButton(t.saveBaseline, { size: 'sm', onClick: handlers.onSaveBaseline }))
      if (report.storage.baseline) {
        bActions.append(makeButton(t.clearBaseline, { size: 'sm', onClick: handlers.onClearBaseline }))
      }
      bf.append(bActions)
      body.append(bf)
    }

    card.append(body)
    sec3Panel.append(card)
  })

  if (renderedLayers === 0) {
    const empty = h('div', 'empty-state')
    empty.append(createEmptyReticleSvg())
    empty.append(h('div', 'empty-state-text', t.filterEmpty))
    sec3Panel.append(empty)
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
}
