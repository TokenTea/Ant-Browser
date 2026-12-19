import { ReactNode, useEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'
import { Sidebar } from './Sidebar'

interface LayoutProps {
  children: ReactNode
}

const routeScrollOffsets = new Map<string, number>()

function shouldResetRouteScroll(pathname: string): boolean {
  return (
    pathname.startsWith('/browser/edit/')
    || pathname.startsWith('/browser/detail/')
    || pathname === '/browser/proxy-align'
    || pathname === '/system/backup/s3'
  )
}

export function Layout({ children }: LayoutProps) {
  const { pathname } = useLocation()
  const mainRef = useRef<HTMLElement | null>(null)
  const pathnameRef = useRef(pathname)
  pathnameRef.current = pathname

  useEffect(() => {
    const main = mainRef.current
    if (!main) return
    const handleScroll = () => {
      routeScrollOffsets.set(pathnameRef.current, main.scrollTop)
    }
    main.addEventListener('scroll', handleScroll, { passive: true })
    return () => {
      main.removeEventListener('scroll', handleScroll)
    }
  }, [])

  useEffect(() => {
    const main = mainRef.current
    if (!main) return
    if (shouldResetRouteScroll(pathname)) {
      main.scrollTop = 0
      return
    }
    const targetTop = routeScrollOffsets.get(pathname) ?? 0
    const rafId = window.requestAnimationFrame(() => {
      if (mainRef.current) {
        mainRef.current.scrollTop = targetTop
      }
    })
    return () => window.cancelAnimationFrame(rafId)
  }, [pathname])

  return (
    <div className="app-shell flex h-screen w-screen overflow-hidden">
      <Sidebar />
      <div className="flex flex-1 flex-col min-w-0 min-h-0 overflow-hidden bg-[var(--color-bg-surface)] rounded-tl-[8px] border-t border-l border-[var(--color-shell-border)]">
        {/* pr-2.5 (10px) + 6px 滚动条预留槽 = 16px，与 pl-4 / py-4 保持四边视觉对称 */}
        <main ref={mainRef} className="flex-1 min-h-0 min-w-0 overflow-y-auto [scrollbar-gutter:stable] py-4 pl-4 pr-2.5 bg-[var(--color-bg-surface)]">
          {children}
        </main>
      </div>
    </div>
  )
}
