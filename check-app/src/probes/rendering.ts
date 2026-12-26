import type { AutomationProbeSignals, RenderingProbeResult, WebGPUProbeResult } from '../types.ts'

const WEBGPU_ADAPTER_TIMEOUT_MS = 4500
const WEBGPU_INFO_TIMEOUT_MS = 3000

const AUTOMATION_WINDOW_KEYS = [
  '__playwright__binding__',
  '__pwInitScripts',
  '__puppeteer_evaluation_script__',
  'callPhantom',
  '_phantom',
  '__nightmare',
  'domAutomation',
  'domAutomationController',
  '_Selenium_IDE_Recorder',
  '_selenium',
  '__webdriver_evaluate',
  '__selenium_evaluate',
  '__webdriver_script_function',
  '__webdriver_script_func',
  '__webdriver_script_fn',
  '__fxdriver_evaluate',
  '__driver_unwrapped',
  '__webdriver_unwrapped',
  '__driver_evaluate',
  '__selenium_unwrapped',
  '__fxdriver_unwrapped',
]

async function sha256HexBytes(bytes: Uint8Array): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const buf = new ArrayBuffer(bytes.byteLength)
    new Uint8Array(buf).set(bytes)
    const digest = await crypto.subtle.digest('SHA-256', buf)
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
      .slice(0, 16)
  }
  let hash = 0x811c9dc5
  for (let i = 0; i < bytes.length; i += 1) {
    hash ^= bytes[i]
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

async function sha256Hex(input: string): Promise<string> {
  return sha256HexBytes(new TextEncoder().encode(input))
}

async function sampleCanvasHash(): Promise<string> {
  const canvas = document.createElement('canvas')
  canvas.width = 240
  canvas.height = 60
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D context unavailable')
  ctx.textBaseline = 'top'
  ctx.font = '14px Arial, sans-serif'
  ctx.fillStyle = '#f60'
  ctx.fillRect(10, 10, 80, 24)
  ctx.fillStyle = '#069'
  ctx.fillText('TokenT Check 123!', 12, 16)
  ctx.strokeStyle = 'rgba(102, 204, 0, 0.7)'
  ctx.beginPath()
  ctx.arc(180, 30, 18, 0, Math.PI * 2, true)
  ctx.stroke()
  return sha256Hex(canvas.toDataURL('image/png'))
}

interface WebGLSample {
  vendor: string
  renderer: string
  hash: string
  pixelHash: string
  pixelError?: string
}

async function sampleWebGL(): Promise<WebGLSample> {
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 64
  const gl = canvas.getContext('webgl', { preserveDrawingBuffer: true }) || canvas.getContext('experimental-webgl')
  if (!gl || !(gl instanceof WebGLRenderingContext)) {
    throw new Error('WebGL unavailable')
  }
  try {
    const dbg = gl.getExtension('WEBGL_debug_renderer_info')
    const vendor = dbg ? String(gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) || '') : String(gl.getParameter(gl.VENDOR) || '')
    const renderer = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '') : String(gl.getParameter(gl.RENDERER) || '')
    const attrs = [
      vendor,
      renderer,
      String(gl.getParameter(gl.VERSION) || ''),
      String(gl.getParameter(gl.SHADING_LANGUAGE_VERSION) || ''),
      String(gl.getParameter(gl.MAX_TEXTURE_SIZE) || ''),
      String(gl.getParameter(gl.MAX_VIEWPORT_DIMS) || ''),
      (gl.getSupportedExtensions() || []).join(','),
    ].join('|')

    let pixelHash = ''
    let pixelError: string | undefined
    try {
      const vsSource = 'attribute vec2 p; varying vec2 v; void main(){ v = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }'
      const fsSource = 'precision mediump float; varying vec2 v; void main(){ gl_FragColor = vec4(v.x, v.y, 0.5 * (1.0 - v.x), 1.0); }'
      const vs = gl.createShader(gl.VERTEX_SHADER)
      const fs = gl.createShader(gl.FRAGMENT_SHADER)
      const program = gl.createProgram()
      if (!vs || !fs || !program) {
        throw new Error('Failed to create WebGL shader/program')
      }
      gl.shaderSource(vs, vsSource)
      gl.compileShader(vs)
      gl.shaderSource(fs, fsSource)
      gl.compileShader(fs)
      if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS) || !gl.getShaderParameter(fs, gl.COMPILE_STATUS)) {
        throw new Error('WebGL shader compile failed')
      }
      gl.attachShader(program, vs)
      gl.attachShader(program, fs)
      gl.linkProgram(program)
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        throw new Error('WebGL program link failed')
      }
      gl.useProgram(program)
      const buf = gl.createBuffer()
      gl.bindBuffer(gl.ARRAY_BUFFER, buf)
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-0.8, -0.8, 0.85, -0.6, 0.0, 0.85]), gl.STATIC_DRAW)
      const loc = gl.getAttribLocation(program, 'p')
      gl.enableVertexAttribArray(loc)
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0)
      gl.viewport(0, 0, 64, 64)
      gl.clearColor(0.12, 0.24, 0.36, 1.0)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      gl.finish()

      const pixels = new Uint8Array(64 * 64 * 4)
      gl.readPixels(0, 0, 64, 64, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
      pixelHash = await sha256HexBytes(pixels)

      gl.deleteBuffer(buf)
      gl.deleteShader(vs)
      gl.deleteShader(fs)
      gl.deleteProgram(program)
    } catch (err) {
      pixelError = err instanceof Error ? err.message : String(err)
    }

    const hash = await sha256Hex(pixelHash ? `${attrs}|px:${pixelHash}` : attrs)
    return { vendor, renderer, hash, pixelHash, pixelError }
  } finally {
    try {
      gl.getExtension('WEBGL_lose_context')?.loseContext()
    } catch (loseErr) {
      console.warn('WEBGL_lose_context failed:', loseErr)
    }
  }
}

async function sampleAudioHash(): Promise<string> {
  const Ctor = window.OfflineAudioContext || (window as Window & { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext
  if (!Ctor) throw new Error('OfflineAudioContext unavailable')
  const ctx = new Ctor(1, 44100, 44100)
  const osc = ctx.createOscillator()
  osc.type = 'triangle'
  osc.frequency.value = 10000
  const comp = ctx.createDynamicsCompressor()
  comp.threshold.value = -50
  comp.knee.value = 40
  comp.ratio.value = 12
  comp.attack.value = 0
  comp.release.value = 0.25
  osc.connect(comp)
  comp.connect(ctx.destination)
  osc.start(0)
  const buf = await withProbeTimeout(ctx.startRendering(), 2000, 'audio.startRendering')
  const channel = buf.getChannelData(0)
  // Hash exact IEEE-754 float32 bits for 500 samples (4500..5000) so sub-1e-6 noise is never truncated.
  const slice = channel.slice(4500, 5000)
  const rawBytes = new Uint8Array(slice.buffer, slice.byteOffset, slice.byteLength)
  return sha256HexBytes(rawBytes)
}

async function sampleLiveAudioMeta(): Promise<{ sampleRate: number | null; baseLatency: number | null }> {
  const LiveCtor = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!LiveCtor) return { sampleRate: null, baseLatency: null }
  let liveCtx: AudioContext | null = null
  try {
    liveCtx = new LiveCtor()
    const sampleRate = typeof liveCtx.sampleRate === 'number' && Number.isFinite(liveCtx.sampleRate) ? liveCtx.sampleRate : null
    const baseLatency = typeof liveCtx.baseLatency === 'number' && Number.isFinite(liveCtx.baseLatency)
      ? Number(liveCtx.baseLatency.toFixed(6))
      : null
    return { sampleRate, baseLatency }
  } catch (err) {
    console.warn('AudioContext metadata probe failed:', err)
    return { sampleRate: null, baseLatency: null }
  } finally {
    if (liveCtx) {
      try {
        await withProbeTimeout(liveCtx.close(), 300, 'audio.close')
      } catch (closeErr) {
        console.warn('Failed to close temporary AudioContext:', closeErr)
      }
    }
  }
}

interface NavigatorUADataLike {
  platform: string
  mobile: boolean
  brands: Array<{ brand: string; version: string }>
  getHighEntropyValues?: (hints: string[]) => Promise<Record<string, unknown>>
}

interface GPUAdapterLike {
  info?: { vendor?: string; architecture?: string; description?: string }
  requestAdapterInfo?: () => Promise<{ vendor?: string; architecture?: string; description?: string }>
}

interface ClientRectsMeasurement {
  count: number
  minWidth: number
  minHeight: number
  distorted: boolean
  signature: string
}

function measureClientRectsOnce(): ClientRectsMeasurement {
  const host = document.createElement('div')
  host.style.cssText = 'position:fixed;left:-9999px;top:-9999px;width:320px;font-size:14px;font-family:Arial,sans-serif;line-height:1.4;'
  const texts = ['TokenT', 'Fingerprint', 'ClientRects', '12345']
  const spans: HTMLSpanElement[] = []
  for (const txt of texts) {
    const span = document.createElement('span')
    span.style.marginRight = '4px'
    span.textContent = txt
    host.appendChild(span)
    spans.push(span)
  }
  document.body.appendChild(host)
  try {
    let count = 0
    let minWidth = Number.POSITIVE_INFINITY
    let minHeight = Number.POSITIVE_INFINITY
    let hasZeroOrInvalid = false
    const sigParts: string[] = []

    const inspectRects = (rects: DOMRectList) => {
      for (let i = 0; i < rects.length; i += 1) {
        const r = rects[i]
        count += 1
        if (!Number.isFinite(r.width) || !Number.isFinite(r.height) || r.width <= 0 || r.height <= 0) {
          hasZeroOrInvalid = true
        } else {
          if (r.width < minWidth) minWidth = r.width
          if (r.height < minHeight) minHeight = r.height
        }
        sigParts.push(`${r.width.toFixed(4)}x${r.height.toFixed(4)}`)
      }
    }

    for (const span of spans) {
      inspectRects(span.getClientRects())
    }
    const range = document.createRange()
    range.selectNodeContents(host)
    inspectRects(range.getClientRects())

    if (!Number.isFinite(minWidth)) minWidth = 0
    if (!Number.isFinite(minHeight)) minHeight = 0
    const distorted = count === 0 || hasZeroOrInvalid || minWidth < 0.1 || minHeight < 0.1
    return {
      count,
      minWidth: Number(minWidth.toFixed(3)),
      minHeight: Number(minHeight.toFixed(3)),
      distorted,
      signature: sigParts.join('|'),
    }
  } finally {
    host.remove()
  }
}

function measureClientRects(): {
  count: number
  minWidth: number
  minHeight: number
  distorted: boolean
  stable: boolean
} {
  const first = measureClientRectsOnce()
  const second = measureClientRectsOnce()
  const stable = first.signature === second.signature
  return {
    count: first.count,
    minWidth: first.minWidth,
    minHeight: first.minHeight,
    distorted: first.distorted || second.distorted,
    stable,
  }
}

function collectAutomationSignals(
  userAgent: string,
  uaData: RenderingProbeResult['uaData'],
): AutomationProbeSignals {
  const nav = navigator as Navigator & { pdfViewerEnabled?: boolean }

  const webdriver = nav.webdriver === true
  const brandHasHeadless = Boolean(
    uaData?.brands?.some((b) => /headless/i.test(b.brand)) ||
      uaData?.fullVersionList?.some((b) => /headless/i.test(b.brand)),
  )
  const headlessUA = /HeadlessChrome|PhantomJS|SlimerJS|Nightmare|Electron/i.test(userAgent) || brandHasHeadless

  const automationGlobals: string[] = []
  for (const key of AUTOMATION_WINDOW_KEYS) {
    if (key in window && Reflect.get(window, key) !== undefined) {
      automationGlobals.push(`window.${key}`)
    }
  }
  try {
    for (const key of Object.getOwnPropertyNames(document)) {
      if (/^\$(cdc|wdc)_/i.test(key)) {
        automationGlobals.push(`document.${key}`)
      }
    }
    for (const key of Object.getOwnPropertyNames(window)) {
      if (/^cdc_/i.test(key)) {
        automationGlobals.push(`window.${key}`)
      }
    }
  } catch (err) {
    console.warn('Failed to scan document/window keys for CDC markers:', err)
  }

  const chromeObj: unknown = Reflect.get(window, 'chrome')
  const hasChromeObject = typeof chromeObj === 'object' && chromeObj !== null
  const hasChromeRuntime = hasChromeObject && Reflect.get(chromeObj, 'runtime') !== undefined
  const zeroOuterDimensions = window.outerWidth === 0 || window.outerHeight === 0
  const pluginsLength = typeof nav.plugins?.length === 'number' ? nav.plugins.length : 0
  const pdfViewerEnabled = typeof nav.pdfViewerEnabled === 'boolean' ? nav.pdfViewerEnabled : null

  return {
    webdriver,
    headlessUA,
    automationGlobals,
    zeroOuterDimensions,
    hasChromeObject,
    hasChromeRuntime,
    pluginsLength,
    pdfViewerEnabled,
  }
}

function withProbeTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(`${label} timeout (${ms}ms)`)), ms)
    promise.then(
      (value) => { window.clearTimeout(timer); resolve(value) },
      (err) => { window.clearTimeout(timer); reject(err) },
    )
  })
}

export async function runWebGPUProbe(): Promise<WebGPUProbeResult> {
  const nav = navigator as Navigator & {
    gpu?: { requestAdapter?: () => Promise<GPUAdapterLike | null> }
  }
  if (!nav.gpu || typeof nav.gpu.requestAdapter !== 'function') {
    return {
      webgpuSupported: false,
      webgpuVendor: '',
      webgpuArchitecture: '',
      webgpuDescription: '',
      webgpuTimedOut: false,
    }
  }
  try {
    const adapter = await withProbeTimeout(nav.gpu.requestAdapter(), WEBGPU_ADAPTER_TIMEOUT_MS, 'webgpu.requestAdapter')
    if (!adapter) {
      return {
        webgpuSupported: false,
        webgpuVendor: '',
        webgpuArchitecture: '',
        webgpuDescription: '',
        webgpuTimedOut: false,
        webgpuError: 'No WebGPU adapter returned',
      }
    }
    const info = adapter.info ?? (
      typeof adapter.requestAdapterInfo === 'function'
        ? await withProbeTimeout(adapter.requestAdapterInfo(), WEBGPU_INFO_TIMEOUT_MS, 'webgpu.requestAdapterInfo')
        : undefined
    )
    return {
      webgpuSupported: true,
      webgpuVendor: info?.vendor || '',
      webgpuArchitecture: info?.architecture || '',
      webgpuDescription: info?.description || '',
      webgpuTimedOut: false,
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return {
      webgpuSupported: false,
      webgpuVendor: '',
      webgpuArchitecture: '',
      webgpuDescription: '',
      webgpuTimedOut: /timeout/i.test(msg),
      webgpuError: msg,
    }
  }
}

export async function runRenderingCoreProbe(): Promise<RenderingProbeResult> {
  const nav = navigator as Navigator & {
    deviceMemory?: number
    userAgentData?: NavigatorUADataLike
    globalPrivacyControl?: boolean
  }

  let uaData: RenderingProbeResult['uaData'] = null
  if (nav.userAgentData) {
    const base = {
      platform: nav.userAgentData.platform || '',
      mobile: Boolean(nav.userAgentData.mobile),
      brands: Array.isArray(nav.userAgentData.brands) ? [...nav.userAgentData.brands] : [],
    }
    if (typeof nav.userAgentData.getHighEntropyValues === 'function') {
      try {
        const high = await nav.userAgentData.getHighEntropyValues([
          'platformVersion',
          'architecture',
          'bitness',
          'model',
          'fullVersionList',
        ])
        uaData = {
          ...base,
          platformVersion: typeof high.platformVersion === 'string' ? high.platformVersion : undefined,
          architecture: typeof high.architecture === 'string' ? high.architecture : undefined,
          bitness: typeof high.bitness === 'string' ? high.bitness : undefined,
          model: typeof high.model === 'string' ? high.model : undefined,
          fullVersionList: Array.isArray(high.fullVersionList)
            ? (high.fullVersionList as Array<{ brand: string; version: string }>)
            : undefined,
        }
      } catch (err) {
        console.warn('getHighEntropyValues failed:', err)
        uaData = base
      }
    } else {
      uaData = base
    }
  }

  const userAgent = nav.userAgent || ''
  const automation = collectAutomationSignals(userAgent, uaData)

  let canvasHash1 = ''
  let canvasHash2 = ''
  let canvasError: string | undefined
  try {
    canvasHash1 = await sampleCanvasHash()
    canvasHash2 = await sampleCanvasHash()
  } catch (err) {
    canvasError = err instanceof Error ? err.message : String(err)
  }

  let webglSupported = false
  let webglVendor = ''
  let webglRenderer = ''
  let webglHash1 = ''
  let webglHash2 = ''
  let webglPixelHash1 = ''
  let webglPixelHash2 = ''
  let webglPixelError: string | undefined
  let webglError: string | undefined
  try {
    const g1 = await sampleWebGL()
    const g2 = await sampleWebGL()
    webglSupported = true
    webglVendor = g1.vendor
    webglRenderer = g1.renderer
    webglHash1 = g1.hash
    webglHash2 = g2.hash
    webglPixelHash1 = g1.pixelHash
    webglPixelHash2 = g2.pixelHash
    webglPixelError = g1.pixelError || g2.pixelError
  } catch (err) {
    webglError = err instanceof Error ? err.message : String(err)
  }

  let audioSupported = false
  let audioHash1 = ''
  let audioHash2 = ''
  let audioError: string | undefined
  try {
    audioHash1 = await sampleAudioHash()
    audioHash2 = await sampleAudioHash()
    audioSupported = true
  } catch (err) {
    audioError = err instanceof Error ? err.message : String(err)
  }
  const audioMeta = await sampleLiveAudioMeta()

  const rects = measureClientRects()

  return {
    userAgent,
    platform: nav.platform || '',
    doNotTrack: typeof nav.doNotTrack === 'string' ? nav.doNotTrack : '',
    globalPrivacyControl: typeof nav.globalPrivacyControl === 'boolean' ? nav.globalPrivacyControl : null,
    automation,
    uaData,
    screenWidth: window.screen.width,
    screenHeight: window.screen.height,
    availWidth: window.screen.availWidth,
    availHeight: window.screen.availHeight,
    colorDepth: window.screen.colorDepth,
    devicePixelRatio: Number((window.devicePixelRatio || 1).toFixed(3)),
    outerWidth: window.outerWidth,
    outerHeight: window.outerHeight,
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    hardwareConcurrency: typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : null,
    deviceMemory: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null,
    maxTouchPoints: typeof nav.maxTouchPoints === 'number' ? nav.maxTouchPoints : 0,
    canvasHash1,
    canvasHash2,
    canvasStable: Boolean(canvasHash1) && canvasHash1 === canvasHash2,
    canvasError,
    webglSupported,
    webglVendor,
    webglRenderer,
    webglHash1,
    webglHash2,
    webglStable: Boolean(webglHash1) && webglHash1 === webglHash2,
    webglPixelHash1,
    webglPixelHash2,
    webglPixelsStable: !webglPixelHash1 ? undefined : webglPixelHash1 === webglPixelHash2,
    webglPixelError,
    webglError,
    audioSupported,
    audioHash1,
    audioHash2,
    audioStable: Boolean(audioHash1) && audioHash1 === audioHash2,
    audioSampleRate: audioMeta.sampleRate,
    audioBaseLatency: audioMeta.baseLatency,
    audioError,
    webgpuSupported: false,
    webgpuVendor: '',
    webgpuArchitecture: '',
    webgpuDescription: '',
    webgpuTimedOut: false,
    webgpuPending: true,
    clientRectsCount: rects.count,
    clientRectsMinWidth: rects.minWidth,
    clientRectsMinHeight: rects.minHeight,
    clientRectsDistorted: rects.distorted,
    clientRectsStable: rects.stable,
  }
}
