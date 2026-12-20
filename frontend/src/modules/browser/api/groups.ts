import type { BrowserGroup, BrowserGroupInput, BrowserGroupWithCount } from '../types'
import { ensureMockFallbackAllowed, getBindings, getMockProfiles, nowISOString, setMockProfiles } from './runtime'

export async function fetchGroups(): Promise<BrowserGroupWithCount[]> {
  const bindings = await getBindings()
  if (bindings?.ListGroups) {
    return (await bindings.ListGroups()) || []
  }
  ensureMockFallbackAllowed()
  return []
}

export async function createGroup(input: BrowserGroupInput): Promise<BrowserGroup> {
  const bindings = await getBindings()
  if (bindings?.CreateGroup) {
    return await bindings.CreateGroup(input)
  }
  ensureMockFallbackAllowed()
  const now = nowISOString()
  return {
    groupId: `group-${Date.now()}`,
    groupName: input.groupName,
    parentId: input.parentId || '',
    sortOrder: input.sortOrder || 0,
    createdAt: now,
    updatedAt: now,
  }
}

export async function updateGroup(groupId: string, input: BrowserGroupInput): Promise<BrowserGroup> {
  const bindings = await getBindings()
  if (bindings?.UpdateGroup) {
    return await bindings.UpdateGroup(groupId, input)
  }
  ensureMockFallbackAllowed()
  const now = nowISOString()
  return {
    groupId,
    groupName: input.groupName,
    parentId: input.parentId || '',
    sortOrder: input.sortOrder || 0,
    createdAt: now,
    updatedAt: now,
  }
}

export async function deleteGroup(groupId: string): Promise<void> {
  const bindings = await getBindings()
  if (bindings?.DeleteGroup) {
    await bindings.DeleteGroup(groupId)
    return
  }
  ensureMockFallbackAllowed()
  setMockProfiles(getMockProfiles().map((profile) => (
    profile.groupId === groupId ? { ...profile, groupId: '' } : profile
  )))
}

export async function moveInstancesToGroup(profileIds: string[], groupId: string): Promise<void> {
  const bindings = await getBindings()
  if (bindings?.MoveInstancesToGroup) {
    await bindings.MoveInstancesToGroup(profileIds, groupId)
    return
  }
  ensureMockFallbackAllowed()
  const targetSet = new Set(profileIds)
  setMockProfiles(getMockProfiles().map((profile) => (
    targetSet.has(profile.profileId) ? { ...profile, groupId } : profile
  )))
}
