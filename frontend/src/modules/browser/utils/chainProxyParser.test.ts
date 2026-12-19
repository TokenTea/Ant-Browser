import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DIRECT_PROXY_ID,
  ensureBuiltinDirectProxy,
  parseChainSocks5Config,
} from './chainProxyParser.ts'

test('parseChainSocks5Config parses valid legacy chain+socks5 URI and rejects malformed ones', () => {
  const payload = {
    localPort: 10808,
    first: { protocol: 'socks5', server: '1.1.1.1', port: 1080, username: 'u1', password: 'p1' },
    second: { protocol: 'http', server: '2.2.2.2', port: 8080 },
  }
  const encoded = `chain+socks5://${encodeURIComponent(JSON.stringify(payload))}`
  const parsed = parseChainSocks5Config(encoded)
  assert.deepEqual(parsed, {
    ...payload,
    second: {
      ...payload.second,
      username: undefined,
      password: undefined,
    },
  })

  assert.equal(parseChainSocks5Config('chain://hop1,hop2'), null)
  assert.equal(parseChainSocks5Config('chain+socks5://not-json'), null)
  assert.equal(
    parseChainSocks5Config(`chain+socks5://${encodeURIComponent(JSON.stringify({ ...payload, localPort: 70000 }))}`),
    null,
  )
})

test('ensureBuiltinDirectProxy prepends builtin direct proxy only when absent', () => {
  const list = ensureBuiltinDirectProxy([])
  assert.equal(list.length, 1)
  assert.equal(list[0].proxyId, DIRECT_PROXY_ID)
  assert.equal(list[0].proxyConfig, 'direct://')

  const deduplicated = ensureBuiltinDirectProxy(list)
  assert.equal(deduplicated.length, 1)
})
