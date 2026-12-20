import type {
  BrowserCore,
  BrowserCoreExtended,
  BrowserCoreInput,
  BrowserCoreSystemImportResult,
  BrowserCoreValidateResult,
} from '../types'
import { ensureMockFallbackAllowed, getBindings, getMockCores, setMockCores } from './runtime'

export async function fetchBrowserCores(): Promise<BrowserCore[]> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserCoreList) {
    return (await bindings.BrowserCoreList()) || []
  }
  ensureMockFallbackAllowed()
  return getMockCores()
}

export async function saveBrowserCore(input: BrowserCoreInput): Promise<boolean> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserCoreSave) {
    await bindings.BrowserCoreSave(input)
    return true
  }
  ensureMockFallbackAllowed()

  const nextCores = [...getMockCores()]
  const index = nextCores.findIndex((core) => core.coreId === input.coreId)
  if (index >= 0) {
    nextCores[index] = input
  } else {
    nextCores.push({ ...input, coreId: input.coreId || `core-${Date.now()}` })
  }
  setMockCores(nextCores)
  return true
}

export async function deleteBrowserCore(coreId: string): Promise<boolean> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserCoreDelete) {
    await bindings.BrowserCoreDelete(coreId)
    return true
  }
  ensureMockFallbackAllowed()
  setMockCores(getMockCores().filter((core) => core.coreId !== coreId))
  return true
}

export async function setDefaultBrowserCore(coreId: string): Promise<boolean> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserCoreSetDefault) {
    await bindings.BrowserCoreSetDefault(coreId)
    return true
  }
  ensureMockFallbackAllowed()
  setMockCores(getMockCores().map((core) => ({ ...core, isDefault: core.coreId === coreId })))
  return true
}

export async function validateBrowserCorePath(corePath: string): Promise<BrowserCoreValidateResult> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserCoreValidate) {
    return (await bindings.BrowserCoreValidate(corePath)) || { valid: false, message: '验证失败' }
  }
  ensureMockFallbackAllowed()
  return { valid: true, message: '路径有效（模拟）' }
}

export async function fetchCoreExtendedInfo(): Promise<BrowserCoreExtended[]> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserCoreExtendedInfo) {
    return (await bindings.BrowserCoreExtendedInfo()) || []
  }
  ensureMockFallbackAllowed()
  return []
}

export async function scanBrowserCores(): Promise<BrowserCore[]> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserCoreScan) {
    return (await bindings.BrowserCoreScan()) || []
  }
  ensureMockFallbackAllowed()
  return getMockCores()
}

export async function importLocalBrowserCore(): Promise<BrowserCore | null> {
  const bindings = await getBindings()
  if (bindings?.BrowserCoreImportLocal) {
    return (await bindings.BrowserCoreImportLocal()) || null
  }
  ensureMockFallbackAllowed()
  return null
}

export async function importLocalBrowserCoreDirectory(): Promise<BrowserCore | null> {
  const bindings = await getBindings()
  if (bindings?.BrowserCoreImportLocalDirectory) {
    return (await bindings.BrowserCoreImportLocalDirectory()) || null
  }
  ensureMockFallbackAllowed()
  return null
}

export async function importSystemBrowsers(): Promise<BrowserCoreSystemImportResult> {
  const bindings = await getBindings()
  if (bindings?.BrowserCoreImportSystem) {
    const result = await bindings.BrowserCoreImportSystem()
    return {
      candidates: result?.candidates || [],
      importedCores: result?.importedCores || [],
      skippedCount: result?.skippedCount || 0,
      discoveredCount: result?.discoveredCount || 0,
    }
  }
  ensureMockFallbackAllowed()
  return {
    candidates: [],
    importedCores: [],
    skippedCount: 0,
    discoveredCount: 0,
  }
}

export async function BrowserCoreDownload(coreName: string, url: string, proxyConfig?: string, engineType?: string): Promise<boolean> {
  const bindings: any = await getBindings()
  if (engineType && bindings?.BrowserCoreDownloadWithEngine) {
    await bindings.BrowserCoreDownloadWithEngine(coreName, url, proxyConfig || '', engineType)
    return true
  }
  if (bindings?.BrowserCoreDownload) {
    await bindings.BrowserCoreDownload(coreName, url, proxyConfig || '')
    return true
  }
  ensureMockFallbackAllowed()
  return true
}

export interface BrowserCoreDownloadRecommendationDTO {
  source: string
  target: {
    platform: string
    arch: string
    label: string
  }
  releaseTag: string
  assetName: string
  downloadUrl: string
  releasesUrl: string
  namePlaceholder: string
  isPrerelease: boolean
}

export async function recommendBrowserCoreDownload(
  source: string,
  proxyConfig = '',
  proxyId = '',
): Promise<BrowserCoreDownloadRecommendationDTO | null> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserCoreRecommendDownload) {
    return (await bindings.BrowserCoreRecommendDownload(source, proxyConfig, proxyId)) || null
  }
  ensureMockFallbackAllowed()
  return null
}

export async function redownloadBrowserCore(coreId: string, url: string, proxyConfig?: string): Promise<boolean> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserCoreRedownload) {
    await bindings.BrowserCoreRedownload(coreId, url, proxyConfig || '')
    return true
  }
  ensureMockFallbackAllowed()
  return true
}

export async function openCorePath(corePath: string): Promise<boolean> {
  const bindings: any = await getBindings()
  if (bindings?.OpenCorePath) {
    await bindings.OpenCorePath(corePath)
    return true
  }
  return false
}
