import type { EastAsianScript, HostIsolationProbeResult, TTSVoiceInfo } from '../types.ts'

// Strictly optional East Asian Windows FOD (Feature on Demand) fonts, split by script.
// Base US Windows fonts (SimSun-ExtB, Malgun Gothic, Microsoft YaHei, SimSun, Yu Gothic, MS Gothic)
// MUST NOT be listed here to avoid false positives on clean en-US Windows hosts.
export const EAST_ASIAN_FOD_FONT_GROUPS: Record<EastAsianScript, string[]> = {
  zh: ['SimHei', 'FangSong', 'KaiTi', 'DengXian'],
  ja: ['Meiryo', 'Meiryo UI', 'Yu Mincho', 'MS Mincho', 'MS PMincho'],
  ko: ['Batang', 'BatangChe', 'Dotum', 'DotumChe', 'Gulim', 'GulimChe', 'Gungsuh', 'GungsuhChe'],
}

export const EAST_ASIAN_FOD_FONTS: string[] = [
  ...EAST_ASIAN_FOD_FONT_GROUPS.zh,
  ...EAST_ASIAN_FOD_FONT_GROUPS.ja,
  ...EAST_ASIAN_FOD_FONT_GROUPS.ko,
]

const CJK_REGEX = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/

export function getIanaTimezoneOffsetMinutes(timeZone: string, date: Date): number | null {
  if (!timeZone) return null
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date)
    const num = (type: string): number => {
      const found = parts.find((p) => p.type === type)?.value
      return found ? Number.parseInt(found, 10) : Number.NaN
    }
    const year = num('year')
    const month = num('month')
    const day = num('day')
    const hour = num('hour')
    const minute = num('minute')
    const second = num('second')
    if ([year, month, day, hour, minute, second].some((v) => !Number.isFinite(v))) {
      return null
    }
    const asUtcMs = Date.UTC(year, month - 1, day, hour, minute, second)
    const utcSecMs = Math.floor(date.getTime() / 1000) * 1000
    return Math.round((utcSecMs - asUtcMs) / 60000)
  } catch (err) {
    console.warn('Failed to compute IANA timezone offset:', timeZone, err)
    return null
  }
}

async function collectVoices(): Promise<{ supported: boolean; voices: TTSVoiceInfo[] }> {
  if (typeof speechSynthesis === 'undefined' || typeof speechSynthesis.getVoices !== 'function') {
    return { supported: false, voices: [] }
  }

  let raw = speechSynthesis.getVoices()
  if (raw.length === 0) {
    await new Promise<void>((resolve) => {
      let settled = false
      const done = () => {
        if (settled) return
        settled = true
        window.clearTimeout(timer)
        speechSynthesis.removeEventListener?.('voiceschanged', onChanged)
        resolve()
      }
      const onChanged = () => {
        if (speechSynthesis.getVoices().length > 0) {
          done()
        }
      }
      const timer = window.setTimeout(done, 1000)
      speechSynthesis.addEventListener?.('voiceschanged', onChanged)
    })
    raw = speechSynthesis.getVoices()
  }

  const voices: TTSVoiceInfo[] = raw.map((v) => ({
    name: v.name || '',
    lang: v.lang || '',
    localService: Boolean(v.localService),
    default: Boolean(v.default),
  }))
  return { supported: true, voices }
}

interface DualChannelFontResult {
  detected: string[]
  byCanvas: string[]
  byDom: string[]
  measureTextAnomalous: boolean
  measureTextAnomalyReason?: string
}

function detectFontsDualChannel(candidates: string[]): DualChannelFontResult {
  const sampleText = 'mmmmmmmmmmlli12345汉あ한國永'
  const baseFonts = ['monospace', 'sans-serif', 'serif']

  // Channel 1: Canvas 2D measureText + anomaly check (negative/zero/NaN/non-deterministic width)
  const byCanvas: string[] = []
  let measureTextAnomalous = false
  let measureTextAnomalyReason: string | undefined

  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (ctx) {
    const baseWidths = new Map<string, number>()
    for (const base of baseFonts) {
      ctx.font = `72px ${base}`
      const w1 = ctx.measureText(sampleText).width
      const w2 = ctx.measureText(sampleText).width
      if (!Number.isFinite(w1) || w1 <= 0 || !Number.isFinite(w2) || w2 <= 0) {
        measureTextAnomalous = true
        measureTextAnomalyReason = `measureText returned invalid width (${w1})`
        break
      }
      if (Math.abs(w1 - w2) > 0.01) {
        measureTextAnomalous = true
        measureTextAnomalyReason = `measureText unstable (${w1.toFixed(3)} vs ${w2.toFixed(3)})`
        break
      }
      baseWidths.set(base, w1)
    }

    if (!measureTextAnomalous) {
      for (const fontName of candidates) {
        let matched = false
        for (const base of baseFonts) {
          ctx.font = `72px "${fontName}", ${base}`
          const measured = ctx.measureText(sampleText).width
          if (!Number.isFinite(measured) || measured <= 0) {
            measureTextAnomalous = true
            measureTextAnomalyReason = `measureText returned invalid width (${measured}) for ${fontName}`
            break
          }
          const baseline = baseWidths.get(base) ?? 0
          if (Math.abs(measured - baseline) > 0.05) {
            matched = true
            break
          }
        }
        if (measureTextAnomalous) break
        if (matched) byCanvas.push(fontName)
      }
    }
  }

  // Channel 2: DOM getBoundingClientRect() (immune to Canvas measureText noise)
  const byDom: string[] = []
  if (typeof document !== 'undefined' && document.body) {
    const container = document.createElement('div')
    container.style.cssText =
      'position:fixed;left:-9999px;top:-9999px;visibility:hidden;pointer-events:none;font-size:72px;line-height:normal;white-space:nowrap;'
    const probeSpan = document.createElement('span')
    probeSpan.textContent = sampleText
    container.appendChild(probeSpan)
    document.body.appendChild(container)
    try {
      const baseRects = new Map<string, { w: number; h: number }>()
      for (const base of baseFonts) {
        probeSpan.style.fontFamily = base
        const rect = probeSpan.getBoundingClientRect()
        baseRects.set(base, { w: rect.width, h: rect.height })
      }
      for (const fontName of candidates) {
        const matched = baseFonts.some((base) => {
          probeSpan.style.fontFamily = `"${fontName}", ${base}`
          const rect = probeSpan.getBoundingClientRect()
          const baseRect = baseRects.get(base)
          if (!baseRect) return false
          return Math.abs(rect.width - baseRect.w) > 0.1 || Math.abs(rect.height - baseRect.h) > 0.1
        })
        if (matched) byDom.push(fontName)
      }
    } finally {
      container.remove()
    }
  }

  // If Canvas measureText is anomalous/noisy, rely strictly on DOM channel to avoid false positives.
  const combined = new Set<string>(measureTextAnomalous ? byDom : [...byCanvas, ...byDom])
  return {
    detected: candidates.filter((f) => combined.has(f)),
    byCanvas: measureTextAnomalous ? [] : byCanvas,
    byDom,
    measureTextAnomalous,
    measureTextAnomalyReason,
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

export async function runHostIsolationProbe(): Promise<HostIsolationProbeResult> {
  const nav = navigator
  const now = new Date()
  const intlDate = Intl.DateTimeFormat().resolvedOptions()
  const intlNum = Intl.NumberFormat().resolvedOptions()
  let intlRelLocale = ''
  try {
    intlRelLocale = new Intl.RelativeTimeFormat().resolvedOptions().locale || ''
  } catch (err) {
    console.warn('Intl.RelativeTimeFormat unavailable:', err)
    intlRelLocale = ''
  }

  const dateString = now.toString()
  const dateStringHasCJK = CJK_REGEX.test(dateString)
  const timezoneOffsetMinutes = now.getTimezoneOffset()
  const intlExpectedOffsetMinutes = getIanaTimezoneOffsetMinutes(intlDate.timeZone || '', now)

  const { supported: ttsSupported, voices } = await collectVoices()
  const ttsLocalVoices = voices.filter((v) => v.localService)
  const ttsCloudCount = voices.length - ttsLocalVoices.length

  const fontProbe = detectFontsDualChannel(EAST_ASIAN_FOD_FONTS)

  let mediaDevicesSupported = false
  let mediaDeviceCount = 0
  const mediaDeviceLabels: string[] = []
  if (nav.mediaDevices && typeof nav.mediaDevices.enumerateDevices === 'function') {
    mediaDevicesSupported = true
    try {
      const devices = await withProbeTimeout(nav.mediaDevices.enumerateDevices(), 2000, 'enumerateDevices')
      mediaDeviceCount = devices.length
      for (const dev of devices) {
        if (dev.label) mediaDeviceLabels.push(dev.label)
      }
    } catch (err) {
      console.warn('enumerateDevices failed:', err)
    }
  }
  const mediaLabelHasCJK = mediaDeviceLabels.some((label) => CJK_REGEX.test(label))

  let keyboardSupported = false
  let keyboardSample = ''
  let keyboardError: string | undefined
  const kb = (nav as Navigator & { keyboard?: { getLayoutMap?: () => Promise<Map<string, string>> } }).keyboard
  if (kb && typeof kb.getLayoutMap === 'function') {
    keyboardSupported = true
    try {
      const map = await withProbeTimeout(kb.getLayoutMap(), 1500, 'keyboard.getLayoutMap')
      const keys = ['KeyQ', 'KeyW', 'KeyE', 'KeyY', 'KeyZ', 'KeyA']
      keyboardSample = keys.map((k) => `${k}:${map.get(k) || '?'}`).join(' ')
    } catch (err) {
      keyboardError = err instanceof Error ? err.message : String(err)
    }
  }

  return {
    navigatorLanguage: nav.language || '',
    navigatorLanguages: Array.isArray(nav.languages) ? [...nav.languages] : [],
    intlDateTimeLocale: intlDate.locale || '',
    intlTimeZone: intlDate.timeZone || '',
    intlNumberLocale: intlNum.locale || '',
    intlRelativeLocale: intlRelLocale,
    dateString,
    dateStringHasCJK,
    timezoneOffsetMinutes,
    intlExpectedOffsetMinutes,
    ttsSupported,
    ttsTotalCount: voices.length,
    ttsLocalVoices,
    ttsCloudCount,
    fodDetectedFonts: fontProbe.detected,
    fodCheckedFonts: [...EAST_ASIAN_FOD_FONTS],
    fodDetectedByCanvas: fontProbe.byCanvas,
    fodDetectedByDom: fontProbe.byDom,
    measureTextAnomalous: fontProbe.measureTextAnomalous,
    measureTextAnomalyReason: fontProbe.measureTextAnomalyReason,
    mediaDevicesSupported,
    mediaDeviceCount,
    mediaDeviceLabels,
    mediaLabelHasCJK,
    keyboardSupported,
    keyboardSample,
    keyboardError,
  }
}
