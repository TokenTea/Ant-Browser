import {
  DIRECT_PROXY_ID,
  parseChainSocks5Config,
} from '../utils/chainProxyParser'

export type SpeedResult = { ok: boolean; latencyMs: number; engine?: string; error: string; testedAt?: string; fingerprint?: string }
export { DIRECT_PROXY_ID, parseChainSocks5Config }

export const ALL_GROUP = '__all__'
export const SPEED_RESULT_EVENT = 'proxy:speed:result'
export const BATCH_TEST_CONCURRENCY = 20

export function formatProxyConfigForDisplay(proxyConfig: string, allProxies?: Array<{ proxyId: string; proxyName: string }>): string {
  const raw = (proxyConfig || '').trim()
  if (raw.toLowerCase().startsWith('chain://')) {
    const hopIds = raw.slice('chain://'.length).split(',').map(id => id.trim()).filter(Boolean)
    if (allProxies && allProxies.length > 0) {
      const byId = new Map(allProxies.map(p => [p.proxyId.trim().toLowerCase(), p.proxyName || p.proxyId]))
      const names = hopIds.map(id => byId.get(id.toLowerCase()) || id)
      return `代理链 · ${names.join(' → ')}`
    }
    return `代理链 (${hopIds.length} 跳)`
  }

  const legacyChain = parseChainSocks5Config(raw)
  if (!legacyChain) {
    return raw
  }
  const firstServer = (legacyChain.first?.server || '').trim()
  const secondServer = (legacyChain.second?.server || '').trim()
  if (!firstServer || !secondServer) return raw
  return `${firstServer} -> ${secondServer}（旧版链式，建议重建）`
}
