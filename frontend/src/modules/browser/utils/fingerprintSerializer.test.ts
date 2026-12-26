import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  REGIONAL_LOCALE_PRESETS,
  applyLocaleToFingerprintArgs,
  applyRegionalLocalePreset,
  buildAdaptiveDefaultWindowSize,
  deserialize,
  serialize,
  validateFingerprintArgs,
  withAdaptiveDefaultWindowSize,
} from './fingerprintSerializer.ts'

const UTILS_DIR = path.dirname(fileURLToPath(import.meta.url))
const BROWSER_DIR = path.resolve(UTILS_DIR, '..')

test('serialize and deserialize handle aliasmode flags and case-insensitivity', () => {
  const input = [
    '--FINGERPRINT=123456',
    '--FINGERPRINT-LOCALE=en-US',
    '--Fingerprint-Timezone=America/New_York',
    '--FINGERPRINT-WEBRTC-UDP=proxy',
    '--FINGERPRINT-GPU-HOST',
    '--DISABLE-SPOOFING=gpu,audio',
    '--custom-flag=keep-me',
  ]
  const parsed = deserialize(input)
  assert.equal(parsed.seed, '123456')
  assert.equal(parsed.fingerprintLocale, 'en-US')
  assert.equal(parsed.fingerprintTimezone, 'America/New_York')
  assert.equal(parsed.fingerprintWebrtcUdp, 'proxy')
  assert.deepEqual(parsed.disableSpoofing, ['gpu', 'audio'])
  assert.deepEqual(parsed.unknownArgs, ['--FINGERPRINT-GPU-HOST', '--custom-flag=keep-me'])

  const serialized = serialize(parsed)
  assert.ok(serialized.includes('--fingerprint=123456'))
  assert.ok(serialized.includes('--fingerprint-locale=en-US'))
  assert.ok(serialized.includes('--fingerprint-timezone=America/New_York'))
  assert.ok(serialized.includes('--fingerprint-webrtc-udp=proxy'))
  assert.ok(serialized.includes('--disable-spoofing=gpu,audio'))
  assert.ok(serialized.includes('--FINGERPRINT-GPU-HOST'))
  assert.ok(serialized.includes('--custom-flag=keep-me'))
})

test('serialize preserves system timezone without hardcoding host timezone', () => {
  const serialized = serialize({ timezone: 'system' })
  assert.deepEqual(serialized, ['--timezone=system'])
})

test('applyLocaleToFingerprintArgs updates both standard and aliasmode locale/timezone args', () => {
  const initial = [
    '--fingerprint=seed-1',
    '--lang=ja-JP',
    '--timezone=Asia/Tokyo',
    '--fingerprint-locale=ja-JP',
    '--fingerprint-timezone=Asia/Tokyo',
  ]
  const updated = applyLocaleToFingerprintArgs(initial, 'en-US', 'America/Los_Angeles')
  assert.ok(updated.includes('--lang=en-US'))
  assert.ok(updated.includes('--accept-lang=en-US,en'))
  assert.ok(updated.includes('--timezone=America/Los_Angeles'))
  assert.ok(updated.includes('--fingerprint-locale=en-US'))
  assert.ok(updated.includes('--fingerprint-timezone=America/Los_Angeles'))
  assert.ok(!updated.includes('--fingerprint-locale=ja-JP'))
  assert.ok(!updated.includes('--fingerprint-timezone=Asia/Tokyo'))
})

test('validateFingerprintArgs validates language, timezone, webrtc-udp, and disable-spoofing', () => {
  const validResult = validateFingerprintArgs([
    '--fingerprint=4242',
    '--lang=en-US',
    '--timezone=America/New_York',
    '--fingerprint-locale=en-US',
    '--fingerprint-timezone=America/New_York',
    '--fingerprint-webrtc-udp=block',
    '--fingerprint-gpu-host',
    '--disable-spoofing=gpu,audio',
  ])
  assert.equal(validResult.valid, true)
  assert.equal(validResult.issues.length, 0)

  const legacyProxyResult = validateFingerprintArgs(['--fingerprint-webrtc-udp=proxy'])
  assert.equal(legacyProxyResult.valid, true)
  assert.ok(legacyProxyResult.issues.some(issue => issue.level === 'info' && issue.message.includes('proxy')))

  const legacyAllowResult = validateFingerprintArgs(['--fingerprint-webrtc-udp=allow'])
  assert.equal(legacyAllowResult.valid, true)
  assert.ok(legacyAllowResult.issues.some(issue => issue.level === 'info' && issue.message.includes('allow')))

  const invalidLocale = validateFingerprintArgs([
    '--fingerprint-locale=bad_locale_$$$',
    '--window-size=invalid',
  ])
  assert.equal(invalidLocale.valid, false)
  assert.ok(invalidLocale.issues.some(issue => issue.level === 'error' && issue.message.includes('--fingerprint-locale')))
  assert.ok(invalidLocale.issues.some(issue => issue.level === 'error' && issue.message.includes('窗口大小')))

  const warningResult = validateFingerprintArgs([
    '--fingerprint-timezone=Mars/Olympus',
    '--fingerprint-webrtc-udp=weird',
    '--disable-spoofing=unknown_item',
  ])
  assert.equal(warningResult.valid, true)
  assert.equal(warningResult.issues.filter(i => i.level === 'warning').length, 3)
})

test('REGIONAL_LOCALE_PRESETS aligns with backend 15 default regions and validates cleanly', () => {
  const expectedCodes = ['US', 'GB', 'DE', 'JP', 'KR', 'SG', 'HK', 'TW', 'IN', 'CA', 'AU', 'NL', 'FR', 'RU', 'CN']
  assert.deepEqual(
    REGIONAL_LOCALE_PRESETS.map(item => item.countryCode),
    expectedCodes,
  )
  assert.equal(new Set(REGIONAL_LOCALE_PRESETS.map(item => item.id)).size, 15)
  assert.equal(new Set(REGIONAL_LOCALE_PRESETS.map(item => item.countryCode)).size, 15)

  for (const preset of REGIONAL_LOCALE_PRESETS) {
    const args = applyRegionalLocalePreset(['--disable-non-proxied-udp'], preset.id)
    const validation = validateFingerprintArgs(args)
    assert.equal(validation.valid, true, `preset ${preset.id} must be valid`)
    assert.deepEqual(
      validation.issues.filter(issue => issue.level === 'error' || issue.level === 'warning'),
      [],
      `preset ${preset.id} must have zero errors/warnings`,
    )
    assert.equal(
      args.some(arg => arg.toLowerCase().startsWith('--fingerprinting-canvas-image-data-noise')),
      false,
      `preset ${preset.id} should not inject canvas noise`,
    )
  }
})

test('applyRegionalLocalePreset only changes locale/timezone and preserves seed, window, GPU, and WebRTC args', () => {
  const existing = [
    '--fingerprint=777888',
    '--fingerprint-locale=en-US',
    '--fingerprint-timezone=America/New_York',
    '--disable-spoofing=gpu',
    '--fingerprint-gpu-host',
    '--fingerprint-webrtc-udp=block',
    '--disable-non-proxied-udp',
    '--window-size=1306,735',
  ]
  const updated = applyRegionalLocalePreset(existing, 'jp')
  assert.ok(updated.includes('--fingerprint=777888'))
  assert.ok(updated.includes('--lang=ja-JP'))
  assert.ok(updated.includes('--accept-lang=ja-JP,ja'))
  assert.ok(updated.includes('--timezone=Asia/Tokyo'))
  assert.ok(updated.includes('--fingerprint-locale=ja-JP'))
  assert.ok(updated.includes('--fingerprint-timezone=Asia/Tokyo'))
  assert.ok(updated.includes('--disable-spoofing=gpu'))
  assert.ok(updated.includes('--fingerprint-gpu-host'))
  assert.ok(updated.includes('--fingerprint-webrtc-udp=block'))
  assert.ok(updated.includes('--disable-non-proxied-udp'))
  assert.ok(updated.includes('--window-size=1306,735'))
  for (const forbiddenPrefix of [
    '--fingerprint-brand=',
    '--fingerprint-platform=',
    '--fingerprint-platform-version=',
    '--fingerprint-hardware-concurrency=',
    '--fingerprinting-canvas-image-data-noise',
  ]) {
    assert.equal(
      updated.some(arg => arg.toLowerCase().startsWith(forbiddenPrefix)),
      false,
      `applyRegionalLocalePreset must not inject ${forbiddenPrefix}`,
    )
  }
  assert.deepEqual(applyRegionalLocalePreset(existing, 'non-existent'), existing)
})

test('buildAdaptiveDefaultWindowSize fits common 1080p DPI-scaled screens and withAdaptiveDefaultWindowSize preserves explicit size', () => {
  for (const screen of [
    { availWidth: 1920, availHeight: 1040 },
    { availWidth: 1536, availHeight: 824 },
    { availWidth: 1280, availHeight: 680 },
  ]) {
    const size = buildAdaptiveDefaultWindowSize(screen)
    const match = size.match(/^(\d+),(\d+)$/)
    assert.ok(match, `invalid window size ${size}`)
    assert.ok(Number(match[1]) <= screen.availWidth, `${size} exceeds width ${screen.availWidth}`)
    assert.ok(Number(match[2]) <= screen.availHeight, `${size} exceeds height ${screen.availHeight}`)
  }

  const kept = withAdaptiveDefaultWindowSize(['--window-size=1440,900', '--lang=en-US'])
  assert.deepEqual(kept, ['--window-size=1440,900', '--lang=en-US'])
  const filled = withAdaptiveDefaultWindowSize(['--lang=en-US'])
  assert.ok(filled.some(arg => arg.startsWith('--window-size=')))
})

test('Plan A contract: legacy personas/presets removed and BatchCreateProfileModal gates Vanilla with adaptive window', () => {
  assert.equal(fs.existsSync(path.join(UTILS_DIR, 'fingerprintCapabilities.ts')), false)

  const panelSrc = fs.readFileSync(path.join(BROWSER_DIR, 'components', 'FingerprintPanel.tsx'), 'utf8')
  const batchSrc = fs.readFileSync(path.join(BROWSER_DIR, 'components', 'BatchCreateProfileModal.tsx'), 'utf8')

  for (const [name, src] of [
    ['FingerprintPanel.tsx', panelSrc],
    ['BatchCreateProfileModal.tsx', batchSrc],
  ] as const) {
    for (const forbidden of ['FINGERPRINT_PERSONAS', 'FINGERPRINT_PRESETS', '高级画像', '快速预设']) {
      assert.equal(src.includes(forbidden), false, `${name} must not contain ${forbidden}`)
    }
  }

  assert.ok(batchSrc.includes('withAdaptiveDefaultWindowSize'))
  assert.ok(batchSrc.includes('applyRegionalLocalePreset'))
  assert.ok(batchSrc.includes('isVanilla'))
})

test('explicit canvasNoise override still round-trips through deserialize and serialize', () => {
  const enabled = deserialize(['--fingerprinting-canvas-image-data-noise'])
  assert.equal(enabled.canvasNoise, '1')
  assert.deepEqual(serialize(enabled), ['--fingerprinting-canvas-image-data-noise'])

  const disabled = deserialize(['--fingerprinting-canvas-image-data-noise=0'])
  assert.equal(disabled.canvasNoise, '0')
  assert.deepEqual(serialize(disabled), ['--fingerprinting-canvas-image-data-noise=0'])
})
