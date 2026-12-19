import type { CoreEngineType } from '../types'

export type CoreDownloadSource = 'fingerprint-chromium' | 'aliasmode-chromium'

export interface CoreDisplayInfo {
  coreId: string
  coreName: string
  corePath: string
  engineType: CoreEngineType | string
  effectiveEngineType: CoreEngineType | string
  engineSource: string
  isDefault: boolean
  pathValid: boolean
  pathMessage: string
  chromeVersion: string
  instanceCount: number
}

export interface CoreSettingsForm {
  userDataRoot: string
  defaultFingerprintArgs: string
  defaultLaunchArgs: string
  defaultStartUrls: string
  restoreLastSession: boolean
  autoSyncDisplayScale: boolean
  bridgeCustomDns: string
}

export interface CoreEditForm {
  coreName: string
  corePath: string
  engineType: CoreEngineType | string
}

export interface CoreDownloadForm {
  coreId?: string
  source: CoreDownloadSource
  name: string
  url: string
  proxyMode: string
  proxyId: string
  mode?: 'download' | 'redownload'
}

export interface CoreDownloadProgress {
  phase: string
  progress: number
  message: string
}
