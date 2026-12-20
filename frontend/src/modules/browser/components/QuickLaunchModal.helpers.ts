import type { BrowserProfile } from '../types'

export interface ProfileTagSection {
  tag: string
  items: BrowserProfile[]
}

export interface GroupFilterOption {
  id: string
  name: string
  count: number
}

export interface QuickRouteOption {
  path: string
  name: string
  section: string
  keywords: string[]
}

export const QUICK_LAUNCH_ROUTES: QuickRouteOption[] = [
  { path: '/browser/list', name: '实例列表', section: '工作区', keywords: ['instance', 'profile', 'list', 'browser'] },
  { path: '/browser/proxy-pool', name: '代理池', section: '工作区', keywords: ['proxy', 'node', 'chain', 'subscription'] },
  { path: '/browser/proxy-align', name: '订阅对齐', section: '工作区', keywords: ['align', 'subscription', 'proxy'] },
  { path: '/browser/cores', name: '内核管理', section: '环境与资源', keywords: ['core', 'kernel', 'chrome', 'aliasmode'] },
  { path: '/browser/extensions', name: '扩展插件', section: '环境与资源', keywords: ['extension', 'plugin', 'crx'] },
  { path: '/browser/bookmarks', name: '默认书签', section: '环境与资源', keywords: ['bookmark'] },
  { path: '/browser/tags', name: '标签管理', section: '环境与资源', keywords: ['tag', 'label'] },
  { path: '/system/backup', name: '备份与恢复', section: '环境与资源', keywords: ['backup', 'restore', 's3', 'openlist'] },
  { path: '/settings', name: '系统设置', section: '系统', keywords: ['settings', 'default', 'log'] },
  { path: '/browser/logs', name: '运行日志', section: '系统', keywords: ['logs', 'debug', 'error'] },
  { path: '/notifications', name: '通知中心', section: '系统', keywords: ['notification', 'alert'] },
  { path: '/profile', name: '关于', section: '系统', keywords: ['about', 'update', 'version'] },
]

export const UNTAGGED_LABEL = '未打标签'
export const GROUP_ALL = '__all__'
export const GROUP_UNGROUPED = '__ungrouped__'

export function normalizeText(v?: string): string {
  return (v || '').trim().toLowerCase()
}

export function buildSearchText(profile: BrowserProfile): string {
  return [
    profile.profileName,
    ...(profile.tags || []),
    ...(profile.keywords || []),
  ]
    .join(' ')
    .toLowerCase()
}

export function buildRouteSearchText(route: QuickRouteOption): string {
  return [route.name, route.section, route.path, ...route.keywords].join(' ').toLowerCase()
}

export function sortProfiles(a: BrowserProfile, b: BrowserProfile): number {
  if (a.running !== b.running) {
    return a.running ? -1 : 1
  }
  return a.profileName.localeCompare(b.profileName, 'zh-CN')
}

export function pickPrimaryTag(profile: BrowserProfile): string {
  const tags = (profile.tags || []).map(t => t.trim()).filter(Boolean)
  return tags.length > 0 ? tags[0] : UNTAGGED_LABEL
}
