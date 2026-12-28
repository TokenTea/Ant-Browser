import './styles.css'
import { loadCheckContext, loadPreferredUILanguage, savePreferredUILanguage } from './context.ts'
import { getTextPack, type FilterKey } from './i18n.ts'
import {
  buildBaselineSnapshot,
  clearBaselineSnapshot,
  diffBaseline,
  runStorageProbe,
  saveBaselineSnapshot,
} from './probes/baseline.ts'
import { evaluateReport } from './probes/evaluator.ts'
import { runHostIsolationProbe } from './probes/hostIsolation.ts'
import { createEmptyNetworkResult, runNetworkProbe } from './probes/network.ts'
import { runRenderingCoreProbe, runWebGPUProbe } from './probes/rendering.ts'
import { createEmptyWebRTCResult, runWebRTCProbe } from './probes/webrtc.ts'
import { runWorkersProbe } from './probes/workers.ts'
import type { FullReport, ProbingState, UILanguage } from './types.ts'
import { patchReport, renderLoading, renderReport, syncSmartCollapsedLayers, type RenderHandlers } from './ui.ts'

// Parse and wipe URL fragment #ctx=... synchronously before any async work or external fetch.
const initialContext = loadCheckContext()
let currentLang: UILanguage = loadPreferredUILanguage(initialContext.uiLanguage)
let latestReport: FullReport | null = null
let probingNetwork = false
let offlineNetworkEnabled = false
let activeFilter: FilterKey = 'all'
let activeRunId = 0
let initializedAutoCollapse = false
let pendingEntranceAnimation = true
let lastRenderedScore: number | undefined
const collapsedLayers = new Set<string>()
const userToggledLayers = new Set<string>()

const rootEl = document.getElementById('app')
if (!rootEl) {
  throw new Error('Root #app element not found')
}
const root: HTMLElement = rootEl

const toastEl = document.createElement('div')
toastEl.className = 'toast'
document.body.appendChild(toastEl)
let toastTimer: number | undefined

function showToast(message: string): void {
  toastEl.textContent = message
  toastEl.classList.add('visible')
  if (toastTimer) window.clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => toastEl.classList.remove('visible'), 2200)
}

function matchesFilter(status: string, filter: FilterKey): boolean {
  if (filter === 'all') return true
  if (filter === 'issues') return status === 'fail' || status === 'warn'
  if (filter === 'pass') return status === 'pass'
  return status === 'info' || status === 'skip'
}

function applySmartCollapse(report: FullReport, reset: boolean): void {
  syncSmartCollapsedLayers(report, collapsedLayers, userToggledLayers, reset)
  if (!reset && activeFilter !== 'all') {
    for (const layer of report.layers) {
      if (!userToggledLayers.has(layer.id) && layer.items.some((it) => matchesFilter(it.status, activeFilter))) {
        collapsedLayers.delete(layer.id)
      }
    }
  }
}

function reEvaluateLatest(): void {
  if (!latestReport) return
  if (latestReport.storage.baseline) {
    const snap = buildBaselineSnapshot(latestReport.rendering, latestReport.hostIsolation, latestReport.network)
    latestReport.storage.diffs = diffBaseline(latestReport.storage.baseline, snap, {
      networkPending: Boolean(latestReport.probing?.network),
    })
  }
  const evaluated = evaluateReport({
    context: latestReport.context,
    network: latestReport.network,
    webrtc: latestReport.webrtc,
    hostIsolation: latestReport.hostIsolation,
    rendering: latestReport.rendering,
    workers: latestReport.workers,
    storage: latestReport.storage,
    probing: latestReport.probing,
  })
  latestReport = {
    ...latestReport,
    ...evaluated,
  }
}

async function copyText(value: string, label?: string): Promise<void> {
  const t = getTextPack(currentLang)
  try {
    await navigator.clipboard.writeText(value)
    showToast(label ? `${t.copiedValue}${label}` : t.copied)
  } catch (err) {
    console.warn('Clipboard copy failed:', err)
    showToast(t.copyFailed)
  }
}

function focusElementWithHighlight(el: HTMLElement): void {
  el.scrollIntoView({ behavior: 'smooth', block: 'center' })
  el.classList.remove('row-flash')
  void el.offsetWidth
  el.classList.add('row-flash')
  window.setTimeout(() => el.classList.remove('row-flash'), 1400)
}

function jumpToTarget(layerId: string, itemId?: string): void {
  if (!latestReport) return
  const targetLayer = latestReport.layers.find((l) => l.id === layerId)
  let needsRedraw = false

  userToggledLayers.add(layerId)
  if (collapsedLayers.has(layerId)) {
    collapsedLayers.delete(layerId)
    needsRedraw = true
  }

  if (activeFilter !== 'all' && targetLayer) {
    const targetVisible = itemId
      ? targetLayer.items.some((it) => it.id === itemId && matchesFilter(it.status, activeFilter))
      : targetLayer.items.some((it) => matchesFilter(it.status, activeFilter))
    if (!targetVisible) {
      activeFilter = 'all'
      needsRedraw = true
    }
  }

  if (needsRedraw) {
    redraw()
  }

  window.requestAnimationFrame(() => {
    const el = (itemId ? document.getElementById(`item-${itemId}`) : null) || document.getElementById(`layer-${layerId}`)
    if (el) {
      focusElementWithHighlight(el)
    }
  })
}

function toggleAllLayers(): void {
  if (!latestReport) return
  const visibleIds = latestReport.layers
    .filter((l) => l.items.some((i) => matchesFilter(i.status, activeFilter)))
    .map((l) => l.id)
  if (visibleIds.length === 0) return
  const allCollapsed = visibleIds.every((id) => collapsedLayers.has(id))
  for (const id of visibleIds) {
    userToggledLayers.add(id)
    if (allCollapsed) {
      collapsedLayers.delete(id)
    } else {
      collapsedLayers.add(id)
    }
  }
  redraw()
}

function redraw(opts?: { allowScoreTransition?: boolean; incremental?: boolean }): void {
  if (!latestReport) return
  const previousScore = opts?.allowScoreTransition ? lastRenderedScore : undefined
  const handlers: RenderHandlers = {
    onRerun: () => {
      if (probingNetwork) return
      userToggledLayers.clear()
      initializedAutoCollapse = false
      pendingEntranceAnimation = true
      lastRenderedScore = undefined
      const shouldProbeNet = initialContext.mode !== 'offline-privacy' || offlineNetworkEnabled
      void runAll(shouldProbeNet)
    },
    onProbeNetwork: () => { void probeNetworkOnDemand() },
    onToggleLang: () => {
      currentLang = currentLang === 'zh' ? 'en' : 'zh'
      savePreferredUILanguage(currentLang)
      document.documentElement.lang = currentLang === 'en' ? 'en' : 'zh-CN'
      redraw()
    },
    onCopyJson: () => {
      if (!latestReport) return
      void copyText(JSON.stringify(latestReport, null, 2))
    },
    onCopyText: (value, label) => {
      void copyText(value, label || value.slice(0, 32))
    },
    onExportJson: () => { exportReportJson() },
    onFilterChange: (nextFilter) => {
      activeFilter = nextFilter
      if (nextFilter !== 'all' && latestReport) {
        for (const layer of latestReport.layers) {
          if (layer.items.some((it) => matchesFilter(it.status, nextFilter))) {
            collapsedLayers.delete(layer.id)
          }
        }
      }
      redraw()
    },
    onJumpToLayer: (layerId, itemId) => {
      jumpToTarget(layerId, itemId)
    },
    onToggleCollapseAll: () => {
      toggleAllLayers()
    },
    onToggleLayer: (layerId, collapsed) => {
      userToggledLayers.add(layerId)
      if (collapsed) {
        collapsedLayers.add(layerId)
      } else {
        collapsedLayers.delete(layerId)
      }
    },
    onSaveBaseline: () => {
      if (!latestReport) return
      const snap = buildBaselineSnapshot(latestReport.rendering, latestReport.hostIsolation, latestReport.network)
      if (saveBaselineSnapshot(latestReport.storage.baselineKey, snap)) {
        latestReport.storage.baseline = snap
        latestReport.storage.diffs = []
        reEvaluateLatest()
        applySmartCollapse(latestReport, false)
        showToast(getTextPack(currentLang).baselineSaved)
        redraw({ incremental: true })
      }
    },
    onClearBaseline: () => {
      if (!latestReport) return
      if (clearBaselineSnapshot(latestReport.storage.baselineKey)) {
        latestReport.storage.baseline = null
        latestReport.storage.diffs = []
        reEvaluateLatest()
        applySmartCollapse(latestReport, false)
        showToast(getTextPack(currentLang).baselineCleared)
        redraw({ incremental: true })
      }
    },
  }

  const options = {
    probingNetwork,
    collapsedLayers,
    activeFilter,
    animateEntrance: false,
    previousScore,
  }

  if (opts?.incremental) {
    const patched = patchReport(root, latestReport, currentLang, options, handlers)
    if (patched) {
      lastRenderedScore = latestReport.score
      return
    }
  }

  const animateEntrance = pendingEntranceAnimation
  pendingEntranceAnimation = false
  lastRenderedScore = latestReport.score
  renderReport(root, latestReport, currentLang, { ...options, animateEntrance }, handlers)
}

async function runAll(allowNetwork: boolean): Promise<void> {
  const runId = ++activeRunId
  const isOffline = initialContext.mode === 'offline-privacy'
  if (isOffline) {
    offlineNetworkEnabled = allowNetwork
  }
  probingNetwork = allowNetwork
  document.documentElement.lang = currentLang === 'en' ? 'en' : 'zh-CN'

  if (!latestReport) {
    renderLoading(root, currentLang)
  } else if (probingNetwork) {
    redraw({ incremental: true })
  }

  // Launch slow async probes concurrently at t=0 so there is zero waterfall delay.
  const networkPromise = allowNetwork
    ? runNetworkProbe({ allowNetwork: true, trySameOriginEcho: !isOffline })
    : Promise.resolve(createEmptyNetworkResult(true))
  const webrtcPromise = allowNetwork
    ? runWebRTCProbe({ allowNetwork: true })
    : Promise.resolve(createEmptyWebRTCResult(true))
  const webgpuPromise = runWebGPUProbe()

  // Phase 1: Fast local probes (host isolation, core rendering, workers, storage) render immediately.
  let hostIsolation: Awaited<ReturnType<typeof runHostIsolationProbe>>
  let renderingCore: Awaited<ReturnType<typeof runRenderingCoreProbe>>
  let workers: Awaited<ReturnType<typeof runWorkersProbe>>
  let storage: Awaited<ReturnType<typeof runStorageProbe>>
  const initialNetwork = createEmptyNetworkResult(!allowNetwork)
  const initialWebRTC = createEmptyWebRTCResult(!allowNetwork)
  try {
    ;[hostIsolation, renderingCore, workers] = await Promise.all([
      runHostIsolationProbe(),
      runRenderingCoreProbe(),
      runWorkersProbe(isOffline),
    ])
    if (runId !== activeRunId) return

    storage = await runStorageProbe(initialContext, renderingCore, hostIsolation, initialNetwork, {
      networkPending: allowNetwork,
    })
    if (runId !== activeRunId) return
  } catch (err) {
    console.warn('Phase 1 local probe failed:', err)
    if (runId === activeRunId) {
      probingNetwork = false
      if (latestReport) redraw({ incremental: true })
    }
    return
  }

  const probing: ProbingState = {
    network: allowNetwork,
    webrtc: allowNetwork,
    webgpu: true,
  }

  const evaluated = evaluateReport({
    context: initialContext,
    network: initialNetwork,
    webrtc: initialWebRTC,
    hostIsolation,
    rendering: renderingCore,
    workers,
    storage,
    probing,
  })

  latestReport = {
    generatedAt: new Date().toISOString(),
    context: initialContext,
    network: initialNetwork,
    webrtc: initialWebRTC,
    hostIsolation,
    rendering: renderingCore,
    workers,
    storage,
    probing,
    ...evaluated,
  }

  if (!initializedAutoCollapse) {
    initializedAutoCollapse = true
    applySmartCollapse(latestReport, true)
  } else {
    applySmartCollapse(latestReport, false)
  }
  redraw()

  // Phase 2: Async backfill for WebGPU, Network/HTTP, and WebRTC independently as each resolves.
  void webgpuPromise
    .then((gpu) => {
      if (runId !== activeRunId || !latestReport) return
      latestReport.rendering = {
        ...latestReport.rendering,
        ...gpu,
        webgpuPending: false,
      }
      if (latestReport.probing) {
        latestReport.probing = { ...latestReport.probing, webgpu: false }
      }
      reEvaluateLatest()
      applySmartCollapse(latestReport, false)
      redraw({ allowScoreTransition: true, incremental: true })
    })
    .catch((err) => {
      console.warn('WebGPU async backfill failed:', err)
      if (runId !== activeRunId || !latestReport) return
      latestReport.rendering = {
        ...latestReport.rendering,
        webgpuPending: false,
        webgpuError: err instanceof Error ? err.message : String(err),
      }
      if (latestReport.probing) {
        latestReport.probing = { ...latestReport.probing, webgpu: false }
      }
      reEvaluateLatest()
      applySmartCollapse(latestReport, false)
      redraw({ allowScoreTransition: true, incremental: true })
    })

  if (allowNetwork) {
    let netDone = false
    let rtcDone = false
    const syncProbingFlag = () => {
      if (netDone && rtcDone) {
        probingNetwork = false
      }
    }

    void networkPromise
      .then((network) => {
        if (runId !== activeRunId || !latestReport) return
        netDone = true
        latestReport.network = network
        latestReport.generatedAt = new Date().toISOString()
        if (latestReport.probing) {
          latestReport.probing = { ...latestReport.probing, network: false }
        }
        syncProbingFlag()
        reEvaluateLatest()
        applySmartCollapse(latestReport, false)
        redraw({ allowScoreTransition: true, incremental: true })
      })
      .catch((err) => {
        console.warn('Network async backfill failed:', err)
        if (runId !== activeRunId || !latestReport) return
        netDone = true
        const failedNet = createEmptyNetworkResult(false)
        failedNet.errors.push(err instanceof Error ? err.message : String(err))
        latestReport.network = failedNet
        if (latestReport.probing) {
          latestReport.probing = { ...latestReport.probing, network: false }
        }
        syncProbingFlag()
        reEvaluateLatest()
        applySmartCollapse(latestReport, false)
        redraw({ allowScoreTransition: true, incremental: true })
      })

    void webrtcPromise
      .then((webrtc) => {
        if (runId !== activeRunId || !latestReport) return
        rtcDone = true
        latestReport.webrtc = webrtc
        latestReport.generatedAt = new Date().toISOString()
        if (latestReport.probing) {
          latestReport.probing = { ...latestReport.probing, webrtc: false }
        }
        syncProbingFlag()
        reEvaluateLatest()
        applySmartCollapse(latestReport, false)
        redraw({ allowScoreTransition: true, incremental: true })
      })
      .catch((err) => {
        console.warn('WebRTC async backfill failed:', err)
        if (runId !== activeRunId || !latestReport) return
        rtcDone = true
        const failedRtc = createEmptyWebRTCResult(false)
        failedRtc.gatherState = 'error'
        failedRtc.error = err instanceof Error ? err.message : String(err)
        latestReport.webrtc = failedRtc
        if (latestReport.probing) {
          latestReport.probing = { ...latestReport.probing, webrtc: false }
        }
        syncProbingFlag()
        reEvaluateLatest()
        applySmartCollapse(latestReport, false)
        redraw({ allowScoreTransition: true, incremental: true })
      })
  }
}

async function probeNetworkOnDemand(): Promise<void> {
  if (!latestReport || probingNetwork) return
  const runId = activeRunId
  offlineNetworkEnabled = true
  probingNetwork = true

  // Auto-expand network and webrtc layers so user sees results immediately.
  collapsedLayers.delete('network')
  collapsedLayers.delete('webrtc')
  userToggledLayers.add('network')
  userToggledLayers.add('webrtc')

  latestReport.probing = {
    network: true,
    webrtc: true,
    webgpu: Boolean(latestReport.probing?.webgpu),
  }
  reEvaluateLatest()
  redraw({ incremental: true })

  const netPromise = runNetworkProbe({ allowNetwork: true, trySameOriginEcho: false })
    .then((network) => {
      if (runId !== activeRunId || !latestReport) return
      latestReport.network = network
      latestReport.generatedAt = new Date().toISOString()
      if (latestReport.probing) {
        latestReport.probing = { ...latestReport.probing, network: false }
      }
      reEvaluateLatest()
      applySmartCollapse(latestReport, false)
      redraw({ allowScoreTransition: true, incremental: true })
    })
    .catch((err) => {
      console.warn('On-demand network probe failed:', err)
      if (runId !== activeRunId || !latestReport) return
      const failedNet = createEmptyNetworkResult(false)
      failedNet.errors.push(err instanceof Error ? err.message : String(err))
      latestReport.network = failedNet
      if (latestReport.probing) {
        latestReport.probing = { ...latestReport.probing, network: false }
      }
      reEvaluateLatest()
      applySmartCollapse(latestReport, false)
      redraw({ allowScoreTransition: true, incremental: true })
    })

  const rtcPromise = runWebRTCProbe({ allowNetwork: true })
    .then((webrtc) => {
      if (runId !== activeRunId || !latestReport) return
      latestReport.webrtc = webrtc
      latestReport.generatedAt = new Date().toISOString()
      if (latestReport.probing) {
        latestReport.probing = { ...latestReport.probing, webrtc: false }
      }
      reEvaluateLatest()
      applySmartCollapse(latestReport, false)
      redraw({ allowScoreTransition: true, incremental: true })
    })
    .catch((err) => {
      console.warn('On-demand WebRTC probe failed:', err)
      if (runId !== activeRunId || !latestReport) return
      const failedRtc = createEmptyWebRTCResult(false)
      failedRtc.gatherState = 'error'
      failedRtc.error = err instanceof Error ? err.message : String(err)
      latestReport.webrtc = failedRtc
      if (latestReport.probing) {
        latestReport.probing = { ...latestReport.probing, webrtc: false }
      }
      reEvaluateLatest()
      applySmartCollapse(latestReport, false)
      redraw({ allowScoreTransition: true, incremental: true })
    })

  try {
    await Promise.allSettled([netPromise, rtcPromise])
  } finally {
    if (runId === activeRunId) {
      probingNetwork = false
      if (latestReport?.probing) {
        latestReport.probing = { ...latestReport.probing, network: false, webrtc: false }
      }
      reEvaluateLatest()
      if (latestReport) applySmartCollapse(latestReport, false)
      redraw({ allowScoreTransition: true, incremental: true })
    }
  }
}

function exportReportJson(): void {
  if (!latestReport) return
  const payload = JSON.stringify(latestReport, null, 2)
  const blob = new Blob([payload], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  const safeName = (latestReport.context.profileId || 'standalone').replace(/[^a-zA-Z0-9_-]/g, '_')
  link.href = url
  link.download = `tokent-fingerprint-${safeName}-${Date.now()}.json`
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

void runAll(initialContext.mode !== 'offline-privacy')
