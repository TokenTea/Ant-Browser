import { ReactNode } from 'react'
import { Sidebar } from './Sidebar'

interface LayoutProps {
  children: ReactNode
}

export function Layout({ children }: LayoutProps) {
  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[var(--color-bg-primary)]">
      <Sidebar />
      <div className="flex flex-1 flex-col min-w-0 min-h-0 overflow-hidden">
        <main className="flex-1 min-h-0 min-w-0 overflow-y-auto [scrollbar-gutter:stable] px-7 py-6 bg-[var(--color-bg-primary)]">
          {children}
        </main>
      </div>
    </div>
  )
}
