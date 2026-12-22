import { parseChainSocks5Config } from '../../utils/chainProxyParser.ts'

export { parseChainSocks5Config }

export function isChainProxyConfig(proxyConfig: string): boolean {
  return proxyConfig.trim().toLowerCase().startsWith('chain://')
}

export function parseChainHopIds(proxyConfig: string): string[] {
  const cfg = proxyConfig.trim()
  if (!isChainProxyConfig(cfg)) return []
  const raw = cfg.slice('chain://'.length).trim()
  if (!raw) return []
  return raw
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean)
}

export function buildChainProxyConfig(hopIds: string[]): string {
  return `chain://${hopIds.map((id) => id.trim()).filter(Boolean).join(',')}`
}
