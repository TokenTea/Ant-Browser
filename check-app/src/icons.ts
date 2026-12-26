export type IconName =
  | 'brand'
  | 'brandLight'
  | 'pass'
  | 'warn'
  | 'fail'
  | 'info'
  | 'skip'
  | 'refresh'
  | 'copy'
  | 'download'
  | 'wifi'
  | 'chevron'
  | 'external'
  | 'arrowRight'

const SVG_NS = 'http://www.w3.org/2000/svg'

interface SvgNodeDef {
  tag: 'path' | 'circle' | 'rect' | 'line' | 'polyline'
  attrs: Record<string, string>
}

const ICONS: Record<IconName, SvgNodeDef[]> = {
  brand: [
    { tag: 'path', attrs: { d: 'M3 3H15V7H7V15H3V3Z', fill: '#2449F0' } },
    { tag: 'path', attrs: { d: 'M21 21H9V17H17V9H21V21Z', fill: '#2449F0' } },
  ],
  brandLight: [
    { tag: 'path', attrs: { d: 'M3 3H15V7H7V15H3V3Z', fill: '#FFFFFF' } },
    { tag: 'path', attrs: { d: 'M21 21H9V17H17V9H21V21Z', fill: '#FFFFFF' } },
  ],
  pass: [
    { tag: 'polyline', attrs: { points: '5 12.5 9.8 17.3 19 7.5' } },
  ],
  warn: [
    { tag: 'path', attrs: { d: 'M12 4L3 20h18L12 4z' } },
    { tag: 'line', attrs: { x1: '12', y1: '10', x2: '12', y2: '14' } },
    { tag: 'rect', attrs: { x: '11.2', y: '16.5', width: '1.6', height: '1.6', fill: 'currentColor', stroke: 'none' } },
  ],
  fail: [
    { tag: 'line', attrs: { x1: '5.5', y1: '5.5', x2: '18.5', y2: '18.5' } },
    { tag: 'line', attrs: { x1: '18.5', y1: '5.5', x2: '5.5', y2: '18.5' } },
  ],
  info: [
    { tag: 'rect', attrs: { x: '10.9', y: '5', width: '2.2', height: '2.2', fill: 'currentColor', stroke: 'none' } },
    { tag: 'line', attrs: { x1: '12', y1: '10', x2: '12', y2: '19' } },
  ],
  skip: [
    { tag: 'line', attrs: { x1: '5', y1: '12', x2: '19', y2: '12' } },
  ],
  refresh: [
    { tag: 'path', attrs: { d: 'M20 11a8 8 0 1 0-2.3 5.7' } },
    { tag: 'polyline', attrs: { points: '20 5 20 11 14 11' } },
  ],
  copy: [
    { tag: 'rect', attrs: { x: '9', y: '9', width: '11', height: '11' } },
    { tag: 'path', attrs: { d: 'M5 15V4h10' } },
  ],
  download: [
    { tag: 'path', attrs: { d: 'M12 4v11' } },
    { tag: 'polyline', attrs: { points: '7.5 10.5 12 15 16.5 10.5' } },
    { tag: 'path', attrs: { d: 'M4 19h16' } },
  ],
  wifi: [
    { tag: 'path', attrs: { d: 'M5 12.5a10 10 0 0 1 14 0' } },
    { tag: 'path', attrs: { d: 'M8.5 16a5 5 0 0 1 7 0' } },
    { tag: 'rect', attrs: { x: '11', y: '18', width: '2', height: '2', fill: 'currentColor', stroke: 'none' } },
  ],
  chevron: [
    { tag: 'polyline', attrs: { points: '6 9 12 15 18 9' } },
  ],
  external: [
    { tag: 'path', attrs: { d: 'M14 5h5v5' } },
    { tag: 'line', attrs: { x1: '10', y1: '14', x2: '19', y2: '5' } },
    { tag: 'path', attrs: { d: 'M18 13v6H5V6h6' } },
  ],
  arrowRight: [
    { tag: 'line', attrs: { x1: '5', y1: '12', x2: '19', y2: '12' } },
    { tag: 'polyline', attrs: { points: '13 6 19 12 13 18' } },
  ],
}

export function createIcon(name: IconName, size = 16, className = ''): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('width', String(size))
  svg.setAttribute('height', String(size))
  svg.setAttribute('fill', 'none')
  if (name !== 'brand' && name !== 'brandLight') {
    svg.setAttribute('stroke', 'currentColor')
    svg.setAttribute('stroke-width', '1.4')
    svg.setAttribute('stroke-linecap', 'square')
    svg.setAttribute('stroke-linejoin', 'miter')
  }
  svg.setAttribute('aria-hidden', 'true')
  if (className) svg.setAttribute('class', className)

  for (const nodeDef of ICONS[name]) {
    const child = document.createElementNS(SVG_NS, nodeDef.tag)
    for (const [k, v] of Object.entries(nodeDef.attrs)) {
      child.setAttribute(k, v)
    }
    svg.appendChild(child)
  }
  return svg
}
