import type { BrowserProxy, ProxyBridgeWarmupResult, ProxyIPHealthResult, ProxyLocationResolveResult, ProxyMissingCleanupResult, ProxySourceRefreshResult, ProxySpeedTestResult, SourceAlignRecord } from '../types'
import { ensureMockFallbackAllowed, getBindings, getGoApp, getMockProxies, nowISOString, setMockProxies } from './runtime'

/** 读取订阅源的对齐记录（最新在前；后端随 config.yaml 持久化） */
export async function fetchSourceAlignRecords(sourceId: string): Promise<SourceAlignRecord[]> {
  const bindings: any = await getBindings()
  const trimmed = sourceId.trim()
  if (!trimmed) return []
  if (bindings?.BrowserProxyAlignRecords) {
    return (await bindings.BrowserProxyAlignRecords(trimmed)) || []
  }
  const goApp = getGoApp()
  if (goApp?.BrowserProxyAlignRecords) {
    return (await goApp.BrowserProxyAlignRecords(trimmed)) || []
  }
  return []
}

export interface ClashImportURLResult {
  url: string
  content: string
  proxyCount: number
  dnsServers?: string
  suggestedGroup?: string
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

const BACKEND_STARTUP_RETRY_DELAYS_MS = [100, 250, 500, 1000, 2000]

function errorMessage(value: unknown): string {
  if (value instanceof Error) return value.message
  if (typeof value === 'string') return value
  if (!value || typeof value !== 'object') return String(value)

  const source = value as Record<string, unknown>
  for (const key of ['message', 'error', 'detail']) {
    if (typeof source[key] === 'string') return source[key] as string
  }
  return String(value)
}

function isBackendStartupError(value: unknown): boolean {
  const message = errorMessage(value)
  return message.includes('代理数据加载上下文不可用')
    || message.includes('应用未初始化')
    || message.includes('应用上下文未初始化')
}

async function withBackendStartupRetry<T>(operation: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await operation()
    } catch (error) {
      const delay = BACKEND_STARTUP_RETRY_DELAYS_MS[attempt]
      if (!isBackendStartupError(error) || delay === undefined) {
        throw error
      }
      await sleep(delay)
    }
  }
}

export async function fetchBrowserProxies(): Promise<BrowserProxy[]> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProxyList) {
    return (await withBackendStartupRetry(() => bindings.BrowserProxyList())) || []
  }
  ensureMockFallbackAllowed()
  return getMockProxies()
}

export async function fetchBrowserProxyGroups(): Promise<string[]> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProxyListGroups) {
    return (await withBackendStartupRetry(() => bindings.BrowserProxyListGroups())) || []
  }
  ensureMockFallbackAllowed()
  return []
}

export async function fetchBrowserProxiesByGroup(groupName: string): Promise<BrowserProxy[]> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProxyListByGroup) {
    return (await bindings.BrowserProxyListByGroup(groupName)) || []
  }
  ensureMockFallbackAllowed()
  return getMockProxies().filter((proxy) => proxy.groupName === groupName)
}

export async function fetchClashImportFromURL(targetURL: string, proxyId = ''): Promise<ClashImportURLResult> {
  const bindings: any = await getBindings()
  const trimmedProxyId = proxyId.trim()
  if (trimmedProxyId && bindings?.BrowserProxyFetchClashByURLWithProxy) {
    return (
      (await bindings.BrowserProxyFetchClashByURLWithProxy(targetURL, trimmedProxyId)) || {
        url: targetURL,
        content: '',
        proxyCount: 0,
      }
    )
  }
  if (bindings?.BrowserProxyFetchClashByURL) {
    return (
      (await bindings.BrowserProxyFetchClashByURL(targetURL)) || {
        url: targetURL,
        content: '',
        proxyCount: 0,
      }
    )
  }

  const goApp = getGoApp()
  if (trimmedProxyId && goApp?.BrowserProxyFetchClashByURLWithProxy) {
    return (
      (await goApp.BrowserProxyFetchClashByURLWithProxy(targetURL, trimmedProxyId)) || {
        url: targetURL,
        content: '',
        proxyCount: 0,
      }
    )
  }
  if (goApp?.BrowserProxyFetchClashByURL) {
    return (
      (await goApp.BrowserProxyFetchClashByURL(targetURL)) || {
        url: targetURL,
        content: '',
        proxyCount: 0,
      }
    )
  }

  throw new Error('当前环境不支持 URL 导入 Clash 配置')
}

export async function saveBrowserProxies(proxies: BrowserProxy[]): Promise<boolean> {
  const bindings: any = await getBindings()
  if (bindings?.SaveBrowserProxies) {
    await bindings.SaveBrowserProxies(proxies)
    return true
  }
  ensureMockFallbackAllowed()
  setMockProxies(proxies)
  return true
}

/**
 * 清理订阅刷新后标记为异常的节点。
 * dryRun=true 只做引用检查与统计，不落盘；后端会跳过仍被实例或订阅拉取绑定的行。
 */
export async function cleanupMissingProxies(sourceId = '', dryRun = false): Promise<ProxyMissingCleanupResult> {
  const bindings: any = await getBindings()
  const trimmed = sourceId.trim()
  const emptyResult: ProxyMissingCleanupResult = {
    sourceId: trimmed,
    scanned: 0,
    deletable: 0,
    deleted: 0,
    skipped: [],
    dryRun,
  }
  if (bindings?.BrowserProxyCleanupMissing) {
    return (await withBackendStartupRetry(() => bindings.BrowserProxyCleanupMissing(trimmed, dryRun))) || emptyResult
  }
  const goApp = getGoApp()
  if (goApp?.BrowserProxyCleanupMissing) {
    return (await withBackendStartupRetry(() => goApp.BrowserProxyCleanupMissing(trimmed, dryRun))) || emptyResult
  }
  throw new Error('当前环境不支持清理异常节点')
}

/** 刷新订阅源：后端统一匹配（名称 → 同国家 → 标记异常），与定时刷新同一条链路 */
export async function refreshProxySource(sourceId: string, proxyId = ''): Promise<ProxySourceRefreshResult> {
  const bindings: any = await getBindings()
  const trimmedSourceId = sourceId.trim()
  const trimmedProxyId = proxyId.trim()
  const emptyResult: ProxySourceRefreshResult = {
    sourceId: trimmedSourceId, sourceUrl: '', fetched: 0, nameMatched: 0,
    countryMatched: 0, added: 0, markedMissing: 0, total: 0,
  }
  if (bindings?.BrowserProxyRefreshSource) {
    return (await bindings.BrowserProxyRefreshSource(trimmedSourceId, trimmedProxyId)) || emptyResult
  }
  const goApp = getGoApp()
  if (goApp?.BrowserProxyRefreshSource) {
    return (await goApp.BrowserProxyRefreshSource(trimmedSourceId, trimmedProxyId)) || emptyResult
  }
  throw new Error('当前环境不支持订阅刷新')
}

/** 更新订阅源配置（自动更新开关/间隔/拉取代理），按 sourceId 批量落到该源所有行 */
export async function updateProxySourceConfig(
  sourceId: string,
  autoRefresh: boolean,
  intervalM: number,
  fetchProxyId: string,
): Promise<boolean> {
  const bindings: any = await getBindings()
  const trimmedSourceId = sourceId.trim()
  if (!trimmedSourceId) throw new Error('订阅源 ID 不能为空')
  if (bindings?.BrowserProxyUpdateSourceConfig) {
    await bindings.BrowserProxyUpdateSourceConfig(trimmedSourceId, autoRefresh, intervalM, fetchProxyId.trim())
    return true
  }
  const goApp = getGoApp()
  if (goApp?.BrowserProxyUpdateSourceConfig) {
    await goApp.BrowserProxyUpdateSourceConfig(trimmedSourceId, autoRefresh, intervalM, fetchProxyId.trim())
    return true
  }
  throw new Error('当前环境不支持订阅源配置编辑')
}

/** 持久化订阅源忽略名单（导入预览取消勾选的节点），定时刷新不再导入它们 */
export async function setSourceIgnoredProxyNames(sourceId: string, names: string[]): Promise<boolean> {
  const bindings: any = await getBindings()
  const trimmedSourceId = sourceId.trim()
  if (!trimmedSourceId) return false
  if (bindings?.BrowserProxySetSourceIgnoredNames) {
    await bindings.BrowserProxySetSourceIgnoredNames(trimmedSourceId, names)
    return true
  }
  const goApp = getGoApp()
  if (goApp?.BrowserProxySetSourceIgnoredNames) {
    await goApp.BrowserProxySetSourceIgnoredNames(trimmedSourceId, names)
    return true
  }
  return false
}

export async function validateProxyConfig(proxyConfig: string, proxyId: string): Promise<{ supported: boolean; errorMsg: string }> {
  const bindings: any = await getBindings()
  if (bindings?.ValidateProxyConfig) {
    return (await bindings.ValidateProxyConfig(proxyConfig, proxyId)) || { supported: true, errorMsg: '' }
  }
  ensureMockFallbackAllowed()
  return { supported: true, errorMsg: '' }
}

export async function testProxyConnectivity(proxyId: string, proxyConfig: string): Promise<ProxySpeedTestResult> {
  const bindings: any = await getBindings()
  if (bindings?.TestProxyConnectivity) {
    return (await bindings.TestProxyConnectivity(proxyId, proxyConfig)) || { proxyId, ok: false, latencyMs: 0, engine: 'unknown', error: '调用失败' }
  }
  ensureMockFallbackAllowed()
  await sleep(300 + Math.random() * 500)
  return { proxyId, ok: true, latencyMs: Math.floor(100 + Math.random() * 200), engine: 'mock', error: '' }
}

export async function testProxyRealConnectivity(proxyId: string): Promise<ProxySpeedTestResult> {
  const bindings: any = await getBindings()
  if (bindings?.TestProxyRealConnectivity) {
    return (await bindings.TestProxyRealConnectivity(proxyId)) || { proxyId, ok: false, latencyMs: 0, engine: 'unknown', error: '调用失败' }
  }
  ensureMockFallbackAllowed()
  await sleep(300 + Math.random() * 500)
  return { proxyId, ok: true, latencyMs: Math.floor(100 + Math.random() * 400), engine: 'mock', error: '' }
}

export async function browserProxyTestSpeed(proxyId: string): Promise<ProxySpeedTestResult> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProxyTestSpeed) {
    return (await bindings.BrowserProxyTestSpeed(proxyId)) || { proxyId, ok: false, latencyMs: 0, engine: 'unknown', error: '调用失败' }
  }
  ensureMockFallbackAllowed()
  await sleep(300 + Math.random() * 500)
  return { proxyId, ok: true, latencyMs: Math.floor(100 + Math.random() * 400), engine: 'mock', error: '' }
}

export async function browserProxyBatchTestSpeed(proxyIds: string[], concurrency: number = 20): Promise<ProxySpeedTestResult[]> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProxyBatchTestSpeed) {
    return (await bindings.BrowserProxyBatchTestSpeed(proxyIds, concurrency)) || []
  }
  ensureMockFallbackAllowed()
  await sleep(1000)
  return proxyIds.map((proxyId) => ({ proxyId, ok: true, latencyMs: Math.floor(100 + Math.random() * 400), engine: 'mock', error: '' }))
}

export async function browserProxyWarmupBridge(proxyId: string): Promise<ProxyBridgeWarmupResult> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProxyWarmupBridge) {
    return (await bindings.BrowserProxyWarmupBridge(proxyId)) || {
      proxyId,
      ok: false,
      engine: '',
      socksUrl: '',
      latencyMs: 0,
      error: '调用失败',
    }
  }
  ensureMockFallbackAllowed()
  await sleep(200)
  return { proxyId, ok: true, engine: 'mock', socksUrl: '', latencyMs: 0, error: '' }
}

export async function browserProxyWarmupBridgeWithConfig(proxyId: string, proxyConfig: string): Promise<ProxyBridgeWarmupResult> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProxyWarmupBridgeWithConfig) {
    return (await bindings.BrowserProxyWarmupBridgeWithConfig(proxyId, proxyConfig)) || {
      proxyId,
      ok: false,
      engine: '',
      socksUrl: '',
      latencyMs: 0,
      error: '调用失败',
    }
  }
  ensureMockFallbackAllowed()
  return browserProxyWarmupBridge(proxyId)
}

export async function browserProxyBatchWarmupBridge(proxyIds: string[], concurrency: number = 5): Promise<ProxyBridgeWarmupResult[]> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProxyBatchWarmupBridge) {
    return (await bindings.BrowserProxyBatchWarmupBridge(proxyIds, concurrency)) || []
  }
  ensureMockFallbackAllowed()
  await sleep(400)
  return proxyIds.map((proxyId) => ({ proxyId, ok: true, engine: 'mock', socksUrl: '', latencyMs: 0, error: '' }))
}

export async function browserProxyCheckIPHealth(proxyId: string): Promise<ProxyIPHealthResult> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProxyCheckIPHealth) {
    return (
      (await bindings.BrowserProxyCheckIPHealth(proxyId)) || {
        proxyId,
        ok: false,
        source: 'ip_health',
        error: '调用失败',
        ip: '',
        fraudScore: 0,
        isResidential: false,
        isBroadcast: false,
        country: '',
        region: '',
        city: '',
        asOrganization: '',
        rawData: {},
        updatedAt: nowISOString(),
      }
    )
  }

  ensureMockFallbackAllowed()
  await sleep(600)
  return {
    proxyId,
    ok: true,
    source: 'ip_health',
    error: '',
    ip: '127.0.0.1',
    fraudScore: Math.floor(Math.random() * 100),
    isResidential: Math.random() > 0.5,
    isBroadcast: false,
    country: 'Mock',
    region: 'Mock',
    city: 'Mock',
    asOrganization: 'Mock ISP',
    rawData: {},
    updatedAt: nowISOString(),
  }
}

export async function browserProxyResolveLocation(proxyId: string): Promise<ProxyLocationResolveResult> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProxyResolveLocation) {
    return (await bindings.BrowserProxyResolveLocation(proxyId)) || {
      proxyId,
      ok: false,
      auto: false,
      source: 'location',
      error: '调用失败',
      ip: '',
      country: '',
      region: '',
      city: '',
      timezone: '',
      lang: '',
      resolvedAt: nowISOString(),
    }
  }

  ensureMockFallbackAllowed()
  await sleep(400)
  return {
    proxyId,
    ok: true,
    auto: true,
    source: 'mock',
    error: '',
    ip: '127.0.0.1',
    country: 'US',
    region: 'New York',
    city: 'New York',
    timezone: 'America/New_York',
    lang: 'en-US',
    resolvedAt: nowISOString(),
  }
}

export async function browserProxyBatchCheckIPHealth(proxyIds: string[], concurrency: number = 10): Promise<ProxyIPHealthResult[]> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProxyBatchCheckIPHealth) {
    return (await bindings.BrowserProxyBatchCheckIPHealth(proxyIds, concurrency)) || []
  }

  ensureMockFallbackAllowed()
  await sleep(1200)
  return proxyIds.map((proxyId) => ({
    proxyId,
    ok: true,
    source: 'ip_health',
    error: '',
    ip: '127.0.0.1',
    fraudScore: Math.floor(Math.random() * 100),
    isResidential: Math.random() > 0.5,
    isBroadcast: false,
    country: 'Mock',
    region: 'Mock',
    city: 'Mock',
    asOrganization: 'Mock ISP',
    rawData: {},
    updatedAt: nowISOString(),
  }))
}
