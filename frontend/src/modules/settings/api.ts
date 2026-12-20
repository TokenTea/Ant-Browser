// Settings 模块 API
import { getWailsBindings } from '../../shared/wails/bindings'
import type { ExternalURLRule } from '../browser/types'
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
  const bindings = await getWailsBindings()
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
  const bindings = await getWailsBindings()
  if (!bindings?.SetLogLevel) {
    throw new Error('当前环境不支持保存日志级别')
  }
  await bindings.SetLogLevel(normalizeLogLevel(settings.logLevel))
  return true
}

// 重置设置
export async function resetSettings(): Promise<AppSettings> {
  const bindings = await getWailsBindings()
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
  const bindings = await getWailsBindings()
  if (!bindings?.GetDefaultBrowserStatus) {
    return defaultDefaultBrowserStatus
  }
  return normalizeDefaultBrowserStatus(await bindings.GetDefaultBrowserStatus())
}

export async function enableDefaultBrowser(): Promise<DefaultBrowserStatus> {
  const bindings = await getWailsBindings()
  if (!bindings?.EnableDefaultBrowser) {
    throw new Error('当前环境不支持设为默认浏览器')
  }
  return normalizeDefaultBrowserStatus(await bindings.EnableDefaultBrowser())
}

export async function restoreDefaultBrowser(): Promise<DefaultBrowserStatus> {
  const bindings = await getWailsBindings()
  if (!bindings?.RestoreDefaultBrowser) {
    throw new Error('当前环境不支持还原默认浏览器')
  }
  return normalizeDefaultBrowserStatus(await bindings.RestoreDefaultBrowser())
}

export async function fetchSystemBrowsers(): Promise<SystemBrowserOption[]> {
  const bindings = await getWailsBindings()
  if (!bindings?.ListSystemBrowsers) {
    return []
  }
  const list = await bindings.ListSystemBrowsers()
  return Array.isArray(list) ? list : []
}

export async function consumePendingExternalURLs(): Promise<string[]> {
  const bindings = await getWailsBindings()
  if (!bindings?.ConsumePendingExternalURLs) {
    return []
  }
  const urls = await bindings.ConsumePendingExternalURLs()
  return Array.isArray(urls) ? urls.filter((item): item is string => typeof item === 'string' && item.trim() !== '') : []
}

export async function openExternalURLInProfile(profileId: string, url: string): Promise<void> {
  const bindings = await getWailsBindings()
  if (!bindings?.OpenExternalURLInProfile) {
    throw new Error('当前环境不支持在指纹实例中打开链接')
  }
  await bindings.OpenExternalURLInProfile(profileId, url)
}

export async function openExternalURLInSystemBrowser(browserId: string, url: string): Promise<void> {
  const bindings = await getWailsBindings()
  if (!bindings?.OpenExternalURLInSystemBrowser) {
    throw new Error('当前环境不支持在系统浏览器中打开链接')
  }
  await bindings.OpenExternalURLInSystemBrowser(browserId, url)
}

export async function fetchExternalURLRules(): Promise<ExternalURLRule[]> {
  const bindings = await getWailsBindings()
  if (!bindings?.ExternalURLRuleList) {
    return []
  }
  const rules = await bindings.ExternalURLRuleList()
  return Array.isArray(rules) ? rules : []
}

export async function saveExternalURLRule(rule: ExternalURLRule): Promise<ExternalURLRule[]> {
  const bindings = await getWailsBindings()
  if (!bindings?.ExternalURLRuleSave) {
    throw new Error('当前环境不支持保存域名打开规则')
  }
  const rules = await bindings.ExternalURLRuleSave(rule)
  return Array.isArray(rules) ? rules : []
}

export async function deleteExternalURLRule(domain: string): Promise<ExternalURLRule[]> {
  const bindings = await getWailsBindings()
  if (!bindings?.ExternalURLRuleDelete) {
    throw new Error('当前环境不支持删除域名打开规则')
  }
  const rules = await bindings.ExternalURLRuleDelete(domain)
  return Array.isArray(rules) ? rules : []
}
