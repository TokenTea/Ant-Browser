import test from 'node:test'
import assert from 'node:assert/strict'
import {
  LATENCY_THRESHOLD_FAST_MS,
  LATENCY_THRESHOLD_WARN_MS,
  formatLatencyLabel,
  formatProfileProxySummary,
  getLatencyToneClass,
  isChainProxyConfig,
  isDirectProxyConfig,
  maskProxyUriOrConfig,
} from './proxyStatusDisplay.ts'
import type { BrowserProxy } from '../types.ts'

test('isDirectProxyConfig and isChainProxyConfig identify direct and chain configs case-insensitively', () => {
  assert.equal(isDirectProxyConfig('__direct__', ''), true)
  assert.equal(isDirectProxyConfig('  __DIRECT__ ', ''), true)
  assert.equal(isDirectProxyConfig('', 'direct://'), true)
  assert.equal(isDirectProxyConfig('', ' DIRECT:// '), true)
  assert.equal(isDirectProxyConfig('proxy-1', 'socks5://1.2.3.4:1080'), false)
  assert.equal(isDirectProxyConfig(undefined, undefined), false)

  assert.equal(isChainProxyConfig('chain://hop-1,hop-2'), true)
  assert.equal(isChainProxyConfig('  CHAIN://hop-1 '), true)
  assert.equal(isChainProxyConfig('socks5://1.2.3.4:1080'), false)
  assert.equal(isChainProxyConfig(undefined), false)
})

test('getLatencyToneClass enforces unified <200 / 200..499 / >=500 thresholds and direct/untested/failed states', () => {
  assert.equal(LATENCY_THRESHOLD_FAST_MS, 200)
  assert.equal(LATENCY_THRESHOLD_WARN_MS, 500)

  const cases: Array<{
    name: string
    latencyMs?: number
    ok?: boolean
    isDirect?: boolean
    expected: string
  }> = [
    { name: 'direct overrides 0ms ok', latencyMs: 0, ok: true, isDirect: true, expected: 'text-[var(--color-text-muted)]' },
    { name: 'direct overrides failed', latencyMs: -4, ok: false, isDirect: true, expected: 'text-[var(--color-text-muted)]' },
    { name: 'untested undefined', latencyMs: undefined, ok: undefined, isDirect: false, expected: 'text-[var(--color-text-muted)]' },
    { name: 'testing -1', latencyMs: -1, ok: undefined, isDirect: false, expected: 'text-[var(--color-text-muted)]' },
    { name: 'unsupported -3', latencyMs: -3, ok: false, isDirect: false, expected: 'text-[var(--color-text-muted)]' },
    { name: 'failed ok=false', latencyMs: 120, ok: false, isDirect: false, expected: 'text-[var(--color-error)]' },
    { name: 'timeout -2', latencyMs: -2, ok: false, isDirect: false, expected: 'text-[var(--color-error)]' },
    { name: 'failed -4', latencyMs: -4, ok: false, isDirect: false, expected: 'text-[var(--color-error)]' },
    { name: 'fast 0ms', latencyMs: 0, ok: true, isDirect: false, expected: 'text-[var(--color-success)]' },
    { name: 'fast 199ms', latencyMs: 199, ok: true, isDirect: false, expected: 'text-[var(--color-success)]' },
    { name: 'warn boundary 200ms', latencyMs: 200, ok: true, isDirect: false, expected: 'text-[var(--color-warning)]' },
    { name: 'warn 499ms', latencyMs: 499, ok: true, isDirect: false, expected: 'text-[var(--color-warning)]' },
    { name: 'slow boundary 500ms', latencyMs: 500, ok: true, isDirect: false, expected: 'text-[var(--color-error)]' },
    { name: 'slow 1200ms', latencyMs: 1200, ok: true, isDirect: false, expected: 'text-[var(--color-error)]' },
  ]

  for (const c of cases) {
    assert.equal(getLatencyToneClass(c.latencyMs, c.ok, c.isDirect), c.expected, c.name)
  }
})

test('formatLatencyLabel formats direct, untested, testing, timeout, unsupported, failed, and numeric latencies', () => {
  assert.equal(formatLatencyLabel(0, true, true), '不适用')
  assert.equal(formatLatencyLabel(-1, undefined, false), '测试中...')
  assert.equal(formatLatencyLabel(-2, false, false), '超时')
  assert.equal(formatLatencyLabel(-3, false, false), '不支持')
  assert.equal(formatLatencyLabel(-4, false, false), '不可用')
  assert.equal(formatLatencyLabel(150, false, false), '不可用')
  assert.equal(formatLatencyLabel(undefined, undefined, false), '未测速')
  assert.equal(formatLatencyLabel(undefined, undefined, false, undefined, true), '—')
  assert.equal(formatLatencyLabel(100, undefined, false, '', false), '未测速')
  assert.equal(formatLatencyLabel(100, undefined, false, '', true), '—')
  assert.equal(formatLatencyLabel(88.6, true, false, '2026-01-01T00:00:00Z'), '89ms')
})

test('maskProxyUriOrConfig masks credentials across URIs, YAML, JSON, chain://, and direct://', () => {
  assert.equal(maskProxyUriOrConfig(''), '')
  assert.equal(maskProxyUriOrConfig('direct://'), 'direct://')

  // HTTP / SOCKS5
  assert.equal(maskProxyUriOrConfig('http://alice:s3cr3t@proxy.example.com:8080'), 'http://alice:***@proxy.example.com:8080')
  assert.equal(maskProxyUriOrConfig('https://alice:s3cr3t@proxy.example.com:8443'), 'https://alice:***@proxy.example.com:8443')
  assert.equal(maskProxyUriOrConfig('http://alice@proxy.example.com:8080'), 'http://alice@proxy.example.com:8080')
  assert.equal(maskProxyUriOrConfig('socks5://user1:pass123@10.0.0.1:1080'), 'socks5://user1:***@10.0.0.1:1080')

  // VLESS / Trojan / Hysteria2
  const vlessMasked = maskProxyUriOrConfig('vless://11111111-2222-3333-4444-555555555555@vless.example.com:443?security=reality#US')
  assert.equal(vlessMasked, 'vless://***@vless.example.com:443')
  assert.equal(vlessMasked.includes('11111111'), false)

  const trojanMasked = maskProxyUriOrConfig('trojan://my-secret-password@trojan.example.com:443?sni=trojan.example.com#HK')
  assert.equal(trojanMasked, 'trojan://***@trojan.example.com:443')
  assert.equal(trojanMasked.includes('my-secret-password'), false)

  const hy2Masked = maskProxyUriOrConfig('hysteria2://hy2-secret-auth@hy2.example.com:443/?insecure=1#SG')
  assert.equal(hy2Masked, 'hysteria2://***@hy2.example.com:443')
  assert.equal(hy2Masked.includes('hy2-secret-auth'), false)

  // VMess (base64 JSON)
  const vmessPayload = Buffer.from(
    JSON.stringify({ v: '2', ps: 'Node-1', add: 'vmess.example.com', port: 443, id: 'secret-vmess-uuid' }),
    'utf8',
  ).toString('base64')
  const vmessMasked = maskProxyUriOrConfig(`vmess://${vmessPayload}`)
  assert.equal(vmessMasked, 'vmess://vmess.example.com:443')
  assert.equal(vmessMasked.includes('secret-vmess-uuid'), false)
  assert.equal(maskProxyUriOrConfig('vmess://!!!not-valid-base64!!!'), 'vmess://***')

  // SS (SIP002 & legacy full base64)
  const ssUserInfo = Buffer.from('aes-256-gcm:ss-secret', 'utf8').toString('base64')
  assert.equal(maskProxyUriOrConfig(`ss://${ssUserInfo}@ss.example.com:8388#JP`), 'ss://***@ss.example.com:8388')
  const ssLegacy = Buffer.from('aes-256-gcm:ss-secret@ss2.example.com:8388', 'utf8').toString('base64')
  const ssLegacyMasked = maskProxyUriOrConfig(`ss://${ssLegacy}#JP2`)
  assert.equal(ssLegacyMasked, 'ss://***@ss2.example.com:8388')
  assert.equal(ssLegacyMasked.includes('ss-secret'), false)

  // YAML & JSON structured configs
  const yamlConfig = [
    '- name: HK-Node',
    '  type: trojan',
    '  server: yaml.example.com',
    '  port: 443',
    '  password: top-secret-yaml-password',
  ].join('\n')
  const yamlMasked = maskProxyUriOrConfig(yamlConfig)
  assert.equal(yamlMasked, 'trojan://yaml.example.com:443')
  assert.equal(yamlMasked.includes('top-secret-yaml-password'), false)

  const jsonConfig = JSON.stringify({
    proxies: [{ type: 'socks5', server: 'json.example.com', port: 1080, username: 'u', password: 'secret-json-password' }],
  })
  const jsonMasked = maskProxyUriOrConfig(jsonConfig)
  assert.equal(jsonMasked, 'socks5://json.example.com:1080')
  assert.equal(jsonMasked.includes('secret-json-password'), false)

  // chain://
  assert.equal(
    maskProxyUriOrConfig('chain://hop-1, socks5://u:secret@1.2.3.4:1080'),
    'chain://hop-1,socks5://u:***@1.2.3.4:1080',
  )
})

test('formatProfileProxySummary formats dynamic, direct, pool, and custom proxies without exposing secrets', () => {
  const proxies: BrowserProxy[] = [
    {
      proxyId: 'p-us-1',
      proxyName: 'US-Residential-01',
      proxyConfig: 'socks5://alice:super-secret@203.0.113.10:1080',
      dnsServers: '',
      groupName: 'US-Pool',
      sourceId: '',
      sourceUrl: '',
      sourceAutoRefresh: false,
      sourceRefreshIntervalM: 0,
      sourceLastRefreshAt: '',
      sourceLastRefreshError: '',
      sortOrder: 1,
    },
  ]

  assert.equal(
    formatProfileProxySummary({
      proxyMode: 'dynamic',
      proxyId: '',
      proxyConfig: '',
      proxyGroupName: 'US-Pool',
      proxyBindName: '',
    }, proxies),
    '动态代理 · US-Pool',
  )

  assert.equal(
    formatProfileProxySummary({
      proxyMode: 'dynamic',
      proxyId: '',
      proxyConfig: '',
      proxyGroupName: '',
      proxyBindName: '',
    }, proxies),
    '动态代理 · 默认池随机',
  )

  assert.equal(
    formatProfileProxySummary({
      proxyMode: 'fixed',
      proxyId: '__direct__',
      proxyConfig: 'direct://',
      proxyGroupName: '',
      proxyBindName: '',
    }, proxies),
    '直连（不走代理）',
  )

  const poolSummary = formatProfileProxySummary({
    proxyMode: 'fixed',
    proxyId: 'p-us-1',
    proxyConfig: '',
    proxyGroupName: '',
    proxyBindName: '',
  }, proxies)
  assert.equal(poolSummary, 'US-Residential-01 (socks5://alice:***@203.0.113.10:1080)')
  assert.equal(poolSummary.includes('super-secret'), false)

  const customSummary = formatProfileProxySummary({
    proxyMode: 'fixed',
    proxyId: '',
    proxyConfig: 'vless://11111111-2222-3333-4444-555555555555@custom.example.com:443#Custom',
    proxyGroupName: '',
    proxyBindName: '',
  }, proxies)
  assert.equal(customSummary, 'vless://***@custom.example.com:443')
  assert.equal(customSummary.includes('11111111'), false)

  assert.equal(
    formatProfileProxySummary({
      proxyMode: 'fixed',
      proxyId: '',
      proxyConfig: '',
      proxyGroupName: '',
      proxyBindName: '',
    }, proxies),
    '-',
  )
})
