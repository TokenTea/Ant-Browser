import { recommendBrowserCoreDownload, type BrowserCoreDownloadRecommendationDTO } from '../../api'
import type { CoreDownloadSource } from '../coreManagement.types'

export const FINGERPRINT_CHROMIUM_RELEASES_URL = 'https://github.com/adryfish/fingerprint-chromium/releases'
export const ALIASMODE_CHROMIUM_RELEASES_URL = 'https://github.com/aliasmode/aliasmode-chromium/releases'

export interface CoreDownloadSourceInfo {
  source: CoreDownloadSource
  releasesUrl: string
  namePlaceholder: string
}

export type CoreDownloadRecommendation = BrowserCoreDownloadRecommendationDTO

export function getCoreDownloadSourceInfo(source: CoreDownloadSource = 'aliasmode-chromium'): CoreDownloadSourceInfo {
  if (source === 'aliasmode-chromium') {
    return {
      source,
      releasesUrl: ALIASMODE_CHROMIUM_RELEASES_URL,
      namePlaceholder: '例如: aliasmode-chromium',
    }
  }
  return {
    source,
    releasesUrl: FINGERPRINT_CHROMIUM_RELEASES_URL,
    namePlaceholder: '例如: chrome-latest',
  }
}

export async function fetchCoreDownloadRecommendation(
  source: CoreDownloadSource = 'aliasmode-chromium',
  proxyConfig = '__system__',
  proxyId = '',
): Promise<CoreDownloadRecommendation | null> {
  return recommendBrowserCoreDownload(source, proxyConfig, proxyId)
}
