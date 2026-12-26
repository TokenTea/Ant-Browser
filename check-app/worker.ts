interface AssetsBinding {
  fetch(request: Request): Promise<Response>
}

interface Env {
  ASSETS: AssetsBinding
}

interface CfMetadata {
  country?: string
  region?: string
  city?: string
  timezone?: string
  asn?: number
  asOrganization?: string
  httpProtocol?: string
  tlsVersion?: string
  tlsCipher?: string
  colo?: string
}

const ACCEPT_CH =
  'Sec-CH-UA, Sec-CH-UA-Mobile, Sec-CH-UA-Platform, Sec-CH-UA-Platform-Version, Sec-CH-UA-Full-Version-List, Sec-CH-UA-Arch, Sec-CH-UA-Bitness, Sec-CH-UA-Model'
const CRITICAL_CH =
  'Sec-CH-UA-Platform-Version, Sec-CH-UA-Full-Version-List, Sec-CH-UA-Arch, Sec-CH-UA-Bitness, Sec-CH-UA-Model'
const ALLOWED_HEADER_PREFIXES = ['sec-ch-ua']
const ALLOWED_HEADERS = new Set(['accept-language', 'user-agent', 'dnt', 'sec-gpc'])

function buildEchoResponse(request: Request & { cf?: CfMetadata }): Response {
  const headers: Record<string, string> = {}
  request.headers.forEach((value, key) => {
    const lower = key.toLowerCase()
    if (ALLOWED_HEADERS.has(lower) || ALLOWED_HEADER_PREFIXES.some((prefix) => lower.startsWith(prefix))) {
      headers[lower] = value
    }
  })

  const cf = request.cf ?? {}
  const body = {
    ok: true,
    source: 'cloudflare-edge-echo',
    timestamp: new Date().toISOString(),
    headers,
    cf: {
      ip: request.headers.get('cf-connecting-ip') || '',
      country: cf.country || '',
      region: cf.region || '',
      city: cf.city || '',
      timezone: cf.timezone || '',
      asn: typeof cf.asn === 'number' ? String(cf.asn) : '',
      asOrganization: cf.asOrganization || '',
      httpProtocol: cf.httpProtocol || '',
      tlsVersion: cf.tlsVersion || '',
      tlsCipher: cf.tlsCipher || '',
      colo: cf.colo || '',
    },
  }

  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, max-age=0',
      'Accept-CH': ACCEPT_CH,
      'Critical-CH': CRITICAL_CH,
      'Vary':
        'Accept-Language, User-Agent, Sec-CH-UA, Sec-CH-UA-Mobile, Sec-CH-UA-Platform, Sec-CH-UA-Platform-Version, Sec-CH-UA-Full-Version-List, Sec-CH-UA-Arch, Sec-CH-UA-Bitness, Sec-CH-UA-Model',
    },
  })
}

export default {
  async fetch(request: Request & { cf?: CfMetadata }, env: Env): Promise<Response> {
    const url = new URL(request.url)
    if (url.pathname === '/api/echo' || url.pathname === '/check/api/echo') {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return new Response(JSON.stringify({ ok: false, error: 'Method Not Allowed' }), {
          status: 405,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Allow': 'GET, HEAD',
          },
        })
      }
      const response = buildEchoResponse(request)
      if (request.method === 'HEAD') {
        return new Response(null, { status: response.status, headers: response.headers })
      }
      return response
    }

    const assetResponse = await env.ASSETS.fetch(request)
    const contentType = (assetResponse.headers.get('content-type') || '').toLowerCase()
    if (!contentType.includes('text/html')) {
      return assetResponse
    }

    const headers = new Headers(assetResponse.headers)
    if (!contentType.includes('charset=')) {
      headers.set('Content-Type', 'text/html; charset=utf-8')
    }
    headers.set('Accept-CH', ACCEPT_CH)
    headers.set('Critical-CH', CRITICAL_CH)
    headers.set('Cache-Control', 'no-cache')
    return new Response(assetResponse.body, {
      status: assetResponse.status,
      statusText: assetResponse.statusText,
      headers,
    })
  },
}
