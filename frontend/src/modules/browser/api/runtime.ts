import { getWailsBindings, getWailsGoApp, type WailsGoApp } from '../../../shared/wails/bindings'
import type { BrowserCore, BrowserProfile, BrowserProxy, BrowserSettings } from '../types'

export type { WailsGoApp }

export interface ClashImportURLPayload {
  url: string
  content: string
  proxyCount: number
  dnsServers?: string
  suggestedGroup?: string
}

export type GoAppBindings = Omit<
  WailsGoApp,
  'BrowserProxyFetchClashByURL' | 'BrowserProxyFetchClashByURLWithProxy'
> & {
  BrowserProxyFetchClashByURL?: (targetURL: string) => Promise<ClashImportURLPayload | null>
  BrowserProxyFetchClashByURLWithProxy?: (targetURL: string, proxyId: string) => Promise<ClashImportURLPayload | null>
}

export async function getBindings(): Promise<WailsGoApp | null> {
  return getWailsBindings()
}

export function getGoApp(): GoAppBindings | null {
  return getWailsGoApp() as GoAppBindings | null
}

export function nowISOString(): string {
  return new Date().toISOString()
}

export function allowMockFallback(): boolean {
  const viteImportMeta = import.meta as ImportMeta & { env?: { DEV?: boolean } }
  return viteImportMeta.env?.DEV === true
}

export function backendUnavailableError(): Error {
  return new Error('当前环境未连接浏览器后端')
}

export function ensureMockFallbackAllowed(): void {
  if (!allowMockFallback()) {
    throw backendUnavailableError()
  }
}

export function createDefaultBrowserSettings(): BrowserSettings {
  return {
    userDataRoot: 'data',
    defaultFingerprintArgs: [],
    defaultLaunchArgs: [],
    defaultStartUrls: [],
    restoreLastSession: false,
    autoSyncDisplayScale: true,
    maxConcurrentInstances: 0,
    bridgeCustomDns: '',
  }
}

let mockProfiles: BrowserProfile[] = [
  {
    profileId: 'mock-1',
    profileName: '默认指纹配置',
    userDataDir: 'data/default',
    coreId: 'default',
    fingerprintArgs: ['--fingerprint-brand=Chrome', '--fingerprint-platform=windows'],
    proxyId: '',
    proxyConfig: '',
    memoryLimitMb: 0,
    launchArgs: ['--disable-features=Translate'],
    tags: ['默认'],
    keywords: [],
    running: false,
    pid: 0,
    runtimeWarning: '',
    proxyBindError: '',
    lastError: '',
    createdAt: nowISOString(),
    updatedAt: nowISOString(),
  },
]

let mockCores: BrowserCore[] = []
let mockProxies: BrowserProxy[] = []

export function getMockProfiles(): BrowserProfile[] {
  return mockProfiles
}

export function setMockProfiles(next: BrowserProfile[]): void {
  mockProfiles = next
}

export function getMockCores(): BrowserCore[] {
  return mockCores
}

export function setMockCores(next: BrowserCore[]): void {
  mockCores = next
}

export function getMockProxies(): BrowserProxy[] {
  return mockProxies
}

export function setMockProxies(next: BrowserProxy[]): void {
  mockProxies = next
}
