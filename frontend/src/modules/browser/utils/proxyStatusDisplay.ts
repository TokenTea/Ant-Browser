import type { BrowserProfile, BrowserProxy } from '../types'

export const SPEEDTEST_ICON_NAME = 'HeartPulse' as const
export const IP_HEALTH_ICON_NAME = 'Radar' as const
export const IMPORT_ICON_NAME = 'ArrowDownToLine' as const
export const EXPORT_ICON_NAME = 'ArrowUpFromLine' as const

export const LATENCY_THRESHOLD_FAST_MS = 200
export const LATENCY_THRESHOLD_WARN_MS = 500

const DIRECT_PROXY_ID = '__direct__'
const SENSITIVE_LINE_PATTERN = /^(\s*["']?(?:password|pass|passwd|uuid|token|secret|psk|auth|private[-_]?key|short[-_]?id|id)["']?\s*[:=]\s*)(.+?)(\s*(?:#.*)?)$/i

export function isDirectProxyConfig(proxyId?: string, proxyConfig?: string): boolean {
  const id = (proxyId || '').trim().toLowerCase()
  const cfg = (proxyConfig || '').trim().toLowerCase()
  return id === DIRECT_PROXY_ID || cfg === 'direct://'
}

export function isChainProxyConfig(proxyConfig?: string): boolean {
  return (proxyConfig || '').trim().toLowerCase().startsWith('chain://')
}

export function getLatencyToneClass(
  latencyMs?: number,
  ok?: boolean,
  isDirect?: boolean,
): string {
  if (isDirect) {
    return 'text-[var(--color-text-muted)]'
  }
  if (latencyMs === -1 || latencyMs === -3) {
    return 'text-[var(--color-text-muted)]'
  }
  if (ok === false || (typeof latencyMs === 'number' && Number.isFinite(latencyMs) && latencyMs < 0)) {
    return 'text-[var(--color-error)]'
  }
  if (typeof latencyMs !== 'number' || !Number.isFinite(latencyMs)) {
    return 'text-[var(--color-text-muted)]'
  }
  if (latencyMs < LATENCY_THRESHOLD_FAST_MS) {
    return 'text-[var(--color-success)]'
  }
  if (latencyMs < LATENCY_THRESHOLD_WARN_MS) {
    return 'text-[var(--color-warning)]'
  }
  return 'text-[var(--color-error)]'
}

export function formatLatencyLabel(
  latencyMs?: number,
  ok?: boolean,
  isDirect?: boolean,
  testedAt?: string,
  compact = false,
): string {
  if (isDirect) {
    return '不适用'
  }
  if (latencyMs === -1) {
    return '测试中...'
  }
  if (latencyMs === -2) {
    return '超时'
  }
  if (latencyMs === -3) {
    return '不支持'
  }
  if (ok === false || (typeof latencyMs === 'number' && Number.isFinite(latencyMs) && latencyMs < 0)) {
    return '不可用'
  }
  if (
    typeof latencyMs !== 'number'
    || !Number.isFinite(latencyMs)
    || (testedAt !== undefined && !testedAt.trim() && ok === undefined)
  ) {
    return compact ? '—' : '未测速'
  }
  return `${Math.round(latencyMs)}ms`
}

function decodeFlexibleBase64(encoded: string): string | null {
  const cleaned = encoded.trim().replace(/-/g, '+').replace(/_/g, '/')
  if (!cleaned) return null
  const padded = cleaned.length % 4 === 0 ? cleaned : cleaned + '='.repeat(4 - (cleaned.length % 4))
  try {
    if (typeof globalThis.atob === 'function') {
      const binary = globalThis.atob(padded)
      const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0))
      return new TextDecoder('utf-8', { fatal: false }).decode(bytes)
    }
  } catch {
    return null
  }
  return null
}

function maskVMessURI(raw: string): string {
  let payload = raw.slice('vmess://'.length).trim()
  const stopIdx = payload.search(/[?#]/)
  if (stopIdx >= 0) {
    payload = payload.slice(0, stopIdx)
  }
  const decoded = decodeFlexibleBase64(payload)
  if (!decoded) return 'vmess://***'
  try {
    const parsed = JSON.parse(decoded) as Record<string, unknown>
    const host = typeof parsed.add === 'string' || typeof parsed.add === 'number'
      ? String(parsed.add).trim()
      : ''
    if (!host) return 'vmess://***'
    const port = typeof parsed.port === 'string' || typeof parsed.port === 'number'
      ? String(parsed.port).trim()
      : ''
    return port ? `vmess://${host}:${port}` : `vmess://${host}`
  } catch {
    return 'vmess://***'
  }
}

function maskSSRURI(raw: string): string {
  const payload = raw.slice('ssr://'.length).trim()
  const decoded = decodeFlexibleBase64(payload)
  if (!decoded) return 'ssr://***'
  const parts = decoded.split(':')
  const host = parts[0]?.trim()
  const port = parts[1]?.trim()
  if (host && port) {
    return `ssr://${host}:${port}`
  }
  return 'ssr://***'
}

function maskSSURI(raw: string): string {
  let body = raw.slice('ss://'.length).trim()
  const hashIdx = body.indexOf('#')
  if (hashIdx >= 0) body = body.slice(0, hashIdx)
  const queryIdx = body.indexOf('?')
  if (queryIdx >= 0) body = body.slice(0, queryIdx)

  const atIdx = body.lastIndexOf('@')
  if (atIdx >= 0) {
    const hostPort = body.slice(atIdx + 1).trim()
    return hostPort ? `ss://***@${hostPort}` : 'ss://***'
  }

  const decoded = decodeFlexibleBase64(body)
  if (decoded) {
    const decodedAtIdx = decoded.lastIndexOf('@')
    if (decodedAtIdx >= 0) {
      const hostPort = decoded.slice(decodedAtIdx + 1).trim()
      if (hostPort) return `ss://***@${hostPort}`
    }
  }
  return 'ss://***'
}

function maskStandardURI(raw: string): string {
  const schemeMatch = raw.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):\/\//)
  const scheme = (schemeMatch?.[1] || 'proxy').toLowerCase()

  try {
    const parsed = new URL(raw)
    const host = parsed.host.trim()
    if (!host) {
      return `${scheme}://***`
    }
    const isHttpOrSocks = scheme === 'http' || scheme === 'https' || scheme.startsWith('socks')
    let userPrefix = ''
    if (parsed.username || parsed.password) {
      const decodedUser = decodeURIComponent(parsed.username)
      if (parsed.password) {
        userPrefix = isHttpOrSocks && decodedUser ? `${decodedUser}:***@` : '***@'
      } else if (decodedUser) {
        userPrefix = isHttpOrSocks ? `${decodedUser}@` : '***@'
      }
    }
    return `${scheme}://${userPrefix}${host}`
  } catch {
    // Fallback manual parsing for non-standard schemes/characters
    const afterScheme = raw.slice((schemeMatch?.[0] || '').length)
    const authorityEnd = afterScheme.search(/[/?#]/)
    const authority = (authorityEnd >= 0 ? afterScheme.slice(0, authorityEnd) : afterScheme).trim()
    const atIdx = authority.lastIndexOf('@')
    if (atIdx >= 0) {
      const userInfo = authority.slice(0, atIdx)
      const hostPort = authority.slice(atIdx + 1).trim()
      if (!hostPort) return `${scheme}://***`
      const isHttpOrSocks = scheme === 'http' || scheme === 'https' || scheme.startsWith('socks')
      const colonIdx = userInfo.indexOf(':')
      const username = (colonIdx >= 0 ? userInfo.slice(0, colonIdx) : userInfo).trim()
      const hasPass = colonIdx >= 0
      let userPrefix = '***@'
      if (isHttpOrSocks && username) {
        userPrefix = hasPass ? `${username}:***@` : `${username}@`
      }
      return `${scheme}://${userPrefix}${hostPort}`
    }
    return authority ? `${scheme}://${authority}` : `${scheme}://***`
  }
}

function maskProxyURI(raw: string): string {
  const lower = raw.toLowerCase()
  if (lower.startsWith('vmess://')) return maskVMessURI(raw)
  if (lower.startsWith('ssr://')) return maskSSRURI(raw)
  if (lower.startsWith('ss://')) return maskSSURI(raw)
  return maskStandardURI(raw)
}

function pickFirstString(record: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const val = record[key]
    if (typeof val === 'string' && val.trim()) return val.trim()
    if (typeof val === 'number' && Number.isFinite(val)) return String(val)
  }
  return ''
}

function maskStructuredProxyConfig(raw: string): string {
  if (raw.startsWith('{')) {
    try {
      let data = JSON.parse(raw) as Record<string, unknown>
      if (Array.isArray(data.proxies) && data.proxies.length > 0 && typeof data.proxies[0] === 'object' && data.proxies[0] !== null) {
        data = data.proxies[0] as Record<string, unknown>
      }
      const proto = pickFirstString(data, ['type', 'protocol']).toLowerCase() || 'proxy'
      const server = pickFirstString(data, ['server', 'address'])
      const port = pickFirstString(data, ['port', 'server_port'])
      if (server) {
        return port ? `${proto}://${server}:${port}` : `${proto}://${server}`
      }
    } catch {
      return ''
    }
  }

  // Lightweight YAML extraction for Clash/Sing-box blocks
  let proto = ''
  let server = ''
  let port = ''
  for (const line of raw.split(/\r?\n/)) {
    const match = line.match(/^\s*-?\s*["']?(type|protocol|server|address|port|server_port)["']?\s*:\s*(.+?)\s*(?:#.*)?$/i)
    if (!match) continue
    const key = match[1].toLowerCase()
    const val = match[2].replace(/^["']|["']$/g, '').trim()
    if (!val) continue
    if ((key === 'type' || key === 'protocol') && !proto) proto = val.toLowerCase()
    if ((key === 'server' || key === 'address') && !server) server = val
    if ((key === 'port' || key === 'server_port') && !port) port = val
  }
  if (server) {
    const resolvedProto = proto || 'proxy'
    return port ? `${resolvedProto}://${server}:${port}` : `${resolvedProto}://${server}`
  }
  return ''
}

function maskGenericSecretLines(raw: string): string {
  return raw
    .split(/\r?\n/)
    .map((line) => line.replace(SENSITIVE_LINE_PATTERN, '$1***$3'))
    .join('\n')
}

export function maskProxyUriOrConfig(raw?: string): string {
  const trimmed = (raw || '').trim()
  if (!trimmed) return ''
  if (trimmed.toLowerCase() === 'direct://') return 'direct://'

  if (isChainProxyConfig(trimmed)) {
    const rest = trimmed.slice('chain://'.length).trim()
    if (!rest) return 'chain://'
    const parts = rest
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => (part.includes('://') ? maskProxyUriOrConfig(part) : part))
    return `chain://${parts.join(',')}`
  }

  if (!trimmed.includes('\n') && !trimmed.startsWith('{') && trimmed.includes('://')) {
    return maskProxyURI(trimmed)
  }

  const structured = maskStructuredProxyConfig(trimmed)
  if (structured) return structured

  return maskGenericSecretLines(trimmed)
}

export function formatProfileProxySummary(
  profile: Pick<BrowserProfile, 'proxyMode' | 'proxyId' | 'proxyConfig' | 'proxyGroupName' | 'proxyBindName'>,
  proxies?: BrowserProxy[],
): string {
  const mode = (profile.proxyMode || '').trim().toLowerCase()
  if (mode === 'dynamic') {
    const group = (profile.proxyGroupName || '').trim()
    return group ? `动态代理 · ${group}` : '动态代理 · 默认池随机'
  }
  if (isDirectProxyConfig(profile.proxyId, profile.proxyConfig)) {
    return '直连（不走代理）'
  }

  const normalizedId = (profile.proxyId || '').trim().toLowerCase()
  const matchedProxy = normalizedId && proxies?.length
    ? proxies.find((item) => (item.proxyId || '').trim().toLowerCase() === normalizedId)
    : undefined

  const bindName = (profile.proxyBindName || matchedProxy?.proxyName || '').trim()
  const rawConfig = (profile.proxyConfig || matchedProxy?.proxyConfig || '').trim()
  const masked = maskProxyUriOrConfig(rawConfig)

  if (bindName && masked) {
    return `${bindName} (${masked})`
  }
  if (bindName) {
    return bindName
  }
  if (masked) {
    return masked
  }
  return '-'
}
