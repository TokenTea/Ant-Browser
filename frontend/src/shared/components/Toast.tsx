import { useCallback, useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { create } from 'zustand'
import { Link, useNavigate } from 'react-router-dom'
import { useLayoutStore } from '../../store/layoutStore'
import { useNotificationStore } from '../../store/notificationStore'
import {
  createNotificationPayload,
  notificationDurations,
  type NotificationInput,
  type NotificationPayload,
  type NotificationType,
} from '../../store/notificationProtocol'
import { notificationVisuals } from '../notifications/presentation'
import { NotificationMessage } from '../notifications/NotificationMessage'

interface Toast extends NotificationPayload {
  id: string
  duration?: number
}

type ToastOptions = Omit<NotificationInput, 'type' | 'message'>

const TOAST_DEDUPE_WINDOW_MS = 10_000
const TOAST_EXIT_DURATIONS: Record<NotificationType, number> = {
  success: 160,
  info: 160,
  warning: 160,
  error: 160,
}
const toastDedupeTimestamps = new Map<string, number>()

interface ToastStore {
  toasts: Toast[]
  addToast: (toast: Omit<Toast, 'id'>) => void
  removeToast: (id: string) => void
}

export const useToastStore = create<ToastStore>((set) => ({
  toasts: [],
  addToast: (toast) => {
    const id = Math.random().toString(36).substring(7)
    set((state) => ({
      toasts: [...state.toasts, { ...toast, id }],
    }))
  },
  removeToast: (id) =>
    set((state) => ({
      toasts: state.toasts.filter((t) => t.id !== id),
    })),
}))

export const toast = {
  success: (message: string, duration?: number, options?: ToastOptions) =>
    pushToast('success', message, duration, options),
  error: (message: string, duration?: number, options?: ToastOptions) =>
    pushToast('error', message, duration, options),
  warning: (message: string, duration?: number, options?: ToastOptions) =>
    pushToast('warning', message, duration, options),
  info: (message: string, duration?: number, options?: ToastOptions) =>
    pushToast('info', message, duration, options),
}

function pushToast(type: NotificationType, message: string, duration?: number, options?: ToastOptions) {
  const payload = createNotificationPayload({ type, message, ...options })
  if (shouldShowToast(payload.dedupeKey)) {
    useToastStore.getState().addToast({ ...payload, duration })
  }
  useNotificationStore.getState().addNotification(payload)
}

function shouldShowToast(dedupeKey?: string) {
  if (!dedupeKey) return true

  const now = Date.now()
  const previous = toastDedupeTimestamps.get(dedupeKey)
  if (previous !== undefined && now - previous < TOAST_DEDUPE_WINDOW_MS) return false

  toastDedupeTimestamps.set(dedupeKey, now)
  globalThis.setTimeout(() => {
    if (toastDedupeTimestamps.get(dedupeKey) === now) toastDedupeTimestamps.delete(dedupeKey)
  }, TOAST_DEDUPE_WINDOW_MS)
  return true
}

function getToastDuration(toast: Pick<Toast, 'type' | 'duration'>) {
  if (toast.duration === undefined) return notificationDurations[toast.type]
  if (toast.duration <= 0 || toast.type === 'success') return toast.duration
  return Math.round(toast.duration * 0.8)
}

function ToastItem({ toast: t, onNavigate }: { toast: Toast; onNavigate: (path: string) => void }) {
  const removeToast = useToastStore((state) => state.removeToast)
  const visual = notificationVisuals[t.type]
  const Icon = visual.icon
  const duration = getToastDuration(t)
  const exitDuration = TOAST_EXIT_DURATIONS[t.type]
  const exitAnimation = t.type === 'success' ? 'animate-toast-success-out' : 'animate-toast-out'
  const [leaving, setLeaving] = useState(false)
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const remainingMsRef = useRef(duration)
  const startedAtRef = useRef<number | null>(null)
  const timerRef = useRef<number | null>(null)

  const startExit = useCallback(() => {
    setLeaving(true)
  }, [])

  useEffect(() => {
    remainingMsRef.current = duration
    startedAtRef.current = null
  }, [duration, t.id])

  const paused = hovered || focused

  useEffect(() => {
    if (duration <= 0 || leaving) return
    if (paused) {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current)
        timerRef.current = null
      }
      if (startedAtRef.current !== null) {
        const elapsed = Date.now() - startedAtRef.current
        remainingMsRef.current = Math.max(0, remainingMsRef.current - elapsed)
        startedAtRef.current = null
      }
      return
    }

    if (remainingMsRef.current <= 0) {
      startExit()
      return
    }

    startedAtRef.current = Date.now()
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null
      startedAtRef.current = null
      remainingMsRef.current = 0
      startExit()
    }, remainingMsRef.current)

    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current)
        timerRef.current = null
      }
      if (startedAtRef.current !== null) {
        const elapsed = Date.now() - startedAtRef.current
        remainingMsRef.current = Math.max(0, remainingMsRef.current - elapsed)
        startedAtRef.current = null
      }
    }
  }, [duration, leaving, paused, startExit])

  useEffect(() => {
    if (!leaving) return
    const timer = window.setTimeout(() => removeToast(t.id), exitDuration)
    return () => window.clearTimeout(timer)
  }, [exitDuration, leaving, removeToast, t.id])

  const isCritical = t.type === 'error' || t.type === 'warning'
  const toneClass = `toast-${t.type}`
  const navAction = t.action?.type === 'navigate' ? t.action : null

  return (
    <div
      role={isCritical ? 'alert' : 'status'}
      aria-live={isCritical ? 'assertive' : 'polite'}
      aria-atomic="true"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setFocused(false)
        }
      }}
      className={`toast-card pointer-events-auto relative flex w-full items-start gap-2.5 overflow-hidden rounded-[8px] border px-3.5 py-2.5 ${toneClass} ${leaving ? exitAnimation : 'animate-toast-in'}`}
    >
      <Icon className={`mt-[2px] h-4 w-4 shrink-0 ${visual.iconClass}`} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-semibold leading-5 text-[var(--color-text-primary)]">{t.title}</p>
        <NotificationMessage message={t.message} className="mt-0.5 text-[12.5px] leading-[18px] text-[var(--color-text-secondary)]" compact />
        {navAction && (
          <Link
            to={navAction.path}
            onClick={(event) => {
              startExit()
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
                return
              }
              const layout = useLayoutStore.getState()
              if (!layout.dirtyNavigationActive) return
              event.preventDefault()
              layout.requestNavigation(() => onNavigate(navAction.path))
            }}
            className="mt-2 inline-flex cursor-pointer items-center rounded-[5px] border border-[var(--color-border-default)] bg-[var(--color-bg-elevated)] px-2.5 py-1 text-xs font-medium text-[var(--color-text-primary)] transition-colors hover:bg-[var(--color-bg-hover)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-info)] focus-visible:ring-offset-1"
          >
            {navAction.label}
          </Link>
        )}
      </div>
      <button
        type="button"
        onClick={() => startExit()}
        aria-label="关闭通知"
        className="-mr-1 -mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-text-primary)]"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  )
}

export function ToastContainer() {
  const navigate = useNavigate()
  const toasts = useToastStore((state) => state.toasts)

  return (
    <div className="pointer-events-none fixed bottom-3 right-3 z-[10000] flex max-h-[calc(100vh-1.5rem)] w-[min(372px,calc(100vw-1.5rem))] flex-col gap-2 overflow-y-auto overscroll-contain sm:bottom-4 sm:right-4 sm:w-[min(372px,calc(100vw-2rem))]">
      {toasts.map((t) => (
        <ToastItem key={t.id} toast={t} onNavigate={(path) => navigate(path)} />
      ))}
    </div>
  )
}
