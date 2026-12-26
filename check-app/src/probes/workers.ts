import type { WorkerSnapshot, WorkersProbeResult } from '../types.ts'

const WORKER_TIMEOUT_MS = 2500

interface RawWorkerEnv {
  userAgent?: string
  language?: string
  languages?: string[]
  hardwareConcurrency?: number | null
  deviceMemory?: number | null
  timeZone?: string
  userAgentData?: { platform?: string } | null
}

function emptyWorkerSnapshot(context: WorkerSnapshot['context'], reason: string): WorkerSnapshot {
  return {
    context,
    available: false,
    skippedReason: reason,
    userAgent: '',
    language: '',
    languages: [],
    hardwareConcurrency: null,
    deviceMemory: null,
    timeZone: '',
    uaDataPlatform: '',
  }
}

function toWorkerSnapshot(context: WorkerSnapshot['context'], raw: RawWorkerEnv): WorkerSnapshot {
  return {
    context,
    available: true,
    userAgent: raw.userAgent || '',
    language: raw.language || '',
    languages: Array.isArray(raw.languages) ? [...raw.languages] : [],
    hardwareConcurrency: typeof raw.hardwareConcurrency === 'number' ? raw.hardwareConcurrency : null,
    deviceMemory: typeof raw.deviceMemory === 'number' ? raw.deviceMemory : null,
    timeZone: raw.timeZone || '',
    uaDataPlatform: raw.userAgentData?.platform || '',
  }
}

const WORKER_ENV_SCRIPT = `
function collectEnv() {
  var tz = '';
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { console.warn('Worker Intl timezone failed:', e); tz = ''; }
  var nav = self.navigator || {};
  return {
    userAgent: nav.userAgent || '',
    language: nav.language || '',
    languages: Array.isArray(nav.languages) ? Array.prototype.slice.call(nav.languages) : [],
    hardwareConcurrency: typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : null,
    deviceMemory: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null,
    timeZone: tz,
    userAgentData: nav.userAgentData ? { platform: nav.userAgentData.platform || '' } : null
  };
}
`

async function collectDedicatedWorker(): Promise<WorkerSnapshot> {
  if (typeof Worker === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
    return emptyWorkerSnapshot('dedicated-worker', 'Worker API unavailable')
  }
  const code = `${WORKER_ENV_SCRIPT}\nself.postMessage(collectEnv());`
  const blobUrl = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
  const worker = new Worker(blobUrl)
  try {
    const raw = await new Promise<RawWorkerEnv>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error('timeout')), WORKER_TIMEOUT_MS)
      worker.onmessage = (event) => {
        window.clearTimeout(timer)
        resolve((event.data || {}) as RawWorkerEnv)
      }
      worker.onerror = (event) => {
        window.clearTimeout(timer)
        reject(new Error(event.message || 'DedicatedWorker error'))
      }
    })
    return toWorkerSnapshot('dedicated-worker', raw)
  } catch (err) {
    return {
      ...emptyWorkerSnapshot('dedicated-worker', 'error'),
      error: err instanceof Error ? err.message : String(err),
    }
  } finally {
    worker.terminate()
    URL.revokeObjectURL(blobUrl)
  }
}

async function collectSharedWorker(isOffline: boolean): Promise<WorkerSnapshot> {
  if (isOffline) {
    return emptyWorkerSnapshot('shared-worker', 'offline-null-origin')
  }
  if (typeof SharedWorker === 'undefined') {
    return emptyWorkerSnapshot('shared-worker', 'SharedWorker API unavailable')
  }
  const code = `${WORKER_ENV_SCRIPT}\nonconnect = function(e) { var p = e.ports[0]; p.postMessage(collectEnv()); p.start(); };`
  const blobUrl = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
  try {
    const worker = new SharedWorker(blobUrl)
    const raw = await new Promise<RawWorkerEnv>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error('timeout')), WORKER_TIMEOUT_MS)
      worker.port.onmessage = (event) => {
        window.clearTimeout(timer)
        resolve((event.data || {}) as RawWorkerEnv)
      }
      worker.onerror = (event) => {
        window.clearTimeout(timer)
        reject(new Error(event.message || 'SharedWorker error'))
      }
      worker.port.start()
    })
    worker.port.close()
    return toWorkerSnapshot('shared-worker', raw)
  } catch (err) {
    return {
      ...emptyWorkerSnapshot('shared-worker', 'error'),
      error: err instanceof Error ? err.message : String(err),
    }
  } finally {
    URL.revokeObjectURL(blobUrl)
  }
}

async function collectServiceWorker(isOffline: boolean): Promise<WorkerSnapshot> {
  if (isOffline) {
    return emptyWorkerSnapshot('service-worker', 'offline-null-origin')
  }
  if (!window.isSecureContext || !('serviceWorker' in navigator)) {
    return emptyWorkerSnapshot('service-worker', 'requires-secure-context')
  }
  try {
    const reg = await new Promise<ServiceWorkerRegistration>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error('SW register timeout')), WORKER_TIMEOUT_MS)
      navigator.serviceWorker.register('./sw.js', { scope: './' }).then(
        (r) => { window.clearTimeout(timer); resolve(r) },
        (err) => { window.clearTimeout(timer); reject(err) },
      )
    })
    const target = reg.active || reg.waiting || reg.installing
    if (!target) {
      return emptyWorkerSnapshot('service-worker', 'no-active-worker')
    }
    if (target.state !== 'activated') {
      await new Promise<void>((resolve, reject) => {
        const timer = window.setTimeout(() => reject(new Error('SW activation timeout')), WORKER_TIMEOUT_MS)
        const onState = () => {
          if (target.state === 'activated') {
            window.clearTimeout(timer)
            target.removeEventListener('statechange', onState)
            resolve()
          } else if (target.state === 'redundant') {
            window.clearTimeout(timer)
            target.removeEventListener('statechange', onState)
            reject(new Error('SW became redundant'))
          }
        }
        target.addEventListener('statechange', onState)
      })
    }

    const raw = await new Promise<RawWorkerEnv>((resolve, reject) => {
      const channel = new MessageChannel()
      const timer = window.setTimeout(() => reject(new Error('SW message timeout')), WORKER_TIMEOUT_MS)
      channel.port1.onmessage = (event) => {
        window.clearTimeout(timer)
        resolve((event.data || {}) as RawWorkerEnv)
      }
      const active = reg.active || navigator.serviceWorker.controller
      if (!active) {
        window.clearTimeout(timer)
        reject(new Error('SW active handle missing'))
        return
      }
      active.postMessage({ type: 'collect-env' }, [channel.port2])
    })
    return toWorkerSnapshot('service-worker', raw)
  } catch (err) {
    return {
      ...emptyWorkerSnapshot('service-worker', 'error'),
      error: err instanceof Error ? err.message : String(err),
    }
  }
}

export async function runWorkersProbe(isOffline: boolean): Promise<WorkersProbeResult> {
  const nav = navigator as Navigator & { deviceMemory?: number; userAgentData?: { platform?: string } }
  let mainTz = ''
  try {
    mainTz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''
  } catch (err) {
    console.warn('Failed to resolve main thread Intl timezone:', err)
    mainTz = ''
  }
  const main: WorkerSnapshot = {
    context: 'main',
    available: true,
    userAgent: nav.userAgent || '',
    language: nav.language || '',
    languages: Array.isArray(nav.languages) ? [...nav.languages] : [],
    hardwareConcurrency: typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : null,
    deviceMemory: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null,
    timeZone: mainTz,
    uaDataPlatform: nav.userAgentData?.platform || '',
  }

  const [dedicated, shared, service] = await Promise.all([
    collectDedicatedWorker(),
    collectSharedWorker(isOffline),
    collectServiceWorker(isOffline),
  ])

  return { main, dedicated, shared, service }
}
