import type { BrowserProfile, BrowserProxy, ProxyIPHealthResult } from '../../types'
import { isChainProxyConfig, isDirectProxyConfig } from '../../utils/proxyStatusDisplay'
import { parseChainHopIds } from './helpers.chain'
import type { ProxyDeleteImpact, ProxyUsageData } from './helpers.types'

export * from './helpers.types'
export * from './helpers.chain'
export * from './helpers.clash'
export * from './helpers.direct'
export * from './helpers.sources'

export function parseProxyIPHealthJson(raw?: string): ProxyIPHealthResult | null {
  const trimmed = (raw || '').trim()
  if (!trimmed) return null
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown> | null
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null
    }
    const rawFraud = Number(parsed.fraudScore)
    return {
      proxyId: typeof parsed.proxyId === 'string' ? parsed.proxyId : '',
      ok: Boolean(parsed.ok),
      source: typeof parsed.source === 'string' ? parsed.source : '',
      error: typeof parsed.error === 'string' ? parsed.error : '',
      ip: typeof parsed.ip === 'string' ? parsed.ip : '',
      fraudScore: Number.isFinite(rawFraud) ? rawFraud : 0,
      isResidential: Boolean(parsed.isResidential),
      isBroadcast: Boolean(parsed.isBroadcast),
      country: typeof parsed.country === 'string' ? parsed.country : '',
      region: typeof parsed.region === 'string' ? parsed.region : '',
      city: typeof parsed.city === 'string' ? parsed.city : '',
      asOrganization: typeof parsed.asOrganization === 'string' ? parsed.asOrganization : '',
      rawData: parsed.rawData && typeof parsed.rawData === 'object' && !Array.isArray(parsed.rawData)
        ? (parsed.rawData as Record<string, unknown>)
        : {},
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
    }
  } catch (error) {
    console.warn('解析代理 IP 健康缓存 JSON 失败:', error)
    return null
  }
}

export function normalizeProxyConfigKey(raw?: string): string {
  const trimmed = (raw || '').trim().replace(/\r\n/g, '\n')
  if (!trimmed) return ''
  if (trimmed.toLowerCase() === 'direct://') return 'direct://'
  return trimmed
}

export function buildProxyUsageData(
  profiles: BrowserProfile[],
  proxies: BrowserProxy[],
): ProxyUsageData {
  const proxyUsageMap = new Map<string, BrowserProfile[]>()
  const proxyChainRefMap = new Map<string, BrowserProxy[]>()

  const proxyByIdLower = new Map<string, BrowserProxy>()
  const proxiesByConfigKey = new Map<string, BrowserProxy[]>()

  for (const proxy of proxies) {
    const idKey = (proxy.proxyId || '').trim().toLowerCase()
    if (idKey && !proxyByIdLower.has(idKey)) {
      proxyByIdLower.set(idKey, proxy)
    }
    const cfgKey = normalizeProxyConfigKey(proxy.proxyConfig)
    if (cfgKey && !isDirectProxyConfig(proxy.proxyId, proxy.proxyConfig)) {
      const list = proxiesByConfigKey.get(cfgKey) || []
      list.push(proxy)
      proxiesByConfigKey.set(cfgKey, list)
    }
  }

  // 记录每个节点被哪些 chain:// 代理链引用
  for (const proxy of proxies) {
    if (!isChainProxyConfig(proxy.proxyConfig)) continue
    const hopIds = parseChainHopIds(proxy.proxyConfig)
    const seenHops = new Set<string>()
    for (const hopId of hopIds) {
      const matched = proxyByIdLower.get(hopId.toLowerCase())
      const resolvedId = matched ? matched.proxyId : hopId
      if (!resolvedId || seenHops.has(resolvedId)) continue
      seenHops.add(resolvedId)
      const refs = proxyChainRefMap.get(resolvedId) || []
      refs.push(proxy)
      proxyChainRefMap.set(resolvedId, refs)
    }
  }

  // 统计非软删除且非动态代理模式的实例对池节点的直接绑定
  const seenProfilePerProxy = new Map<string, Set<string>>()
  const addBinding = (targetProxyId: string, profile: BrowserProfile) => {
    if (!targetProxyId) return
    let seen = seenProfilePerProxy.get(targetProxyId)
    if (!seen) {
      seen = new Set<string>()
      seenProfilePerProxy.set(targetProxyId, seen)
    }
    if (seen.has(profile.profileId)) return
    seen.add(profile.profileId)
    const list = proxyUsageMap.get(targetProxyId) || []
    list.push(profile)
    proxyUsageMap.set(targetProxyId, list)
  }

  for (const profile of profiles) {
    if (profile.deletedAt) continue
    if ((profile.proxyMode || '').trim().toLowerCase() === 'dynamic') continue

    const rawProxyId = (profile.proxyId || '').trim()
    if (rawProxyId) {
      const matched = proxyByIdLower.get(rawProxyId.toLowerCase())
      addBinding(matched ? matched.proxyId : rawProxyId, profile)
    }

    const cfgKey = normalizeProxyConfigKey(profile.proxyConfig)
    if (cfgKey) {
      if (cfgKey === 'direct://') {
        addBinding('__direct__', profile)
      } else {
        const matchedList = proxiesByConfigKey.get(cfgKey) || []
        for (const matched of matchedList) {
          addBinding(matched.proxyId, profile)
        }
      }
    }
  }

  return { proxyUsageMap, proxyChainRefMap }
}

export function getProxyDeleteImpact(
  targetIds: string[],
  proxyUsageMap: Map<string, BrowserProfile[]>,
  proxyChainRefMap: Map<string, BrowserProxy[]>,
): ProxyDeleteImpact {
  const targetIdSet = new Set(targetIds.filter(Boolean))
  const affectedProfileMap = new Map<string, BrowserProfile>()
  const affectedChainMap = new Map<string, BrowserProxy>()

  for (const proxyId of targetIdSet) {
    const directProfiles = proxyUsageMap.get(proxyId) || []
    for (const profile of directProfiles) {
      affectedProfileMap.set(profile.profileId, profile)
    }

    const refChains = proxyChainRefMap.get(proxyId) || []
    for (const chain of refChains) {
      if (!targetIdSet.has(chain.proxyId)) {
        affectedChainMap.set(chain.proxyId, chain)
      }
      const chainProfiles = proxyUsageMap.get(chain.proxyId) || []
      for (const profile of chainProfiles) {
        affectedProfileMap.set(profile.profileId, profile)
      }
    }
  }

  return {
    affectedProfiles: Array.from(affectedProfileMap.values()),
    affectedChains: Array.from(affectedChainMap.values()),
  }
}

export function formatOccupancyTooltip(
  boundProfiles: BrowserProfile[],
  chainRefs: BrowserProxy[] = [],
  maxNames = 8,
): string {
  const parts: string[] = []
  if (boundProfiles.length > 0) {
    const names = boundProfiles
      .slice(0, maxNames)
      .map(profile => profile.profileName || profile.profileId)
    const suffix = boundProfiles.length > maxNames ? ` ...等 ${boundProfiles.length} 个` : ''
    parts.push(`已绑定实例：${names.join('、')}${suffix}`)
  } else {
    parts.push('未被实例直接绑定')
  }

  if (chainRefs.length > 0) {
    const chainNames = chainRefs
      .slice(0, maxNames)
      .map(chain => chain.proxyName || chain.proxyId)
    const chainSuffix = chainRefs.length > maxNames ? ` ...等 ${chainRefs.length} 条` : ''
    parts.push(`被代理链引用：${chainNames.join('、')}${chainSuffix}`)
  }

  return parts.join('\n')
}
