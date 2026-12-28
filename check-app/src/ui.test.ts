import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { getTextPack, type FilterKey } from './i18n.ts'
import { createIcon } from './icons.ts'
import { evaluateReport, type EvaluationInput } from './probes/evaluator.ts'
import type { FullReport, LayerReport } from './types.ts'
import {
  computeInitialCollapsedLayers,
  isLayerAutoExpandedStatus,
  patchReport,
  renderLoading,
  renderReport,
  syncSmartCollapsedLayers,
  type RenderHandlers,
} from './ui.ts'

const CJK_REGEX = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/

interface MockNode {
  nodeType: number
  textContent: string
  parentNode: MockElement | null
}

class MockText implements MockNode {
  nodeType = 3
  textContent: string
  parentNode: MockElement | null = null
  constructor(text: string) {
    this.textContent = text
  }
}

class MockClassList {
  private set = new Set<string>()
  private onChange: () => void

  constructor(onChange: () => void) {
    this.onChange = onChange
  }

  setFromString(raw: string): void {
    this.set.clear()
    for (const token of raw.split(/\s+/)) {
      if (token) this.set.add(token)
    }
  }

  toString(): string {
    return Array.from(this.set).join(' ')
  }

  add(...tokens: string[]): void {
    for (const t of tokens) {
      if (t) this.set.add(t)
    }
    this.onChange()
  }

  remove(...tokens: string[]): void {
    for (const t of tokens) {
      this.set.delete(t)
    }
    this.onChange()
  }

  toggle(token: string, force?: boolean): boolean {
    const shouldAdd = force !== undefined ? force : !this.set.has(token)
    if (shouldAdd) this.set.add(token)
    else this.set.delete(token)
    this.onChange()
    return shouldAdd
  }

  contains(token: string): boolean {
    return this.set.has(token)
  }
}

class MockElement implements MockNode {
  nodeType = 1
  tagName: string
  namespaceURI: string | null
  parentNode: MockElement | null = null
  childNodes: MockNode[] = []
  style: { [key: string]: unknown; setProperty: (name: string, value: string) => void } = {
    setProperty(name: string, value: string) {
      this[name] = value
    },
  }
  attrs = new Map<string, string>()
  listeners = new Map<string, Array<(ev: unknown) => void>>()
  type = ''
  disabled = false
  title = ''
  href = ''
  target = ''
  rel = ''
  classList: MockClassList

  constructor(tagName: string, namespaceURI: string | null = null) {
    this.tagName = tagName.toLowerCase()
    this.namespaceURI = namespaceURI
    this.classList = new MockClassList(() => {
      const val = this.classList.toString()
      if (val) this.attrs.set('class', val)
      else this.attrs.delete('class')
    })
  }

  get className(): string {
    return this.classList.toString()
  }

  set className(val: string) {
    this.classList.setFromString(val || '')
    if (val) this.attrs.set('class', this.classList.toString())
    else this.attrs.delete('class')
  }

  get id(): string {
    return this.attrs.get('id') ?? ''
  }

  set id(val: string) {
    if (val) this.attrs.set('id', val)
    else this.attrs.delete('id')
  }

  get children(): MockElement[] {
    return this.childNodes.filter((n): n is MockElement => n instanceof MockElement)
  }

  get textContent(): string {
    return this.childNodes.map((n) => n.textContent).join('')
  }

  set textContent(val: string) {
    this.childNodes = val === '' ? [] : [new MockText(String(val))]
  }

  setAttribute(name: string, value: string): void {
    const str = String(value)
    this.attrs.set(name, str)
    if (name === 'class') {
      this.classList.setFromString(str)
    }
  }

  removeAttribute(name: string): void {
    this.attrs.delete(name)
    if (name === 'class') {
      this.classList.setFromString('')
    }
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null
  }

  append(...nodes: Array<MockNode | string>): void {
    for (const node of nodes) {
      if (typeof node === 'string') {
        const txt = new MockText(node)
        txt.parentNode = this
        this.childNodes.push(txt)
      } else {
        if (node.parentNode && node.parentNode !== this) {
          node.parentNode.removeChild(node)
        }
        node.parentNode = this
        this.childNodes.push(node)
      }
    }
  }

  appendChild<T extends MockNode>(node: T): T {
    if (node.parentNode) {
      node.parentNode.removeChild(node)
    }
    node.parentNode = this
    this.childNodes.push(node)
    return node
  }

  insertBefore<T extends MockNode>(newNode: T, refNode: MockNode | null): T {
    if (newNode.parentNode) {
      newNode.parentNode.removeChild(newNode)
    }
    newNode.parentNode = this
    if (!refNode) {
      this.childNodes.push(newNode)
      return newNode
    }
    const idx = this.childNodes.indexOf(refNode)
    if (idx === -1) {
      this.childNodes.push(newNode)
    } else {
      this.childNodes.splice(idx, 0, newNode)
    }
    return newNode
  }

  removeChild<T extends MockNode>(child: T): T {
    const idx = this.childNodes.indexOf(child)
    if (idx !== -1) {
      this.childNodes.splice(idx, 1)
      child.parentNode = null
    }
    return child
  }

  remove(): void {
    if (this.parentNode) {
      this.parentNode.removeChild(this)
    }
  }

  replaceChildren(...nodes: Array<MockNode | string>): void {
    for (const old of this.childNodes) {
      old.parentNode = null
    }
    this.childNodes = []
    this.append(...nodes)
  }

  addEventListener(type: string, listener: (ev: unknown) => void): void {
    const list = this.listeners.get(type) ?? []
    list.push(listener)
    this.listeners.set(type, list)
  }

  click(): void {
    const list = this.listeners.get('click') ?? []
    for (const fn of list) {
      fn({ type: 'click', target: this, currentTarget: this })
    }
  }

  private matchesSimpleSelector(selector: string): boolean {
    let rest = selector.trim()
    if (!rest) return false

    const tagMatch = /^[a-zA-Z0-9_-]+/.exec(rest)
    if (tagMatch) {
      if (this.tagName !== tagMatch[0].toLowerCase()) return false
      rest = rest.slice(tagMatch[0].length)
    }

    while (rest.length > 0) {
      if (rest.startsWith('.')) {
        const m = /^\.([a-zA-Z0-9_-]+)/.exec(rest)
        if (!m) return false
        if (!this.classList.contains(m[1])) return false
        rest = rest.slice(m[0].length)
      } else if (rest.startsWith('#')) {
        const m = /^#([a-zA-Z0-9_-]+)/.exec(rest)
        if (!m) return false
        if (this.id !== m[1]) return false
        rest = rest.slice(m[0].length)
      } else if (rest.startsWith('[')) {
        const m = /^\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]/.exec(rest)
        if (!m) return false
        const val = this.getAttribute(m[1])
        if (val === null) return false
        if (m[2] !== undefined && val !== m[2]) return false
        rest = rest.slice(m[0].length)
      } else {
        return false
      }
    }
    return true
  }

  querySelectorAll(selector: string): MockElement[] {
    const parts = selector.trim().split(/\s+/).filter(Boolean)
    if (parts.length === 0) return []

    const results: MockElement[] = []
    const walk = (node: MockElement, matchedDepth: number) => {
      for (const child of node.children) {
        if (parts.length === 1) {
          if (child.matchesSimpleSelector(parts[0])) results.push(child)
          walk(child, 0)
        } else {
          // Match simple chain of descendant selectors
          const nextDepth = child.matchesSimpleSelector(parts[matchedDepth]) ? matchedDepth + 1 : matchedDepth
          if (nextDepth === parts.length) {
            results.push(child)
            walk(child, matchedDepth)
          } else {
            walk(child, nextDepth)
          }
        }
      }
    }
    walk(this, 0)
    return results
  }

  querySelector(selector: string): MockElement | null {
    return this.querySelectorAll(selector)[0] ?? null
  }
}

function withMockDocument<T>(fn: (root: MockElement) => T): T {
  const origDocument = Reflect.get(globalThis, 'document')
  const mockDoc = {
    createElement: (tag: string) => new MockElement(tag),
    createElementNS: (ns: string, tag: string) => new MockElement(tag, ns),
    createTextNode: (text: string) => new MockText(text),
  }
  Object.defineProperty(globalThis, 'document', { value: mockDoc, configurable: true })
  try {
    const root = new MockElement('div')
    root.id = 'app'
    return fn(root)
  } finally {
    if (origDocument === undefined) Reflect.deleteProperty(globalThis, 'document')
    else Object.defineProperty(globalThis, 'document', { value: origDocument, configurable: true })
  }
}

function makeSampleInput(): EvaluationInput {
  return {
    context: {
      schemaVersion: 2,
      mode: 'online',
      profileId: 'p-ui-1',
      profileName: 'US-Spec-Profile',
      engineType: 'aliasmode-chromium',
      chromeMajor: 160,
      uiLanguage: 'en',
      expected: {
        seed: '4242',
        language: 'en-US',
        acceptLanguage: 'en-US,en',
        timezone: 'America/New_York',
        webrtcPolicy: 'disable_non_proxied_udp',
      },
      proxy: {
        configured: true,
        direct: false,
        expectedCountry: 'US',
        expectedTimezone: 'America/New_York',
        groupName: 'US Group',
        displayName: 'NY-Node',
      },
      standalone: false,
    },
    network: {
      attempted: true,
      skippedOffline: false,
      echoAvailable: true,
      source: 'cloudflare-edge-echo',
      ip: '2a07:e00:abc:def0:1234:5678:9abc:def1',
      country: 'US',
      region: 'New York',
      city: 'New York',
      timezone: 'America/New_York',
      asn: '64512',
      asOrganization: 'Example Net',
      httpProtocol: 'HTTP/3',
      tlsVersion: 'TLSv1.3',
      tlsCipher: 'AEAD-AES128-GCM-SHA256',
      colo: 'EWR',
      headers: {
        'accept-language': 'en-US,en;q=0.9',
        'user-agent': 'Mozilla/5.0 Chrome/160.0.0.0',
        'sec-ch-ua': '"Google Chrome";v="160", "Not?A_Brand";v="99"',
        'sec-ch-ua-mobile': '?0',
        'sec-ch-ua-platform': '"Windows"',
        'sec-ch-ua-platform-version': '"15.0.0"',
        'sec-ch-ua-arch': '"x86"',
        'sec-ch-ua-bitness': '"64"',
      },
      errors: [],
    },
    webrtc: {
      attempted: true,
      skippedOffline: false,
      supported: true,
      rawHostIPs: [],
      mdnsHosts: ['abc123.local'],
      srflxIPs: ['2a07:e00:abc:def0:1234:5678:9abc:def1'],
      relayIPs: [],
      gatherState: 'complete',
      durationMs: 120,
      timedOut: false,
    },
    hostIsolation: {
      navigatorLanguage: 'en-US',
      navigatorLanguages: ['en-US', 'en'],
      intlDateTimeLocale: 'en-US',
      intlTimeZone: 'America/New_York',
      intlNumberLocale: 'en-US',
      intlRelativeLocale: 'en-US',
      dateString: 'Sun Dec 20 2026 07:00:00 GMT-0500 (Eastern Standard Time)',
      dateStringHasCJK: false,
      timezoneOffsetMinutes: 300,
      intlExpectedOffsetMinutes: 300,
      ttsSupported: true,
      ttsTotalCount: 321,
      ttsLocalVoices: [],
      ttsCloudCount: 321,
      fodDetectedFonts: [],
      fodCheckedFonts: ['SimHei', 'KaiTi', 'Meiryo', 'Batang'],
      measureTextAnomalous: false,
      mediaDevicesSupported: true,
      mediaDeviceCount: 2,
      mediaDeviceLabels: [],
      mediaLabelHasCJK: false,
      keyboardSupported: false,
      keyboardSample: '',
    },
    rendering: {
      userAgent: 'Mozilla/5.0 Chrome/160.0.0.0',
      platform: 'Win32',
      doNotTrack: '',
      globalPrivacyControl: null,
      automation: {
        webdriver: false,
        headlessUA: false,
        automationGlobals: [],
        zeroOuterDimensions: false,
        hasChromeObject: true,
        hasChromeRuntime: false,
        pluginsLength: 5,
        pdfViewerEnabled: true,
      },
      uaData: {
        platform: 'Windows',
        mobile: false,
        brands: [{ brand: 'Google Chrome', version: '160' }],
        platformVersion: '15.0.0',
        architecture: 'x86',
        bitness: '64',
      },
      screenWidth: 1920,
      screenHeight: 1080,
      availWidth: 1920,
      availHeight: 1040,
      colorDepth: 24,
      devicePixelRatio: 1,
      outerWidth: 1280,
      outerHeight: 720,
      innerWidth: 1264,
      innerHeight: 640,
      hardwareConcurrency: 8,
      deviceMemory: 8,
      maxTouchPoints: 0,
      canvasHash1: 'aaaa111122223333',
      canvasHash2: 'aaaa111122223333',
      canvasStable: true,
      webglSupported: true,
      webglVendor: 'Google Inc. (Intel)',
      webglRenderer: 'ANGLE (Intel, Intel(R) UHD Graphics 770 Direct3D11 vs_5_0 ps_5_0)',
      webglHash1: 'bbbb111122223333',
      webglHash2: 'bbbb111122223333',
      webglStable: true,
      webglPixelHash1: 'px11223344',
      webglPixelHash2: 'px11223344',
      webglPixelsStable: true,
      audioSupported: true,
      audioHash1: 'cccc111122223333',
      audioHash2: 'cccc111122223333',
      audioStable: true,
      audioSampleRate: 48000,
      audioBaseLatency: 0.01,
      webgpuSupported: true,
      webgpuVendor: 'intel',
      webgpuArchitecture: 'gen-12',
      webgpuDescription: '',
      webgpuTimedOut: false,
      webgpuPending: false,
      clientRectsCount: 8,
      clientRectsMinWidth: 12.5,
      clientRectsMinHeight: 16.0,
      clientRectsDistorted: false,
      clientRectsStable: true,
    },
    workers: {
      main: {
        context: 'main',
        available: true,
        userAgent: 'Mozilla/5.0 Chrome/160.0.0.0',
        language: 'en-US',
        languages: ['en-US', 'en'],
        hardwareConcurrency: 8,
        deviceMemory: 8,
        timeZone: 'America/New_York',
        uaDataPlatform: 'Windows',
      },
      dedicated: {
        context: 'dedicated-worker',
        available: true,
        userAgent: 'Mozilla/5.0 Chrome/160.0.0.0',
        language: 'en-US',
        languages: ['en-US', 'en'],
        hardwareConcurrency: 8,
        deviceMemory: 8,
        timeZone: 'America/New_York',
        uaDataPlatform: 'Windows',
      },
      shared: {
        context: 'shared-worker',
        available: true,
        userAgent: 'Mozilla/5.0 Chrome/160.0.0.0',
        language: 'en-US',
        languages: ['en-US', 'en'],
        hardwareConcurrency: 8,
        deviceMemory: 8,
        timeZone: 'America/New_York',
        uaDataPlatform: 'Windows',
      },
      service: {
        context: 'service-worker',
        available: true,
        userAgent: 'Mozilla/5.0 Chrome/160.0.0.0',
        language: 'en-US',
        languages: ['en-US', 'en'],
        hardwareConcurrency: 8,
        deviceMemory: 8,
        timeZone: 'America/New_York',
        uaDataPlatform: 'Windows',
      },
    },
    storage: {
      storageSupported: true,
      localStorageWritable: true,
      cookieSupported: true,
      cookieWritable: true,
      storageQuotaMB: 1024,
      storageUsageMB: 1,
      baselineKey: 'ant-check:baseline:v2:p-ui-1:4242',
      baseline: null,
      diffs: [],
    },
  }
}

function buildReport(input: EvaluationInput): FullReport {
  const evaluated = evaluateReport(input)
  return {
    generatedAt: '2026-12-25T07:55:26.000Z',
    context: input.context,
    network: input.network,
    webrtc: input.webrtc,
    hostIsolation: input.hostIsolation,
    rendering: input.rendering,
    workers: input.workers,
    storage: input.storage,
    probing: input.probing,
    ...evaluated,
  }
}

function noopHandlers(overrides: Partial<RenderHandlers> = {}): RenderHandlers {
  return {
    onRerun: () => {},
    onProbeNetwork: () => {},
    onToggleLang: () => {},
    onCopyJson: () => {},
    onCopyText: () => {},
    onExportJson: () => {},
    onSaveBaseline: () => {},
    onClearBaseline: () => {},
    onFilterChange: () => {},
    onJumpToLayer: () => {},
    onToggleCollapseAll: () => {},
    ...overrides,
  }
}

function collectLeafStringEntries(obj: unknown, prefix = ''): Array<{ path: string; value: string }> {
  const out: Array<{ path: string; value: string }> = []
  if (typeof obj === 'string') {
    out.push({ path: prefix, value: obj })
  } else if (obj && typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) {
      const nextPrefix = prefix ? `${prefix}.${k}` : k
      out.push(...collectLeafStringEntries(v, nextPrefix))
    }
  }
  return out
}

test('i18n getTextPack("en") has zero CJK characters (except switchLang) and getTextPack("zh") populates all keys', () => {
  const en = getTextPack('en')
  const zh = getTextPack('zh')

  assert.equal(en.switchLang, '中文')
  assert.equal(en.secVerdict, 'Audit Verdict')
  assert.equal(en.secTelemetry, 'Telemetry & Isolation')
  assert.equal(en.secLayers, 'Specification Layers')
  assert.equal(zh.secVerdict, '核验结论')
  assert.equal(zh.secTelemetry, '核心遥测与隔离链路')
  assert.equal(zh.secLayers, '分层技术规格')
  assert.deepEqual(en.tierLabels, {
    green: 'LOW RISK',
    yellow: 'MOD RISK',
    orange: 'HIGH RISK',
    red: 'CRITICAL',
  })
  assert.deepEqual(zh.tierLabels, {
    green: '低风险',
    yellow: '轻度风险',
    orange: '风险偏高',
    red: '极高风险',
  })
  assert.equal(en.statusLabels.fail, 'FAIL')
  assert.equal(zh.statusLabels.fail, '未通过')
  assert.equal(Object.values(en.tierLabels).includes('ELEVATED'), false)
  assert.equal(Object.values(zh.tierLabels).includes('偏高'), false)
  assert.deepEqual(en.telemetryCodes, {
    network: 'NET-01',
    headers: 'HDR-02',
    isolation: 'ISO-03',
    hardware: 'GPU-04',
  })

  const enEntries = collectLeafStringEntries(en)
  for (const { path: keyPath, value } of enEntries) {
    if (keyPath === 'switchLang') continue
    assert.equal(
      CJK_REGEX.test(value),
      false,
      `EN text pack key "${keyPath}" must not contain CJK characters, got: ${value}`,
    )
  }

  const zhEntries = collectLeafStringEntries(zh)
  assert.deepEqual(
    zhEntries.map((e) => e.path).sort(),
    enEntries.map((e) => e.path).sort(),
    'ZH and EN TextPack must have identical key structure',
  )
  for (const { path: keyPath, value } of zhEntries) {
    assert.ok(value.trim().length > 0, `ZH text pack key "${keyPath}" must be non-empty`)
  }
})

test('smart layer collapse helpers auto-expand fail/warn, auto-collapse pass/info/skip, and preserve userToggledLayers', () => {
  assert.equal(isLayerAutoExpandedStatus('fail'), true)
  assert.equal(isLayerAutoExpandedStatus('warn'), true)
  assert.equal(isLayerAutoExpandedStatus('pass'), false)
  assert.equal(isLayerAutoExpandedStatus('info'), false)
  assert.equal(isLayerAutoExpandedStatus('skip'), false)

  const makeLayer = (id: string, summaryStatus: LayerReport['summaryStatus']): LayerReport => ({
    id,
    titleZh: id,
    titleEn: id,
    summaryStatus,
    items: [],
  })

  const report = buildReport(makeSampleInput())
  report.layers = [
    makeLayer('network', 'fail'),
    makeLayer('headers', 'warn'),
    makeLayer('webrtc', 'pass'),
    makeLayer('isolation', 'info'),
    makeLayer('rendering', 'skip'),
  ]

  const collapsed = computeInitialCollapsedLayers(report)
  assert.equal(collapsed.has('network'), false)
  assert.equal(collapsed.has('headers'), false)
  assert.equal(collapsed.has('webrtc'), true)
  assert.equal(collapsed.has('isolation'), true)
  assert.equal(collapsed.has('rendering'), true)

  // User manually opens 'webrtc' (pass) and closes 'network' (fail).
  const userToggled = new Set<string>(['webrtc', 'network'])
  collapsed.delete('webrtc')
  collapsed.add('network')

  // Phase-2 async backfill updates 'isolation' from info -> warn and 'rendering' from skip -> pass.
  report.layers = [
    makeLayer('network', 'fail'),
    makeLayer('headers', 'warn'),
    makeLayer('webrtc', 'pass'),
    makeLayer('isolation', 'warn'),
    makeLayer('rendering', 'pass'),
  ]

  syncSmartCollapsedLayers(report, collapsed, userToggled, false)
  assert.equal(collapsed.has('network'), true, 'user-closed fail layer must stay collapsed across backfill')
  assert.equal(collapsed.has('webrtc'), false, 'user-opened pass layer must stay expanded across backfill')
  assert.equal(collapsed.has('isolation'), false, 'untoggled layer turning warn must auto-expand')
  assert.equal(collapsed.has('rendering'), true, 'untoggled pass layer must remain collapsed')

  // Reset (e.g., onRerun) clears userToggledLayers and restores smart defaults.
  syncSmartCollapsedLayers(report, collapsed, userToggled, true)
  assert.equal(userToggled.size, 0)
  assert.equal(collapsed.has('network'), false)
  assert.equal(collapsed.has('headers'), false)
  assert.equal(collapsed.has('webrtc'), true)
  assert.equal(collapsed.has('isolation'), false)
  assert.equal(collapsed.has('rendering'), true)
})

function assertVerdictSteeringLayout(root: MockElement, contextLabel: string): void {
  const verdictBand = root.querySelector('.verdict-band')
  assert.ok(verdictBand, `${contextLabel}: expected .verdict-band`)
  const bandChildren = verdictBand.children
  const scoreIdx = bandChildren.findIndex((el) => el.classList.contains('score-instrument'))
  const mainIdx = bandChildren.findIndex((el) => el.classList.contains('verdict-main'))
  assert.ok(scoreIdx >= 0, `${contextLabel}: expected .score-instrument inside .verdict-band`)
  assert.ok(mainIdx >= 0, `${contextLabel}: expected .verdict-main inside .verdict-band`)
  assert.ok(
    scoreIdx < mainIdx,
    `${contextLabel}: expected .score-instrument (index ${scoreIdx}) to precede .verdict-main (index ${mainIdx}) inside .verdict-band`,
  )
  assert.equal(root.querySelector('.hero-reticle'), null, `${contextLabel}: must not render removed .hero-reticle`)
  assert.equal(root.querySelector('.verdict-crosshair'), null, `${contextLabel}: must not render removed .verdict-crosshair`)
  assert.equal(root.querySelector('.matrix-crosshair'), null, `${contextLabel}: must not render removed .matrix-crosshair`)
  assert.equal(root.querySelector('.margin-rail'), null, `${contextLabel}: must not render removed .margin-rail`)
}

test('renderLoading renders rectangular Spec Sheet skeletons without circular SaaS skeletons or removed spec-mode-tag', () => {
  withMockDocument((root) => {
    renderLoading(root as unknown as HTMLElement, 'en')

    assert.ok(root.querySelector('.topbar'), 'expected .topbar')
    const topbarActions = root.querySelector('.topbar .topbar-inner .actions')
    assert.ok(topbarActions, 'renderLoading: expected .actions placeholder group inside .topbar-inner')
    assert.equal(topbarActions.getAttribute('aria-hidden'), 'true')
    const actionPlaceholders = topbarActions.querySelectorAll('.topbar-action-placeholder')
    assert.equal(actionPlaceholders.length, 4, 'renderLoading: expected 4 topbar action placeholders matching final header')
    for (const ph of actionPlaceholders) {
      assert.equal(ph.style.height, '32px', 'topbar placeholder height should match 32px .btn height')
    }
    assert.equal(root.querySelector('.spec-mode-tag'), null, 'must not render removed .spec-mode-tag')
    assert.equal(root.textContent.includes('FP-AUDIT-V2'), false, 'must not render FP-AUDIT-V2')
    assert.ok(root.querySelector('.verdict-band'), 'expected .verdict-band')
    assertVerdictSteeringLayout(root, 'renderLoading')
    assert.ok(root.querySelector('.telemetry-matrix'), 'expected .telemetry-matrix')
    assert.ok(root.querySelectorAll('.skeleton-band').length >= 2, 'expected rectangular .skeleton-band skeletons')
    assert.equal(root.querySelectorAll('.skeleton-circle').length, 0, 'must not render .skeleton-circle')
    assert.equal(root.querySelectorAll('.telemetry-cell').length, 4, 'expected 4 telemetry skeleton cells')
  })
})

test('renderReport renders 3-tier Spec Sheet structure, unwrapped IPv6, deduction/nominal states, layer toggle callback, and zero stray EN CJK', () => {
  withMockDocument((root) => {
    // Case A: Clean profile -> .nominal-confirm, 0 stray CJK in EN, unwrapped IPv6, layer toggle callback
    const cleanReport = buildReport(makeSampleInput())
    const collapsed = computeInitialCollapsedLayers(cleanReport)
    const toggledEvents: Array<{ layerId: string; collapsed: boolean }> = []

    renderReport(
      root as unknown as HTMLElement,
      cleanReport,
      'en',
      { probingNetwork: false, collapsedLayers: collapsed, activeFilter: 'all' as FilterKey },
      noopHandlers({
        onToggleLayer: (layerId, nextCollapsed) => toggledEvents.push({ layerId, collapsed: nextCollapsed }),
      }),
    )

    assert.ok(root.querySelector('.topbar'), 'expected .topbar')
    assert.equal(root.querySelector('.spec-mode-tag'), null, 'must not render removed .spec-mode-tag')
    assert.equal(root.querySelector('.layer-code'), null, 'must not render removed .layer-code')
    assert.equal(root.textContent.includes('FP-AUDIT-V2'), false, 'must not render FP-AUDIT-V2')
    assert.ok(root.querySelector('.verdict-band .nominal-confirm'), 'expected .nominal-confirm when deductions=0')
    assert.ok(root.querySelector('.verdict-band .score-instrument'), 'expected .score-instrument')
    assert.ok(root.querySelector('.score-instrument .coverage-inline'), 'expected quiet .coverage-inline line')
    assert.equal(root.querySelector('.score-summary-line'), null, 'must not render redundant .score-summary-line inside cobalt hero')
    assert.equal(root.querySelector('.coverage-blocks'), null, 'must not render redundant .coverage-blocks squares inside cobalt hero')
    assertVerdictSteeringLayout(root, 'renderReport (clean)')
    assert.equal(root.querySelector('.sheet-frame')?.classList.contains('is-entering'), false, 'default render must not attach .is-entering')
    assert.ok(root.querySelector('.telemetry-matrix'), 'expected .telemetry-matrix')
    assert.ok(root.querySelector('.signal-strip'), 'expected .signal-strip')
    assert.ok(root.querySelectorAll('.layer-card').length === 7, 'expected 7 .layer-card sections')
    assert.ok(root.querySelectorAll('table.check-table').length === 7, 'expected 7 table.check-table tables')
    assert.ok(root.querySelectorAll('td[data-label]').length > 0, 'expected td[data-label] cells for responsive stacked layout')
    assert.ok(root.querySelector('.site-footer .footer-logo'), 'expected clean .footer-logo in footer')
    assert.ok(root.querySelector('.site-footer .footer-link'), 'expected .footer-link in footer')
    assert.equal(root.querySelector('.site-footer .spec-plate-svg'), null, 'must not render removed .spec-plate-svg in clean footer')
    assert.equal(root.querySelector('.site-footer .inspection-seal'), null, 'must not render removed .inspection-seal in clean footer')

    // Verify unambiguous EN semantic telemetry labels ('Font leaks' / 'Consistent')
    const isoCellText = root.querySelectorAll('.telemetry-matrix .telemetry-cell')[2]?.textContent ?? ''
    const gpuCellText = root.querySelectorAll('.telemetry-matrix .telemetry-cell')[3]?.textContent ?? ''
    assert.ok(isoCellText.includes('Font leaks'), `expected "Font leaks" in ISO-03 cell, got: ${isoCellText}`)
    assert.ok(gpuCellText.includes('Consistent'), `expected "Consistent" in GPU-04 cell, got: ${gpuCellText}`)

    // Verify IPv6 is rendered verbatim without ellipsis truncation
    const teleValues = root.querySelectorAll('.telemetry-matrix .telemetry-value').map((el) => el.textContent)
    assert.ok(
      teleValues.includes('2a07:e00:abc:def0:1234:5678:9abc:def1'),
      `expected unwrapped full IPv6 in telemetry-matrix, got: ${JSON.stringify(teleValues)}`,
    )

    // Verify zero stray CJK characters in rendered EN DOM (except the '中文' switch button)
    const switchBtn = root.querySelectorAll('.topbar .actions .btn').find((b) => b.textContent === '中文')
    assert.ok(switchBtn, 'expected language switch button "中文"')
    const cloneTextWithoutSwitch = root.textContent.replace('中文', '')
    assert.equal(
      CJK_REGEX.test(cloneTextWithoutSwitch),
      false,
      `rendered EN report must contain zero stray CJK characters, found in: ${cloneTextWithoutSwitch}`,
    )

    // Verify clicking .layer-header toggles collapsed state and invokes onToggleLayer
    const firstHeader = root.querySelector('.layer-card .layer-header')
    assert.ok(firstHeader, 'expected .layer-header')
    const firstLayerId = cleanReport.layers[0].id
    const wasCollapsed = collapsed.has(firstLayerId)
    firstHeader.click()
    assert.equal(toggledEvents.length, 1)
    assert.deepEqual(toggledEvents[0], { layerId: firstLayerId, collapsed: !wasCollapsed })
    assert.equal(collapsed.has(firstLayerId), !wasCollapsed)

    // Case B: Profile with deductions -> .deduction-table + .deduction-row
    const riskyInput = makeSampleInput()
    riskyInput.rendering.webgpuVendor = 'nvidia'
    riskyInput.hostIsolation.fodDetectedFonts = ['SimHei', 'KaiTi']
    const riskyReport = buildReport(riskyInput)
    assert.ok(riskyReport.deductions.length >= 2)

    renderReport(
      root as unknown as HTMLElement,
      riskyReport,
      'en',
      { probingNetwork: false, collapsedLayers: computeInitialCollapsedLayers(riskyReport), activeFilter: 'all' as FilterKey, animateEntrance: true },
      noopHandlers(),
    )
    assert.ok(root.querySelector('.sheet-frame')?.classList.contains('is-entering'), 'animateEntrance=true must attach .is-entering')
    assert.ok(root.querySelector('.verdict-band .deduction-table'), 'expected .deduction-table when deductions > 0')
    assert.equal(root.querySelectorAll('.deduction-row').length, riskyReport.deductions.length)
    assertVerdictSteeringLayout(root, 'renderReport (deductions)')
  })
})

test('NET-01 does not leak iso-tz failure, zh footer seal & eyebrows localize, and telemetry-index / collapse-all-btn wire up', () => {
  // 1. NET-01 does not leak iso-tz failure
  const tzConflictInput = makeSampleInput()
  tzConflictInput.hostIsolation.intlTimeZone = 'Asia/Shanghai'
  const tzConflictReport = buildReport(tzConflictInput)
  const netLayer = tzConflictReport.layers.find((l) => l.id === 'network')
  const isoLayer = tzConflictReport.layers.find((l) => l.id === 'isolation')
  const isoTzItem = isoLayer?.items.find((i) => i.id === 'iso-tz')
  assert.equal(netLayer?.summaryStatus, 'pass', 'expected network layer to pass')
  assert.equal(isoTzItem?.status, 'fail', 'expected iso-tz check to fail')
  assert.equal(isoLayer?.summaryStatus, 'fail', 'expected isolation layer to fail')

  withMockDocument((root) => {
    const jumpedLayers: string[] = []
    renderReport(
      root as unknown as HTMLElement,
      tzConflictReport,
      'en',
      { probingNetwork: false, collapsedLayers: computeInitialCollapsedLayers(tzConflictReport), activeFilter: 'all' as FilterKey },
      noopHandlers({
        onJumpToLayer: (layerId) => jumpedLayers.push(layerId),
      }),
    )

    const cells = root.querySelectorAll('.telemetry-matrix .telemetry-cell')
    assert.equal(cells.length, 4, 'expected 4 telemetry cells')
    const netCell = cells[0]
    const isoCell = cells[2]
    assert.ok(netCell.textContent.includes('NET-01'), 'expected first cell to be NET-01')
    assert.ok(isoCell.textContent.includes('ISO-03'), 'expected third cell to be ISO-03')
    assert.ok(netCell.querySelector('.telemetry-status-pass'), 'NET-01 must have .telemetry-status-pass')
    assert.equal(netCell.querySelector('.telemetry-status-fail'), null, 'NET-01 must not leak .telemetry-status-fail')
    assert.ok(isoCell.querySelector('.telemetry-status-fail'), 'ISO-03 must have .telemetry-status-fail')

    // 3. Clickable .telemetry-index & separated .collapse-all-btn
    assert.ok(root.querySelector('.sec-band-head .collapse-all-btn'), 'expected .sec-band-head .collapse-all-btn')
    const firstTelemetryIndex = root.querySelector('.telemetry-matrix .telemetry-index')
    assert.ok(firstTelemetryIndex, 'expected clickable .telemetry-index button')
    firstTelemetryIndex.click()
    assert.deepEqual(jumpedLayers, ['network'])
  })

  // 2. Chinese (zh) footer seal & eyebrows localization
  const zhPack = getTextPack('zh')
  assert.equal(CJK_REGEX.test(zhPack.filterEyebrow), true, `expected localized zh filterEyebrow, got: ${zhPack.filterEyebrow}`)
  assert.equal(CJK_REGEX.test(zhPack.layersEyebrow), true, `expected localized zh layersEyebrow, got: ${zhPack.layersEyebrow}`)
  assert.equal(zhPack.filterEyebrow.includes('FILTER'), false)
  assert.equal(zhPack.layersEyebrow.includes('SPEC LAYERS'), false)

  withMockDocument((root) => {
    renderReport(
      root as unknown as HTMLElement,
      tzConflictReport,
      'zh',
      { probingNetwork: false, collapsedLayers: computeInitialCollapsedLayers(tzConflictReport), activeFilter: 'all' as FilterKey },
      noopHandlers(),
    )

    const tierBadge = root.querySelector('.score-tier-badge')
    assert.ok(tierBadge, 'expected .score-tier-badge in zh hero')
    const tierText = tierBadge.textContent
    assert.ok(
      ['低风险', '轻度风险', '风险偏高', '极高风险'].some((tier) => tierText.includes(tier)),
      `expected localized Chinese tier in .score-tier-badge, got: ${tierText}`,
    )
    assert.equal(tierText.includes('偏高') && !tierText.includes('风险偏高'), false, `zh .score-tier-badge must not use bare "偏高": ${tierText}`)
    assert.equal(root.textContent.includes('ELEVATED'), false, 'zh report must not contain "ELEVATED"')
    assert.equal(root.textContent.includes('NOTICE'), false, 'zh report must not contain "NOTICE"')
    assert.equal(root.textContent.includes('COV '), false, 'zh report must not contain "COV "')
    assert.equal(root.querySelector('.site-footer .inspection-seal'), null, 'zh footer must not render removed .inspection-seal')

    // Verify unambiguous ZH semantic telemetry labels ('字体泄漏' / '渲染一致') & statusLabels.fail ('未通过')
    const isoCellTextZh = root.querySelectorAll('.telemetry-matrix .telemetry-cell')[2]?.textContent ?? ''
    const gpuCellTextZh = root.querySelectorAll('.telemetry-matrix .telemetry-cell')[3]?.textContent ?? ''
    assert.ok(isoCellTextZh.includes('字体泄漏'), `expected "字体泄漏" in zh ISO-03 cell, got: ${isoCellTextZh}`)
    assert.ok(gpuCellTextZh.includes('渲染一致'), `expected "渲染一致" in zh GPU-04 cell, got: ${gpuCellTextZh}`)
    assert.ok(isoCellTextZh.includes('未通过'), `expected "未通过" in zh failed ISO-03 cell, got: ${isoCellTextZh}`)

    const eyebrows = root.querySelectorAll('.toolbar .toolbar-eyebrow').map((el) => el.textContent)
    assert.deepEqual(eyebrows, [zhPack.filterEyebrow, zhPack.layersEyebrow])
  })
})

test('orange tier renders unambiguous HIGH RISK / 风险偏高 without ELEVATED or bare 偏高', () => {
  const orangeInput = makeSampleInput()
  orangeInput.rendering.webgpuVendor = 'nvidia'
  orangeInput.hostIsolation.fodDetectedFonts = ['SimHei', 'KaiTi']
  orangeInput.hostIsolation.intlTimeZone = 'Asia/Shanghai'
  const orangeReport = buildReport(orangeInput)
  orangeReport.score = 56
  orangeReport.scoreTier = 'orange'

  for (const lang of ['en', 'zh'] as const) {
    withMockDocument((root) => {
      renderReport(
        root as unknown as HTMLElement,
        orangeReport,
        lang,
        { probingNetwork: false, collapsedLayers: computeInitialCollapsedLayers(orangeReport), activeFilter: 'all' as FilterKey },
        noopHandlers(),
      )
      const badge = root.querySelector('.score-tier-badge')
      assert.ok(badge, `${lang}: expected .score-tier-badge`)
      assert.equal(badge.textContent, lang === 'en' ? 'HIGH RISK' : '风险偏高')
      assert.equal(root.textContent.includes('ELEVATED'), false, `${lang}: must not render ELEVATED`)
      assert.equal(/(^|[^险])偏高/.test(root.textContent), false, `${lang}: must not render bare 偏高`)
    })
  }
})

test('index.html preserves offline context placeholder and uses non-boxy SVG favicon', () => {
  const thisDir = path.dirname(fileURLToPath(import.meta.url))
  const indexHtml = fs.readFileSync(path.resolve(thisDir, '../index.html'), 'utf8')
  assert.ok(
    indexHtml.includes('<script id="ant-check-ctx" type="application/json">__ANT_CHECK_OFFLINE_CONTEXT__</script>'),
    'index.html must preserve exact offline context script placeholder for Go embed injection',
  )
  const faviconMatch = /<link\s+rel="icon"[^>]*href="([^"]+)"/i.exec(indexHtml)
  assert.ok(faviconMatch, 'expected SVG favicon link in index.html')
  const decodedFavicon = decodeURIComponent(faviconMatch[1])
  assert.equal(decodedFavicon.includes('#14171F'), false, 'SVG favicon must not contain #14171F dark square backing')
  assert.equal(/<rect[^>]*width=['"]?2[02]['"]?/i.test(decodedFavicon), false, 'SVG favicon must not wrap icon in a dark full-bleed <rect>')
})

test('icons.ts brand has no #14171F dark square backing and status icons have no enclosing 18x18 <rect>', () => {
  withMockDocument(() => {
    const brandSvg = createIcon('brand', 28, 'brand-logo') as unknown as MockElement
    const brandRects = brandSvg.querySelectorAll('rect')
    for (const r of brandRects) {
      assert.notEqual(r.getAttribute('fill')?.toUpperCase(), '#14171F', 'brand icon must not have #14171F dark square backing')
      assert.notEqual(r.getAttribute('width'), '22', 'brand icon must not have 22x22 backing rect')
    }

    for (const statusName of ['pass', 'fail', 'info', 'skip'] as const) {
      const svg = createIcon(statusName, 12) as unknown as MockElement
      const rects = svg.querySelectorAll('rect')
      for (const r of rects) {
        const w = r.getAttribute('width')
        const h = r.getAttribute('height')
        assert.equal(w === '18' && h === '18', false, `${statusName} icon must not have enclosing 18x18 <rect>`)
      }
    }
  })
})

test('check-app/public/ contains only sw.js and no added visual assets', () => {
  const thisDir = path.dirname(fileURLToPath(import.meta.url))
  const publicDir = path.resolve(thisDir, '../public')
  const entries = fs.readdirSync(publicDir)
  assert.deepEqual(entries, ['sw.js'])
})

test('separated band layout places full-bleed topbar and offline notice above a 1240px stack of verdict-band, section panels, and site-footer', () => {
  withMockDocument((root) => {
    // Loading state shares exact topbar + page-canvas > sheet-frame > verdict-band + section-block scaffold
    renderLoading(root as unknown as HTMLElement, 'en')
    const loadingShell = root.querySelector('.page-shell')
    assert.ok(loadingShell, 'renderLoading: expected .page-shell')
    assert.deepEqual(
      loadingShell.children.map((el) => el.className),
      ['topbar', 'page-canvas'],
      'renderLoading: expected .topbar and .page-canvas as direct children of .page-shell',
    )
    assert.equal(root.querySelector('.verdict-shell'), null, 'renderLoading: must not render full-bleed .verdict-shell')
    assert.ok(root.querySelector('.topbar .topbar-inner'), 'renderLoading: expected .topbar-inner')
    assert.ok(root.querySelector('.sheet-frame .verdict-band'), 'renderLoading: expected .verdict-band inside .sheet-frame')
    assert.ok(root.querySelector('.sheet-frame .section-block .section-panel .telemetry-matrix'), 'renderLoading: expected separated .section-block > .section-panel > .telemetry-matrix')

    // Online report state + animateEntrance attaches .is-entering to both .page-shell and .sheet-frame
    const onlineReport = buildReport(makeSampleInput())
    renderReport(
      root as unknown as HTMLElement,
      onlineReport,
      'en',
      { probingNetwork: false, collapsedLayers: computeInitialCollapsedLayers(onlineReport), activeFilter: 'all' as FilterKey, animateEntrance: true },
      noopHandlers(),
    )
    const onlineShell = root.querySelector('.page-shell')
    assert.ok(onlineShell, 'online renderReport: expected .page-shell')
    assert.equal(onlineShell.classList.contains('is-entering'), true, 'animateEntrance=true must attach .is-entering to .page-shell')
    assert.equal(root.querySelector('.verdict-shell'), null, 'online renderReport: must not render full-bleed .verdict-shell')
    assert.deepEqual(
      onlineShell.children.map((el) => el.className),
      ['topbar', 'page-canvas'],
      'online renderReport: expected full-bleed topbar and page-canvas siblings',
    )
    const onlineFrame = root.querySelector('.sheet-frame')
    assert.ok(onlineFrame, 'online renderReport: expected .sheet-frame')
    assert.deepEqual(
      onlineFrame.children.map((el) => el.className),
      ['verdict-band', 'section-block', 'section-block', 'site-footer'],
      'online renderReport: expected verdict-band, telemetry section-block, layers section-block, and site-footer as distinct frame bands',
    )
    assert.equal(onlineFrame.querySelectorAll('.section-panel').length, 2, 'online renderReport: expected 2 standalone .section-panel containers')
    const onlineFooter = onlineFrame.children[onlineFrame.children.length - 1]
    assert.ok(onlineFooter?.classList.contains('site-footer'), 'online renderReport: expected .site-footer as last child of .sheet-frame')
    assert.ok(onlineFooter.querySelector('.footer-inner'), 'online renderReport: expected .footer-inner inside .site-footer')

    // Offline report state adds full-bleed .notice > .notice-inner between .topbar and .page-canvas
    const offlineInput = makeSampleInput()
    offlineInput.context.mode = 'offline-privacy'
    offlineInput.network.skippedOffline = true
    offlineInput.network.ip = ''
    offlineInput.network.echoAvailable = false
    offlineInput.webrtc.skippedOffline = true
    const offlineReport = buildReport(offlineInput)
    renderReport(
      root as unknown as HTMLElement,
      offlineReport,
      'en',
      { probingNetwork: false, collapsedLayers: computeInitialCollapsedLayers(offlineReport), activeFilter: 'all' as FilterKey },
      noopHandlers(),
    )
    const offlineShell = root.querySelector('.page-shell')
    assert.ok(offlineShell, 'offline renderReport: expected .page-shell')
    assert.equal(root.querySelector('.verdict-shell'), null, 'offline renderReport: must not render full-bleed .verdict-shell')
    assert.deepEqual(
      offlineShell.children.map((el) => el.className),
      ['topbar', 'notice', 'page-canvas'],
      'offline renderReport: expected full-bleed .notice between .topbar and .page-canvas',
    )
    assert.ok(root.querySelector('.notice .notice-inner'), 'offline renderReport: expected .notice-inner inside .notice')
    const offlineFrame = root.querySelector('.sheet-frame')
    assert.ok(offlineFrame, 'offline renderReport: expected .sheet-frame')
    assert.ok(root.querySelector('.sheet-frame .verdict-band'), 'offline renderReport: expected .verdict-band inside .sheet-frame')
    const offlineFooter = offlineFrame.children[offlineFrame.children.length - 1]
    assert.ok(offlineFooter?.classList.contains('site-footer'), 'offline renderReport: expected .site-footer as last child of .sheet-frame')
    assert.ok(offlineFooter.querySelector('.footer-inner'), 'offline renderReport: expected .footer-inner inside .site-footer')

    // Filtered-empty state renders .empty-state and disables dead .collapse-all-btn
    renderReport(
      root as unknown as HTMLElement,
      onlineReport,
      'en',
      { probingNetwork: false, collapsedLayers: computeInitialCollapsedLayers(onlineReport), activeFilter: 'issues' as FilterKey },
      noopHandlers(),
    )
    assert.ok(root.querySelector('.section-panel .empty-state'), 'filtered-empty: expected .empty-state inside .section-panel')
    const emptyCollapseBtn = root.querySelector('.sec-band-head .collapse-all-btn')
    assert.ok(emptyCollapseBtn, 'filtered-empty: expected .collapse-all-btn')
    assert.equal(emptyCollapseBtn.disabled, true, 'filtered-empty: .collapse-all-btn must be disabled when 0 layers match')
  })
})

test('brand and brandLight icons use pixel-snapped 2-path solid geometric mark synchronized with index.html favicon', () => {
  const expectedPaths = ['M3 3H15V7H7V15H3V3Z', 'M21 21H9V17H17V9H21V21Z']
  withMockDocument(() => {
    for (const [iconName, expectedFill] of [['brand', '#2449F0'], ['brandLight', '#FFFFFF']] as const) {
      const svg = createIcon(iconName, 24, 'brand-logo') as unknown as MockElement
      const paths = svg.querySelectorAll('path')
      assert.equal(paths.length, 2, `${iconName} must consist of exactly 2 clean geometric paths`)
      assert.equal(svg.querySelectorAll('rect').length, 0, `${iconName} must have zero backing rects`)
      assert.deepEqual(
        paths.map((p) => p.getAttribute('d')),
        expectedPaths,
        `${iconName} paths must use exact integer 24x24 coordinates`,
      )
      for (const p of paths) {
        assert.equal(p.getAttribute('fill'), expectedFill, `${iconName} path must use solid fill ${expectedFill}`)
        assert.equal(p.getAttribute('stroke'), null, `${iconName} path must not use thin strokes`)
      }
    }
  })

  const thisDir = path.dirname(fileURLToPath(import.meta.url))
  const indexHtml = fs.readFileSync(path.resolve(thisDir, '../index.html'), 'utf8')
  const faviconMatch = /<link\s+rel="icon"[^>]*href="([^"]+)"/i.exec(indexHtml)
  assert.ok(faviconMatch, 'expected SVG favicon link in index.html')
  const decodedFavicon = decodeURIComponent(faviconMatch[1])
  for (const d of expectedPaths) {
    assert.ok(decodedFavicon.includes(`d='${d}'`) || decodedFavicon.includes(`d="${d}"`), `index.html favicon must include path ${d}`)
  }
})

test('styles.css uses widened 1240px separated bands, clean section headers without divider or accent bars, and print footer contrast', () => {
  const thisDir = path.dirname(fileURLToPath(import.meta.url))
  const css = fs.readFileSync(path.resolve(thisDir, './styles.css'), 'utf8')
  assert.equal(css.includes('.verdict-shell'), false, 'CSS must not retain unused .verdict-shell rules')
  const frameRuleMatch = /\.sheet-frame\s*\{([^}]*)\}/.exec(css)
  assert.ok(frameRuleMatch, 'styles.css must define .sheet-frame rule')
  assert.ok(frameRuleMatch[1].includes('max-width: 1240px;'), '.sheet-frame must use widened 1240px rail')
  assert.ok(frameRuleMatch[1].includes('gap: 28px;'), '.sheet-frame must vertically separate major bands')
  const secHeadMatch = /\.sec-band-head\s*\{([^}]*)\}/.exec(css)
  assert.ok(secHeadMatch, 'styles.css must define .sec-band-head rule')
  assert.equal(secHeadMatch[1].includes('border-left'), false, '.sec-band-head must not use a left vertical accent bar')
  assert.ok(secHeadMatch[1].includes('justify-content: space-between;'), '.sec-band-head must keep trailing button right-aligned')
  assert.equal(css.includes('.sec-band-head::after'), false, '.sec-band-head must not render a horizontal divider line')
  const nominalMatch = /\.nominal-confirm\s*\{([^}]*)\}/.exec(css)
  assert.ok(nominalMatch, 'styles.css must define .nominal-confirm rule')
  assert.equal(nominalMatch[1].includes('border-left'), false, '.nominal-confirm must not use a left vertical accent bar')
  const layerHeaderMatch = /\.layer-header\s*\{([^}]*)\}/.exec(css)
  assert.ok(layerHeaderMatch, 'styles.css must define .layer-header rule')
  assert.equal(layerHeaderMatch[1].includes('border-left'), false, '.layer-header must not use a left vertical accent bar')
  assert.equal(css.includes('padding: 22px 21px;'), false, 'styles.css must not keep stale 21px negative-margin padding compensation at <=820px')
  assert.ok(css.includes('.footer-brand-primary'), 'styles.css must define .footer-brand-primary')
  const footerRuleMatch = /\.site-footer\s*\{([^}]*)\}/.exec(css)
  assert.ok(footerRuleMatch, 'styles.css must define .site-footer rule')
  assert.ok(footerRuleMatch[1].includes('margin: 0;'), '.site-footer must stand cleanly with margin: 0')
  assert.equal(footerRuleMatch[1].includes('width: 100%;'), false, '.site-footer must not set width: 100% redundantly')
  const printIdx = css.indexOf('@media print')
  assert.ok(printIdx > 0, 'expected @media print block')
  const printBlock = css.slice(printIdx)
  assert.ok(printBlock.includes('.footer-brand-primary'), '@media print must override .footer-brand-primary to dark ink')
  assert.ok(printBlock.includes('.footer-brand-secondary'), '@media print must override .footer-brand-secondary to dark ink')
  assert.ok(printBlock.includes('.score-scale-wrap'), '@media print must cap .score-scale-wrap width')
  assert.ok(
    /\.footer-inner\s*\{[^}]*padding:\s*14px\s+20px;/.test(printBlock),
    '@media print must keep .footer-inner horizontal padding inside bordered .sheet-frame',
  )
  assert.ok(
    /\.verdict-band\s*\{[^}]*overflow:\s*visible;/.test(printBlock),
    '@media print must reset .verdict-band overflow to visible to avoid PDF border clipping',
  )
  assert.ok(printBlock.includes('.verdict-band .skeleton-line'), '@media print must darken .verdict-band .skeleton-line')
  assert.ok(printBlock.includes('.verdict-band .skeleton-band'), '@media print must darken .verdict-band .skeleton-band')
  assert.ok(printBlock.includes('.section-block:has(.telemetry-matrix)'), '@media print must keep Tier 2 telemetry block together')
  assert.ok(
    /\.layer-header\s*\{[^}]*border-bottom:\s*1px\s+solid\s+var\(--grid-faint\)\s*!important;/.test(printBlock),
    '@media print must give all forced-open layer headers a bottom divider',
  )
  assert.ok(printBlock.includes('.deduction-more'), '@media print must hide .deduction-more button')
  assert.ok(
    /\.deduction-row\s*\{[^}]*display:\s*grid\s*!important;/.test(printBlock),
    '@media print must force-display collapsed .deduction-row entries',
  )
  assert.ok(printBlock.includes('.score-tier-badge'), '@media print must keep .score-tier-badge border visible on white paper')
})

test('patchReport incrementally updates Phase 2 backfill without replacing DOM tree, preserving unchanged rows and toggling rerun spinner', () => {
  withMockDocument((root) => {
    const phase1Input = makeSampleInput()
    phase1Input.network = {
      attempted: false,
      skippedOffline: false,
      echoAvailable: false,
      source: 'none',
      ip: '',
      country: '',
      region: '',
      city: '',
      timezone: '',
      asn: '',
      asOrganization: '',
      httpProtocol: '',
      tlsVersion: '',
      tlsCipher: '',
      colo: '',
      headers: {},
      errors: [],
    }
    phase1Input.webrtc = {
      attempted: false,
      skippedOffline: false,
      supported: true,
      rawHostIPs: [],
      mdnsHosts: [],
      srflxIPs: [],
      relayIPs: [],
      gatherState: 'new',
      durationMs: 0,
      timedOut: false,
    }
    phase1Input.rendering.webgpuPending = true
    phase1Input.probing = { network: true, webrtc: true, webgpu: true }

    const phase1Report = buildReport(phase1Input)
    const collapsed = computeInitialCollapsedLayers(phase1Report)
    const rerunCalls: string[] = []

    renderReport(
      root as unknown as HTMLElement,
      phase1Report,
      'en',
      { probingNetwork: true, collapsedLayers: collapsed, activeFilter: 'all' as FilterKey },
      noopHandlers({ onRerun: () => rerunCalls.push('phase1') }),
    )

    const shellBefore = root.querySelector('.page-shell')
    const footerBefore = root.querySelector('.site-footer')
    const rerunBtnBefore = root.querySelector('.btn-rerun')
    const isoCellBefore = root.querySelectorAll('.telemetry-matrix .telemetry-cell')[2]
    const canvasRowBefore = root.querySelector('#item-ren-canvas')
    const ttsRowBefore = root.querySelector('#item-iso-tts')
    const webgpuRowBefore = root.querySelector('#item-ren-webgpu')

    assert.ok(shellBefore && footerBefore && rerunBtnBefore && isoCellBefore && canvasRowBefore && ttsRowBefore && webgpuRowBefore)
    assert.equal(rerunBtnBefore.disabled, true, 'online probingNetwork=true should disable rerun button')
    assert.equal(rerunBtnBefore.querySelector('svg')?.classList.contains('is-spinning'), true, 'online probingNetwork=true should spin rerun icon')

    // Phase 2 backfill completes with WebGPU mismatch (-15 pts) and Network/WebRTC resolved.
    const phase2Input = makeSampleInput()
    phase2Input.rendering.webgpuVendor = 'nvidia'
    phase2Input.probing = { network: false, webrtc: false, webgpu: false }
    const phase2Report = buildReport(phase2Input)
    syncSmartCollapsedLayers(phase2Report, collapsed, new Set(), false)

    const patched = patchReport(
      root as unknown as HTMLElement,
      phase2Report,
      'en',
      { probingNetwork: false, collapsedLayers: collapsed, activeFilter: 'all' as FilterKey, previousScore: phase1Report.score },
      noopHandlers({ onRerun: () => rerunCalls.push('phase2') }),
    )

    assert.equal(patched, true, 'patchReport should succeed in-place when lang/mode/filter match')
    assert.equal(root.querySelector('.page-shell'), shellBefore, '.page-shell DOM node must be preserved')
    assert.equal(root.querySelector('.site-footer'), footerBefore, '.site-footer DOM node must be preserved')
    assert.equal(root.querySelector('#item-ren-canvas'), canvasRowBefore, 'unchanged canvas row must keep exact DOM node identity')
    assert.equal(root.querySelector('#item-iso-tts'), ttsRowBefore, 'unchanged TTS row must keep exact DOM node identity')
    assert.equal(root.querySelector('#item-ren-webgpu'), webgpuRowBefore, 'updated WebGPU row should patch cells in-place on same <tr>')
    assert.ok(webgpuRowBefore.classList.contains('row-fail'), 'patched WebGPU row should reflect fail status')
    assert.equal(root.querySelector('.btn-rerun'), rerunBtnBefore, '.btn-rerun DOM node must be preserved')
    assert.equal(rerunBtnBefore.disabled, false, 'probingNetwork=false should re-enable rerun button')
    assert.equal(rerunBtnBefore.querySelector('svg')?.classList.contains('is-spinning'), false, 'probingNetwork=false should stop spinning rerun icon')
    rerunBtnBefore.click()
    assert.deepEqual(rerunCalls, ['phase2'], 'patched handlers must take effect on preserved buttons')

    const netCellAfter = root.querySelectorAll('.telemetry-matrix .telemetry-cell')[0]
    assert.ok(netCellAfter?.textContent.includes('2a07:e00:abc:def0:1234:5678:9abc:def1'), 'NET-01 cell should backfill resolved IP')
    assert.ok(root.querySelector('.verdict-band .deduction-table'), 'verdict band should update to show Phase 2 deductions')
    assert.equal(root.querySelector('.score-number')?.textContent, String(phase2Report.score), 'score number should update to Phase 2 score')

    // Language or filter mismatch returns false so caller performs full renderReport.
    assert.equal(
      patchReport(
        root as unknown as HTMLElement,
        phase2Report,
        'zh',
        { probingNetwork: false, collapsedLayers: collapsed, activeFilter: 'all' as FilterKey },
        noopHandlers(),
      ),
      false,
      'patchReport should return false when language changes',
    )
    assert.equal(
      patchReport(
        root as unknown as HTMLElement,
        phase2Report,
        'en',
        { probingNetwork: false, collapsedLayers: collapsed, activeFilter: 'issues' as FilterKey },
        noopHandlers(),
      ),
      false,
      'patchReport should return false when activeFilter changes',
    )
  })
})

test('patchReport handles filtered issues view transitioning from empty-state to newly detected issues', () => {
  withMockDocument((root) => {
    const cleanInput = makeSampleInput()
    cleanInput.probing = { network: false, webrtc: false, webgpu: true }
    cleanInput.rendering.webgpuPending = true
    const cleanReport = buildReport(cleanInput)
    const collapsed = computeInitialCollapsedLayers(cleanReport)

    renderReport(
      root as unknown as HTMLElement,
      cleanReport,
      'en',
      { probingNetwork: false, collapsedLayers: collapsed, activeFilter: 'issues' as FilterKey },
      noopHandlers(),
    )
    assert.ok(root.querySelector('.empty-state'), 'expected .empty-state initially when 0 issues')
    assert.equal(root.querySelectorAll('.layer-card').length, 0)

    const issueInput = makeSampleInput()
    issueInput.rendering.webgpuVendor = 'nvidia'
    const issueReport = buildReport(issueInput)
    syncSmartCollapsedLayers(issueReport, collapsed, new Set(), false)

    const patched = patchReport(
      root as unknown as HTMLElement,
      issueReport,
      'en',
      { probingNetwork: false, collapsedLayers: collapsed, activeFilter: 'issues' as FilterKey },
      noopHandlers(),
    )
    assert.equal(patched, true)
    assert.equal(root.querySelector('.empty-state'), null, '.empty-state must be removed when issues appear')
    assert.equal(root.querySelectorAll('.layer-card').length, 1, 'expected rendering layer card to be inserted')
    assert.ok(root.querySelector('#item-ren-webgpu'), 'expected #item-ren-webgpu in inserted layer')
    const collapseBtn = root.querySelector('.collapse-all-btn')
    assert.equal(collapseBtn?.disabled, false, '.collapse-all-btn should be enabled once matching layer appears')
  })
})
