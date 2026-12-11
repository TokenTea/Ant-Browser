import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import {
  Archive,
  Bell,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Cpu,
  FileText,
  Globe,
  Layers,
  Monitor,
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
import { GetAppConfig } from '../../wailsjs/go/main/App'
import { EventsOn } from '../../wailsjs/runtime/runtime'
import { checkAppUpdateWithSavedProxy } from '../../modules/profile/api'
import { UpdateCheckModal } from '../../modules/profile/UpdateCheckModal'

import logoImage from '../../resources/images/logo.png'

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
  const { sidebarCollapsed, toggleSidebar, appUpdateAvailable, setAppUpdateAvailable } = useLayoutStore()
  const [appVersion, setAppVersion] = useState('')
  const [updateModalOpen, setUpdateModalOpen] = useState(false)
  const { notifications } = useNotificationStore()
  const unreadNotificationCount = notifications.filter((notification) => !notification.read).length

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

  // 红点只反映检查结果：查到了就亮，查不到就不亮；检查失败时保持原状态（无法判断）。
  useEffect(() => {
    let active = true
    void checkAppUpdateWithSavedProxy()
      .then((info) => {
        if (!active || !info.ok) return
        setAppUpdateAvailable(info.updateAvailable)
      })
      .catch((error) => {
        console.warn('Background update check skipped:', error)
      })
    return () => {
      active = false
    }
  }, [setAppUpdateAvailable])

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

  const isItemActive = (path: string) =>
    location.pathname === path ||
    (path !== '/' && location.pathname.startsWith(`${path}/`))

  return (
    <aside
      className={clsx(
        'bg-[var(--color-bg-primary)] flex flex-col shrink-0 transition-[width] duration-150 border-r border-[var(--color-border-muted)] select-none',
        sidebarCollapsed ? 'w-[60px]' : 'w-[236px]',
      )}
    >
      {/* Brand Header */}
      <div
        className={clsx(
          'h-14 flex items-center border-b border-[var(--color-border-muted)] shrink-0',
          sidebarCollapsed ? 'justify-center px-2' : 'justify-between px-4',
        )}
      >
        {!sidebarCollapsed ? (
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="w-7 h-7 rounded-[6px] overflow-hidden flex-shrink-0 bg-[var(--color-accent)] flex items-center justify-center">
              <img
                src={logoImage}
                alt="应用Logo"
                className="w-full h-full object-cover"
                onError={(e) => {
                  e.currentTarget.style.display = 'none'
                  e.currentTarget.parentElement?.classList.add('fallback-logo')
                }}
              />
              <span className="text-[12px] font-bold text-[var(--color-text-inverse)] hidden fallback-content">
                {projectConfig.shortName.charAt(0)}
              </span>
            </div>
            <span className="truncate text-[15px] font-semibold tracking-tight text-[var(--color-text-primary)]">
              {projectConfig.name}
            </span>
          </div>
        ) : (
          <button
            type="button"
            onClick={toggleSidebar}
            title="Ant Browser"
            aria-label="应用图标，展开侧边栏"
            className="w-8 h-8 rounded-[6px] overflow-hidden bg-[var(--color-accent)] flex items-center justify-center hover:opacity-90 transition-opacity"
          >
            <img
              src={logoImage}
              alt="应用Logo"
              className="w-full h-full object-cover"
              onError={(e) => {
                e.currentTarget.style.display = 'none'
                e.currentTarget.parentElement?.classList.add('fallback-logo')
              }}
            />
            <span className="text-[12px] font-bold text-[var(--color-text-inverse)] hidden fallback-content">
              {projectConfig.shortName.charAt(0)}
            </span>
          </button>
        )}

        {!sidebarCollapsed && (
          <button
            type="button"
            onClick={toggleSidebar}
            title="收起侧边栏"
            aria-label="收起侧边栏"
            className="h-8 w-8 shrink-0 inline-flex items-center justify-center rounded-[6px] text-[var(--color-text-muted)] hover:bg-white/75 hover:text-[var(--color-text-primary)] active:bg-white transition-colors duration-150"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Quick Launch Trigger */}
      <div className={clsx('px-3 pt-3 shrink-0', sidebarCollapsed && 'flex justify-center')}>
        <button
          type="button"
          onClick={() => window.dispatchEvent(new CustomEvent('app:open-quick-launch'))}
          title={sidebarCollapsed ? '快速启动 (Ctrl+K)' : '打开命令面板 / 快速启动实例'}
          aria-label="快速启动"
          className={clsx(
            'flex items-center h-9 rounded-[6px] border border-[#E4E7EC] bg-[#FFFFFF] text-[#475467] hover:border-[#D0D5DD] hover:text-[#101828] transition-colors duration-150',
            sidebarCollapsed ? 'w-10 justify-center' : 'w-full justify-between px-3 gap-2',
          )}
        >
          <span className="inline-flex items-center gap-2 min-w-0">
            <Search className="w-4 h-4 text-[#667085] shrink-0" />
            {!sidebarCollapsed && <span className="text-[13px] truncate">快速启动</span>}
          </span>
          {!sidebarCollapsed && (
            <kbd className="rounded-[4px] border border-[#E4E7EC] bg-[#F5F6F8] px-1.5 py-0.5 text-[11px] font-mono-data text-[#667085] shrink-0">
              Ctrl+K
            </kbd>
          )}
        </button>
      </div>

      {/* Navigation Sections */}
      <nav className="flex-1 min-h-0 py-3 px-3 space-y-5 overflow-y-auto">
        {navigationConfig.map((section) => (
          <div key={section.title}>
            {!sidebarCollapsed && (
              <h3 className="px-3 mb-1.5 text-[12px] font-medium text-[var(--color-text-muted)] tracking-wide">
                {section.title}
              </h3>
            )}
            <div className="space-y-1">
              {section.items.map((item) => {
                const Icon = getIcon(item.icon)
                const isActive = isItemActive(item.path)

                return (
                  <Link
                    key={item.path}
                    to={item.path}
                    title={sidebarCollapsed ? item.name : undefined}
                    className={clsx(
                      'group relative flex items-center h-9 rounded-[6px] transition-[background-color,color,box-shadow] duration-150',
                      isActive
                        ? 'bg-white text-[var(--color-text-primary)] font-medium shadow-[0_1px_2px_rgba(16,24,40,0.06)] ring-1 ring-inset ring-[#E4E7EC]'
                        : 'text-[var(--color-text-secondary)] hover:bg-white/75 hover:text-[var(--color-text-primary)] active:bg-white',
                      sidebarCollapsed
                        ? 'justify-center w-10 mx-auto'
                        : 'px-3 gap-3',
                    )}
                  >
                    <Icon
                      className={clsx(
                        'w-[17px] h-[17px] flex-shrink-0 transition-colors duration-150',
                        isActive
                          ? 'text-[var(--color-text-primary)]'
                          : 'text-[var(--color-text-muted)] group-hover:text-[var(--color-text-primary)]',
                      )}
                    />
                    {!sidebarCollapsed && (
                      <span className="min-w-0 truncate text-[14px]">
                        {item.name}
                      </span>
                    )}
                    {item.path === '/notifications' && unreadNotificationCount > 0 && (
                      <span
                        aria-label={`${unreadNotificationCount} 条未读通知`}
                        className={clsx(
                          'font-mono-data flex items-center justify-center rounded-[5px] bg-[#FEF2F2] text-[11px] font-semibold text-[#DC2626]',
                          sidebarCollapsed
                            ? 'absolute -right-0.5 -top-0.5 h-[18px] min-w-[18px] px-1'
                            : 'ml-auto h-[18px] min-w-[18px] px-1.5',
                        )}
                      >
                        {unreadNotificationCount > 9 ? '9+' : unreadNotificationCount}
                      </span>
                    )}
                  </Link>
                )
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Footer Actions */}
      <div className="border-t border-[var(--color-border-muted)] p-3 shrink-0">
        <div className="space-y-1">
          {sidebarCollapsed && (
            <button
              type="button"
              onClick={toggleSidebar}
              title="展开侧边栏"
              aria-label="展开侧边栏"
              className="flex items-center justify-center w-10 h-9 mx-auto rounded-[6px] text-[var(--color-text-muted)] hover:bg-white/75 hover:text-[var(--color-text-primary)] active:bg-white transition-colors duration-150"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setUpdateModalOpen(true)}
            title={sidebarCollapsed ? '检查更新' : undefined}
            className={clsx(
              'group flex items-center h-9 rounded-[6px] transition-[background-color,color] duration-150 text-[var(--color-text-secondary)] hover:bg-white/75 hover:text-[var(--color-text-primary)] active:bg-white',
              sidebarCollapsed
                ? 'relative mx-auto w-10 justify-center'
                : 'gap-3 px-3 w-full',
            )}
          >
            <RefreshCw className="h-[17px] w-[17px] shrink-0 text-[var(--color-text-muted)] transition-colors duration-150 group-hover:text-[var(--color-text-primary)]" />
            {!sidebarCollapsed && <span className="truncate text-[14px]">检查更新</span>}
            {appUpdateAvailable ? (
              <span
                aria-label="有可用更新"
                className={clsx(
                  'rounded-full bg-[#DC2626]',
                  sidebarCollapsed
                    ? 'absolute right-1.5 top-1.5 h-1.5 w-1.5'
                    : 'ml-auto h-1.5 w-1.5 shrink-0',
                )}
              />
            ) : null}
          </button>
          <Link
            to="/profile"
            title={sidebarCollapsed ? '关于' : undefined}
            className={clsx(
              'group relative flex items-center h-9 rounded-[6px] transition-[background-color,color,box-shadow] duration-150',
              isItemActive('/profile')
                ? 'bg-white text-[var(--color-text-primary)] font-medium shadow-[0_1px_2px_rgba(16,24,40,0.06)] ring-1 ring-inset ring-[#E4E7EC]'
                : 'text-[var(--color-text-secondary)] hover:bg-white/75 hover:text-[var(--color-text-primary)] active:bg-white',
              sidebarCollapsed
                ? 'mx-auto w-10 justify-center'
                : 'gap-3 px-3',
            )}
          >
            <User
              className={clsx(
                'h-[17px] w-[17px] shrink-0 transition-colors duration-150',
                isItemActive('/profile')
                  ? 'text-[var(--color-text-primary)]'
                  : 'text-[var(--color-text-muted)] group-hover:text-[var(--color-text-primary)]',
              )}
            />
            {!sidebarCollapsed && <span className="truncate text-[14px]">关于</span>}
          </Link>
        </div>
      </div>

      {updateModalOpen ? (
        <UpdateCheckModal
          open={updateModalOpen}
          onClose={() => setUpdateModalOpen(false)}
          currentVersion={appVersion}
        />
      ) : null}
    </aside>
  )
}
