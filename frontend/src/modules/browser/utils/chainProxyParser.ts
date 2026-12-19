import type { BrowserProxy } from '../types'

const LEGACY_CHAIN_SOCKS5_PREFIX = 'chain+socks5://'
export const DIRECT_PROXY_ID = '__direct__'

export interface ChainSocks5HopConfig {
  protocol: 'http' | 'socks5'
  server: string
  port: number
  username?: string
  password?: string
}

export interface ChainSocks5Config {
  localPort?: number
  first: ChainSocks5HopConfig
  second: ChainSocks5HopConfig
}

const BUILTIN_DIRECT_PROXY: BrowserProxy = {
  proxyId: DIRECT_PROXY_ID,
  proxyName: '直连（不走代理）',
  proxyConfig: 'direct://',
}

function normalizeHop(raw: unknown): ChainSocks5HopConfig | null {
  if (!raw || typeof raw !== 'object') return null
  const hop = raw as Record<string, unknown>
  const protocol = String(hop.protocol || '').trim().toLowerCase()
  if (protocol && protocol !== 'socks5' && protocol !== 'http') return null

  const server = String(hop.server || '').trim()
  if (!server) return null

  const portVal = Number(hop.port || 0)
  if (!Number.isInteger(portVal) || portVal < 1 || portVal > 65535) return null

  const username = String(hop.username || '').trim()
  const password = hop.password === undefined || hop.password === null ? '' : String(hop.password)
  if (password && !username) return null

  return {
    protocol: protocol === 'http' ? 'http' : 'socks5',
    server,
    port: portVal,
    username: username || undefined,
    password: password || undefined,
  }
}

export function parseChainSocks5Config(proxyConfig: string): ChainSocks5Config | null {
  const cfg = proxyConfig.trim()
  if (!cfg.toLowerCase().startsWith(LEGACY_CHAIN_SOCKS5_PREFIX)) {
    return null
  }
  const encoded = cfg.slice(LEGACY_CHAIN_SOCKS5_PREFIX.length)
  if (!encoded) {
    return null
  }

  try {
    const decoded = decodeURIComponent(encoded)
    const parsed = JSON.parse(decoded) as Record<string, unknown>
    const first = normalizeHop(parsed.first)
    const second = normalizeHop(parsed.second)
    if (!first || !second) return null

    const localPortRaw = parsed.localPort
    const localPortNum = localPortRaw === undefined || localPortRaw === null || localPortRaw === ''
      ? 0
      : Number(localPortRaw)
    if (!Number.isInteger(localPortNum) || localPortNum < 0 || localPortNum > 65535) return null

    return {
      first,
      second,
      localPort: localPortNum > 0 ? localPortNum : undefined,
    }
  } catch {
    return null
  }
}

export function ensureBuiltinDirectProxy(proxies: BrowserProxy[]): BrowserProxy[] {
  if (proxies.some((proxy) => proxy.proxyId === DIRECT_PROXY_ID)) {
    return proxies
  }
  return [BUILTIN_DIRECT_PROXY, ...proxies]
}
