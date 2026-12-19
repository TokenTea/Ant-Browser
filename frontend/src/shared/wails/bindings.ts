export type WailsGoApp = typeof import('../../wailsjs/go/main/App')

interface GlobalWithWails {
  go?: {
    main?: {
      App?: Partial<WailsGoApp>
    }
  }
}

export function getWailsGoApp(): Partial<WailsGoApp> | null {
  if (typeof globalThis === 'undefined') {
    return null
  }
  return (globalThis as GlobalWithWails).go?.main?.App ?? null
}

export async function getWailsBindings(): Promise<WailsGoApp | null> {
  if (typeof window === 'undefined' || !(window as GlobalWithWails).go?.main?.App) {
    return null
  }
  try {
    return await import('../../wailsjs/go/main/App')
  } catch (error) {
    console.warn('Wails bindings unavailable:', error)
    return null
  }
}

export async function getWailsRuntime() {
  if (typeof window === 'undefined') {
    return null
  }
  try {
    return await import('../../wailsjs/runtime/runtime')
  } catch (error) {
    console.warn('Wails runtime unavailable:', error)
    return null
  }
}
