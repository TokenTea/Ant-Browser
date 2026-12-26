import test from 'node:test'
import assert from 'node:assert/strict'
import { evaluateReport } from './evaluator.ts'
import type { EvaluationInput } from './evaluator.ts'
import { diffBaseline } from './baseline.ts'
import { parseBrowserLabel, shortGpuLabel } from '../ui.ts'

const CJK_REGEX = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/

function baseInput(): EvaluationInput {
  return {
    context: {
      schemaVersion: 2,
      mode: 'online',
      profileId: 'p-1',
      profileName: 'US-Profile',
      engineType: 'aliasmode-chromium',
      chromeMajor: 160,
      uiLanguage: 'zh',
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
      ip: '198.51.100.10',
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
      srflxIPs: ['198.51.100.10'],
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
      baselineKey: 'ant-check:baseline:v2:p-1:4242',
      baseline: null,
      diffs: [],
    },
  }
}

function findItem(result: ReturnType<typeof evaluateReport>, id: string) {
  for (const layer of result.layers) {
    const found = layer.items.find((i) => i.id === id)
    if (found) return found
  }
  return undefined
}

function assertTransparentScore(res: ReturnType<typeof evaluateReport>) {
  assert.equal(res.tierAnchor, 100)
  const sum = res.deductions.reduce((acc, d) => acc + d.points, 0)
  assert.equal(res.score, Math.max(0, 100 - sum))
  for (const d of res.deductions) {
    assert.ok(d.points > 0, `deduction ${d.itemId} must have positive points, got ${d.points}`)
  }
  if (res.deductions.length > 0) {
    assert.doesNotMatch(res.verdictZh, /0 项/)
    assert.doesNotMatch(res.verdictEn, /\b0\b/)
  }
  // Strict monotonic score -> tier color mapping: 85-100 green, 65-84 yellow, 40-64 orange, 0-39 red.
  const expectedTier = res.score >= 85 ? 'green' : res.score >= 65 ? 'yellow' : res.score >= 40 ? 'orange' : 'red'
  assert.equal(res.scoreTier, expectedTier)
  // Universal severity-to-status invariant: P0/P1 are always fail, P2/P3 are always warn.
  for (const layer of res.layers) {
    for (const item of layer.items) {
      if (item.severity === 'P0' || item.severity === 'P1') {
        assert.equal(item.status, 'fail', `${item.id} (${item.severity}) must have status fail`)
      } else if (item.severity === 'P2' || item.severity === 'P3') {
        assert.equal(item.status, 'warn', `${item.id} (${item.severity}) must have status warn`)
      }
    }
  }
}

function standaloneChineseHostInput(exitCountry: string, exitTimezone: string): EvaluationInput {
  const input = baseInput()
  input.context.standalone = true
  input.context.profileId = undefined
  input.context.profileName = undefined
  input.context.engineType = ''
  input.context.expected = {}
  input.context.proxy = { configured: false, direct: false }
  input.network.country = exitCountry
  input.network.timezone = exitTimezone
  input.network.headers['accept-language'] = 'zh-CN,zh;q=0.9'
  input.hostIsolation.navigatorLanguage = 'zh-CN'
  input.hostIsolation.navigatorLanguages = ['zh-CN', 'zh']
  input.hostIsolation.intlDateTimeLocale = 'zh-CN'
  input.hostIsolation.intlNumberLocale = 'zh-CN'
  input.hostIsolation.intlRelativeLocale = 'zh-CN'
  input.hostIsolation.intlTimeZone = 'Asia/Shanghai'
  input.hostIsolation.timezoneOffsetMinutes = -480
  input.hostIsolation.intlExpectedOffsetMinutes = -480
  input.hostIsolation.dateString = 'Sun Dec 20 2026 20:00:00 GMT+0800 (中国标准时间)'
  input.hostIsolation.dateStringHasCJK = true
  input.hostIsolation.ttsTotalCount = 3
  input.hostIsolation.ttsCloudCount = 1
  input.hostIsolation.ttsLocalVoices = [
    { name: 'Microsoft Huihui', lang: 'zh-CN', localService: true, default: true },
    { name: 'Microsoft Zira', lang: 'en-US', localService: true, default: false },
  ]
  input.hostIsolation.fodDetectedFonts = ['SimHei', 'FangSong', 'KaiTi', 'DengXian']
  input.hostIsolation.mediaDeviceLabels = ['麦克风 (Realtek Audio)']
  input.hostIsolation.mediaLabelHasCJK = true
  input.workers.main.language = 'zh-CN'
  input.workers.main.languages = ['zh-CN', 'zh']
  input.workers.main.timeZone = 'Asia/Shanghai'
  input.workers.dedicated = { ...input.workers.main, context: 'dedicated-worker' }
  input.workers.shared = { ...input.workers.main, context: 'shared-worker' }
  input.workers.service = { ...input.workers.main, context: 'service-worker' }
  return input
}

test('S1: clean online Aliasmode profile passes at 100 (green) with 6/6 coverage', () => {
  const result = evaluateReport(baseInput())
  assertTransparentScore(result)
  assert.equal(result.overallStatus, 'pass')
  assert.equal(result.scoreTier, 'green')
  assert.equal(result.tierAnchor, 100)
  assert.equal(result.score, 100)
  assert.equal(result.counts.fail, 0)
  assert.equal(result.counts.warn, 0)
  assert.equal(result.coverage.covered, 6)
  assert.equal(result.coverage.total, 6)
  assert.equal(findItem(result, 'iso-tts')?.status, 'pass')
  assert.equal(findItem(result, 'rtc-mdns')?.status, 'pass')
  assert.equal(findItem(result, 'rtc-srflx')?.status, 'pass')
  assert.equal(findItem(result, 'hdr-ch-high')?.status, 'pass')
  assert.equal(findItem(result, 'ren-automation')?.status, 'pass')
  assert.equal(findItem(result, 'ren-webgpu')?.status, 'pass')
})

test('pure 100-point direct deduction model across all 13 scenarios and user screenshot regression', () => {
  // S2: Offline privacy mode passes local isolation at 100 (green) with 3/6 coverage.
  const s2 = baseInput()
  s2.context.mode = 'offline-privacy'
  s2.network.skippedOffline = true
  s2.network.echoAvailable = false
  s2.network.ip = ''
  s2.webrtc.skippedOffline = true
  s2.workers.shared = { ...s2.workers.shared, available: false, skippedReason: 'offline-null-origin' }
  s2.workers.service = { ...s2.workers.service, available: false, skippedReason: 'offline-null-origin' }
  const resS2 = evaluateReport(s2)
  assertTransparentScore(resS2)
  assert.equal(resS2.score, 100)
  assert.equal(resS2.scoreTier, 'green')
  assert.equal(resS2.coverage.covered, 3)

  // S3: Standalone unisolated Chinese host behind US proxy MUST NOT self-exempt!
  // Base variant (typical host without media labels): tz(-22) + locale(hdr -22, lang -7, intl -7) + host-os(tts -16, fod>=3 -6) = 100 - 80 = 20 (red);
  // Cloud-only TTS variant (Edge/clean Win): 100 - 22 - 36 - 10 = 32 (red);
  // No-FOD local-TTS variant: 100 - 22 - 36 - 16 = 26 (red);
  // No-echo fallback variant: 100 - 22 - 29 - 22 = 27 (red).
  const s3NoFod = standaloneChineseHostInput('US', 'America/New_York')
  s3NoFod.hostIsolation.fodDetectedFonts = []
  s3NoFod.hostIsolation.mediaLabelHasCJK = false
  s3NoFod.hostIsolation.mediaDeviceLabels = []
  const resS3NoFod = evaluateReport(s3NoFod)
  assertTransparentScore(resS3NoFod)
  assert.equal(findItem(resS3NoFod, 'iso-lang')?.status, 'fail')
  assert.equal(findItem(resS3NoFod, 'iso-lang')?.severity, 'P1')
  assert.equal(findItem(resS3NoFod, 'iso-lang')?.bucket, 'locale')
  assert.equal(findItem(resS3NoFod, 'hdr-accept-lang')?.status, 'fail')
  assert.equal(findItem(resS3NoFod, 'hdr-accept-lang')?.expected, undefined)
  assert.equal(findItem(resS3NoFod, 'iso-intl')?.status, 'fail')
  assert.equal(findItem(resS3NoFod, 'iso-intl')?.expected, undefined)
  assert.equal(findItem(resS3NoFod, 'iso-tts')?.status, 'fail')
  assert.equal(resS3NoFod.score, 26)
  assert.equal(resS3NoFod.scoreTier, 'red')

  const s3CloudTts = standaloneChineseHostInput('US', 'America/New_York')
  s3CloudTts.hostIsolation.ttsLocalVoices = []
  s3CloudTts.hostIsolation.ttsCloudCount = 120
  s3CloudTts.hostIsolation.ttsTotalCount = 120
  s3CloudTts.hostIsolation.mediaLabelHasCJK = false
  s3CloudTts.hostIsolation.mediaDeviceLabels = []
  const resS3CloudTts = evaluateReport(s3CloudTts)
  assertTransparentScore(resS3CloudTts)
  assert.equal(resS3CloudTts.score, 32)
  assert.equal(resS3CloudTts.scoreTier, 'red')

  const s3NoEcho = standaloneChineseHostInput('US', 'America/New_York')
  s3NoEcho.network.echoAvailable = false
  s3NoEcho.hostIsolation.mediaLabelHasCJK = false
  s3NoEcho.hostIsolation.mediaDeviceLabels = []
  const resS3NoEcho = evaluateReport(s3NoEcho)
  assertTransparentScore(resS3NoEcho)
  assert.equal(resS3NoEcho.score, 27)
  assert.equal(resS3NoEcho.scoreTier, 'red')

  const s3Full = standaloneChineseHostInput('US', 'America/New_York')
  s3Full.hostIsolation.mediaLabelHasCJK = false
  s3Full.hostIsolation.mediaDeviceLabels = []
  const resS3Full = evaluateReport(s3Full)
  assertTransparentScore(resS3Full)
  assert.equal(resS3Full.score, 20)
  assert.equal(resS3Full.scoreTier, 'red')
  assert.equal(resS3Full.derived.ttsLeakedVoices.length, 1)
  assert.equal(resS3Full.derived.fodLeakedFonts.length, 4)

  // Standalone CN host behind JP proxy also rejects zh-CN (only ja is allowed), even when navigator.languages is empty.
  const s3Jp = standaloneChineseHostInput('JP', 'Asia/Tokyo')
  s3Jp.hostIsolation.navigatorLanguages = []
  s3Jp.hostIsolation.mediaLabelHasCJK = false
  s3Jp.hostIsolation.mediaDeviceLabels = []
  const resS3Jp = evaluateReport(s3Jp)
  assertTransparentScore(resS3Jp)
  assert.equal(findItem(resS3Jp, 'iso-lang')?.status, 'fail')
  assert.equal(findItem(resS3Jp, 'iso-lang')?.severity, 'P1')
  assert.equal(resS3Jp.score, 20)
  assert.equal(resS3Jp.scoreTier, 'red')

  // Offline mode on-demand network probe failing (no IP returned) -> net-ip P0 (-70) = 30 (red).
  const s2FailedNet = baseInput()
  s2FailedNet.context.mode = 'offline-privacy'
  s2FailedNet.network.skippedOffline = false
  s2FailedNet.network.echoAvailable = false
  s2FailedNet.network.ip = ''
  s2FailedNet.network.country = ''
  s2FailedNet.network.errors = ['cdn-cgi/trace: Failed to fetch']
  s2FailedNet.webrtc.skippedOffline = false
  s2FailedNet.webrtc.srflxIPs = []
  s2FailedNet.webrtc.timedOut = true
  const resS2Failed = evaluateReport(s2FailedNet)
  assertTransparentScore(resS2Failed)
  assert.equal(resS2Failed.score, 30)
  assert.equal(resS2Failed.scoreTier, 'red')
  assert.match(resS2Failed.verdictZh, /出口网络不可达/)
  assert.match(resS2Failed.verdictEn, /Exit network unreachable/)

  // S4: WebRTC public IP leak over proxy (including udp=direct) -> P0 (-45) = 55 (orange).
  const s4 = baseInput()
  s4.context.expected.webrtcUdpMode = 'direct'
  s4.context.expected.webrtcPolicy = ''
  s4.webrtc.srflxIPs = ['203.0.113.99']
  const resS4 = evaluateReport(s4)
  assertTransparentScore(resS4)
  assert.equal(resS4.score, 55)
  assert.equal(resS4.scoreTier, 'orange')
  assert.equal(resS4.overallStatus, 'fail')

  // S4b: Bound US profile with SG exit (country drift -8 + cross-country timezone -22) -> 70 (yellow).
  const s4Geo = baseInput()
  s4Geo.network.country = 'SG'
  s4Geo.network.timezone = 'Asia/Singapore'
  const resS4Geo = evaluateReport(s4Geo)
  assertTransparentScore(resS4Geo)
  assert.equal(resS4Geo.score, 70)
  assert.equal(resS4Geo.scoreTier, 'yellow')

  // S5: Dead proxy (online, !network.ip) -> net-ip P0 (-70) = 30 (red), net-errors info (no double deduction), clear verdict.
  const s5 = baseInput()
  s5.network.echoAvailable = false
  s5.network.ip = ''
  s5.network.country = ''
  s5.network.timezone = ''
  s5.network.errors = ['echo: AbortError', 'cdn-cgi/trace: Failed to fetch']
  s5.webrtc.srflxIPs = []
  s5.webrtc.timedOut = true
  const resS5 = evaluateReport(s5)
  assertTransparentScore(resS5)
  assert.equal(findItem(resS5, 'net-ip')?.status, 'fail')
  assert.equal(findItem(resS5, 'net-ip')?.severity, 'P0')
  assert.equal(findItem(resS5, 'net-errors')?.status, 'info')
  assert.equal(resS5.score, 30)
  assert.equal(resS5.scoreTier, 'red')
  assert.match(resS5.verdictZh, /出口网络不可达/)
  assert.match(resS5.verdictEn, /Exit network unreachable/)

  // S6: Headless bot (webdriver -38 + HeadlessChrome -36 + SwiftShader -22) -> 100 - 96 = 4 (red);
  // standalone webdriver -> 62 (orange), standalone headlessUA -> 64 (orange).
  const s6 = baseInput()
  s6.rendering.automation!.webdriver = true
  s6.rendering.automation!.headlessUA = true
  s6.rendering.webglRenderer = 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)'
  s6.rendering.webgpuSupported = false
  const resS6 = evaluateReport(s6)
  assertTransparentScore(resS6)
  assert.equal(findItem(resS6, 'ren-automation')?.status, 'fail')
  assert.equal(findItem(resS6, 'ren-webgl')?.status, 'fail')
  assert.equal(findItem(resS6, 'ren-webgl')?.bucket, 'gpu')
  assert.equal(resS6.score, 4)
  assert.equal(resS6.scoreTier, 'red')

  const s6Wd = baseInput()
  s6Wd.rendering.automation!.webdriver = true
  const resS6Wd = evaluateReport(s6Wd)
  assertTransparentScore(resS6Wd)
  assert.equal(resS6Wd.score, 62)
  assert.equal(resS6Wd.scoreTier, 'orange')

  const s6Hl = baseInput()
  s6Hl.rendering.automation!.headlessUA = true
  const resS6Hl = evaluateReport(s6Hl)
  assertTransparentScore(resS6Hl)
  assert.equal(resS6Hl.score, 64)
  assert.equal(resS6Hl.scoreTier, 'orange')

  // S7: Date.getTimezoneOffset() conflicts with Intl timezone -> P0 (-40) = 60 (orange).
  const s7 = baseInput()
  s7.hostIsolation.timezoneOffsetMinutes = -480
  s7.hostIsolation.intlExpectedOffsetMinutes = 300
  const resS7 = evaluateReport(s7)
  assertTransparentScore(resS7)
  assert.equal(resS7.score, 60)
  assert.equal(resS7.scoreTier, 'orange')

  // S8a: Same-country timezone offset (America/New_York vs America/Los_Angeles) -> P2 (-8) = 92 (green notice).
  const s8Same = baseInput()
  s8Same.network.country = 'US'
  s8Same.network.timezone = 'America/Los_Angeles'
  const resS8Same = evaluateReport(s8Same)
  assertTransparentScore(resS8Same)
  assert.equal(findItem(resS8Same, 'iso-tz')?.status, 'warn')
  assert.equal(findItem(resS8Same, 'iso-tz')?.severity, 'P2')
  assert.equal(resS8Same.score, 92)
  assert.equal(resS8Same.scoreTier, 'green')
  assert.match(resS8Same.verdictEn, /1 notice/)

  // S8b: Cross-country timezone mismatch (US vs SG) -> P1 fail (-22) = 78 (yellow).
  const s8Cross = baseInput()
  s8Cross.context.proxy.expectedCountry = ''
  s8Cross.network.country = 'SG'
  s8Cross.network.timezone = 'Asia/Singapore'
  const resS8Cross = evaluateReport(s8Cross)
  assertTransparentScore(resS8Cross)
  assert.equal(findItem(resS8Cross, 'iso-tz')?.status, 'fail')
  assert.equal(findItem(resS8Cross, 'iso-tz')?.severity, 'P1')
  assert.equal(resS8Cross.score, 78)
  assert.equal(resS8Cross.scoreTier, 'yellow')
  assert.match(resS8Cross.verdictEn, /1 consistency risk/)

  // S9: GPU vendor mismatch (P1 -22 -> 78 yellow), cross-bucket P1 + Canvas jitter (100 - 44 = 56 orange),
  // same-bucket render jitter (Canvas -22 + Audio -7 = 71 yellow).
  const s9Gpu = baseInput()
  s9Gpu.rendering.webgpuVendor = 'nvidia'
  const resS9Gpu = evaluateReport(s9Gpu)
  assertTransparentScore(resS9Gpu)
  assert.equal(resS9Gpu.score, 78)
  assert.equal(resS9Gpu.scoreTier, 'yellow')

  const s9Cross = baseInput()
  s9Cross.rendering.webgpuVendor = 'nvidia'
  s9Cross.rendering.canvasStable = false
  s9Cross.rendering.canvasHash2 = 'zzzz'
  const resS9Cross = evaluateReport(s9Cross)
  assertTransparentScore(resS9Cross)
  assert.equal(resS9Cross.score, 56)
  assert.equal(resS9Cross.scoreTier, 'orange')

  const s9Same = baseInput()
  s9Same.rendering.canvasStable = false
  s9Same.rendering.canvasHash2 = 'zzzz'
  s9Same.rendering.audioStable = false
  s9Same.rendering.audioHash2 = 'yyyy'
  const resS9Same = evaluateReport(s9Same)
  assertTransparentScore(resS9Same)
  assert.equal(resS9Same.score, 71)
  assert.equal(resS9Same.scoreTier, 'yellow')

  // S10: 3 Workers mismatching main thread -> P1 workers bucket (-22, -7, -7 = -36) -> 100 - 36 = 64 (orange).
  const s10 = baseInput()
  s10.workers.dedicated.timeZone = 'Asia/Shanghai'
  s10.workers.shared.timeZone = 'Asia/Shanghai'
  s10.workers.service.timeZone = 'Asia/Shanghai'
  const resS10 = evaluateReport(s10)
  assertTransparentScore(resS10)
  assert.equal(resS10.score, 64)
  assert.equal(resS10.scoreTier, 'orange')

  // S11: host-os monotonic ladder (TTS + FOD share root-cause bucket 'host-os'):
  // 100 (clean) > 92 (1-2 FOD -8) > 90 (4 FOD -10) > 84 (TTS -16) > 80 (TTS -16 + 2 FOD -4) > 78 (TTS -16 + 4 FOD -6)
  const s11Fod2 = baseInput()
  s11Fod2.hostIsolation.fodDetectedFonts = ['SimHei', 'KaiTi']
  const resS11Fod2 = evaluateReport(s11Fod2)
  assertTransparentScore(resS11Fod2)
  assert.equal(resS11Fod2.score, 92)
  assert.equal(resS11Fod2.scoreTier, 'green')

  const s11Fod4 = baseInput()
  s11Fod4.hostIsolation.fodDetectedFonts = ['SimHei', 'FangSong', 'KaiTi', 'DengXian']
  const resS11Fod4 = evaluateReport(s11Fod4)
  assertTransparentScore(resS11Fod4)
  assert.equal(resS11Fod4.score, 90)
  assert.equal(resS11Fod4.scoreTier, 'green')

  const s11Tts = baseInput()
  s11Tts.hostIsolation.ttsTotalCount = 3
  s11Tts.hostIsolation.ttsCloudCount = 0
  s11Tts.hostIsolation.ttsLocalVoices = [
    { name: 'Microsoft Huihui', lang: 'zh-CN', localService: true, default: false },
    { name: 'Microsoft Kangkang', lang: 'zh-CN', localService: true, default: false },
    { name: 'Microsoft Yaoyao', lang: 'zh-CN', localService: true, default: false },
  ]
  const resS11Tts = evaluateReport(s11Tts)
  assertTransparentScore(resS11Tts)
  assert.equal(resS11Tts.score, 84)
  assert.equal(resS11Tts.scoreTier, 'yellow')

  const s11TtsFod2 = structuredClone(s11Tts)
  s11TtsFod2.hostIsolation.fodDetectedFonts = ['SimHei', 'KaiTi']
  const resS11TtsFod2 = evaluateReport(s11TtsFod2)
  assertTransparentScore(resS11TtsFod2)
  assert.equal(resS11TtsFod2.score, 80)
  assert.equal(resS11TtsFod2.scoreTier, 'yellow')

  // Exact user screenshot regression: 22 passing core items + 3 leaked zh-CN TTS + 4/17 East Asian FOD fonts => 78 (strict yellow).
  const userScreenshot = structuredClone(s11Tts)
  userScreenshot.hostIsolation.fodDetectedFonts = ['SimHei', 'FangSong', 'KaiTi', 'DengXian']
  const resUser = evaluateReport(userScreenshot)
  assertTransparentScore(resUser)
  assert.equal(resUser.score, 78)
  assert.equal(resUser.scoreTier, 'yellow')
  assert.equal(resUser.overallStatus, 'warn')
  assert.equal(resUser.deductions.length, 2)
  assert.equal(resUser.deductions[0].itemId, 'iso-tts')
  assert.equal(resUser.deductions[0].points, 16)
  assert.equal(resUser.deductions[1].itemId, 'iso-fonts')
  assert.equal(resUser.deductions[1].points, 6)
  assert.equal(resUser.deductions[1].sameBucket, true)
  assert.match(resUser.verdictEn, /1 consistency risk and 1 warning/)
  assert.match(resUser.verdictZh, /1 项一致性风险与 1 项警告/)
  assert.ok(100 > resS11Fod2.score && resS11Fod2.score > resS11Fod4.score && resS11Fod4.score > resS11Tts.score && resS11Tts.score > resS11TtsFod2.score && resS11TtsFod2.score > resUser.score)

  const s11CountryDrift = baseInput()
  s11CountryDrift.network.country = 'CA'
  s11CountryDrift.network.timezone = 'America/New_York'
  const resS11CountryDrift = evaluateReport(s11CountryDrift)
  assertTransparentScore(resS11CountryDrift)
  assert.equal(findItem(resS11CountryDrift, 'net-ip')?.status, 'warn')
  assert.equal(findItem(resS11CountryDrift, 'net-ip')?.severity, 'P2')
  assert.equal(resS11CountryDrift.score, 92)
  assert.equal(resS11CountryDrift.scoreTier, 'green')

  // S12: P3 zoom DPR hint (-3 -> 97 green).
  const s12 = baseInput()
  s12.context.expected.deviceScaleFactor = '1.5'
  s12.rendering.devicePixelRatio = 1.65
  const resS12 = evaluateReport(s12)
  assertTransparentScore(resS12)
  assert.equal(resS12.score, 97)
  assert.equal(resS12.scoreTier, 'green')
  assert.equal(resS12.overallStatus, 'pass')
  assert.equal(findItem(resS12, 'ren-screen')?.status, 'warn')
  assert.equal(findItem(resS12, 'ren-screen')?.severity, 'P3')

  // S13: Native Chinese direct connection (CN IP + zh-CN) -> 100 green, ZERO false positives!
  const s13 = standaloneChineseHostInput('CN', 'Asia/Shanghai')
  const resS13 = evaluateReport(s13)
  assertTransparentScore(resS13)
  assert.equal(resS13.score, 100)
  assert.equal(resS13.scoreTier, 'green')
  assert.equal(resS13.overallStatus, 'pass')
  assert.equal(resS13.counts.fail, 0)
  assert.equal(resS13.counts.warn, 0)
  assert.equal(resS13.derived.ttsLeakedVoices.length, 0)
  assert.equal(resS13.derived.fodLeakedFonts.length, 0)
})

test('strict monotonicity from pure 100-point baseline: fixing any issue raises score', () => {
  const broken = baseInput()
  broken.rendering.webgpuVendor = 'nvidia' // gpu P1 -22
  broken.rendering.canvasStable = false
  broken.rendering.canvasHash2 = 'bad' // render P1 -22
  broken.workers.dedicated.timeZone = 'Asia/Shanghai' // workers P1 -22
  broken.webrtc.rawHostIPs = ['192.168.1.5'] // rtc-host P1 -22
  broken.network.headers['sec-ch-ua-platform'] = '"macOS"' // headers P1 -22

  const r5 = evaluateReport(broken)
  assertTransparentScore(r5)
  assert.equal(r5.score, 0) // 100 - 110 floored at 0 (red)
  assert.equal(r5.scoreCapped, true)

  broken.network.headers['sec-ch-ua-platform'] = '"Windows"'
  const r4 = evaluateReport(broken)
  assertTransparentScore(r4)
  assert.equal(r4.score, 12) // 100 - 88 = 12 (red)

  broken.webrtc.rawHostIPs = []
  const r3 = evaluateReport(broken)
  assertTransparentScore(r3)
  assert.equal(r3.score, 34) // 100 - 66 = 34 (red)

  broken.workers.dedicated.timeZone = 'America/New_York'
  const r2 = evaluateReport(broken)
  assertTransparentScore(r2)
  assert.equal(r2.score, 56) // 100 - 44 = 56 (orange)

  broken.rendering.canvasStable = true
  broken.rendering.canvasHash2 = broken.rendering.canvasHash1
  const r1 = evaluateReport(broken)
  assertTransparentScore(r1)
  assert.equal(r1.score, 78) // 100 - 22 = 78 (yellow)

  broken.rendering.webgpuVendor = 'intel'
  const r0 = evaluateReport(broken)
  assertTransparentScore(r0)
  assert.equal(r0.score, 100) // green

  assert.ok(r5.score < r4.score && r4.score < r3.score && r3.score < r2.score && r2.score < r1.score && r1.score < r0.score)
})

test('HTTP User-Agent distinguishes light diff (P2 -8 -> 92) from cross-OS/browser contradiction (P1 -22 -> 78) and WebRTC rtc-host is P1', () => {
  const lightUa = baseInput()
  lightUa.network.headers['user-agent'] = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/160.0.7000.12'
  lightUa.rendering.userAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/160.0.0.0'
  lightUa.workers.main.userAgent = lightUa.rendering.userAgent
  lightUa.workers.dedicated.userAgent = lightUa.rendering.userAgent
  lightUa.workers.shared.userAgent = lightUa.rendering.userAgent
  lightUa.workers.service.userAgent = lightUa.rendering.userAgent
  const lightRes = evaluateReport(lightUa)
  assertTransparentScore(lightRes)
  assert.equal(findItem(lightRes, 'hdr-ua')?.status, 'warn')
  assert.equal(findItem(lightRes, 'hdr-ua')?.severity, 'P2')
  assert.equal(lightRes.score, 92)

  const severeUa = baseInput()
  severeUa.network.headers['user-agent'] = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Firefox/135.0'
  const severeRes = evaluateReport(severeUa)
  assertTransparentScore(severeRes)
  assert.equal(findItem(severeRes, 'hdr-ua')?.status, 'fail')
  assert.equal(findItem(severeRes, 'hdr-ua')?.severity, 'P1')
  assert.equal(severeRes.score, 78)

  const lanLeak = baseInput()
  lanLeak.webrtc.rawHostIPs = ['192.168.1.5']
  const lanRes = evaluateReport(lanLeak)
  assertTransparentScore(lanRes)
  assert.equal(findItem(lanRes, 'rtc-host')?.status, 'fail')
  assert.equal(findItem(lanRes, 'rtc-host')?.severity, 'P1')
  assert.equal(lanRes.score, 78)
})

test('explicit 6-dimension coverage: online 6/6, offline 3/6, on-demand 5/6, dead proxy 3/6', () => {
  // Online: 6/6
  assert.equal(evaluateReport(baseInput()).coverage.covered, 6)

  // Offline local: 3/6
  const offline = baseInput()
  offline.context.mode = 'offline-privacy'
  offline.network.skippedOffline = true
  offline.network.echoAvailable = false
  offline.network.ip = ''
  offline.webrtc.skippedOffline = true
  offline.workers.shared = { ...offline.workers.shared, available: false, skippedReason: 'offline-null-origin' }
  offline.workers.service = { ...offline.workers.service, available: false, skippedReason: 'offline-null-origin' }
  const offlineRes = evaluateReport(offline)
  assert.equal(offlineRes.coverage.covered, 3)
  assert.equal(offlineRes.overallStatus, 'pass')
  assert.equal(offlineRes.layers.find((l) => l.id === 'network')?.summaryStatus, 'skip')

  // Offline + on-demand network (no /api/echo): 5/6
  const onDemand = baseInput()
  onDemand.context.mode = 'offline-privacy'
  onDemand.network.skippedOffline = false
  onDemand.network.echoAvailable = false
  onDemand.network.source = 'cloudflare-trace+ipinfo'
  onDemand.webrtc.skippedOffline = false
  const onDemandRes = evaluateReport(onDemand)
  assert.equal(onDemandRes.coverage.covered, 5)
  assert.match(onDemandRes.verdictZh, /5\/6/)
  assert.match(onDemandRes.verdictEn, /5\/6/)

  // Dead proxy (online, network failed, no exit IP): 3/6
  const deadProxy = baseInput()
  deadProxy.network.echoAvailable = false
  deadProxy.network.ip = ''
  deadProxy.network.country = ''
  deadProxy.network.errors = ['echo: AbortError', 'cdn-cgi/trace: Failed to fetch']
  deadProxy.webrtc.srflxIPs = []
  deadProxy.webrtc.timedOut = true
  const deadRes = evaluateReport(deadProxy)
  assert.equal(deadRes.coverage.covered, 3)
})

test('language-specific zh/ja/ko East Asian isolation catches Chinese leak on Japanese profile and Korean FOD fonts', () => {
  const jp = baseInput()
  jp.context.expected.language = 'ja-JP'
  jp.context.expected.acceptLanguage = 'ja-JP,ja'
  jp.context.expected.timezone = 'Asia/Tokyo'
  jp.context.proxy.expectedCountry = 'JP'
  jp.network.country = 'JP'
  jp.network.timezone = 'Asia/Tokyo'
  jp.network.headers['accept-language'] = 'ja-JP,ja;q=0.9'
  jp.hostIsolation.navigatorLanguage = 'ja-JP'
  jp.hostIsolation.navigatorLanguages = ['ja-JP', 'ja']
  jp.hostIsolation.intlDateTimeLocale = 'ja-JP'
  jp.hostIsolation.intlNumberLocale = 'ja-JP'
  jp.hostIsolation.intlRelativeLocale = 'ja-JP'
  jp.hostIsolation.intlTimeZone = 'Asia/Tokyo'
  jp.hostIsolation.timezoneOffsetMinutes = -540
  jp.hostIsolation.intlExpectedOffsetMinutes = -540
  jp.hostIsolation.dateString = 'Sun Dec 20 2026 21:00:00 GMT+0900 (Japan Standard Time)'
  jp.workers.main.language = 'ja-JP'
  jp.workers.main.languages = ['ja-JP', 'ja']
  jp.workers.main.timeZone = 'Asia/Tokyo'
  jp.workers.dedicated = { ...jp.workers.main, context: 'dedicated-worker' }
  jp.workers.shared = { ...jp.workers.main, context: 'shared-worker' }
  jp.workers.service = { ...jp.workers.main, context: 'service-worker' }

  // Japanese TTS + Japanese FOD font (Meiryo) are ALLOWED; Chinese TTS + Chinese/Korean FOD fonts are LEAKS!
  jp.hostIsolation.ttsTotalCount = 3
  jp.hostIsolation.ttsCloudCount = 0
  jp.hostIsolation.ttsLocalVoices = [
    { name: 'Microsoft Haruka', lang: 'ja-JP', localService: true, default: true },
    { name: 'Microsoft Huihui', lang: 'zh-CN', localService: true, default: false },
  ]
  jp.hostIsolation.fodDetectedFonts = ['Meiryo', 'SimHei', 'Batang']

  const res = evaluateReport(jp)
  assert.equal(res.derived.ttsLeakedVoices.length, 1)
  assert.equal(res.derived.ttsLeakedVoices[0].lang, 'zh-CN')
  assert.equal(findItem(res, 'iso-tts')?.status, 'fail')
  assert.deepEqual(res.derived.fodLeakedFonts, ['SimHei', 'Batang'])
  assert.equal(findItem(res, 'iso-fonts')?.status, 'warn')
})

test('TTS 0 total voices reports info (never falsely passes)', () => {
  const input = baseInput()
  input.hostIsolation.ttsTotalCount = 0
  input.hostIsolation.ttsLocalVoices = []
  input.hostIsolation.ttsCloudCount = 0
  const res = evaluateReport(input)
  assert.equal(findItem(res, 'iso-tts')?.status, 'info')
})

test('WebRTC: misconfigured udp=direct leaking public IP is P0 fail, direct:// passes cleanly, error is warn, relayIPs handled', () => {
  // 1) Proxy + udp=direct leaking real public IP -> P0 fail!
  const udpDirectLeak = baseInput()
  udpDirectLeak.context.expected.webrtcUdpMode = 'direct'
  udpDirectLeak.context.expected.webrtcPolicy = ''
  udpDirectLeak.webrtc.srflxIPs = ['203.0.113.88']
  const leakRes = evaluateReport(udpDirectLeak)
  assert.equal(findItem(leakRes, 'rtc-srflx')?.status, 'fail')
  assert.equal(leakRes.scoreTier, 'orange')
  assert.equal(leakRes.score, 55)

  // 2) Direct proxy (direct://) where srflx === exit IP -> pass (no false warn!)
  const directOk = baseInput()
  directOk.context.proxy.direct = true
  directOk.webrtc.srflxIPs = ['198.51.100.10']
  const directRes = evaluateReport(directOk)
  assert.equal(findItem(directRes, 'rtc-srflx')?.status, 'pass')

  // 3) WebRTC probe error -> warn (never pass!)
  const rtcErr = baseInput()
  rtcErr.webrtc.srflxIPs = []
  rtcErr.webrtc.error = 'ICE failed'
  const errRes = evaluateReport(rtcErr)
  assert.equal(findItem(errRes, 'rtc-host')?.status, 'warn')
  assert.equal(findItem(errRes, 'rtc-srflx')?.status, 'warn')

  // 4) relayIPs exposed -> rtc-relay item surfaced cleanly
  const withRelay = baseInput()
  withRelay.webrtc.relayIPs = ['192.0.2.55']
  const relayRes = evaluateReport(withRelay)
  assert.equal(findItem(relayRes, 'rtc-relay')?.actual, '192.0.2.55')
})

test('iso-tz checks Date.getTimezoneOffset(), distinguishes same-country vs cross-country exit timezone, and iso-intl catches China Standard Time + DT/Num/Rel mismatch', () => {
  // 1a) expected.timezone matches browser, live exit IP timezone differs in SAME country (NY vs LA) -> warn P2!
  const exitSameCountry = baseInput()
  exitSameCountry.network.timezone = 'America/Los_Angeles'
  const exitSameRes = evaluateReport(exitSameCountry)
  assert.equal(findItem(exitSameRes, 'iso-tz')?.status, 'warn')
  assert.equal(findItem(exitSameRes, 'iso-tz')?.severity, 'P2')
  assert.equal(exitSameRes.score, 92)

  // 1b) expected.timezone matches browser, live exit IP timezone differs ACROSS countries (US vs SG) -> fail P1!
  const exitCrossCountry = baseInput()
  exitCrossCountry.context.proxy.expectedCountry = ''
  exitCrossCountry.network.country = 'SG'
  exitCrossCountry.network.timezone = 'Asia/Singapore'
  const exitCrossRes = evaluateReport(exitCrossCountry)
  assert.equal(findItem(exitCrossRes, 'iso-tz')?.status, 'fail')
  assert.equal(findItem(exitCrossRes, 'iso-tz')?.severity, 'P1')
  assert.equal(exitCrossRes.score, 78)

  // 2) Date.getTimezoneOffset() disagrees with Intl timezone -> fail P0!
  const offsetBad = baseInput()
  offsetBad.hostIsolation.timezoneOffsetMinutes = -480
  offsetBad.hostIsolation.intlExpectedOffsetMinutes = 300
  const offsetRes = evaluateReport(offsetBad)
  assert.equal(findItem(offsetRes, 'iso-tz')?.status, 'fail')
  assert.equal(offsetRes.scoreTier, 'orange')
  assert.equal(offsetRes.score, 60)

  // 3) English "China Standard Time" in Date.toString() on US profile -> fail P1!
  const cstLeak = baseInput()
  cstLeak.hostIsolation.dateString = 'Sun Dec 20 2026 20:00:00 GMT+0800 (China Standard Time)'
  const cstRes = evaluateReport(cstLeak)
  assert.equal(findItem(cstRes, 'iso-intl')?.status, 'fail')
  assert.equal(findItem(cstRes, 'iso-intl')?.severity, 'P1')

  // 4) Intl.NumberFormat mismatches target language -> fail P1!
  const numBad = baseInput()
  numBad.hostIsolation.intlNumberLocale = 'de-DE'
  const numRes = evaluateReport(numBad)
  assert.equal(findItem(numRes, 'iso-intl')?.status, 'fail')
  assert.equal(findItem(numRes, 'iso-intl')?.severity, 'P1')
})

test('regional subtag mismatch, navigator.languages residual, automation signals, worker languages/deviceMemory, screen geometry, and high-entropy CH cross-check', () => {
  // Regional subtag en-GB vs en-US -> warn (not pass!)
  const regionDiff = baseInput()
  regionDiff.hostIsolation.navigatorLanguage = 'en-GB'
  regionDiff.hostIsolation.navigatorLanguages = ['en-GB', 'en']
  assert.equal(findItem(evaluateReport(regionDiff), 'iso-lang')?.status, 'warn')

  // navigator.languages retains zh-CN on en-US -> fail P0!
  const navResidual = baseInput()
  navResidual.hostIsolation.navigatorLanguages = ['en-US', 'en', 'zh-CN']
  assert.equal(findItem(evaluateReport(navResidual), 'iso-lang')?.status, 'fail')

  // Automation webdriver -> fail P0 (-38 -> 62 orange)!
  const bot = baseInput()
  bot.rendering.automation!.webdriver = true
  const botRes = evaluateReport(bot)
  assert.equal(findItem(botRes, 'ren-automation')?.status, 'fail')
  assert.equal(botRes.score, 62)
  assert.equal(botRes.scoreTier, 'orange')

  // Worker languages & deviceMemory mismatch -> fail P1 (-22 - 7 = 71 yellow)!
  const wrkDiff = baseInput()
  wrkDiff.workers.dedicated.languages = ['en-US', 'zh-CN']
  wrkDiff.workers.shared.deviceMemory = 4
  const wrkRes = evaluateReport(wrkDiff)
  assert.equal(findItem(wrkRes, 'wrk-dedicated')?.status, 'fail')
  assert.equal(findItem(wrkRes, 'wrk-shared')?.status, 'fail')

  // Impossible screen geometry (availWidth > screenWidth) -> fail P1 (-22 -> 78 yellow)!
  const geomBad = baseInput()
  geomBad.rendering.availWidth = 2560
  const geomRes = evaluateReport(geomBad)
  assert.equal(findItem(geomRes, 'ren-screen')?.status, 'fail')
  assert.equal(geomRes.score, 78)
  assert.equal(geomRes.scoreTier, 'yellow')

  // High-entropy CH bitness mismatch -> fail P1!
  const chBad = baseInput()
  chBad.network.headers['sec-ch-ua-bitness'] = '"32"'
  const chRes = evaluateReport(chBad)
  assert.equal(findItem(chRes, 'hdr-ch-high')?.status, 'fail')

  // Canvas measureText anomaly -> iso-fonts fail P1!
  const mtBad = baseInput()
  mtBad.hostIsolation.measureTextAnomalous = true
  mtBad.hostIsolation.measureTextAnomalyReason = 'measureText returned invalid width (-4)'
  const mtRes = evaluateReport(mtBad)
  assert.equal(findItem(mtRes, 'iso-fonts')?.status, 'fail')
})

test('English mode output contains zero hardcoded CJK characters across online, offline, error, and leak scenarios', () => {
  const scenarios: EvaluationInput[] = [baseInput()]

  const offline = baseInput()
  offline.context.mode = 'offline-privacy'
  offline.network.skippedOffline = true
  offline.webrtc.skippedOffline = true
  offline.workers.shared.available = false
  offline.workers.shared.skippedReason = 'offline-null-origin'
  offline.workers.service.available = false
  offline.workers.service.skippedReason = 'offline-null-origin'
  scenarios.push(offline)

  const multiFail = baseInput()
  multiFail.webrtc.rawHostIPs = ['192.168.1.2']
  multiFail.webrtc.srflxIPs = ['203.0.113.99']
  multiFail.webrtc.relayIPs = ['192.0.2.5']
  multiFail.hostIsolation.ttsTotalCount = 1
  multiFail.hostIsolation.ttsLocalVoices = [{ name: 'Voice', lang: 'zh-CN', localService: true, default: false }]
  multiFail.hostIsolation.fodDetectedFonts = ['SimHei']
  multiFail.rendering.automation!.webdriver = true
  multiFail.rendering.canvasStable = false
  multiFail.rendering.webglPixelsStable = false
  multiFail.rendering.audioStable = false
  multiFail.rendering.webgpuTimedOut = true
  multiFail.rendering.webgpuSupported = false
  multiFail.rendering.clientRectsDistorted = true
  multiFail.workers.dedicated.timeZone = 'Asia/Shanghai'
  multiFail.storage.baseline = {
    savedAt: '2026-12-20T00:00:00Z',
    canvasHash: 'old',
    webglHash: 'old',
    audioHash: 'old',
    webglRenderer: 'old',
    intlTimeZone: 'UTC',
    navigatorLanguage: 'en-US',
    hardwareConcurrency: 4,
    devicePixelRatio: 1,
    fodDetectedFonts: [],
    exitCountry: 'US',
  }
  multiFail.storage.diffs = [{ field: 'Canvas Hash', previous: 'old', current: 'new' }]
  scenarios.push(multiFail)

  const pending = baseInput()
  pending.probing = { network: true, webrtc: true, webgpu: true }
  scenarios.push(pending)

  const deadProxy = baseInput()
  deadProxy.network.echoAvailable = false
  deadProxy.network.ip = ''
  deadProxy.network.country = ''
  deadProxy.network.errors = ['echo: AbortError']
  deadProxy.webrtc.srflxIPs = []
  deadProxy.webrtc.timedOut = true
  scenarios.push(deadProxy)

  const s3EnCheck = standaloneChineseHostInput('US', 'America/New_York')
  s3EnCheck.hostIsolation.dateString = 'Sun Dec 20 2026 20:00:00 GMT+0800 (China Standard Time)'
  s3EnCheck.hostIsolation.mediaDeviceLabels = ['Microphone (USB)']
  s3EnCheck.hostIsolation.mediaLabelHasCJK = false
  scenarios.push(s3EnCheck)

  const swiftShaderBot = baseInput()
  swiftShaderBot.rendering.automation!.webdriver = true
  swiftShaderBot.rendering.automation!.headlessUA = true
  swiftShaderBot.rendering.webglRenderer = 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device), SwiftShader driver)'
  swiftShaderBot.rendering.webgpuSupported = false
  scenarios.push(swiftShaderBot)

  for (const input of scenarios) {
    const res = evaluateReport(input)
    assert.equal(CJK_REGEX.test(res.verdictEn), false, `CJK leaked in verdictEn: ${res.verdictEn}`)
    for (const dim of res.coverage.dimensions) {
      assert.equal(CJK_REGEX.test(dim.labelEn), false, `CJK leaked in coverage dim: ${dim.labelEn}`)
    }
    for (const layer of res.layers) {
      assert.equal(CJK_REGEX.test(layer.titleEn), false, `CJK leaked in layer.titleEn: ${layer.titleEn}`)
      for (const item of layer.items) {
        const displayedActualEn = item.actualEn || item.actual
        const displayedExpectedEn = item.expectedEn || item.expected || ''
        const displayedNoteEn = item.detailEn || ''
        assert.equal(CJK_REGEX.test(item.labelEn), false, `CJK in ${item.id}.labelEn: ${item.labelEn}`)
        assert.equal(CJK_REGEX.test(displayedActualEn), false, `CJK in ${item.id}.actualEn: ${displayedActualEn}`)
        assert.equal(CJK_REGEX.test(displayedExpectedEn), false, `CJK in ${item.id}.expectedEn: ${displayedExpectedEn}`)
        assert.equal(CJK_REGEX.test(displayedNoteEn), false, `CJK in ${item.id}.detailEn: ${displayedNoteEn}`)
      }
    }
  }
})

test('WebRTC dual-stack IPv4/IPv6 handling, IPv6 case-insensitivity, and stalled ICE coverage', () => {
  // 1) IPv6 uppercase vs lowercase matches cleanly.
  const v6Case = baseInput()
  v6Case.network.ip = '2001:DB8::1'
  v6Case.webrtc.srflxIPs = ['2001:db8::1']
  assert.equal(findItem(evaluateReport(v6Case), 'rtc-srflx')?.status, 'pass')

  // 2) direct:// with IPv6 exit and IPv4 srflx passes without false proxy-bypass P0.
  const directDual = baseInput()
  directDual.context.proxy.direct = true
  directDual.network.ip = '2409:8a00:1234::1'
  directDual.webrtc.srflxIPs = ['114.222.1.2']
  const directDualRes = evaluateReport(directDual)
  assert.equal(findItem(directDualRes, 'rtc-srflx')?.status, 'pass')
  assert.equal(directDualRes.scoreTier, 'green')

  // 3) Configured proxy with IPv4 exit leaking IPv6 srflx stays strict P0 fail!
  const proxyV6Leak = baseInput()
  proxyV6Leak.context.proxy.configured = true
  proxyV6Leak.context.proxy.direct = false
  proxyV6Leak.network.ip = '198.51.100.10'
  proxyV6Leak.webrtc.srflxIPs = ['2409:8a00:1234::1']
  const proxyV6Res = evaluateReport(proxyV6Leak)
  assert.equal(findItem(proxyV6Res, 'rtc-srflx')?.status, 'fail')
  assert.equal(proxyV6Res.score, 55)
  assert.equal(proxyV6Res.scoreTier, 'orange')

  // 4) Standalone dual-stack (IPv6 exit vs IPv4 srflx) is P2 warn (-8 -> 92 green),
  //    while standalone same-family mismatch stays P0 fail (-45 -> 55 orange)!
  const standaloneDual = baseInput()
  standaloneDual.context.standalone = true
  standaloneDual.context.proxy = { configured: false, direct: false }
  standaloneDual.network.ip = '2409:8a00:1234::1'
  standaloneDual.webrtc.srflxIPs = ['114.222.1.2']
  const standaloneDualRes = evaluateReport(standaloneDual)
  assert.equal(findItem(standaloneDualRes, 'rtc-srflx')?.status, 'warn')
  assert.equal(standaloneDualRes.score, 92)
  assert.equal(standaloneDualRes.scoreTier, 'green')

  const standaloneV4Leak = baseInput()
  standaloneV4Leak.context.standalone = true
  standaloneV4Leak.context.proxy = { configured: false, direct: false }
  standaloneV4Leak.network.ip = '198.51.100.10'
  standaloneV4Leak.webrtc.srflxIPs = ['203.0.113.55']
  const standaloneV4Res = evaluateReport(standaloneV4Leak)
  assert.equal(findItem(standaloneV4Res, 'rtc-srflx')?.status, 'fail')
  assert.equal(standaloneV4Res.score, 55)
  assert.equal(standaloneV4Res.scoreTier, 'orange')

  // 5) Stalled ICE gather (timedOut + state=new) is excluded from covered dimensions.
  const stalledRtc = baseInput()
  stalledRtc.webrtc.srflxIPs = []
  stalledRtc.webrtc.timedOut = true
  stalledRtc.webrtc.gatherState = 'new'
  const stalledRes = evaluateReport(stalledRtc)
  assert.equal(stalledRes.coverage.dimensions.find((d) => d.id === 'webrtc')?.covered, false)
})

test('symmetric DNT/Sec-GPC checks, asymmetric empty CH model header, measureText + DOM FOD leaks, IANA TZ aliases, and brand spoofing', () => {
  // 1) JS DNT=1 / GPC=true with absent HTTP headers triggers warn P2!
  const privMismatch = baseInput()
  privMismatch.rendering.doNotTrack = '1'
  privMismatch.rendering.globalPrivacyControl = true
  const privRes = evaluateReport(privMismatch)
  assert.equal(findItem(privRes, 'hdr-privacy')?.status, 'warn')
  assert.match(findItem(privRes, 'hdr-privacy')?.detailEn || '', /DNT.*HTTP absent/)
  assert.match(findItem(privRes, 'hdr-privacy')?.detailEn || '', /Sec-GPC.*HTTP absent/)

  // 2) HTTP Sec-CH-UA-Model: "" vs JS model: "Pixel 7" triggers hdr-ch-high fail!
  const modelDiff = baseInput()
  modelDiff.network.headers['sec-ch-ua-model'] = '""'
  modelDiff.rendering.uaData!.model = 'Pixel 7'
  assert.equal(findItem(evaluateReport(modelDiff), 'hdr-ch-high')?.status, 'fail')

  // 3) measureTextAnomalous surfaces in actual/actualEn AND preserves DOM-leaked FOD fonts!
  const mtWithDomLeak = baseInput()
  mtWithDomLeak.hostIsolation.measureTextAnomalous = true
  mtWithDomLeak.hostIsolation.measureTextAnomalyReason = 'negative width (-1)'
  mtWithDomLeak.hostIsolation.fodDetectedFonts = ['SimHei']
  const mtItem = findItem(evaluateReport(mtWithDomLeak), 'iso-fonts')
  assert.equal(mtItem?.status, 'fail')
  assert.match(mtItem?.actualEn || '', /measureText anomaly.*SimHei/)
  assert.match(mtItem?.detailEn || '', /SimHei/)

  // 4) IANA timezone legacy alias (Asia/Calcutta vs Asia/Kolkata) does not false-alarm.
  const aliasTz = baseInput()
  aliasTz.context.expected.timezone = 'Asia/Kolkata'
  aliasTz.network.timezone = 'Asia/Calcutta'
  aliasTz.hostIsolation.intlTimeZone = 'Asia/Kolkata'
  aliasTz.hostIsolation.timezoneOffsetMinutes = -330
  aliasTz.hostIsolation.intlExpectedOffsetMinutes = -330
  aliasTz.hostIsolation.dateString = 'Thu Dec 24 2026 19:00:00 GMT+0530 (India Standard Time)'
  assert.equal(findItem(evaluateReport(aliasTz), 'iso-tz')?.status, 'pass')

  // 5) FP148 expected.brand = Chrome catches Edge UA / brands rather than trivially matching "Chrome/".
  const fpEdge = baseInput()
  fpEdge.context.engineType = 'fingerprint-chromium'
  fpEdge.context.expected.brand = 'Chrome'
  fpEdge.rendering.userAgent = 'Mozilla/5.0 Chrome/148.0.0.0 Safari/537.36 Edg/148.0.0.0'
  fpEdge.rendering.uaData!.brands = [{ brand: 'Microsoft Edge', version: '148' }, { brand: 'Chromium', version: '148' }]
  assert.equal(findItem(evaluateReport(fpEdge), 'ren-ua')?.status, 'warn')
})

test('shortGpuLabel preserves Intel(R) / AMD Radeon(TM) models, parseBrowserLabel handles brands, and diffBaseline skips pending Exit Country', () => {
  assert.equal(
    shortGpuLabel('ANGLE (Intel, Intel(R) UHD Graphics 630 (0x00009BC8) Direct3D11 vs_5_0 ps_5_0, D3D11)'),
    'Intel(R) UHD Graphics 630',
  )
  assert.equal(
    shortGpuLabel('ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 (0x00002504) Direct3D11 vs_5_0 ps_5_0, D3D11)'),
    'NVIDIA GeForce RTX 3060',
  )
  assert.equal(
    shortGpuLabel('ANGLE (AMD, AMD Radeon(TM) RX 6700 XT Direct3D11 vs_5_0 ps_5_0, D3D11)'),
    'AMD Radeon(TM) RX 6700 XT',
  )
  assert.equal(
    parseBrowserLabel('Mozilla/5.0 Chrome/148.0.0.0 Safari/537.36', {
      platform: 'Windows',
      mobile: false,
      brands: [{ brand: 'HeadlessChrome', version: '148' }],
    }),
    'HeadlessChrome 148',
  )
  assert.equal(
    parseBrowserLabel('Mozilla/5.0 Chrome/148.0.0.0 Safari/537.36', {
      platform: 'Windows',
      mobile: false,
      brands: [{ brand: 'Brave', version: '148' }],
    }),
    'Brave 148',
  )

  const prev = {
    savedAt: '2026-12-20T00:00:00Z',
    canvasHash: 'a',
    webglHash: 'b',
    audioHash: 'c',
    webglRenderer: 'gpu',
    intlTimeZone: 'America/New_York',
    navigatorLanguage: 'en-US',
    hardwareConcurrency: 8,
    devicePixelRatio: 1,
    fodDetectedFonts: [],
    exitCountry: 'US',
  }
  const currPending = { ...prev, exitCountry: '' }
  assert.equal(diffBaseline(prev, currPending, { networkPending: true }).length, 0)
  assert.equal(diffBaseline(prev, currPending, { networkPending: false }).length, 1)
})

test('regression guards: SwiftShader+jitter monotonicity, dead-proxy stalled WebRTC, P3 sameBucket metadata, native CJK Date on JP profile, symmetric regional TZ', () => {
  // 1) SwiftShader + Canvas jitter + WebGL jitter must stay monotonic (56, never jump up via bucket flip).
  const swCanvas = baseInput()
  swCanvas.rendering.webglRenderer = 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device), SwiftShader driver)'
  swCanvas.rendering.webgpuSupported = false
  swCanvas.rendering.canvasStable = false
  swCanvas.rendering.canvasHash2 = 'jitter'
  const resSwCanvas = evaluateReport(swCanvas)
  assertTransparentScore(resSwCanvas)
  assert.equal(resSwCanvas.score, 56) // 100 - 22(render) - 22(gpu)

  swCanvas.rendering.webglStable = false
  swCanvas.rendering.webglHash2 = 'jitter-gl'
  const resSwBoth = evaluateReport(swCanvas)
  assertTransparentScore(resSwBoth)
  assert.equal(resSwBoth.score, 56)
  assert.ok(resSwBoth.score <= resSwCanvas.score)

  // 2) Dead proxy with stalled WebRTC (gatherState='new', timedOut=true) or fast-failing STUN stays 30 with rtc-srflx info.
  const deadStalled = baseInput()
  deadStalled.context.expected.webrtcPolicy = ''
  deadStalled.network.echoAvailable = false
  deadStalled.network.ip = ''
  deadStalled.network.country = ''
  deadStalled.network.timezone = ''
  deadStalled.network.errors = ['cdn-cgi/trace: Failed to fetch']
  deadStalled.webrtc.srflxIPs = []
  deadStalled.webrtc.timedOut = true
  deadStalled.webrtc.gatherState = 'new'
  const resDeadStalled = evaluateReport(deadStalled)
  assertTransparentScore(resDeadStalled)
  assert.equal(resDeadStalled.score, 30)
  assert.equal(findItem(resDeadStalled, 'rtc-srflx')?.status, 'info')

  deadStalled.webrtc.timedOut = false
  deadStalled.webrtc.gatherState = 'complete'
  const resDeadFast = evaluateReport(deadStalled)
  assertTransparentScore(resDeadFast)
  assert.equal(resDeadFast.score, 30)
  assert.equal(findItem(resDeadFast, 'rtc-srflx')?.status, 'info')

  // 3) P3 DPR hint sharing 'hardware' bucket with P1 CPU mismatch is NOT marked sameBucket=true and keeps full -3.
  const hwAndDpr = baseInput()
  hwAndDpr.context.engineType = 'fingerprint-chromium'
  hwAndDpr.context.expected.hardwareConcurrency = '4'
  hwAndDpr.context.expected.deviceScaleFactor = '1.5'
  hwAndDpr.rendering.hardwareConcurrency = 8
  hwAndDpr.rendering.devicePixelRatio = 1.65
  const resHwDpr = evaluateReport(hwAndDpr)
  assertTransparentScore(resHwDpr)
  const dprDeduction = resHwDpr.deductions.find((d) => d.itemId === 'ren-screen')
  assert.equal(dprDeduction?.points, 3)
  assert.equal(dprDeduction?.sameBucket, false)
  assert.equal(resHwDpr.score, 75) // 100 - 22(ren-hw) - 3(ren-screen P3)

  // 4) Native Chinese timezone string ("中国标准时间") on a Japanese profile is caught even if intlTimeZone is Asia/Shanghai.
  const jpCnDate = baseInput()
  jpCnDate.context.expected.language = 'ja-JP'
  jpCnDate.context.expected.acceptLanguage = 'ja-JP,ja'
  jpCnDate.context.expected.timezone = 'Asia/Tokyo'
  jpCnDate.context.proxy.expectedCountry = 'JP'
  jpCnDate.network.country = 'JP'
  jpCnDate.network.timezone = 'Asia/Tokyo'
  jpCnDate.network.headers['accept-language'] = 'ja-JP,ja;q=0.9'
  jpCnDate.hostIsolation.navigatorLanguage = 'ja-JP'
  jpCnDate.hostIsolation.navigatorLanguages = ['ja-JP', 'ja']
  jpCnDate.hostIsolation.intlDateTimeLocale = 'ja-JP'
  jpCnDate.hostIsolation.intlNumberLocale = 'ja-JP'
  jpCnDate.hostIsolation.intlRelativeLocale = 'ja-JP'
  jpCnDate.hostIsolation.intlTimeZone = 'Asia/Shanghai'
  jpCnDate.hostIsolation.timezoneOffsetMinutes = -480
  jpCnDate.hostIsolation.intlExpectedOffsetMinutes = -480
  jpCnDate.hostIsolation.dateString = 'Sun Dec 20 2026 20:00:00 GMT+0800 (中国标准时间)'
  jpCnDate.hostIsolation.dateStringHasCJK = true
  const resJpCnDate = evaluateReport(jpCnDate)
  assertTransparentScore(resJpCnDate)
  assert.equal(findItem(resJpCnDate, 'iso-intl')?.status, 'fail')

  // 5) Symmetric regional same-country timezone checks (Argentina Cordoba <-> Buenos Aires, US Indianapolis <-> Los Angeles).
  const arA = baseInput()
  arA.context.proxy.expectedCountry = 'AR'
  arA.context.expected.timezone = 'America/Argentina/Cordoba'
  arA.network.country = 'AR'
  arA.network.timezone = 'America/Argentina/Buenos_Aires'
  arA.hostIsolation.intlTimeZone = 'America/Argentina/Cordoba'
  arA.hostIsolation.timezoneOffsetMinutes = 180
  arA.hostIsolation.intlExpectedOffsetMinutes = 180
  arA.hostIsolation.dateString = 'Sun Dec 20 2026 09:00:00 GMT-0300 (Argentina Standard Time)'
  arA.workers.main.timeZone = 'America/Argentina/Cordoba'
  arA.workers.dedicated.timeZone = 'America/Argentina/Cordoba'
  arA.workers.shared.timeZone = 'America/Argentina/Cordoba'
  arA.workers.service.timeZone = 'America/Argentina/Cordoba'
  const resAr = evaluateReport(arA)
  assertTransparentScore(resAr)
  assert.equal(findItem(resAr, 'iso-tz')?.severity, 'P2')
  assert.equal(resAr.score, 92)

  const usInd = baseInput()
  usInd.context.expected.timezone = 'America/Indianapolis'
  usInd.network.country = 'US'
  usInd.network.timezone = 'America/Los_Angeles'
  usInd.hostIsolation.intlTimeZone = 'America/Indianapolis'
  usInd.workers.main.timeZone = 'America/Indianapolis'
  usInd.workers.dedicated.timeZone = 'America/Indianapolis'
  usInd.workers.shared.timeZone = 'America/Indianapolis'
  usInd.workers.service.timeZone = 'America/Indianapolis'
  const resUsInd = evaluateReport(usInd)
  assertTransparentScore(resUsInd)
  assert.equal(findItem(resUsInd, 'iso-tz')?.severity, 'P2')
  assert.equal(resUsInd.score, 92)

  // 6) Yellow-tier P0 (automationGlobals alone: -26 => 74, yellow) must report high-risk signal, never "0 moderate warning".
  const autoGlobalsOnly = baseInput()
  autoGlobalsOnly.rendering.automation = {
    webdriver: false,
    headlessUA: false,
    automationGlobals: ['window.__playwright__binding__'],
    zeroOuterDimensions: false,
    hasChromeObject: true,
    hasChromeRuntime: true,
    pluginsLength: 5,
    pdfViewerEnabled: true,
  }
  const resAutoGlobals = evaluateReport(autoGlobalsOnly)
  assertTransparentScore(resAutoGlobals)
  assert.equal(resAutoGlobals.score, 74)
  assert.equal(resAutoGlobals.scoreTier, 'yellow')
  assert.match(resAutoGlobals.verdictZh, /1 项高危风控信号/)
  assert.match(resAutoGlobals.verdictEn, /1 high-risk automation\/leak signal/)
  assert.equal(resAutoGlobals.verdictZh.includes('0 项中度警告'), false)
  assert.equal(resAutoGlobals.verdictEn.includes('0 moderate warning'), false)
})
