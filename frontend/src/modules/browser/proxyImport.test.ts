import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildDirectImportCandidate,
  buildDirectImportCandidatesFromText,
  parseDirectImportText,
  parseDirectProxyURL,
  toDirectImportForm,
} from './pages/proxyPool/helpers.direct.ts'
import {
  buildImportCandidatesFromClash,
  parseClashImportText,
  parseProxyInfo,
} from './pages/proxyPool/helpers.clash.ts'

test('parseDirectProxyURL and buildDirectImportCandidate normalize socks5h URIs', () => {
  const plain = parseDirectProxyURL('socks5h://127.0.0.1:1080')
  assert.deepEqual(plain, {
    proxyName: '',
    protocol: 'socks5',
    server: '127.0.0.1',
    port: '1080',
    username: '',
    password: '',
  })
  assert.equal(buildDirectImportCandidate(plain).proxyConfig, 'socks5://127.0.0.1:1080')

  const withCreds = parseDirectProxyURL('socks5h://user:pass@ep.example.com:6616')
  assert.deepEqual(withCreds, {
    proxyName: '',
    protocol: 'socks5',
    server: 'ep.example.com',
    port: '6616',
    username: 'user',
    password: 'pass',
  })
  assert.equal(buildDirectImportCandidate(withCreds).proxyConfig, 'socks5://user:pass@ep.example.com:6616')

  const ipv6Upper = parseDirectProxyURL('SOCKS5H://u:p@[::1]:1080')
  assert.equal(ipv6Upper.protocol, 'socks5')
  assert.equal(ipv6Upper.server, '::1')
  assert.equal(ipv6Upper.port, '1080')
  assert.equal(buildDirectImportCandidate(ipv6Upper).proxyConfig, 'socks5://u:p@[::1]:1080')

  const withFragment = parseDirectProxyURL('socks5h://u:p@1.2.3.4:1080#US-Node')
  assert.equal(withFragment.proxyName, 'US-Node')
  assert.equal(withFragment.protocol, 'socks5')
  const candidate = buildDirectImportCandidate(withFragment)
  assert.equal(candidate.proxyName, 'US-Node')
  assert.equal(candidate.proxyConfig, 'socks5://u:p@1.2.3.4:1080')

  const editForm = toDirectImportForm('Saved Name', 'socks5h://u:p@1.2.3.4:1080#Ignored')
  assert.ok(editForm)
  assert.equal(editForm.proxyName, 'Saved Name')
  assert.equal(editForm.protocol, 'socks5')
})

test('parseDirectImportText and buildDirectImportCandidatesFromText support socks5h JSON and batch lines', () => {
  const singleProtocol = parseDirectImportText(JSON.stringify({
    name: 'jp-node',
    group: 'JP',
    protocol: 'socks5h',
    server: 'jp.example.com',
    port: 1080,
    username: 'alice',
    password: 'secret',
  }))
  assert.equal(singleProtocol.form.protocol, 'socks5')
  assert.equal(singleProtocol.groupName, 'JP')

  const singleScheme = parseDirectImportText(JSON.stringify({
    scheme: 'SOCKS5H',
    host: 'sg.example.com',
    port: 1081,
  }))
  assert.equal(singleScheme.form.protocol, 'socks5')
  assert.equal(singleScheme.form.server, 'sg.example.com')

  const singleUrl = parseDirectImportText(JSON.stringify({
    url: 'socks5h://bob:pwd@us.example.com:6616#US-URL',
  }))
  assert.equal(singleUrl.form.protocol, 'socks5')
  assert.equal(singleUrl.form.proxyName, 'US-URL')

  const mixedJson = buildDirectImportCandidatesFromText(JSON.stringify([
    'socks5h://a:b@1.1.1.1:1080#Line-1',
    {
      name: 'Obj-2',
      group: 'Exit',
      protocol: 'socks5h',
      server: '2.2.2.2',
      port: 1082,
    },
  ]))
  assert.equal(mixedJson.candidates.length, 2)
  assert.equal(mixedJson.candidates[0].proxyName, 'Line-1')
  assert.equal(mixedJson.candidates[0].proxyConfig, 'socks5://a:b@1.1.1.1:1080')
  assert.equal(mixedJson.candidates[1].proxyName, 'Obj-2')
  assert.equal(mixedJson.candidates[1].proxyConfig, 'socks5://2.2.2.2:1082')
  assert.equal(mixedJson.candidates[1].groupName, 'Exit')

  const batchLines = buildDirectImportCandidatesFromText([
    'http://127.0.0.1:7890',
    'https://u:p@gw.example.com:8443',
    'socks5://u:p@s1.example.com:1080',
    'socks5h://u:p@s2.example.com:1081#RemoteDNS',
  ].join('\n'))
  assert.equal(batchLines.candidates.length, 4)
  assert.equal(batchLines.candidates[3].proxyName, 'RemoteDNS')
  assert.equal(batchLines.candidates[3].proxyConfig, 'socks5://u:p@s2.example.com:1081')
  for (const item of batchLines.candidates) {
    assert.equal(/socks5h:\/\//i.test(item.proxyConfig), false)
  }
})

test('Clash import and parseProxyInfo normalize socks5h to socks5', () => {
  const parsed = parseClashImportText(`
proxies:
  - name: node-lower
    type: socks5h
    server: lower.example.com
    port: 1080
  - name: node-upper
    type: SOCKS5H
    server: upper.example.com
    port: 1081
`)
  assert.equal(parsed.length, 2)
  assert.equal(parsed[0].type, 'socks5')
  assert.equal(parsed[1].type, 'socks5')

  const candidates = buildImportCandidatesFromClash(parsed, '')
  assert.match(candidates[0].proxyConfig, /\btype:\s*socks5\b/)
  assert.equal(/socks5h/i.test(candidates[0].proxyConfig), false)
  assert.match(candidates[1].proxyConfig, /\btype:\s*socks5\b/)

  assert.deepEqual(parseProxyInfo('socks5h://u:p@ep.example.com:6616'), {
    type: 'socks5',
    server: 'ep.example.com',
    port: 6616,
  })
  assert.deepEqual(parseProxyInfo('type: socks5h\nserver: yaml.example.com\nport: 1080'), {
    type: 'socks5',
    server: 'yaml.example.com',
    port: 1080,
  })
})
