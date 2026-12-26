import type {
  BaselineDiffEntry,
  BaselineSnapshot,
  CheckContext,
  HostIsolationProbeResult,
  NetworkProbeResult,
  RenderingProbeResult,
  StorageProbeResult,
} from '../types.ts'

export function buildBaselineKey(ctx: CheckContext): string {
  const profile = ctx.profileId || 'standalone'
  const seed = ctx.expected.seed || 'none'
  return `ant-check:baseline:v2:${profile}:${seed}`
}

export function buildBaselineSnapshot(
  rendering: RenderingProbeResult,
  host: HostIsolationProbeResult,
  network: NetworkProbeResult,
): BaselineSnapshot {
  return {
    savedAt: new Date().toISOString(),
    canvasHash: rendering.canvasHash1,
    webglHash: rendering.webglHash1,
    audioHash: rendering.audioHash1,
    webglRenderer: rendering.webglRenderer,
    intlTimeZone: host.intlTimeZone,
    navigatorLanguage: host.navigatorLanguage,
    hardwareConcurrency: rendering.hardwareConcurrency,
    devicePixelRatio: rendering.devicePixelRatio,
    fodDetectedFonts: [...host.fodDetectedFonts].sort(),
    exitCountry: network.country || '',
  }
}

export function diffBaseline(
  prev: BaselineSnapshot | null,
  curr: BaselineSnapshot,
  options?: { networkPending?: boolean },
): BaselineDiffEntry[] {
  if (!prev) return []
  const fields: Array<[string, string, string]> = [
    ['Canvas Hash', prev.canvasHash, curr.canvasHash],
    ['WebGL Hash', prev.webglHash, curr.webglHash],
    ['Audio Hash', prev.audioHash, curr.audioHash],
    ['WebGL Renderer', prev.webglRenderer, curr.webglRenderer],
    ['Intl TimeZone', prev.intlTimeZone, curr.intlTimeZone],
    ['Language', prev.navigatorLanguage, curr.navigatorLanguage],
    ['CPU Threads', String(prev.hardwareConcurrency ?? ''), String(curr.hardwareConcurrency ?? '')],
    ['DPR', String(prev.devicePixelRatio), String(curr.devicePixelRatio)],
    ['FOD Fonts', (prev.fodDetectedFonts || []).join(','), (curr.fodDetectedFonts || []).join(',')],
  ]
  if (!options?.networkPending) {
    fields.push(['Exit Country', prev.exitCountry, curr.exitCountry])
  }
  const diffs: BaselineDiffEntry[] = []
  for (const [field, previous, current] of fields) {
    if (previous !== current) {
      diffs.push({ field, previous: previous || '-', current: current || '-' })
    }
  }
  return diffs
}

export function saveBaselineSnapshot(key: string, snapshot: BaselineSnapshot): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(snapshot))
    return true
  } catch (err) {
    console.warn('Failed to save baseline snapshot:', err)
    return false
  }
}

export function clearBaselineSnapshot(key: string): boolean {
  try {
    localStorage.removeItem(key)
    return true
  } catch (err) {
    console.warn('Failed to clear baseline snapshot:', err)
    return false
  }
}

export async function runStorageProbe(
  ctx: CheckContext,
  rendering: RenderingProbeResult,
  host: HostIsolationProbeResult,
  network: NetworkProbeResult,
  options?: { networkPending?: boolean },
): Promise<StorageProbeResult> {
  const baselineKey = buildBaselineKey(ctx)
  let localStorageWritable = false
  let baseline: BaselineSnapshot | null = null
  let error: string | undefined

  if (ctx.mode !== 'offline-privacy') {
    try {
      const testKey = 'ant-check:probe-rw'
      localStorage.setItem(testKey, '1')
      localStorageWritable = localStorage.getItem(testKey) === '1'
      localStorage.removeItem(testKey)

      const raw = localStorage.getItem(baselineKey)
      if (raw) {
        baseline = JSON.parse(raw) as BaselineSnapshot
      }
    } catch (err) {
      error = err instanceof Error ? err.message : String(err)
    }
  }

  let cookieWritable = false
  const cookieSupported = typeof document !== 'undefined' && typeof document.cookie === 'string'
  if (cookieSupported && ctx.mode !== 'offline-privacy') {
    try {
      const name = 'ant_check_rw'
      document.cookie = `${name}=1; path=/; SameSite=Lax`
      cookieWritable = document.cookie.includes(`${name}=1`)
      document.cookie = `${name}=; max-age=0; path=/; SameSite=Lax`
    } catch (err) {
      console.warn('Cookie probe failed:', err)
    }
  }

  let storageQuotaMB: number | null = null
  let storageUsageMB: number | null = null
  if (navigator.storage && typeof navigator.storage.estimate === 'function' && ctx.mode !== 'offline-privacy') {
    try {
      const estimate = await new Promise<StorageEstimate>((resolve, reject) => {
        const timer = window.setTimeout(() => reject(new Error('storage.estimate timeout (1500ms)')), 1500)
        navigator.storage.estimate().then(
          (val) => { window.clearTimeout(timer); resolve(val) },
          (err) => { window.clearTimeout(timer); reject(err) },
        )
      })
      if (typeof estimate.quota === 'number') {
        storageQuotaMB = Math.round(estimate.quota / (1024 * 1024))
      }
      if (typeof estimate.usage === 'number') {
        storageUsageMB = Number((estimate.usage / (1024 * 1024)).toFixed(2))
      }
    } catch (err) {
      console.warn('storage.estimate failed:', err)
    }
  }

  const currentSnapshot = buildBaselineSnapshot(rendering, host, network)
  return {
    storageSupported: typeof localStorage !== 'undefined',
    localStorageWritable,
    cookieSupported,
    cookieWritable,
    storageQuotaMB,
    storageUsageMB,
    baselineKey,
    baseline,
    diffs: diffBaseline(baseline, currentSnapshot, options),
    error,
  }
}
