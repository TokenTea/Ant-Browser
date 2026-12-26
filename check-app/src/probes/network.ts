import type { EchoHeaders, NetworkProbeResult } from '../types.ts'

const FETCH_TIMEOUT_MS = 8000

async function fetchWithTimeout(url: string, timeoutMs = FETCH_TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      credentials: 'omit',
      signal: controller.signal,
    })
  } finally {
    window.clearTimeout(timer)
  }
}

export function createEmptyNetworkResult(skippedOffline: boolean): NetworkProbeResult {
  return {
    attempted: !skippedOffline,
    skippedOffline,
    echoAvailable: false,
    source: '',
    ip: '',
    country: '',
    region: '',
    city: '',
    timezone: '',
    asn: '',
    asOrganization: '',
    httpProtocol: '',
    tlsVersion: '',
    tlsCipher: '',
    colo: '',
    headers: {},
    errors: [],
  }
}

interface EchoPayload {
  ok?: boolean
  source?: string
  headers?: EchoHeaders
  cf?: {
    ip?: string
    country?: string
    region?: string
    city?: string
    timezone?: string
    asn?: string
    asOrganization?: string
    httpProtocol?: string
    tlsVersion?: string
    tlsCipher?: string
    colo?: string
  }
}

function parseTraceText(text: string): Record<string, string> {
  const map: Record<string, string> = {}
  for (const line of text.split('\n')) {
    const idx = line.indexOf('=')
    if (idx <= 0) continue
    map[line.slice(0, idx).trim()] = line.slice(idx + 1).trim()
  }
  return map
}

export async function runNetworkProbe(options: { allowNetwork: boolean; trySameOriginEcho: boolean }): Promise<NetworkProbeResult> {
  if (!options.allowNetwork) {
    return createEmptyNetworkResult(true)
  }

  const result = createEmptyNetworkResult(false)

  // 1) Preferred: same-origin Cloudflare Worker (/api/echo).
  if (options.trySameOriginEcho) {
    try {
      const resp = await fetchWithTimeout('./api/echo', 5000)
      if (resp.ok) {
        const ct = (resp.headers.get('content-type') || '').toLowerCase()
        if (ct.includes('application/json')) {
          const data = (await resp.json()) as EchoPayload
          if (data?.ok && (data.source === 'cloudflare-edge-echo' || data.source === 'cloudflare-pages-echo')) {
            result.echoAvailable = true
            result.source = data.source
            result.headers = data.headers && typeof data.headers === 'object' ? data.headers : {}
            result.ip = data.cf?.ip || ''
            result.country = data.cf?.country || ''
            result.region = data.cf?.region || ''
            result.city = data.cf?.city || ''
            result.timezone = data.cf?.timezone || ''
            result.asn = data.cf?.asn || ''
            result.asOrganization = data.cf?.asOrganization || ''
            result.httpProtocol = data.cf?.httpProtocol || ''
            result.tlsVersion = data.cf?.tlsVersion || ''
            result.tlsCipher = data.cf?.tlsCipher || ''
            result.colo = data.cf?.colo || ''
            return result
          }
        }
      }
    } catch (err) {
      result.errors.push(`echo: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  // 2) Static fallback: Cloudflare trace (ACAO: *) for IP/country/HTTP/TLS.
  try {
    const traceResp = await fetchWithTimeout('https://www.cloudflare.com/cdn-cgi/trace')
    if (traceResp.ok) {
      const trace = parseTraceText(await traceResp.text())
      result.source = 'cloudflare-trace'
      result.ip = trace.ip || ''
      result.country = trace.loc || ''
      result.httpProtocol = trace.http || ''
      result.tlsVersion = trace.tls || ''
      result.colo = trace.colo || ''
    } else {
      result.errors.push(`cdn-cgi/trace: HTTP ${traceResp.status}`)
    }
  } catch (err) {
    result.errors.push(`cdn-cgi/trace: ${err instanceof Error ? err.message : String(err)}`)
  }

  // 3) Single Geo/ASN enrichment source (ipinfo.io/json -> fallback api.ipapi.is).
  // Deliberately avoids my.ippure.com (no CORS) and ipwho.is (aggressive 429).
  let geoLoaded = false
  try {
    const ipinfoResp = await fetchWithTimeout('https://ipinfo.io/json')
    if (ipinfoResp.ok) {
      const info = (await ipinfoResp.json()) as Record<string, unknown>
      if (!result.ip && typeof info.ip === 'string') result.ip = info.ip
      if (!result.country && typeof info.country === 'string') result.country = info.country
      if (typeof info.region === 'string') result.region = info.region
      if (typeof info.city === 'string') result.city = info.city
      if (typeof info.timezone === 'string') result.timezone = info.timezone
      if (typeof info.org === 'string') {
        const match = /^(AS\d+)\s*(.*)$/i.exec(info.org.trim())
        if (match) {
          result.asn = match[1].replace(/^AS/i, '')
          result.asOrganization = match[2].trim()
        } else {
          result.asOrganization = info.org.trim()
        }
      }
      result.source = result.source ? `${result.source}+ipinfo` : 'ipinfo'
      geoLoaded = true
    } else {
      result.errors.push(`ipinfo.io: HTTP ${ipinfoResp.status}`)
    }
  } catch (err) {
    result.errors.push(`ipinfo.io: ${err instanceof Error ? err.message : String(err)}`)
  }

  if (!geoLoaded) {
    try {
      const ipapiResp = await fetchWithTimeout('https://api.ipapi.is/')
      if (ipapiResp.ok) {
        const data = (await ipapiResp.json()) as Record<string, unknown>
        const loc = data.location && typeof data.location === 'object' ? (data.location as Record<string, unknown>) : {}
        const asnObj = data.asn && typeof data.asn === 'object' ? (data.asn as Record<string, unknown>) : {}
        if (!result.ip && typeof data.ip === 'string') result.ip = data.ip
        if (!result.country && typeof loc.country_code === 'string') result.country = loc.country_code
        if (typeof loc.state === 'string') result.region = loc.state
        if (typeof loc.city === 'string') result.city = loc.city
        if (typeof loc.timezone === 'string') result.timezone = loc.timezone
        if (typeof asnObj.asn === 'number' || typeof asnObj.asn === 'string') result.asn = String(asnObj.asn)
        if (typeof asnObj.org === 'string') result.asOrganization = asnObj.org
        result.source = result.source ? `${result.source}+ipapi.is` : 'ipapi.is'
      } else {
        result.errors.push(`api.ipapi.is: HTTP ${ipapiResp.status}`)
      }
    } catch (err) {
      result.errors.push(`api.ipapi.is: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  return result
}
