import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  BROWSER_PROFILE_AUTOMATION_TARGET_OPTIONS,
  BROWSER_PROFILE_AUTOMATION_TARGET_PREFIXES,
  applyBrowserProfileCopyOptionsToArgs,
  createBrowserProfileCopyOptions,
  dedupeAutomationTargets,
} from './copyOptions.ts'

const BROWSER_MODULE_DIR = path.dirname(fileURLToPath(import.meta.url))

test('BROWSER_PROFILE_AUTOMATION_TARGET_PREFIXES includes Aliasmode flags for locale, network, and hardware', () => {
  assert.ok(BROWSER_PROFILE_AUTOMATION_TARGET_PREFIXES.locale.includes('--fingerprint-locale'))
  assert.ok(BROWSER_PROFILE_AUTOMATION_TARGET_PREFIXES.locale.includes('--fingerprint-timezone'))

  assert.ok(BROWSER_PROFILE_AUTOMATION_TARGET_PREFIXES.network.includes('--fingerprint-webrtc-udp'))
  assert.ok(BROWSER_PROFILE_AUTOMATION_TARGET_PREFIXES.network.includes('--force-webrtc-ip-handling-policy'))

  assert.ok(BROWSER_PROFILE_AUTOMATION_TARGET_PREFIXES.hardware.includes('--fingerprint-gpu-host'))
  const hardwareOption = BROWSER_PROFILE_AUTOMATION_TARGET_OPTIONS.find((item) => item.value === 'hardware')
  assert.ok(hardwareOption?.detail.includes('GPU 主机'))
})

test('applyBrowserProfileCopyOptionsToArgs resets Aliasmode locale, network, and hardware flags from defaultArgs', () => {
  const sourceArgs = [
    '--fingerprint=old-seed',
    '--fingerprint-locale=ja-JP',
    '--fingerprint-timezone=Asia/Tokyo',
    '--fingerprint-webrtc-udp=disable',
    '--force-webrtc-ip-handling-policy=default_public_interface_only',
    '--fingerprint-gpu-host=NVIDIA RTX 3080',
    '--fingerprint-hardware-concurrency=8',
  ]
  const defaultArgs = [
    '--fingerprint=new-seed',
    '--fingerprint-locale=en-US',
    '--fingerprint-timezone=America/New_York',
    '--fingerprint-webrtc-udp=enable',
    '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
    '--fingerprint-gpu-host=Apple M2',
    '--fingerprint-hardware-concurrency=4',
  ]

  const localeUpdated = applyBrowserProfileCopyOptionsToArgs(
    sourceArgs,
    defaultArgs,
    createBrowserProfileCopyOptions('auto_fingerprint', ['locale']),
  )
  assert.ok(localeUpdated.includes('--fingerprint-locale=en-US'))
  assert.ok(localeUpdated.includes('--fingerprint-timezone=America/New_York'))
  assert.ok(localeUpdated.includes('--fingerprint=old-seed'))
  assert.ok(localeUpdated.includes('--fingerprint-gpu-host=NVIDIA RTX 3080'))

  const networkUpdated = applyBrowserProfileCopyOptionsToArgs(
    sourceArgs,
    defaultArgs,
    createBrowserProfileCopyOptions('auto_fingerprint', ['network']),
  )
  assert.ok(networkUpdated.includes('--fingerprint-webrtc-udp=enable'))
  assert.ok(networkUpdated.includes('--force-webrtc-ip-handling-policy=disable_non_proxied_udp'))
  assert.ok(networkUpdated.includes('--fingerprint-locale=ja-JP'))

  const hardwareUpdated = applyBrowserProfileCopyOptionsToArgs(
    sourceArgs,
    defaultArgs,
    createBrowserProfileCopyOptions('auto_fingerprint', ['hardware']),
  )
  assert.ok(hardwareUpdated.includes('--fingerprint-gpu-host=Apple M2'))
  assert.ok(hardwareUpdated.includes('--fingerprint-hardware-concurrency=4'))
  assert.ok(hardwareUpdated.includes('--fingerprint-webrtc-udp=disable'))

  const regularCopy = applyBrowserProfileCopyOptionsToArgs(
    sourceArgs,
    defaultArgs,
    createBrowserProfileCopyOptions('regular', ['seed']),
  )
  assert.deepEqual(regularCopy, sourceArgs)
})

test('legacy alias "render" normalizes to "seed" without duplication', () => {
  assert.deepEqual(dedupeAutomationTargets(['render', 'seed']), ['seed'])
  const opts = createBrowserProfileCopyOptions('auto_fingerprint', ['render'])
  assert.deepEqual(opts.automationTargets, ['seed'])

  const result = applyBrowserProfileCopyOptionsToArgs(
    ['--fingerprint=old-seed', '--fingerprint-locale=en-US'],
    ['--fingerprint=fresh-seed', '--fingerprint-locale=fr-FR'],
    opts,
  )
  assert.deepEqual(result, ['--fingerprint=fresh-seed', '--fingerprint-locale=en-US'])
})

test('BrowserProfileCopyForm.tsx and copyOptions.ts remove "自动化指纹" wording', () => {
  const copyOptionsSrc = fs.readFileSync(path.join(BROWSER_MODULE_DIR, 'copyOptions.ts'), 'utf8')
  const copyFormSrc = fs.readFileSync(path.join(BROWSER_MODULE_DIR, 'components', 'BrowserProfileCopyForm.tsx'), 'utf8')

  for (const [name, src] of [
    ['copyOptions.ts', copyOptionsSrc],
    ['BrowserProfileCopyForm.tsx', copyFormSrc],
  ] as const) {
    assert.equal(src.includes('自动化指纹'), false, `${name} must NOT contain "自动化指纹"`)
    assert.equal(src.includes('自定义自动化'), false, `${name} must NOT contain "自定义自动化"`)
  }

  assert.ok(copyFormSrc.includes('一键随机指纹（防关联）'))
  assert.ok(copyFormSrc.includes('选择需重新随机化的指纹维度'))
})
