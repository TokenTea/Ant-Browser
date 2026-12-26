import type { CheckContext, CheckMode, EngineType, ExpectedFingerprint, ProxySummary, UILanguage } from './types.ts'

const OFFLINE_PLACEHOLDER = '__ANT_CHECK_OFFLINE_CONTEXT__'
const SESSION_CTX_KEY = 'tokent-fp:bound-ctx:v2'
const UI_LANG_STORAGE_KEY = 'tokent-fp:ui-lang:v1'
const UI_LANG_WINDOW_PREFIX = 'tokent-fp:ui-lang='

function parseStoredUILanguage(raw: string | null): UILanguage | null {
  return raw === 'zh' || raw === 'en' ? raw : null
}

export function loadPreferredUILanguage(fallback: UILanguage): UILanguage {
  if (typeof localStorage !== 'undefined') {
    try {
      const saved = parseStoredUILanguage(localStorage.getItem(UI_LANG_STORAGE_KEY))
      if (saved) return saved
    } catch (err) {
      console.warn('Failed to read UI language from localStorage:', err)
    }
  }
  if (typeof sessionStorage !== 'undefined') {
    try {
      const saved = parseStoredUILanguage(sessionStorage.getItem(UI_LANG_STORAGE_KEY))
      if (saved) return saved
    } catch (err) {
      console.warn('Failed to read UI language from sessionStorage:', err)
    }
  }
  if (typeof window !== 'undefined' && typeof window.name === 'string' && window.name.startsWith(UI_LANG_WINDOW_PREFIX)) {
    const saved = parseStoredUILanguage(window.name.slice(UI_LANG_WINDOW_PREFIX.length))
    if (saved) return saved
  }
  return fallback
}

export function savePreferredUILanguage(lang: UILanguage): void {
  let persisted = false
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(UI_LANG_STORAGE_KEY, lang)
      persisted = true
    } catch (err) {
      console.warn('Failed to persist UI language to localStorage:', err)
    }
  }
  if (typeof sessionStorage !== 'undefined') {
    try {
      sessionStorage.setItem(UI_LANG_STORAGE_KEY, lang)
      persisted = true
    } catch (err) {
      console.warn('Failed to persist UI language to sessionStorage:', err)
    }
  }
  if (!persisted && typeof window !== 'undefined' && typeof window.name === 'string') {
    if (window.name === '' || window.name.startsWith(UI_LANG_WINDOW_PREFIX)) {
      window.name = `${UI_LANG_WINDOW_PREFIX}${lang}`
    }
  }
}

function normalizeEngineType(raw: unknown): EngineType {
  const val = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  if (val === 'aliasmode-chromium' || val === 'fingerprint-chromium' || val === 'vanilla-chromium') {
    return val
  }
  return ''
}

function normalizeUILanguage(raw: unknown, expected: ExpectedFingerprint): UILanguage {
  if (raw === 'zh' || raw === 'en') return raw
  const lang = (expected.language || expected.acceptLanguage || '').toLowerCase()
  if (lang.startsWith('en')) return 'en'
  return 'zh'
}

function safeString(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

function parseExpected(raw: unknown): ExpectedFingerprint {
  if (!raw || typeof raw !== 'object') return {}
  const obj = raw as Record<string, unknown>
  return {
    seed: safeString(obj.seed),
    brand: safeString(obj.brand),
    brandVersion: safeString(obj.brandVersion),
    platform: safeString(obj.platform),
    platformVersion: safeString(obj.platformVersion),
    language: safeString(obj.language),
    acceptLanguage: safeString(obj.acceptLanguage),
    timezone: safeString(obj.timezone),
    windowSize: safeString(obj.windowSize),
    deviceScaleFactor: safeString(obj.deviceScaleFactor),
    hardwareConcurrency: safeString(obj.hardwareConcurrency),
    webrtcPolicy: safeString(obj.webrtcPolicy),
    webrtcUdpMode: safeString(obj.webrtcUdpMode),
    disableSpoofing: safeString(obj.disableSpoofing),
    gpuHost: obj.gpuHost === true,
    canvasNoise: safeString(obj.canvasNoise),
    clientRectsNoise: safeString(obj.clientRectsNoise),
  }
}

function parseProxy(raw: unknown): ProxySummary {
  if (!raw || typeof raw !== 'object') {
    return { configured: false, direct: false }
  }
  const obj = raw as Record<string, unknown>
  return {
    configured: obj.configured === true,
    direct: obj.direct === true,
    mode: safeString(obj.mode),
    protocol: safeString(obj.protocol),
    isChain: obj.isChain === true,
    hopCount: typeof obj.hopCount === 'number' && Number.isFinite(obj.hopCount) ? obj.hopCount : undefined,
    displayName: safeString(obj.displayName),
    groupName: safeString(obj.groupName),
    expectedCountry: safeString(obj.expectedCountry),
    expectedTimezone: safeString(obj.expectedTimezone),
  }
}

function decodeBase64UrlToUtf8(encoded: string): string {
  const padded = encoded.replace(/-/g, '+').replace(/_/g, '/')
  const remainder = padded.length % 4
  const base64 = remainder === 0 ? padded : padded + '='.repeat(4 - remainder)
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return new TextDecoder('utf-8').decode(bytes)
}

function normalizeContextPayload(raw: unknown, mode: CheckMode): CheckContext {
  if (!raw || typeof raw !== 'object') {
    return defaultStandaloneContext(mode)
  }
  const obj = raw as Record<string, unknown>
  const expected = parseExpected(obj.expected)
  const proxy = parseProxy(obj.proxy)
  const chromeMajor =
    typeof obj.chromeMajor === 'number' && Number.isFinite(obj.chromeMajor) && obj.chromeMajor > 0
      ? Math.floor(obj.chromeMajor)
      : undefined
  return {
    schemaVersion: typeof obj.schemaVersion === 'number' ? obj.schemaVersion : 2,
    mode,
    profileId: safeString(obj.profileId),
    profileName: safeString(obj.profileName),
    engineType: normalizeEngineType(obj.engineType),
    chromeMajor,
    uiLanguage: normalizeUILanguage(obj.uiLanguage, expected),
    generatedAt: safeString(obj.generatedAt),
    expected,
    proxy,
    standalone: false,
  }
}

function saveBoundContextToSession(jsonText: string): void {
  if (typeof sessionStorage === 'undefined') return
  try {
    sessionStorage.setItem(SESSION_CTX_KEY, jsonText)
  } catch (err) {
    console.warn('Failed to persist bound context to sessionStorage:', err)
  }
}

function clearBoundContextFromSession(): void {
  if (typeof sessionStorage === 'undefined') return
  try {
    sessionStorage.removeItem(SESSION_CTX_KEY)
  } catch (err) {
    console.warn('Failed to clear bound context from sessionStorage:', err)
  }
}

function readBoundContextFromSession(mode: CheckMode): CheckContext | null {
  if (typeof sessionStorage === 'undefined') return null
  try {
    const saved = sessionStorage.getItem(SESSION_CTX_KEY)
    if (!saved) return null
    return normalizeContextPayload(JSON.parse(saved), mode)
  } catch (err) {
    console.warn('Failed to restore bound context from sessionStorage:', err)
    try {
      sessionStorage.removeItem(SESSION_CTX_KEY)
    } catch (removeErr) {
      console.warn('Failed to clean corrupted sessionStorage context:', removeErr)
    }
    return null
  }
}

export function isOfflineRuntime(): boolean {
  if (typeof __CHECK_OFFLINE_BUILD__ !== 'undefined' && __CHECK_OFFLINE_BUILD__) {
    return true
  }
  return typeof location !== 'undefined' && location.protocol === 'file:'
}

export function defaultStandaloneContext(mode: CheckMode): CheckContext {
  const browserLang = typeof navigator !== 'undefined' ? (navigator.language || '').toLowerCase() : ''
  return {
    schemaVersion: 2,
    mode,
    engineType: '',
    uiLanguage: browserLang.startsWith('en') ? 'en' : 'zh',
    expected: {},
    proxy: { configured: false, direct: false },
    standalone: true,
  }
}

export function loadCheckContext(): CheckContext {
  const mode: CheckMode = isOfflineRuntime() ? 'offline-privacy' : 'online'

  // 1) Read URL fragment #ctx=... and wipe immediately so it never lingers in URL bar or history.
  const rawHash = typeof location !== 'undefined' ? location.hash : ''
  if (rawHash && rawHash.length > 1) {
    const hashParams = new URLSearchParams(rawHash.slice(1))
    const encoded = hashParams.get('ctx')
    if (encoded !== null) {
      if (typeof history !== 'undefined' && typeof history.replaceState === 'function') {
        try {
          history.replaceState(null, '', location.pathname + location.search)
        } catch (err) {
          console.warn('Failed to clear URL fragment:', err)
        }
      }
      if (!encoded) {
        if (mode === 'online') clearBoundContextFromSession()
        return defaultStandaloneContext(mode)
      }
      try {
        const jsonText = decodeBase64UrlToUtf8(encoded)
        const parsed = JSON.parse(jsonText)
        const ctx = normalizeContextPayload(parsed, mode)
        if (!ctx.standalone && mode === 'online') {
          saveBoundContextToSession(jsonText)
        }
        return ctx
      } catch (err) {
        console.warn('Failed to parse #ctx payload, falling back to standalone mode:', err)
        if (mode === 'online') clearBoundContextFromSession()
        return defaultStandaloneContext(mode)
      }
    }
  }

  // 2) Read inline JSON context injected for offline singlefile builds.
  if (typeof document !== 'undefined') {
    const el = document.getElementById('ant-check-ctx')
    const rawText = (el?.textContent || '').trim()
    if (rawText && rawText !== OFFLINE_PLACEHOLDER) {
      try {
        return normalizeContextPayload(JSON.parse(rawText), mode)
      } catch (err) {
        console.warn('Failed to parse embedded offline context, falling back to standalone mode:', err)
      }
    }
  }

  // 3) In online mode, restore tab-scoped bound context across F5 reloads.
  if (mode === 'online') {
    const restored = readBoundContextFromSession(mode)
    if (restored && !restored.standalone) {
      return restored
    }
  }

  return defaultStandaloneContext(mode)
}
