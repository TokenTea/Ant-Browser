import { Suspense, useEffect, useState, type MouseEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import {
  Archive,
  Bell,
  Bookmark,
  Cpu,
  FileText,
  Globe,
  Layers,
  Monitor,
  PanelLeftClose,
  PanelLeftOpen,
  Puzzle,
  RefreshCw,
  Search,
  Settings,
  Tag,
  User,
  type LucideIcon,
} from 'lucide-react'
import clsx from 'clsx'
import { useLayoutStore } from '../../store/layoutStore'
import { projectConfig, navigationConfig } from '../../config'
import { useNotificationStore } from '../../store/notificationStore'
import { lazyNamed } from '../../routes/lazyNamed'
import { GetAppConfig } from '../../wailsjs/go/main/App'
import { EventsOn } from '../../wailsjs/runtime/runtime'
import { OverlayScrollArea } from '../components'
import { Tooltip } from '../components/Tooltip'

import logoImage from '../../resources/images/logo.png'

const UpdateCheckModal = lazyNamed(
  () => import('../../modules/profile/UpdateCheckModal'),
  'UpdateCheckModal',
)

interface WailsBridgeWindow extends Window {
  go?: {
    main?: {
      App?: {
        GetAppConfig?: unknown
      }
    }
  }
  runtime?: unknown
}

const iconMap: Record<string, LucideIcon> = {
  Archive,
  Bell,
  Bookmark,
  Cpu,
  FileText,
  Globe,
  Layers,
  Monitor,
  Puzzle,
  Settings,
  Tag,
  User,
}

function getIcon(iconName: string): LucideIcon {
  return iconMap[iconName] || Monitor
}

export function Sidebar() {
  const location = useLocation()
  const navigate = useNavigate()
  const sidebarCollapsed = useLayoutStore((state) => state.sidebarCollapsed)
  const toggleSidebar = useLayoutStore((state) => state.toggleSidebar)
  const appUpdateAvailable = useLayoutStore((state) => state.appUpdateAvailable)
  const setAppUpdateAvailable = useLayoutStore((state) => state.setAppUpdateAvailable)
  const activeGlobalModal = useLayoutStore((state) => state.activeGlobalModal)
  const setActiveGlobalModal = useLayoutStore((state) => state.setActiveGlobalModal)
  const dirtyNavigationActive = useLayoutStore((state) => state.dirtyNavigationActive)
  const requestNavigation = useLayoutStore((state) => state.requestNavigation)
  const [appVersion, setAppVersion] = useState('')
  const updateModalOpen = activeGlobalModal === 'update_check'
  const unreadNotificationCount = useNotificationStore((state) =>
    state.notifications.reduce((count, notification) => count + (notification.read ? 0 : 1), 0),
  )

  useEffect(() => {
    const win = typeof window !== 'undefined' ? (window as WailsBridgeWindow) : null
    if (!win?.go?.main?.App?.GetAppConfig) return

    GetAppConfig()
      .then((config) => {
        const version = typeof config?.version === 'string' ? config.version.trim() : ''
        setAppVersion(version)
      })
      .catch((error) => {
        console.warn('Sidebar failed to load app config:', error)
        setAppVersion('')
      })
  }, [])

  useEffect(() => {
    const win = typeof window !== 'undefined' ? (window as WailsBridgeWindow) : null
    if (!win?.runtime) return

    const off = EventsOn('app:update:available', (payload: { updateAvailable?: boolean } | null) => {
      if (payload?.updateAvailable !== false) setAppUpdateAvailable(true)
    })
    return () => {
      if (typeof off === 'function') off()
    }
  }, [setAppUpdateAvailable])

  const isItemActive = (path: string) => {
    if (location.pathname === path) return true
    if (
      path === '/browser/list'
      && (location.pathname.startsWith('/browser/edit/') || location.pathname.startsWith('/browser/detail/'))
    ) {
      return true
    }
    if (
      path === '/browser/proxy-pool'
      && (location.pathname === '/browser/proxy-align' || location.pathname.startsWith('/browser/proxy-align/'))
    ) {
      return true
    }
    return path !== '/' && location.pathname.startsWith(`${path}/`)
  }

  const handleLinkClick = (event: MouseEvent<HTMLAnchorElement>, path: string) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
      return
    }
    if (!dirtyNavigationActive) return
    event.preventDefault()
    requestNavigation(() => navigate(path))
  }

  return (
    <aside
      className={clsx(
        'bg-transparent flex flex-col shrink-0 overflow-hidden transition-[width] duration-150 ease-[cubic-bezier(0.2,0,0,1)] select-none',
        sidebarCollapsed ? 'w-[60px]' : 'w-[200px]',
      )}
    >
      {/* Brand Header */}
      <div className="h-12 px-3 flex items-center shrink-0 overflow-hidden">
        <div className="w-9 shrink-0 flex items-center justify-center">
          <div className="w-7 h-7 rounded-full overflow-hidden flex-shrink-0 flex items-center justify-center">
            <img
              src={logoImage}
              alt="应用Logo"
              className="w-full h-full object-contain"
              onError={(e) => {
                e.currentTarget.style.display = 'none'
                e.currentTarget.parentElement?.classList.add('fallback-logo')
              }}
            />
            <span className="text-[12px] font-bold text-[var(--color-text-inverse)] hidden fallback-content">
              {projectConfig.shortName.charAt(0)}
            </span>
          </div>
        </div>
        <span
          aria-hidden={sidebarCollapsed}
          className={clsx(
            'ml-1 min-w-0 flex-1 truncate text-[15px] font-semibold tracking-tight text-[var(--color-text-primary)] whitespace-nowrap transition-opacity duration-150 ease-[cubic-bezier(0.2,0,0,1)]',
            sidebarCollapsed ? 'opacity-0 pointer-events-none' : 'opacity-100',
          )}
        >
          {projectConfig.name}
        </span>
      </div>

      {/* Quick Launch Trigger */}
      <div className="px-3 pt-1.5 shrink-0">
        <Tooltip
          content={sidebarCollapsed ? '快速启动 (Ctrl+K)' : undefined}
          side="right"
        >
          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent('app:open-quick-launch'))}
            aria-label="快速启动"
            className="flex items-center w-full h-9 overflow-hidden rounded-[6px] border border-[var(--color-shell-border)] bg-white/75 text-[var(--color-text-secondary)] hover:bg-white hover:border-[#101828]/15 hover:text-[var(--color-text-primary)] transition-colors duration-150"
          >
            <span className="w-[34px] shrink-0 flex items-center justify-center">
              <Search className="w-4 h-4 text-[#667085]" />
            </span>
            <span
              aria-hidden={sidebarCollapsed}
              className={clsx(
                'min-w-0 flex-1 flex items-center justify-between pr-2.5 gap-1.5 overflow-hidden transition-opacity duration-150 ease-[cubic-bezier(0.2,0,0,1)]',
                sidebarCollapsed ? 'opacity-0 pointer-events-none' : 'opacity-100',
              )}
            >
              <span className="text-[13px] truncate whitespace-nowrap">快速启动</span>
              <kbd className="rounded-[4px] border border-[var(--color-shell-border)] bg-[#101828]/5 px-1.5 py-0.5 text-[12px] font-mono-data text-[#667085] shrink-0">
                Ctrl+K
              </kbd>
            </span>
          </button>
        </Tooltip>
      </div>

      {/* Navigation Sections */}
      <OverlayScrollArea className="flex-1 min-h-0" viewportClassName="py-2 px-3 overflow-x-hidden">
        <nav aria-label="主导航" className="space-y-3">
          {navigationConfig.map((section) => (
            <div key={section.title}>
              <div className="relative h-[18px] mb-1 flex items-center overflow-hidden">
                <h3
                  aria-hidden={sidebarCollapsed}
                  className={clsx(
                    'px-2.5 text-[12px] font-medium text-[var(--color-text-muted)] tracking-wide whitespace-nowrap transition-opacity duration-150 ease-[cubic-bezier(0.2,0,0,1)]',
                    sidebarCollapsed ? 'opacity-0 pointer-events-none' : 'opacity-100',
                  )}
                >
                  {section.title}
                </h3>
                <span
                  aria-hidden="true"
                  className={clsx(
                    'pointer-events-none absolute left-2 right-2 h-px bg-[var(--color-shell-divider)] transition-opacity duration-150 ease-[cubic-bezier(0.2,0,0,1)]',
                    sidebarCollapsed ? 'opacity-100' : 'opacity-0',
                  )}
                />
              </div>
              <div className="space-y-0.5">
                {section.items.map((item) => {
                  const Icon = getIcon(item.icon)
                  const isActive = isItemActive(item.path)

                  return (
                    <Tooltip
                      key={item.path}
                      content={sidebarCollapsed ? item.name : undefined}
                      side="right"
                    >
                      <Link
                        to={item.path}
                        onClick={(event) => handleLinkClick(event, item.path)}
                        aria-label={item.name}
                        className={clsx(
                          'group relative flex items-center w-full h-[34px] rounded-[6px] transition-[background-color,color,box-shadow] duration-150',
                          isActive
                            ? 'bg-white/90 text-[var(--color-text-primary)] font-medium shadow-[0_1px_2px_rgba(16,24,40,0.06)] ring-1 ring-inset ring-[#101828]/[0.08]'
                            : 'text-[var(--color-text-secondary)] hover:bg-white/60 hover:text-[var(--color-text-primary)] active:bg-white/80',
                        )}
                      >
                        <span className="w-9 shrink-0 flex items-center justify-center">
                          <Icon
                            className={clsx(
                              'w-[17px] h-[17px] transition-colors duration-150',
                              isActive
                                ? 'text-[var(--color-text-primary)]'
                                : 'text-[var(--color-text-muted)] group-hover:text-[var(--color-text-primary)]',
                            )}
                          />
                        </span>
                        <span
                          aria-hidden={sidebarCollapsed}
                          className={clsx(
                            'min-w-0 flex-1 pr-2.5 truncate text-[14px] whitespace-nowrap transition-opacity duration-150 ease-[cubic-bezier(0.2,0,0,1)]',
                            sidebarCollapsed ? 'opacity-0 pointer-events-none' : 'opacity-100',
                          )}
                        >
                          {item.name}
                        </span>
                        {item.path === '/notifications' && unreadNotificationCount > 0 && (
                          <span
                            aria-label={`${unreadNotificationCount} 条未读通知`}
                            className={clsx(
                              'font-mono-data flex items-center justify-center rounded-[4px] bg-[#FEF2F2] text-[12px] font-semibold text-[#DC2626] shrink-0',
                              sidebarCollapsed
                                ? 'absolute -right-0.5 -top-0.5 h-[18px] min-w-[18px] px-1'
                                : 'mr-2 h-[18px] min-w-[18px] px-1.5',
                            )}
                          >
                            {unreadNotificationCount > 9 ? '9+' : unreadNotificationCount}
                          </span>
                        )}
                      </Link>
                    </Tooltip>
                  )
                })}
              </div>
            </div>
          ))}
        </nav>
      </OverlayScrollArea>

      {/* Footer Actions */}
      <div className="border-t border-[var(--color-shell-divider)] px-3 py-2 shrink-0 overflow-hidden">
        <div className="space-y-0.5">
          <Tooltip content={sidebarCollapsed ? '展开侧边栏' : undefined} side="right">
            <button
              type="button"
              onClick={toggleSidebar}
              aria-label={sidebarCollapsed ? '展开侧边栏' : '收起侧边栏'}
              className="group flex items-center w-full h-[34px] rounded-[6px] transition-[background-color,color] duration-150 text-[var(--color-text-secondary)] hover:bg-white/60 hover:text-[var(--color-text-primary)] active:bg-white/80"
            >
              <span className="w-9 shrink-0 flex items-center justify-center">
                {sidebarCollapsed ? (
                  <PanelLeftOpen className="h-[17px] w-[17px] text-[var(--color-text-muted)] transition-colors duration-150 group-hover:text-[var(--color-text-primary)]" />
                ) : (
                  <PanelLeftClose className="h-[17px] w-[17px] text-[var(--color-text-muted)] transition-colors duration-150 group-hover:text-[var(--color-text-primary)]" />
                )}
              </span>
              <span
                aria-hidden={sidebarCollapsed}
                className={clsx(
                  'min-w-0 flex-1 pr-2.5 truncate text-[14px] text-left whitespace-nowrap transition-opacity duration-150 ease-[cubic-bezier(0.2,0,0,1)]',
                  sidebarCollapsed ? 'opacity-0 pointer-events-none' : 'opacity-100',
                )}
              >
                收起侧栏
              </span>
            </button>
          </Tooltip>
          <Tooltip content={sidebarCollapsed ? '检查更新' : undefined} side="right">
            <button
              type="button"
              onClick={() => setActiveGlobalModal('update_check')}
              aria-label="检查更新"
              className="group relative flex items-center w-full h-[34px] rounded-[6px] transition-[background-color,color] duration-150 text-[var(--color-text-secondary)] hover:bg-white/60 hover:text-[var(--color-text-primary)] active:bg-white/80"
            >
              <span className="w-9 shrink-0 flex items-center justify-center">
                <RefreshCw className="h-[17px] w-[17px] text-[var(--color-text-muted)] transition-colors duration-150 group-hover:text-[var(--color-text-primary)]" />
              </span>
              <span
                aria-hidden={sidebarCollapsed}
                className={clsx(
                  'min-w-0 flex-1 pr-2.5 truncate text-[14px] text-left whitespace-nowrap transition-opacity duration-150 ease-[cubic-bezier(0.2,0,0,1)]',
                  sidebarCollapsed ? 'opacity-0 pointer-events-none' : 'opacity-100',
                )}
              >
                检查更新
              </span>
              {appUpdateAvailable ? (
                <span
                  aria-label="有可用更新"
                  className={clsx(
                    'rounded-full bg-[#DC2626] shrink-0',
                    sidebarCollapsed
                      ? 'absolute right-1 top-1 h-1.5 w-1.5'
                      : 'mr-2 h-1.5 w-1.5',
                  )}
                />
              ) : null}
            </button>
          </Tooltip>
          <Tooltip content={sidebarCollapsed ? '关于' : undefined} side="right">
            <Link
              to="/profile"
              onClick={(event) => handleLinkClick(event, '/profile')}
              aria-label="关于"
              className={clsx(
                'group relative flex items-center w-full h-[34px] rounded-[6px] transition-[background-color,color,box-shadow] duration-150',
                isItemActive('/profile')
                  ? 'bg-white/90 text-[var(--color-text-primary)] font-medium shadow-[0_1px_2px_rgba(16,24,40,0.06)] ring-1 ring-inset ring-[#101828]/[0.08]'
                  : 'text-[var(--color-text-secondary)] hover:bg-white/60 hover:text-[var(--color-text-primary)] active:bg-white/80',
              )}
            >
              <span className="w-9 shrink-0 flex items-center justify-center">
                <User
                  className={clsx(
                    'h-[17px] w-[17px] transition-colors duration-150',
                    isItemActive('/profile')
                      ? 'text-[var(--color-text-primary)]'
                      : 'text-[var(--color-text-muted)] group-hover:text-[var(--color-text-primary)]',
                  )}
                />
              </span>
              <span
                aria-hidden={sidebarCollapsed}
                className={clsx(
                  'min-w-0 flex-1 pr-2.5 truncate text-[14px] whitespace-nowrap transition-opacity duration-150 ease-[cubic-bezier(0.2,0,0,1)]',
                  sidebarCollapsed ? 'opacity-0 pointer-events-none' : 'opacity-100',
                )}
              >
                关于
              </span>
            </Link>
          </Tooltip>
        </div>
      </div>

      <Suspense fallback={null}>
        {updateModalOpen ? (
          <UpdateCheckModal
            open={updateModalOpen}
            onClose={() => setActiveGlobalModal(null)}
            currentVersion={appVersion}
          />
        ) : null}
      </Suspense>
    </aside>
  )
}
