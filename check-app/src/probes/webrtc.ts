import type { WebRTCProbeResult } from '../types.ts'

const GATHER_TIMEOUT_MS = 4000

export function createEmptyWebRTCResult(skippedOffline: boolean): WebRTCProbeResult {
  return {
    attempted: !skippedOffline,
    skippedOffline,
    supported: typeof RTCPeerConnection !== 'undefined',
    rawHostIPs: [],
    mdnsHosts: [],
    srflxIPs: [],
    relayIPs: [],
    gatherState: skippedOffline ? 'skipped-offline' : 'pending',
    durationMs: 0,
    timedOut: false,
  }
}

function classifyCandidate(
  candidateStr: string,
  rawHostIPs: Set<string>,
  mdnsHosts: Set<string>,
  srflxIPs: Set<string>,
  relayIPs: Set<string>,
): void {
  const parts = candidateStr.trim().split(/\s+/)
  if (parts.length < 8) return
  const address = parts[4] || ''
  const typIndex = parts.indexOf('typ')
  const candType = typIndex >= 0 && parts[typIndex + 1] ? parts[typIndex + 1].toLowerCase() : ''

  if (!address) return
  if (candType === 'host') {
    if (address.toLowerCase().endsWith('.local')) {
      mdnsHosts.add(address)
    } else {
      rawHostIPs.add(address)
    }
  } else if (candType === 'srflx') {
    srflxIPs.add(address)
  } else if (candType === 'relay') {
    relayIPs.add(address)
  }
}

export async function runWebRTCProbe(options: { allowNetwork: boolean }): Promise<WebRTCProbeResult> {
  if (!options.allowNetwork) {
    return createEmptyWebRTCResult(true)
  }

  if (typeof RTCPeerConnection === 'undefined') {
    return {
      attempted: true,
      skippedOffline: false,
      supported: false,
      rawHostIPs: [],
      mdnsHosts: [],
      srflxIPs: [],
      relayIPs: [],
      gatherState: 'unsupported',
      durationMs: 0,
      timedOut: false,
    }
  }

  const start = performance.now()
  const rawHostIPs = new Set<string>()
  const mdnsHosts = new Set<string>()
  const srflxIPs = new Set<string>()
  const relayIPs = new Set<string>()
  let pc: RTCPeerConnection | null = null
  let timedOut = false
  let offerError: string | undefined

  try {
    pc = new RTCPeerConnection({
      iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }],
    })
    pc.createDataChannel('ant-check')

    await new Promise<void>((resolve) => {
      let settled = false
      const done = (fromTimeout = false) => {
        if (settled) return
        settled = true
        if (fromTimeout) timedOut = true
        window.clearTimeout(timer)
        resolve()
      }
      const timer = window.setTimeout(() => done(true), GATHER_TIMEOUT_MS)

      if (!pc) {
        done(false)
        return
      }

      pc.onicecandidate = (event) => {
        if (!event.candidate) {
          done(false)
          return
        }
        classifyCandidate(event.candidate.candidate, rawHostIPs, mdnsHosts, srflxIPs, relayIPs)
      }
      pc.onicegatheringstatechange = () => {
        if (pc && pc.iceGatheringState === 'complete') {
          done(false)
        }
      }

      pc.createOffer()
        .then((offer) => pc?.setLocalDescription(offer))
        .catch((err) => {
          offerError = err instanceof Error ? err.message : String(err)
          console.warn('WebRTC createOffer/setLocalDescription failed:', err)
          done(false)
        })
    })

    const gatherState = offerError ? 'error' : (pc.iceGatheringState || 'unknown')
    return {
      attempted: true,
      skippedOffline: false,
      supported: true,
      rawHostIPs: [...rawHostIPs].sort(),
      mdnsHosts: [...mdnsHosts].sort(),
      srflxIPs: [...srflxIPs].sort(),
      relayIPs: [...relayIPs].sort(),
      gatherState,
      durationMs: Math.round(performance.now() - start),
      timedOut,
      error: offerError,
    }
  } catch (err) {
    return {
      attempted: true,
      skippedOffline: false,
      supported: true,
      rawHostIPs: [...rawHostIPs].sort(),
      mdnsHosts: [...mdnsHosts].sort(),
      srflxIPs: [...srflxIPs].sort(),
      relayIPs: [...relayIPs].sort(),
      gatherState: 'error',
      durationMs: Math.round(performance.now() - start),
      timedOut,
      error: err instanceof Error ? err.message : String(err),
    }
  } finally {
    if (pc) {
      try {
        pc.close()
      } catch (closeErr) {
        console.warn('Failed to close RTCPeerConnection:', closeErr)
      }
    }
  }
}
