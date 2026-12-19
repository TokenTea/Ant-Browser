import test from 'node:test'
import assert from 'node:assert/strict'
import {
  FINGERPRINT_PRESETS,
  applyLocaleToFingerprintArgs,
  buildFingerprintConfigFromPersona,
  buildFingerprintConfigFromPreset,
  deserialize,
  serialize,
  validateFingerprintArgs,
} from './fingerprintSerializer.ts'
import { FINGERPRINT_PERSONAS } from './fingerprintCapabilities.ts'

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
    '--fingerprint-webrtc-udp=proxy',
    '--fingerprint-gpu-host',
    '--disable-spoofing=gpu,audio',
  ])
  assert.equal(validResult.valid, true)
  assert.equal(validResult.issues.length, 0)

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

test('presets and personas do not inject canvas noise flag by default', () => {
  for (const preset of FINGERPRINT_PRESETS) {
    const args = serialize(buildFingerprintConfigFromPreset(preset, '12345'))
    assert.equal(
      args.some(arg => arg.toLowerCase().startsWith('--fingerprinting-canvas-image-data-noise')),
      false,
      `preset ${preset.id} should not inject canvas noise by default`,
    )
  }

  for (const persona of FINGERPRINT_PERSONAS) {
    const args = serialize(buildFingerprintConfigFromPersona(persona))
    assert.equal(
      args.some(arg => arg.toLowerCase().startsWith('--fingerprinting-canvas-image-data-noise')),
      false,
      `persona ${persona.id} should not inject canvas noise by default`,
    )
  }
})

test('explicit canvasNoise override still round-trips through deserialize and serialize', () => {
  const enabled = deserialize(['--fingerprinting-canvas-image-data-noise'])
  assert.equal(enabled.canvasNoise, '1')
  assert.deepEqual(serialize(enabled), ['--fingerprinting-canvas-image-data-noise'])

  const disabled = deserialize(['--fingerprinting-canvas-image-data-noise=0'])
  assert.equal(disabled.canvasNoise, '0')
  assert.deepEqual(serialize(disabled), ['--fingerprinting-canvas-image-data-noise=0'])
})
