// Read-only ServiceWorker used solely to verify navigator/Intl consistency in worker context.
// Does not intercept or cache any network requests or HTML documents.

self.addEventListener('install', () => {
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

self.addEventListener('message', (event) => {
  const port = event.ports && event.ports[0]
  if (!event.data || event.data.type !== 'collect-env' || !port) {
    return
  }

  let timeZone = ''
  try {
    timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || ''
  } catch (err) {
    console.warn('SW Intl timezone failed:', err)
    timeZone = ''
  }

  const nav = self.navigator || {}
  const uaData = nav.userAgentData
    ? {
        platform: nav.userAgentData.platform || '',
        mobile: Boolean(nav.userAgentData.mobile),
        brands: Array.isArray(nav.userAgentData.brands) ? nav.userAgentData.brands : [],
      }
    : null

  port.postMessage({
    context: 'service-worker',
    userAgent: nav.userAgent || '',
    language: nav.language || '',
    languages: Array.isArray(nav.languages) ? [...nav.languages] : [],
    hardwareConcurrency: typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : null,
    deviceMemory: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null,
    timeZone,
    userAgentData: uaData,
  })
})
