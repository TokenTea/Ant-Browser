import type { ScoreTier } from '../types.ts'

const SVG_NS = 'http://www.w3.org/2000/svg'

const TIER_ON_COBALT_HEX: Record<ScoreTier, string> = {
  green: '#34D399',
  yellow: '#FBBF24',
  orange: '#FB923C',
  red: '#F87171',
}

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

/**
 * Minimal 100-PT linear meter for Tier 1 score instrument on electric cobalt (#2449F0).
 * Shows only the 40 / 65 / 85 risk thresholds and a sleek hairline cursor.
 */
export function createScoreScaleSvg(score: number, tier: ScoreTier, previousScore?: number): SVGSVGElement {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(score) ? score : 0))
  const hasFrom = previousScore !== undefined && Number.isFinite(previousScore)
  const fromClamped = hasFrom ? Math.max(0, Math.min(100, previousScore)) : clamped
  const fromScale = clamped > 0 ? Math.max(0, fromClamped / clamped) : 1
  const trackLeft = 2
  const trackWidth = 316
  const trackTop = 10
  const trackHeight = 6
  const cursorFromOffset = ((fromClamped - clamped) / 100) * trackWidth
  const fillWidth = (clamped / 100) * trackWidth
  const cursorX = trackLeft + fillWidth
  const tierColor = `var(--tier-${tier}-on-cobalt, ${TIER_ON_COBALT_HEX[tier]})`

  const svg = svgEl('svg', {
    viewBox: '0 0 320 36',
    fill: 'none',
    role: 'img',
    'aria-label': `Score ${clamped} out of 100 (${tier})`,
    class: hasFrom && fromClamped !== clamped ? 'score-scale-svg is-updating' : 'score-scale-svg',
  })

  // Track background & delicate translucent frame on cobalt
  svg.appendChild(svgEl('rect', {
    x: trackLeft,
    y: trackTop,
    width: trackWidth,
    height: trackHeight,
    fill: 'rgba(255, 255, 255, 0.18)',
    stroke: 'rgba(255, 255, 255, 0.28)',
    'stroke-width': '1',
  }))

  // Filled luminous semantic tier bar
  if (fillWidth > 0) {
    const fillRect = svgEl('rect', {
      x: trackLeft,
      y: trackTop,
      width: fillWidth.toFixed(2),
      height: trackHeight,
      fill: tierColor,
      class: 'score-scale-fill',
    })
    fillRect.style.setProperty('--from-scale', fromScale.toFixed(4))
    svg.appendChild(fillRect)
  }

  // Minimal threshold markers ONLY at 40, 65, 85
  const thresholdPoints = [40, 65, 85]
  for (const pt of thresholdPoints) {
    const x = trackLeft + (pt / 100) * trackWidth
    const insideFill = pt < clamped
    svg.appendChild(svgEl('line', {
      x1: x.toFixed(2),
      y1: trackTop,
      x2: x.toFixed(2),
      y2: trackTop + trackHeight,
      stroke: insideFill ? 'rgba(15, 23, 42, 0.30)' : 'rgba(255, 255, 255, 0.55)',
      'stroke-width': '1',
    }))
    svg.appendChild(svgEl('line', {
      x1: x.toFixed(2),
      y1: trackTop + trackHeight + 1,
      x2: x.toFixed(2),
      y2: trackTop + trackHeight + 5,
      stroke: 'rgba(255, 255, 255, 0.65)',
      'stroke-width': '1',
    }))
  }

  // Clean sparse axis labels at 0, 40, 65, 85, 100
  const thresholdSet = new Set(thresholdPoints)
  for (const pt of [0, 40, 65, 85, 100]) {
    const x = trackLeft + (pt / 100) * trackWidth
    const label = svgEl('text', {
      x: x.toFixed(2),
      y: '31',
      'text-anchor': pt === 0 ? 'start' : pt === 100 ? 'end' : 'middle',
      fill: thresholdSet.has(pt) ? 'rgba(255, 255, 255, 0.92)' : 'rgba(255, 255, 255, 0.66)',
      'font-size': '8.5',
      'font-weight': thresholdSet.has(pt) ? '600' : '400',
      'font-family': 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    })
    label.textContent = String(pt)
    svg.appendChild(label)
  }

  // Sleek crisp white vertical hairline cursor + 2px top dot
  const cursorGroup = svgEl('g', { class: 'score-scale-cursor' })
  cursorGroup.style.setProperty('--cursor-from-x', `${cursorFromOffset.toFixed(2)}px`)
  cursorGroup.appendChild(svgEl('line', {
    x1: cursorX.toFixed(2),
    y1: '5',
    x2: cursorX.toFixed(2),
    y2: '21',
    stroke: '#FFFFFF',
    'stroke-width': '2',
  }))
  cursorGroup.appendChild(svgEl('circle', {
    cx: cursorX.toFixed(2),
    cy: '4',
    r: '1.6',
    fill: '#FFFFFF',
  }))
  svg.appendChild(cursorGroup)

  return svg
}
