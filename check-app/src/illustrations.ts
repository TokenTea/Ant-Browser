import type { CheckStatus, FullReport, LayerReport, UILanguage } from './types.ts'
import { getTextPack } from './i18n.ts'

const SVG_NS = 'http://www.w3.org/2000/svg'

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag)
  for (const [key, val] of Object.entries(attrs)) {
    node.setAttribute(key, String(val))
  }
  return node
}

function htmlEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function findLayerStatus(report: FullReport, id: string): CheckStatus {
  const layer: LayerReport | undefined = report.layers.find((l) => l.id === id)
  return layer?.summaryStatus ?? 'info'
}

function mergeChainStatus(statuses: CheckStatus[]): CheckStatus {
  if (statuses.includes('fail')) return 'fail'
  if (statuses.includes('warn')) return 'warn'
  if (statuses.includes('pass')) return 'pass'
  if (statuses.length > 0 && statuses.every((s) => s === 'skip')) return 'skip'
  return 'info'
}

export type BusConnectorKind = 'solid' | 'pass' | 'warn' | 'fail' | 'open-switch' | 'broken'

/**
 * Precision 0px topology bus connector; semantic colors (#059669 / #D97706 / #DC2626)
 * are strictly reserved for pass/warn/fail/broken states.
 */
export function createBusConnector(
  kind: BusConnectorKind,
  titleText: string,
): SVGSVGElement {
  const svg = svgEl('svg', {
    width: '44',
    height: '22',
    viewBox: '0 0 44 22',
    fill: 'none',
    'aria-hidden': 'true',
    class: `chain-bus bus-${kind}`,
  })
  svg.appendChild(svgEl('title', {})).textContent = titleText

  if (kind === 'open-switch') {
    svg.appendChild(svgEl('line', { x1: '0', y1: '14', x2: '13', y2: '14', stroke: '#2449F0', 'stroke-width': '1.2' }))
    svg.appendChild(svgEl('line', { x1: '31', y1: '14', x2: '44', y2: '14', stroke: '#94A3B8', 'stroke-width': '1.2', 'stroke-dasharray': '2 2' }))
    svg.appendChild(svgEl('line', { x1: '13', y1: '14', x2: '28', y2: '5', stroke: '#2449F0', 'stroke-width': '1.4', 'stroke-linecap': 'square' }))
    svg.appendChild(svgEl('rect', { x: '11', y: '12', width: '4', height: '4', fill: '#FFFFFF', stroke: '#2449F0', 'stroke-width': '1.2' }))
    svg.appendChild(svgEl('rect', { x: '29', y: '12', width: '4', height: '4', fill: '#FFFFFF', stroke: '#94A3B8', 'stroke-width': '1.2' }))
    return svg
  }

  if (kind === 'broken') {
    svg.appendChild(svgEl('line', { x1: '0', y1: '11', x2: '15', y2: '11', stroke: '#DC2626', 'stroke-width': '1.2' }))
    svg.appendChild(svgEl('line', { x1: '29', y1: '11', x2: '44', y2: '11', stroke: '#DC2626', 'stroke-width': '1.2', 'stroke-dasharray': '2 2' }))
    svg.appendChild(svgEl('path', { d: 'M18.5 7.5l7 7M25.5 7.5l-7 7', stroke: '#DC2626', 'stroke-width': '1.4', 'stroke-linecap': 'square' }))
    return svg
  }

  const color = kind === 'fail'
    ? '#DC2626'
    : kind === 'warn'
      ? '#D97706'
      : kind === 'pass'
        ? '#059669'
        : '#94A3B8'

  const dashed = kind === 'warn' || kind === 'fail'
  svg.appendChild(svgEl('line', {
    x1: '0',
    y1: '11',
    x2: '38',
    y2: '11',
    stroke: color,
    'stroke-width': dashed ? '1.3' : '1.1',
    ...(dashed ? { 'stroke-dasharray': '3 2', class: 'bus-dash-flow' } : {}),
  }))
  if (kind === 'pass') {
    svg.appendChild(svgEl('line', {
      x1: '0',
      y1: '11',
      x2: '38',
      y2: '11',
      stroke: 'rgba(255, 255, 255, 0.78)',
      'stroke-width': '1.3',
      'stroke-dasharray': '4 12',
      class: 'bus-pass-flow',
    }))
  }
  svg.appendChild(svgEl('polyline', {
    points: '34,7.5 39.5,11 34,14.5',
    stroke: color,
    'stroke-width': '1.2',
    'stroke-linecap': 'square',
    'stroke-linejoin': 'miter',
  }))
  return svg
}

/**
 * Compact interactive signal-isolation schematic strip rendered inside SEC-02.
 */
export function createSignalBlueprintStrip(
  report: FullReport,
  lang: UILanguage,
  onJump: (layerId: string) => void,
): HTMLElement {
  const wrap = htmlEl('section', 'signal-strip')
  const head = htmlEl('div', 'signal-strip-head')
  head.append(
    htmlEl('span', 'signal-strip-title', getTextPack(lang).signalBlueprintTitle),
  )
  const legendText = report.network.skippedOffline
    ? (lang === 'en' ? 'AIR-GAPPED' : '离线零外联')
    : !report.network.ip && !report.probing?.network
      ? (lang === 'en' ? 'EGRESS DISCONNECTED' : '出口断路')
      : (lang === 'en' ? 'CLICK TO INSPECT' : '点击节点定位')
  head.append(htmlEl('span', 'signal-strip-hint mono', legendText))
  wrap.append(head)

  const isoStatus = findLayerStatus(report, 'isolation')
  const renStatus = findLayerStatus(report, 'rendering')
  const wrkStatus = findLayerStatus(report, 'workers')
  const netStatus = findLayerStatus(report, 'network')
  const hdrStatus = findLayerStatus(report, 'headers')
  const rtcStatus = findLayerStatus(report, 'webrtc')
  const isOffline = report.network.skippedOffline
  const isDeadProxy = !isOffline && !report.probing?.network && !report.network.ip

  const kernelStatus = mergeChainStatus([renStatus, wrkStatus])
  const rtcHdrStatus = mergeChainStatus([hdrStatus, rtcStatus])
  const egressStatus = isOffline ? 'skip' : mergeChainStatus([netStatus, hdrStatus, rtcStatus])

  const nodes: Array<{
    code: string
    label: string
    meta: string
    status: CheckStatus
    layerId: string
  }> = [
    {
      code: 'NODE.01',
      label: lang === 'en' ? 'Host OS' : '宿主机环境',
      meta: isoStatus === 'fail'
        ? (lang === 'en' ? 'Leak detected' : '存在穿透')
        : isoStatus === 'warn'
          ? (lang === 'en' ? 'Minor residual' : '轻度残留')
          : (lang === 'en' ? 'Isolated' : '隔离完好'),
      status: isoStatus,
      layerId: 'isolation',
    },
    {
      code: 'NODE.02',
      label: lang === 'en' ? 'Kernel & Render' : '内核与渲染',
      meta: kernelStatus === 'fail'
        ? (lang === 'en' ? 'Signal drift' : '存在漂移')
        : kernelStatus === 'warn'
          ? (lang === 'en' ? 'Notices' : '存在提醒')
          : (lang === 'en' ? 'Aligned' : '指纹一致'),
      status: kernelStatus,
      layerId: 'rendering',
    },
    {
      code: 'NODE.03',
      label: lang === 'en' ? 'WebRTC & Headers' : '请求头 / WebRTC',
      meta: isOffline
        ? (lang === 'en' ? 'Skipped (offline)' : '离线跳过')
        : rtcHdrStatus === 'fail'
          ? (lang === 'en' ? 'Mismatch / Leak' : '冲突 / 泄漏')
          : rtcHdrStatus === 'warn'
            ? (lang === 'en' ? 'Warning' : '存在警告')
            : (lang === 'en' ? 'Verified' : '核验通过'),
      status: isOffline ? 'skip' : rtcHdrStatus,
      layerId: isOffline ? 'webrtc' : (rtcStatus === 'fail' || rtcStatus === 'warn' ? 'webrtc' : 'headers'),
    },
    {
      code: 'NODE.04',
      label: lang === 'en' ? 'Exit Edge' : '出口节点',
      meta: isOffline
        ? (lang === 'en' ? 'Air-gapped' : '零外联离线')
        : report.probing?.network
          ? (lang === 'en' ? 'Probing...' : '探测中...')
          : isDeadProxy
            ? (lang === 'en' ? 'Unreachable' : '出口不可达')
            : (report.network.country ? `${report.network.country}${report.network.colo ? ` · ${report.network.colo}` : ''}` : 'Online'),
      status: isOffline ? 'skip' : report.probing?.network ? 'info' : egressStatus,
      layerId: 'network',
    },
  ]

  const busKinds: BusConnectorKind[] = [
    isoStatus === 'fail' ? 'fail' : isoStatus === 'warn' ? 'warn' : isoStatus === 'pass' ? 'pass' : 'solid',
    isOffline ? 'open-switch' : (rtcHdrStatus === 'fail' ? 'fail' : rtcHdrStatus === 'warn' ? 'warn' : rtcHdrStatus === 'pass' ? 'pass' : 'solid'),
    isOffline ? 'open-switch' : isDeadProxy ? 'broken' : (netStatus === 'fail' ? 'fail' : netStatus === 'warn' ? 'warn' : netStatus === 'pass' ? 'pass' : 'solid'),
  ]

  const chainRow = htmlEl('div', 'signal-chain')
  for (let i = 0; i < nodes.length; i += 1) {
    const n = nodes[i]
    const btn = htmlEl('button', `chain-node chain-${n.status}`)
    btn.type = 'button'
    btn.style.setProperty('--stagger', String(i))
    btn.addEventListener('click', () => onJump(n.layerId))

    const top = htmlEl('div', 'chain-node-top')
    top.append(htmlEl('span', 'chain-code mono', n.code))
    top.append(htmlEl('span', `status-dot dot-${n.status}`))

    btn.append(top)
    btn.append(htmlEl('div', 'chain-label', n.label))
    btn.append(htmlEl('div', 'chain-meta mono', n.meta))
    chainRow.append(btn)

    if (i < busKinds.length) {
      const busWrap = htmlEl('div', 'chain-bus-wrap')
      busWrap.append(createBusConnector(busKinds[i], busKinds[i]))
      chainRow.append(busWrap)
    }
  }
  wrap.append(chainRow)
  return wrap
}

/**
 * Sharp 0px air-gapped Faraday chamber / open-circuit disconnect schematic for offline banner.
 */
export function createAirGapShieldSvg(isError: boolean): SVGSVGElement {
  const accent = isError ? '#DC2626' : '#2449F0'
  const svg = svgEl('svg', {
    width: '44',
    height: '32',
    viewBox: '0 0 44 32',
    fill: 'none',
    'aria-hidden': 'true',
    class: 'airgap-svg',
  })
  // Open dashed Faraday brackets (zero closed boxy fills)
  svg.appendChild(svgEl('path', {
    d: 'M7 2H1v28h6M16 2h6v28h-6',
    stroke: isError ? '#94A3B8' : '#2449F0',
    'stroke-width': '1',
    'stroke-dasharray': '2 2',
    'stroke-linecap': 'square',
  }))
  // Clean #FFFFFF browser viewport outline inside open Faraday brackets
  svg.appendChild(svgEl('rect', { x: '4.5', y: '7', width: '14', height: '18', fill: '#FFFFFF', stroke: '#0F172A', 'stroke-width': '1.1' }))
  svg.appendChild(svgEl('line', { x1: '4.5', y1: '11', x2: '18.5', y2: '11', stroke: '#0F172A', 'stroke-width': '1' }))
  // Open-circuit disconnect switch with 0px square terminals
  svg.appendChild(svgEl('line', { x1: '18.5', y1: '18', x2: '24', y2: '18', stroke: accent, 'stroke-width': '1.2' }))
  svg.appendChild(svgEl('line', { x1: '24', y1: '18', x2: '32.5', y2: '10.5', stroke: accent, 'stroke-width': '1.4', 'stroke-linecap': 'square' }))
  svg.appendChild(svgEl('rect', { x: '22.5', y: '16.5', width: '3', height: '3', fill: '#FFFFFF', stroke: accent, 'stroke-width': '1.1' }))
  svg.appendChild(svgEl('rect', { x: '32.5', y: '16.5', width: '3', height: '3', fill: '#FFFFFF', stroke: '#94A3B8', 'stroke-width': '1.1' }))
  // Disconnected external node
  svg.appendChild(svgEl('rect', { x: '38', y: '15.5', width: '5', height: '5', fill: 'none', stroke: isError ? '#DC2626' : '#94A3B8', 'stroke-width': '1.1' }))
  svg.appendChild(svgEl('line', { x1: '35.5', y1: '18', x2: '38', y2: '18', stroke: '#94A3B8', 'stroke-width': '1', 'stroke-dasharray': '1.5 1.5' }))
  return svg
}

/**
 * Minimal 0px empty-state target reticle icon.
 */
export function createEmptyReticleSvg(): SVGSVGElement {
  const svg = svgEl('svg', {
    width: '32',
    height: '32',
    viewBox: '0 0 32 32',
    fill: 'none',
    'aria-hidden': 'true',
    class: 'empty-reticle',
  })
  svg.appendChild(svgEl('path', {
    d: 'M4 10V4h6M22 4h6v6M28 22v6h-6M10 28H4v-6',
    stroke: '#2449F0',
    'stroke-width': '1.1',
    'stroke-linecap': 'square',
  }))
  svg.appendChild(svgEl('path', { d: 'M16 10v12M10 16h12', stroke: '#94A3B8', 'stroke-width': '1', 'stroke-linecap': 'square' }))
  svg.appendChild(svgEl('rect', { x: '14.5', y: '14.5', width: '3', height: '3', fill: '#2449F0' }))
  return svg
}
