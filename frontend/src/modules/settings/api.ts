// Settings 模块 API
import type { AppSettings, LogLevel } from './types'
import { defaultSettings } from './types'

// 本地存储 key
const SETTINGS_KEY = 'app_settings'

export interface DefaultBrowserStatus {
  supported: boolean
  registered: boolean
  isDefaultHttp: boolean
  isDefaultHttps: boolean
  executablePath: string
  registeredPath: string
  needsRefresh: boolean
  previousBrowserName: string
  reason: string
}

export interface SystemBrowserOption {
  id: string
  name: string
  command: string
}

export const defaultDefaultBrowserStatus: DefaultBrowserStatus = {
  supported: false,
  registered: false,
  isDefaultHttp: false,
  isDefaultHttps: false,
  executablePath: '',
  registeredPath: '',
  needsRefresh: false,
  previousBrowserName: '',
  reason: '',
}

async function getTypedBindings() {
  try {
    return await import('../../wailsjs/go/main/App')
  } catch (error) {
    console.warn('Wails bindings unavailable:', error)
    return null
  }
}

function normalizeLogLevel(value: unknown): LogLevel {
  const normalized = String(value || '').trim().toLowerCase()
  if (normalized === 'debug' || normalized === 'warn' || normalized === 'error') {
    return normalized
  }
  return 'info'
}

// 获取设置
export async function fetchSettings(): Promise<AppSettings> {
  let enableNotifications = defaultSettings.enableNotifications
  try {
    const stored = localStorage.getItem(SETTINGS_KEY)
    if (stored) {
      const parsed = JSON.parse(stored) as { enableNotifications?: unknown }
      enableNotifications = parsed.enableNotifications !== false
    }
  } catch (error) {
    console.error('Failed to load settings:', error)
  }

  let logLevel: LogLevel = defaultSettings.logLevel
  const bindings = await getTypedBindings()
  if (bindings?.GetLogLevel) {
    try {
      logLevel = normalizeLogLevel(await bindings.GetLogLevel())
    } catch (error) {
      console.warn('Failed to fetch log level from backend:', error)
    }
  }

  return { enableNotifications, logLevel }
}

// 保存设置
export async function saveSettings(settings: AppSettings): Promise<boolean> {
  localStorage.setItem(
    SETTINGS_KEY,
    JSON.stringify({ enableNotifications: settings.enableNotifications }),
  )
  const bindings = await getTypedBindings()
  if (!bindings?.SetLogLevel) {
    throw new Error('当前环境不支持保存日志级别')
  }
  await bindings.SetLogLevel(normalizeLogLevel(settings.logLevel))
  return true
}

// 重置设置
export async function resetSettings(): Promise<AppSettings> {
  const bindings = await getTypedBindings()
  if (!bindings?.ResetManagedSettings) {
    throw new Error('当前环境不支持重置所有设置')
  }
  await bindings.ResetManagedSettings()
  localStorage.removeItem(SETTINGS_KEY)
  return fetchSettings()
}

function normalizeDefaultBrowserStatus(raw?: Partial<DefaultBrowserStatus> | null): DefaultBrowserStatus {
  if (!raw) return defaultDefaultBrowserStatus
  return {
    supported: Boolean(raw.supported),
    registered: Boolean(raw.registered),
    isDefaultHttp: Boolean(raw.isDefaultHttp),
    isDefaultHttps: Boolean(raw.isDefaultHttps),
    executablePath: String(raw.executablePath || ''),
    registeredPath: String(raw.registeredPath || ''),
    needsRefresh: Boolean(raw.needsRefresh),
    previousBrowserName: String(raw.previousBrowserName || ''),
    reason: String(raw.reason || ''),
  }
}

export async function fetchDefaultBrowserStatus(): Promise<DefaultBrowserStatus> {
  const bindings = await getTypedBindings()
  if (!bindings?.GetDefaultBrowserStatus) {
    return defaultDefaultBrowserStatus
  }
  return normalizeDefaultBrowserStatus(await bindings.GetDefaultBrowserStatus())
}

export async function registerDefaultBrowser(): Promise<DefaultBrowserStatus> {
  const bindings = await getTypedBindings()
  if (!bindings?.RegisterDefaultBrowser) {
    throw new Error('当前环境不支持注册默认浏览器')
  }
  return normalizeDefaultBrowserStatus(await bindings.RegisterDefaultBrowser())
}

export async function unregisterDefaultBrowser(): Promise<DefaultBrowserStatus> {
  const bindings = await getTypedBindings()
  if (!bindings?.UnregisterDefaultBrowser) {
    throw new Error('当前环境不支持取消注册默认浏览器')
  }
  return normalizeDefaultBrowserStatus(await bindings.UnregisterDefaultBrowser())
}

export async function enableDefaultBrowser(): Promise<DefaultBrowserStatus> {
  const bindings = await getTypedBindings()
  if (!bindings?.EnableDefaultBrowser) {
    throw new Error('当前环境不支持一键设为默认浏览器')
  }
  return normalizeDefaultBrowserStatus(await bindings.EnableDefaultBrowser())
}

export async function restoreDefaultBrowser(): Promise<DefaultBrowserStatus> {
  const bindings = await getTypedBindings()
  if (!bindings?.RestoreDefaultBrowser) {
    throw new Error('当前环境不支持一键还原默认浏览器')
  }
  return normalizeDefaultBrowserStatus(await bindings.RestoreDefaultBrowser())
}

export async function openSystemDefaultBrowserSettings(): Promise<void> {
  const bindings = await getTypedBindings()
  if (!bindings?.OpenSystemDefaultBrowserSettings) {
    throw new Error('当前环境不支持打开系统默认应用设置')
  }
  await bindings.OpenSystemDefaultBrowserSettings()
}

export async function fetchSystemBrowsers(): Promise<SystemBrowserOption[]> {
  const bindings = await getTypedBindings()
  if (!bindings?.ListSystemBrowsers) {
    return []
  }
  const list = await bindings.ListSystemBrowsers()
  return Array.isArray(list) ? list : []
}

export async function consumePendingExternalURLs(): Promise<string[]> {
  const bindings = await getTypedBindings()
  if (!bindings?.ConsumePendingExternalURLs) {
    return []
  }
  const urls = await bindings.ConsumePendingExternalURLs()
  return Array.isArray(urls) ? urls.filter((item): item is string => typeof item === 'string' && item.trim() !== '') : []
}

export async function openExternalURLInProfile(profileId: string, url: string): Promise<void> {
  const bindings = await getTypedBindings()
  if (!bindings?.OpenExternalURLInProfile) {
    throw new Error('当前环境不支持在指纹实例中打开链接')
  }
  await bindings.OpenExternalURLInProfile(profileId, url)
}

export async function openExternalURLInSystemBrowser(browserId: string, url: string): Promise<void> {
  const bindings = await getTypedBindings()
  if (!bindings?.OpenExternalURLInSystemBrowser) {
    throw new Error('当前环境不支持在系统浏览器中打开链接')
  }
  await bindings.OpenExternalURLInSystemBrowser(browserId, url)
}
