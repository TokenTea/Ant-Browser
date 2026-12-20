import { applyBrowserProfileCopyOptionsToArgs, createBrowserProfileCopyOptions } from '../copyOptions'
import { buildBrowserProfileCopyName } from '../copyName'
import type {
  BatchProxyAssignResult,
  BrowserProfile,
  BrowserProfileBatchCreateInput,
  BrowserFingerprintCapabilityReport,
  BrowserFingerprintCapabilityTable,
  BrowserProfileCopyOptions,
  BrowserProfileInput,
  BrowserProfilePackageExportResult,
  BrowserProfilePackageImportPreview,
  BrowserProfilePackageImportAction,
  BrowserProfilePackageImportResult,
  ProfileConsistencyReport,
  TrashProfileItem,
} from '../types'
import { ensureMockFallbackAllowed, getBindings, getMockProfiles, nowISOString, setMockProfiles } from './runtime'

export async function fetchBrowserProfiles(): Promise<BrowserProfile[]> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProfileList) {
    return (await bindings.BrowserProfileList()) || []
  }
  ensureMockFallbackAllowed()
  return getMockProfiles().filter((profile) => !profile.deletedAt)
}

export async function fetchBrowserProfileFingerprintMatrix(
  profileId: string,
  coreId: string,
  fingerprintArgs: string[],
): Promise<BrowserFingerprintCapabilityReport> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProfileFingerprintMatrix) {
    return await bindings.BrowserProfileFingerprintMatrix(profileId, coreId, fingerprintArgs || [])
  }
  ensureMockFallbackAllowed()
  return {
    profileId,
    coreId,
    coreName: '',
    chromeVersion: '',
    chromeMajor: 0,
    versionStatus: 'unknown',
    rawArgs: fingerprintArgs || [],
    launchArgs: fingerprintArgs || [],
    rows: (fingerprintArgs || []).map(arg => ({
      capability: arg.split('=')[0] || arg,
      status: 'kept_unknown',
      inputArg: arg,
      runtimeArg: arg,
      action: '保留',
      note: '当前环境未连接后端，无法读取内核版本矩阵',
    })),
    warnings: ['当前环境未连接后端，矩阵仅展示原始参数'],
  }
}

export async function fetchBrowserFingerprintCapabilityTable(
  profileId: string,
  coreId: string,
): Promise<BrowserFingerprintCapabilityTable> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProfileFingerprintCapabilityTable) {
    return await bindings.BrowserProfileFingerprintCapabilityTable(profileId, coreId)
  }
  return {
    schemaVersion: 0,
    updatedAt: '',
    notes: [],
    currentVersionKey: '',
    currentMajor: 0,
    versions: [],
    groups: [],
    warnings: ['当前环境未连接后端，能力表不可用'],
  }
}

export async function fetchBrowserProfileTrash(): Promise<BrowserProfile[]> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProfileTrashList) {
    return (await bindings.BrowserProfileTrashList()) || []
  }
  ensureMockFallbackAllowed()
  return getMockProfiles().filter((profile) => !!profile.deletedAt)
}

export async function fetchAllTags(): Promise<string[]> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserGetAllTags) {
    return (await bindings.BrowserGetAllTags()) || []
  }
  ensureMockFallbackAllowed()

  const tags = new Set<string>()
  getMockProfiles().forEach((profile) => profile.tags?.forEach((tag) => tags.add(tag)))
  return Array.from(tags).sort()
}

export async function exportBrowserProfilePackage(profileIds: string[]): Promise<BrowserProfilePackageExportResult> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProfilePackageExportWithOptions) {
    return await bindings.BrowserProfilePackageExportWithOptions(profileIds, {})
  }
  if (bindings?.BrowserProfilePackageExport) {
    return await bindings.BrowserProfilePackageExport(profileIds)
  }
  return {
    cancelled: true,
    zipPath: '',
    profileCount: 0,
    fileCount: 0,
    message: '当前环境不支持导出实例',
  }
}

export async function prepareBrowserProfilePackageImport(): Promise<BrowserProfilePackageImportPreview> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProfilePackagePrepareImport) {
    return await bindings.BrowserProfilePackagePrepareImport()
  }
  return {
    cancelled: true,
    zipPath: '',
    profileCount: 0,
    conflictCount: 0,
    canOverwrite: false,
    profiles: [],
    conflicts: [],
    message: '当前环境不支持导入实例冲突检查',
  }
}

export async function importBrowserProfilePackageWithOptions(
  zipPath: string,
  conflictMode: 'new' | 'overwrite' | 'rename',
  confirmConflict = false,
  actions: BrowserProfilePackageImportAction[] = [],
): Promise<BrowserProfilePackageImportResult> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProfilePackageImportWithOptions) {
    return await bindings.BrowserProfilePackageImportWithOptions(zipPath, { conflictMode, confirmConflict, actions })
  }
  return {
    cancelled: true,
    importedCount: 0,
    profileMappings: {},
    message: '当前环境不支持按冲突方式导入实例',
  }
}

export async function createBrowserProfile(input: BrowserProfileInput): Promise<BrowserProfile | null> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProfileCreate) {
    return (await bindings.BrowserProfileCreate(input)) || null
  }
  ensureMockFallbackAllowed()

  const profile: BrowserProfile = {
    profileId: `mock-${Date.now()}`,
    ...input,
    keywords: input.keywords || [],
    running: false,
    pid: 0,
    runtimeWarning: '',
    proxyBindError: '',
    lastError: '',
    createdAt: nowISOString(),
    updatedAt: nowISOString(),
  }
  setMockProfiles([profile, ...getMockProfiles()])
  return profile
}

export async function updateBrowserProfile(profileId: string, input: BrowserProfileInput): Promise<BrowserProfile | null> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProfileUpdate) {
    return (await bindings.BrowserProfileUpdate(profileId, input)) || null
  }
  ensureMockFallbackAllowed()

  const profiles = getMockProfiles()
  const index = profiles.findIndex((item) => item.profileId === profileId)
  if (index === -1) {
    return null
  }

  const nextProfiles = [...profiles]
  nextProfiles[index] = { ...nextProfiles[index], ...input, updatedAt: nowISOString() }
  setMockProfiles(nextProfiles)
  return nextProfiles[index]
}

export async function deleteBrowserProfile(profileId: string): Promise<boolean> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProfileDelete) {
    await bindings.BrowserProfileDelete(profileId)
    return true
  }
  ensureMockFallbackAllowed()

  const deletedAt = nowISOString()
  setMockProfiles(getMockProfiles().map((item) => (
    item.profileId === profileId ? { ...item, deletedAt, updatedAt: deletedAt, running: false } : item
  )))
  return true
}

export async function restoreBrowserProfile(profileId: string): Promise<BrowserProfile | null> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProfileRestore) {
    return (await bindings.BrowserProfileRestore(profileId)) || null
  }
  ensureMockFallbackAllowed()

  const updatedAt = nowISOString()
  let restored: BrowserProfile | null = null
  const nextProfiles = getMockProfiles().map((item) => {
    if (item.profileId !== profileId) return item
    restored = { ...item, deletedAt: '', updatedAt }
    return restored
  })
  setMockProfiles(nextProfiles)
  return restored
}

export async function permanentlyDeleteBrowserProfile(profileId: string): Promise<boolean> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProfilePermanentlyDelete) {
    await bindings.BrowserProfilePermanentlyDelete(profileId)
    return true
  }
  ensureMockFallbackAllowed()

  setMockProfiles(getMockProfiles().filter((item) => item.profileId !== profileId))
  return true
}

export async function copyBrowserProfile(
  profileId: string,
  newName: string,
  options: BrowserProfileCopyOptions = createBrowserProfileCopyOptions(),
): Promise<BrowserProfile | null> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProfileCopyWithOptions) {
    return (await bindings.BrowserProfileCopyWithOptions(profileId, newName, options)) || null
  }
  if (bindings?.BrowserProfileCopyWithMode) {
    return (await bindings.BrowserProfileCopyWithMode(profileId, newName, options.mode)) || null
  }
  if (bindings?.BrowserProfileCopy) {
    return (await bindings.BrowserProfileCopy(profileId, newName)) || null
  }
  ensureMockFallbackAllowed()

  const source = getMockProfiles().find((profile) => profile.profileId === profileId)
  if (!source) {
    return null
  }

  const timestamp = Date.now()
  const copy: BrowserProfile = {
    ...source,
    profileId: `mock-${timestamp}`,
    profileName: newName.trim() || buildBrowserProfileCopyName(source.profileName),
    userDataDir: `mock-${timestamp}`,
    fingerprintArgs: applyBrowserProfileCopyOptionsToArgs(
      source.fingerprintArgs || [],
      [],
      options,
    ),
    running: false,
    runtimeWarning: '',
    proxyBindError: '',
    createdAt: nowISOString(),
    updatedAt: nowISOString(),
  }
  setMockProfiles([copy, ...getMockProfiles()])
  return copy
}

export async function setProfileKeywords(profileId: string, keywords: string[]): Promise<BrowserProfile | null> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProfileSetKeywords) {
    return (await bindings.BrowserProfileSetKeywords(profileId, keywords)) || null
  }
  ensureMockFallbackAllowed()

  const nextProfiles = getMockProfiles().map((profile) =>
    profile.profileId === profileId ? { ...profile, keywords, updatedAt: nowISOString() } : profile,
  )
  setMockProfiles(nextProfiles)
  return nextProfiles.find((profile) => profile.profileId === profileId) || null
}

export async function batchSetProfileTags(profileIds: string[], tags: string[], replace: boolean): Promise<boolean> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProfileBatchSetTags) {
    await bindings.BrowserProfileBatchSetTags(profileIds, tags, replace)
    return true
  }
  ensureMockFallbackAllowed()
  return true
}

export async function batchRemoveProfileTags(profileIds: string[], tags: string[]): Promise<boolean> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProfileBatchRemoveTags) {
    await bindings.BrowserProfileBatchRemoveTags(profileIds, tags)
    return true
  }
  ensureMockFallbackAllowed()
  return true
}

export async function renameBrowserTag(oldName: string, newName: string): Promise<boolean> {
  const bindings = await getBindings()
  if (bindings?.BrowserRenameTag) {
    await bindings.BrowserRenameTag(oldName, newName)
    return true
  }
  ensureMockFallbackAllowed()
  return true
}

export async function batchCheckProfileConsistency(profileIds: string[]): Promise<ProfileConsistencyReport[]> {
  const bindings = await getBindings()
  if (bindings?.BrowserProfileBatchCheckConsistency) {
    return (await bindings.BrowserProfileBatchCheckConsistency(profileIds)) || []
  }
  ensureMockFallbackAllowed()
  return profileIds.map((profileId) => ({
    profileId,
    level: 'ok',
    issues: [],
    summary: '通过',
  }))
}

export async function batchUpdateProfileCore(profileIds: string[], coreId: string): Promise<number> {
  const bindings = await getBindings()
  if (bindings?.BrowserProfileBatchUpdateCore) {
    return await bindings.BrowserProfileBatchUpdateCore(profileIds, coreId)
  }
  ensureMockFallbackAllowed()
  const targetSet = new Set(profileIds)
  setMockProfiles(getMockProfiles().map((profile) => (
    targetSet.has(profile.profileId) ? { ...profile, coreId, updatedAt: nowISOString() } : profile
  )))
  return profileIds.length
}

export async function batchAssignIdleProxies(
  profileIds: string[],
  groupName: string,
  preferLowLatency: boolean,
): Promise<BatchProxyAssignResult> {
  const bindings = await getBindings()
  if (bindings?.BrowserProfileBatchAssignIdleProxies) {
    return await bindings.BrowserProfileBatchAssignIdleProxies(profileIds, groupName, preferLowLatency)
  }
  ensureMockFallbackAllowed()
  return {
    assignedCount: 0,
    unassignedCount: profileIds.length,
    skippedRunningIds: [],
    updatedProfileIds: [],
  }
}

export async function batchCreateProfiles(input: BrowserProfileBatchCreateInput): Promise<BrowserProfile[]> {
  const bindings = await getBindings()
  if (bindings?.BrowserProfileBatchCreate) {
    return (await bindings.BrowserProfileBatchCreate(input)) || []
  }
  ensureMockFallbackAllowed()
  const created: BrowserProfile[] = []
  const now = nowISOString()
  for (let i = 0; i < input.count; i += 1) {
    const seq = input.startIndex + i
    const id = `mock-${Date.now()}-${i}`
    created.push({
      profileId: id,
      profileName: `${input.namePrefix}${seq}`,
      userDataDir: id,
      coreId: input.coreId,
      fingerprintArgs: [...input.baseFingerprintArgs],
      proxyMode: input.proxyStrategy === 'dynamic' ? 'dynamic' : 'fixed',
      proxyId: input.proxyStrategy === 'direct' ? '__direct__' : '',
      proxyConfig: '',
      proxyGroupName: input.proxyStrategy === 'dynamic' ? input.proxyGroupName : '',
      memoryLimitMb: 0,
      launchArgs: [...input.launchArgs],
      tags: [...input.tags],
      keywords: [],
      groupId: input.groupId,
      running: false,
      pid: 0,
      runtimeWarning: '',
      lastError: '',
      createdAt: now,
      updatedAt: now,
    })
  }
  setMockProfiles([...created, ...getMockProfiles()])
  return created
}

export async function fetchBrowserProfileTrashWithSize(): Promise<TrashProfileItem[]> {
  const bindings = await getBindings()
  if (bindings?.BrowserProfileTrashListWithSize) {
    return (await bindings.BrowserProfileTrashListWithSize()) || []
  }
  if (bindings?.BrowserProfileTrashList) {
    const list = (await bindings.BrowserProfileTrashList()) || []
    return list.map((item) => ({ ...item, diskSizeBytes: 0 }))
  }
  ensureMockFallbackAllowed()
  return getMockProfiles()
    .filter((profile) => !!profile.deletedAt)
    .map((profile) => ({ ...profile, diskSizeBytes: 0 }))
}

export async function batchRestoreBrowserProfiles(profileIds: string[]): Promise<number> {
  const bindings = await getBindings()
  if (bindings?.BrowserProfileBatchRestore) {
    return await bindings.BrowserProfileBatchRestore(profileIds)
  }
  ensureMockFallbackAllowed()
  const targetSet = new Set(profileIds)
  const updatedAt = nowISOString()
  let count = 0
  setMockProfiles(getMockProfiles().map((item) => {
    if (!targetSet.has(item.profileId)) return item
    count += 1
    return { ...item, deletedAt: '', updatedAt }
  }))
  return count
}

export async function batchPermanentlyDeleteBrowserProfiles(profileIds: string[]): Promise<number> {
  const bindings = await getBindings()
  if (bindings?.BrowserProfileBatchPermanentlyDelete) {
    return await bindings.BrowserProfileBatchPermanentlyDelete(profileIds)
  }
  ensureMockFallbackAllowed()
  const targetSet = new Set(profileIds)
  const before = getMockProfiles().length
  const next = getMockProfiles().filter((item) => !targetSet.has(item.profileId))
  setMockProfiles(next)
  return before - next.length
}

export async function cleanupBrowserProfileTrash(): Promise<void> {
  const bindings = await getBindings()
  if (bindings?.BrowserProfileTrashCleanup) {
    await bindings.BrowserProfileTrashCleanup()
    return
  }
  ensureMockFallbackAllowed()
  setMockProfiles(getMockProfiles().filter((item) => !item.deletedAt))
}
