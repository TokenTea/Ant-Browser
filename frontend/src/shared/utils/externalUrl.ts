import { BrowserOpenURL } from '../../wailsjs/runtime/runtime'

export function openExternalURL(url?: string | null): void {
  const trimmed = (url || '').trim()
  if (!trimmed) return
  BrowserOpenURL(trimmed)
}
