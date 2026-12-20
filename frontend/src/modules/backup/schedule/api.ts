import { getWailsBindings } from '../../../shared/wails/bindings'

export type ScheduledBackupTarget = 'local' | 'openlist' | 's3'

export interface ScheduledBackupSettings {
  enabled: boolean
  dailyTime: string
  targets: ScheduledBackupTarget[]
  retentionCount: number
  localConfigured: boolean
  openlistConfigured: boolean
  s3Configured: boolean
  authConfigured: boolean
  tokenConfigured: boolean
  status: 'never' | 'running' | 'success' | 'skipped' | 'failed'
  lastRunAt: string
  lastSuccessAt: string
  lastError: string
  lastRemoteName: string
  recentBackupTimes: string[]
}

export interface ScheduledBackupDraft {
  enabled: boolean
  dailyTime: string
  targets: ScheduledBackupTarget[]
  retentionCount: number
}

const VALID_TARGETS: readonly ScheduledBackupTarget[] = ['local', 'openlist', 's3']

function normalizeTargets(raw: unknown): ScheduledBackupTarget[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<ScheduledBackupTarget>()
  const result: ScheduledBackupTarget[] = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const token = item.trim().toLowerCase() as ScheduledBackupTarget
    if ((VALID_TARGETS as readonly string[]).includes(token) && !seen.has(token)) {
      seen.add(token)
      result.push(token)
    }
  }
  return result
}

function normalizeRetentionCount(raw: unknown): number {
  const num = Number(raw)
  if (!Number.isFinite(num) || num <= 0) return 0
  return Math.floor(num)
}

export const defaultScheduledBackupSettings: ScheduledBackupSettings = {
  enabled: false,
  dailyTime: '02:00',
  targets: [],
  retentionCount: 0,
  localConfigured: false,
  openlistConfigured: false,
  s3Configured: false,
  authConfigured: false,
  tokenConfigured: false,
  status: 'never',
  lastRunAt: '',
  lastSuccessAt: '',
  lastError: '',
  lastRemoteName: '',
  recentBackupTimes: [],
}

function normalizeScheduledBackupSettings(raw: any): ScheduledBackupSettings {
  const status = typeof raw?.status === 'string' ? raw.status : defaultScheduledBackupSettings.status
  const authConfigured = raw?.authConfigured === true || raw?.tokenConfigured === true
  const openlistConfigured = raw?.openlistConfigured === true || (raw?.openlistConfigured === undefined && authConfigured)
  return {
    ...defaultScheduledBackupSettings,
    enabled: raw?.enabled === true,
    dailyTime: typeof raw?.dailyTime === 'string' && raw.dailyTime ? raw.dailyTime : defaultScheduledBackupSettings.dailyTime,
    targets: normalizeTargets(raw?.targets),
    retentionCount: normalizeRetentionCount(raw?.retentionCount),
    localConfigured: raw?.localConfigured === true,
    openlistConfigured,
    s3Configured: raw?.s3Configured === true,
    authConfigured,
    tokenConfigured: raw?.tokenConfigured === true,
    status: ['never', 'running', 'success', 'skipped', 'failed'].includes(status) ? status as ScheduledBackupSettings['status'] : 'never',
    lastRunAt: typeof raw?.lastRunAt === 'string' ? raw.lastRunAt : '',
    lastSuccessAt: typeof raw?.lastSuccessAt === 'string' ? raw.lastSuccessAt : '',
    lastError: typeof raw?.lastError === 'string' ? raw.lastError : '',
    lastRemoteName: typeof raw?.lastRemoteName === 'string' ? raw.lastRemoteName : '',
    recentBackupTimes: Array.isArray(raw?.recentBackupTimes)
      ? (raw.recentBackupTimes as unknown[])
        .filter((item): item is string => typeof item === 'string')
        .map(item => item.trim())
        .filter(Boolean)
        .slice(0, 3)
      : [],
  }
}

export async function fetchScheduledBackupSettings(): Promise<ScheduledBackupSettings> {
  const bindings = await getWailsBindings()
  if (!bindings?.BackupScheduledGetSettings) {
    return defaultScheduledBackupSettings
  }
  return normalizeScheduledBackupSettings(await bindings.BackupScheduledGetSettings())
}

export async function saveScheduledBackupSettings(draft: ScheduledBackupDraft): Promise<ScheduledBackupSettings> {
  const bindings = await getWailsBindings()
  if (!bindings?.BackupScheduledSaveSettings) {
    throw new Error('当前环境不支持定时备份设置')
  }
  const normalizedTargets = normalizeTargets(draft.targets)
  const retentionCount = normalizeRetentionCount(draft.retentionCount)
  return normalizeScheduledBackupSettings(await bindings.BackupScheduledSaveSettings({
    enabled: String(draft.enabled),
    dailyTime: draft.dailyTime.trim(),
    targets: JSON.stringify(normalizedTargets),
    retentionCount: String(retentionCount),
  }))
}
