import test from 'node:test'
import assert from 'node:assert/strict'
import { loadCheckContext, loadPreferredUILanguage, savePreferredUILanguage } from './context.ts'
import worker from '../worker.ts'

function encodeBase64Url(obj: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(obj))
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

test('loadCheckContext persists #ctx= to sessionStorage and restores bound state on F5 reload', () => {
  const store = new Map<string, string>()
  const mockSessionStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v) },
    removeItem: (k: string) => { store.delete(k) },
  }

  let currentHash = `#ctx=${encodeBase64Url({
    schemaVersion: 2,
    profileId: 'prof-f5',
    profileName: 'US-F5-Test',
    engineType: 'aliasmode-chromium',
    chromeMajor: 160,
    uiLanguage: 'en',
    expected: { seed: '9988', language: 'en-US', timezone: 'America/New_York' },
    proxy: { configured: true, direct: false, groupName: 'US-Grp', displayName: 'NY-1', expectedCountry: 'US' },
  })}`

  const origLocation = Reflect.get(globalThis, 'location')
  const origHistory = Reflect.get(globalThis, 'history')
  const origSession = Reflect.get(globalThis, 'sessionStorage')

  try {
    Object.defineProperty(globalThis, 'sessionStorage', { value: mockSessionStorage, configurable: true })
    Object.defineProperty(globalThis, 'location', {
      value: {
        get hash() { return currentHash },
        protocol: 'https:',
        pathname: '/',
        search: '',
      },
      configurable: true,
    })
    Object.defineProperty(globalThis, 'history', {
      value: {
        replaceState: () => { currentHash = '' },
      },
      configurable: true,
    })

    // First load reads #ctx=, wipes URL hash, and persists to sessionStorage.
    const first = loadCheckContext()
    assert.equal(first.standalone, false)
    assert.equal(first.profileId, 'prof-f5')
    assert.equal(first.expected.seed, '9988')
    assert.equal(first.proxy.groupName, 'US-Grp')
    assert.equal(currentHash, '')

    // Simulated F5 reload with empty hash restores the bound context from sessionStorage.
    const reloaded = loadCheckContext()
    assert.equal(reloaded.standalone, false)
    assert.equal(reloaded.profileId, 'prof-f5')
    assert.equal(reloaded.profileName, 'US-F5-Test')
    assert.equal(reloaded.expected.timezone, 'America/New_York')

    // Corrupted #ctx= clears stale sessionStorage and falls back cleanly to standalone mode.
    currentHash = '#ctx=!!!invalid-base64!!!'
    const corrupted = loadCheckContext()
    assert.equal(corrupted.standalone, true)
    assert.equal(corrupted.profileId, undefined)
    assert.equal(store.size, 0)
  } finally {
    if (origLocation === undefined) Reflect.deleteProperty(globalThis, 'location')
    else Object.defineProperty(globalThis, 'location', { value: origLocation, configurable: true })
    if (origHistory === undefined) Reflect.deleteProperty(globalThis, 'history')
    else Object.defineProperty(globalThis, 'history', { value: origHistory, configurable: true })
    if (origSession === undefined) Reflect.deleteProperty(globalThis, 'sessionStorage')
    else Object.defineProperty(globalThis, 'sessionStorage', { value: origSession, configurable: true })
  }
})

test('worker.ts serves Critical-CH with Sec-CH-UA-Bitness, HTML charset=utf-8, and /api/echo privacy/CH headers', async () => {
  const mockEnv = {
    ASSETS: {
      fetch: async () => new Response('<!doctype html><html></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      }),
    },
  }

  // HTML response check
  const htmlResp = await worker.fetch(new Request('https://fingerprint.horizon2nd.com/'), mockEnv)
  assert.equal(htmlResp.headers.get('Content-Type'), 'text/html; charset=utf-8')
  const critCh = htmlResp.headers.get('Critical-CH') || ''
  assert.ok(critCh.includes('Sec-CH-UA-Bitness'), `Critical-CH missing Sec-CH-UA-Bitness: ${critCh}`)

  // /api/echo check
  const echoReq = new Request('https://fingerprint.horizon2nd.com/api/echo', {
    headers: {
      'Accept-Language': 'en-US,en;q=0.9',
      'User-Agent': 'TestAgent/1.0',
      'DNT': '1',
      'Sec-GPC': '1',
      'Sec-CH-UA': '"Google Chrome";v="160"',
      'Sec-CH-UA-Bitness': '"64"',
      'Cookie': 'secret=should-not-echo',
    },
  })
  const echoResp = await worker.fetch(echoReq, mockEnv)
  assert.equal(echoResp.status, 200)
  assert.ok((echoResp.headers.get('Critical-CH') || '').includes('Sec-CH-UA-Bitness'))
  const body = (await echoResp.json()) as { ok: boolean; headers: Record<string, string> }
  assert.equal(body.ok, true)
  assert.equal(body.headers['dnt'], '1')
  assert.equal(body.headers['sec-gpc'], '1')
  assert.equal(body.headers['sec-ch-ua-bitness'], '"64"')
  assert.equal(body.headers['cookie'], undefined)
})

function makeMemoryStorage(): Storage & { map: Map<string, string> } {
  const map = new Map<string, string>()
  return {
    map,
    get length() { return map.size },
    clear: () => { map.clear() },
    getItem: (k: string) => map.get(k) ?? null,
    key: (idx: number) => Array.from(map.keys())[idx] ?? null,
    removeItem: (k: string) => { map.delete(k) },
    setItem: (k: string, v: string) => { map.set(k, v) },
  }
}

function makeThrowingStorage(): Storage {
  const fail = () => { throw new Error('SecurityError: storage blocked') }
  return {
    get length() { return 0 },
    clear: fail,
    getItem: fail,
    key: fail,
    removeItem: fail,
    setItem: fail,
  }
}

function withStorageGlobals(
  globals: { localStorage?: Storage; sessionStorage?: Storage; window?: { name: string } },
  fn: () => void,
): void {
  const keys = ['localStorage', 'sessionStorage', 'window'] as const
  const originals = new Map<string, PropertyDescriptor | undefined>()
  for (const key of keys) {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    const next = globals[key]
    if (next === undefined) Reflect.deleteProperty(globalThis, key)
    else Object.defineProperty(globalThis, key, { value: next, configurable: true, writable: true })
  }
  try {
    fn()
  } finally {
    for (const key of keys) {
      const desc = originals.get(key)
      if (desc) Object.defineProperty(globalThis, key, desc)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
}

test('preferred UI language persists in localStorage, ignores invalid values, and falls back to sessionStorage / window.name', () => {
  // 1) localStorage happy path & overriding fallback across reloads
  const local = makeMemoryStorage()
  const session = makeMemoryStorage()
  const win = { name: '' }
  withStorageGlobals({ localStorage: local, sessionStorage: session, window: win }, () => {
    assert.equal(loadPreferredUILanguage('en'), 'en')
    savePreferredUILanguage('zh')
    assert.equal(local.getItem('tokent-fp:ui-lang:v1'), 'zh')
    assert.equal(loadPreferredUILanguage('en'), 'zh')
    savePreferredUILanguage('en')
    assert.equal(local.getItem('tokent-fp:ui-lang:v1'), 'en')
    assert.equal(loadPreferredUILanguage('zh'), 'en')
    assert.equal(win.name, '')
  })

  // 2) invalid stored value falls back cleanly
  const badLocal = makeMemoryStorage()
  badLocal.setItem('tokent-fp:ui-lang:v1', 'ja')
  withStorageGlobals({ localStorage: badLocal, sessionStorage: makeMemoryStorage(), window: { name: '' } }, () => {
    assert.equal(loadPreferredUILanguage('zh'), 'zh')
    assert.equal(loadPreferredUILanguage('en'), 'en')
  })

  // 3) localStorage throws -> falls back to sessionStorage
  const fallbackSession = makeMemoryStorage()
  withStorageGlobals({ localStorage: makeThrowingStorage(), sessionStorage: fallbackSession, window: { name: '' } }, () => {
    savePreferredUILanguage('zh')
    assert.equal(fallbackSession.getItem('tokent-fp:ui-lang:v1'), 'zh')
    assert.equal(loadPreferredUILanguage('en'), 'zh')
  })

  // 4) both storages throw (file:// opaque origin) -> uses window.name without clobbering unrelated window.name
  const emptyWin = { name: '' }
  withStorageGlobals({ localStorage: makeThrowingStorage(), sessionStorage: makeThrowingStorage(), window: emptyWin }, () => {
    savePreferredUILanguage('zh')
    assert.equal(emptyWin.name, 'tokent-fp:ui-lang=zh')
    assert.equal(loadPreferredUILanguage('en'), 'zh')
    savePreferredUILanguage('en')
    assert.equal(emptyWin.name, 'tokent-fp:ui-lang=en')
    assert.equal(loadPreferredUILanguage('zh'), 'en')
  })

  const namedWin = { name: 'external-app-window' }
  withStorageGlobals({ localStorage: makeThrowingStorage(), sessionStorage: makeThrowingStorage(), window: namedWin }, () => {
    savePreferredUILanguage('zh')
    assert.equal(namedWin.name, 'external-app-window')
    assert.equal(loadPreferredUILanguage('en'), 'en')
  })
})
