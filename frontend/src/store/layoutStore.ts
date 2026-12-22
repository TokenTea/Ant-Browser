import { create } from 'zustand'

export type GlobalModalId = 'quick_launch' | 'update_check' | 'global_settings'

interface LayoutState {
  sidebarCollapsed: boolean
  appUpdateAvailable: boolean
  activeGlobalModal: GlobalModalId | null
  dirtyNavigationActive: boolean
  pendingNavigationAction: (() => void) | null
  toggleSidebar: () => void
  setSidebarCollapsed: (collapsed: boolean) => void
  setAppUpdateAvailable: (available: boolean) => void
  setActiveGlobalModal: (modal: GlobalModalId | null) => void
  openGlobalModal: (modal: GlobalModalId) => void
  closeGlobalModals: () => void
  setDirtyNavigationActive: (active: boolean) => void
  requestNavigation: (action: () => void) => void
  confirmPendingNavigation: () => boolean
  cancelPendingNavigation: () => void
}

export const useLayoutStore = create<LayoutState>((set, get) => ({
  sidebarCollapsed: false,
  appUpdateAvailable: false,
  activeGlobalModal: null,
  dirtyNavigationActive: false,
  pendingNavigationAction: null,
  toggleSidebar: () => set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed })),
  setSidebarCollapsed: (collapsed) => set({ sidebarCollapsed: collapsed }),
  setAppUpdateAvailable: (available) => set({ appUpdateAvailable: available }),
  setActiveGlobalModal: (modal) => set({ activeGlobalModal: modal }),
  openGlobalModal: (modal) => set({ activeGlobalModal: modal }),
  closeGlobalModals: () => set({ activeGlobalModal: null }),
  setDirtyNavigationActive: (active) =>
    set((state) => ({
      dirtyNavigationActive: active,
      pendingNavigationAction: active ? state.pendingNavigationAction : null,
    })),
  requestNavigation: (action) => {
    if (!get().dirtyNavigationActive) {
      action()
      return
    }
    set({ pendingNavigationAction: action })
  },
  confirmPendingNavigation: () => {
    const action = get().pendingNavigationAction
    if (!action) {
      return false
    }
    set({ dirtyNavigationActive: false, pendingNavigationAction: null })
    action()
    return true
  },
  cancelPendingNavigation: () => set({ pendingNavigationAction: null }),
}))
