import type { BrowserGroupWithCount } from '../types'
import { ensureMockFallbackAllowed, getBindings } from './runtime'

export async function fetchGroups(): Promise<BrowserGroupWithCount[]> {
  const bindings: any = await getBindings()
  if (bindings?.ListGroups) {
    return (await bindings.ListGroups()) || []
  }
  ensureMockFallbackAllowed()
  return []
}
