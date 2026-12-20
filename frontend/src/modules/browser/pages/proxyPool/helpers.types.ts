import type { BrowserProxy } from '../../types'

export const BUILTIN_PROXY_IDS = new Set(['__direct__'])

export const BUILTIN_PROXIES: BrowserProxy[] = [
  { proxyId: '__direct__', proxyName: '直连（不走代理）', proxyConfig: 'direct://' },
]

export interface ClashProxy {
  name: string
  type: string
  server: string
  port: number
  [key: string]: unknown
}

export type ProxyImportMode = 'clash' | 'direct'

export interface DirectImportForm {
  proxyName: string
  protocol: 'http' | 'https' | 'socks5'
  server: string
  port: string
  username: string
  password: string
}

export const DIRECT_QUICK_IMPORT_TEMPLATE = `{
  "name": "",
  "group": "",
  "protocol": "http",
  "server": "",
  "port": "",
  "username": "",
  "password": ""
}`

export const DIRECT_PROXY_PROTOCOL_OPTIONS = [
  { value: 'http', label: 'HTTP' },
  { value: 'https', label: 'HTTPS' },
  { value: 'socks5', label: 'SOCKS5' },
] as const

export const INITIAL_DIRECT_IMPORT_FORM: DirectImportForm = {
  proxyName: '',
  protocol: 'http',
  server: '',
  port: '',
  username: '',
  password: '',
}

export interface ImportCandidate {
  proxyName: string
  proxyConfig: string
  groupName?: string
}

export interface ChainResolvedHop {
  proxyId: string
  proxyName: string
  protocol: string
  server: string
  port: number
  missing: boolean
}

export interface ProxyDisplayInfo {
  proxyId: string
  proxyName: string
  proxyConfig: string
  speedTestFingerprint?: string
  groupName: string
  dnsServers?: string
  sourceId: string
  sourceUrl: string
  sourceAutoRefresh: boolean
  sourceRefreshIntervalM: number
  sourceLastRefreshAt: string
  sourceMissing?: boolean
  sourceMissingSince?: string
  type: string
  server: string
  port: number
  latencyMs?: number
  isChain?: boolean
  chainHopIds?: string[]
  chainHops?: ChainResolvedHop[]
  chainHasMissingHop?: boolean
}

export function isSelectableProxyDisplay(record: Pick<ProxyDisplayInfo, 'proxyId'>): boolean {
  return !BUILTIN_PROXY_IDS.has(record.proxyId)
}

export interface ProxyUsageData {
  proxyUsageMap: Map<string, import('../../types').BrowserProfile[]>
  proxyChainRefMap: Map<string, import('../../types').BrowserProxy[]>
}

export interface ProxyDeleteImpact {
  affectedProfiles: import('../../types').BrowserProfile[]
  affectedChains: import('../../types').BrowserProxy[]
}

export interface URLImportSourceMeta {
  sourceId: string
  sourceUrl: string
  sourceNamePrefix: string
  sourceGroupName: string
  sourceDnsServers: string
  sourceAutoRefresh: boolean
  sourceRefreshIntervalM: number
  sourceLastRefreshAt: string
  /** 拉取订阅内容时使用的代理（空为直连） */
  sourceFetchProxyId: string
  /** 最近一次刷新失败的错误信息（空表示最近一次成功或未刷新过） */
  sourceLastRefreshError: string
}
