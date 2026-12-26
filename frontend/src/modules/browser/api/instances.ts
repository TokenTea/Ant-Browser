import type { BrowserProfile } from '../types'
import { ensureMockFallbackAllowed, getBindings, getMockProfiles, nowISOString, setMockProfiles } from './runtime'

export async function startBrowserInstance(profileId: string): Promise<BrowserProfile | null> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserInstanceStart) {
    return (await bindings.BrowserInstanceStart(profileId)) || null
  }
  ensureMockFallbackAllowed()

  const nextProfiles = getMockProfiles().map((item) =>
    item.profileId === profileId
      ? {
          ...item,
          running: true,
          pid: Math.floor(Math.random() * 100000),
          runtimeWarning: '',
          lastStartAt: nowISOString(),
        }
      : item,
  )
  setMockProfiles(nextProfiles)
  return nextProfiles.find((item) => item.profileId === profileId) || null
}

export async function startBrowserInstanceDirect(profileId: string): Promise<BrowserProfile | null> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserInstanceStartDirect) {
    return (await bindings.BrowserInstanceStartDirect(profileId)) || null
  }
  ensureMockFallbackAllowed()
  return startBrowserInstance(profileId)
}

export async function openBrowserFingerprintCheck(profileId: string): Promise<BrowserProfile | null> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserInstanceOpenFingerprintCheck) {
    return (await bindings.BrowserInstanceOpenFingerprintCheck(profileId)) || null
  }
  ensureMockFallbackAllowed()
  return startBrowserInstance(profileId)
}

export async function openBrowserFingerprintCheckOffline(profileId: string): Promise<BrowserProfile | null> {
  const bindings = await getBindings()
  if (bindings?.BrowserInstanceOpenFingerprintCheckOffline) {
    return (await bindings.BrowserInstanceOpenFingerprintCheckOffline(profileId)) || null
  }
  ensureMockFallbackAllowed()
  return startBrowserInstance(profileId)
}

export async function stopBrowserInstance(profileId: string): Promise<BrowserProfile | null> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserInstanceStop) {
    return (await bindings.BrowserInstanceStop(profileId)) || null
  }
  ensureMockFallbackAllowed()

  const nextProfiles = getMockProfiles().map((item) =>
    item.profileId === profileId
      ? { ...item, running: false, pid: 0, runtimeWarning: '', lastStopAt: nowISOString() }
      : item,
  )
  setMockProfiles(nextProfiles)
  return nextProfiles.find((item) => item.profileId === profileId) || null
}

export async function restartBrowserInstance(profileId: string): Promise<BrowserProfile | null> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserInstanceRestart) {
    return (await bindings.BrowserInstanceRestart(profileId)) || null
  }
  ensureMockFallbackAllowed()
  await stopBrowserInstance(profileId)
  return startBrowserInstance(profileId)
}

export async function openBrowserUrl(profileId: string, targetUrl: string): Promise<boolean> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserInstanceOpenUrl) {
    return (await bindings.BrowserInstanceOpenUrl(profileId, targetUrl)) === true
  }
  ensureMockFallbackAllowed()
  return true
}

export async function openUserDataDir(userDataDir: string): Promise<boolean> {
  const bindings = await getBindings()
  if (bindings?.OpenUserDataDir) {
    await bindings.OpenUserDataDir(userDataDir)
    return true
  }
  return false
}

export async function bringProfileWindowToFront(profileId: string): Promise<boolean> {
  const bindings = await getBindings()
  if (bindings?.BrowserInstanceBringToFront) {
    return (await bindings.BrowserInstanceBringToFront(profileId)) === true
  }
  ensureMockFallbackAllowed()
  return true
}
