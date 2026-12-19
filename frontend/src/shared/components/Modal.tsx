import { CSSProperties, ReactNode, useEffect, useRef, useState } from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import { cn } from '../utils/cn'
import { Button } from './Button'

export const MODAL_EXIT_DURATION_MS = 150

export type ModalSize = 'sm' | 'md' | 'lg' | 'xl' | '2xl'

const MODAL_SIZE_WIDTHS: Record<ModalSize, string> = {
  sm: '420px',
  md: '560px',
  lg: '720px',
  xl: '920px',
  '2xl': '1080px',
}

interface ModalProps {
  open: boolean
  onClose: () => void
  title?: string
  subheader?: ReactNode
  children: ReactNode
  footer?: ReactNode
  size?: ModalSize
  width?: string
  height?: string
  minHeight?: string
  closable?: boolean
  bodyClassName?: string
  noPadding?: boolean
}

export function Modal({
  open,
  onClose,
  title,
  subheader,
  children,
  footer,
  size = 'md',
  width,
  height,
  minHeight,
  closable = true,
  bodyClassName,
  noPadding = false,
}: ModalProps) {
  const resolvedWidth = width ?? MODAL_SIZE_WIDTHS[size]

  return (
    <DialogPrimitive.Root
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && closable) {
          onClose()
        }
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[9990] bg-[#0F172A]/35 backdrop-blur-[1px]" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          onEscapeKeyDown={(e) => {
            if (!closable) e.preventDefault()
          }}
          onPointerDownOutside={(e) => {
            if (!closable) e.preventDefault()
          }}
          className="fixed left-1/2 top-1/2 z-[9991] flex w-[min(var(--modal-w),calc(100vw-32px))] max-h-[calc(100vh-48px)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-[8px] border border-[#E4E7EC] bg-[#FFFFFF] shadow-[0_20px_40px_-10px_rgba(16,24,40,0.18)] outline-none"
          style={
            {
              '--modal-w': resolvedWidth,
              height,
              minHeight,
            } as CSSProperties
          }
        >
          {title ? (
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#E4E7EC] flex-shrink-0">
              <DialogPrimitive.Title className="text-[15px] font-semibold tracking-tight text-[#101828]">
                {title}
              </DialogPrimitive.Title>
              {closable && (
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="关闭弹窗"
                  className="p-1.5 rounded-[6px] text-[#667085] hover:text-[#101828] hover:bg-[var(--color-bg-hover)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]/30 transition-colors duration-150 ml-auto"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          ) : (
            <>
              <DialogPrimitive.Title className="sr-only">对话框</DialogPrimitive.Title>
              {closable && (
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="关闭弹窗"
                  className="absolute right-3 top-3 z-10 p-1.5 rounded-[6px] text-[#667085] hover:text-[#101828] hover:bg-[var(--color-bg-hover)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]/30 transition-colors duration-150"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </>
          )}

          {subheader && (
            <div className="flex-shrink-0 border-b border-[#E4E7EC] bg-[#FFFFFF] px-5 py-3">
              {subheader}
            </div>
          )}

          <div
            className={cn(
              'overflow-y-auto flex-1 min-h-0',
              !noPadding && 'px-5 py-4',
              bodyClassName,
            )}
          >
            {children}
          </div>

          {footer && (
            <div className="flex items-center justify-end gap-2.5 px-5 py-3 border-t border-[#E4E7EC] bg-[#F8F9FA] flex-shrink-0">
              {footer}
            </div>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

// 确认对话框
interface ConfirmModalProps {
  open: boolean
  onClose: () => void
  onConfirm: () => void | Promise<void>
  onConfirmStart?: () => void
  title?: string
  content: ReactNode
  confirmText?: string
  cancelText?: string
  danger?: boolean
  loading?: boolean
  preventAutoClose?: boolean
}

export function ConfirmModal({
  open,
  onClose,
  onConfirm,
  onConfirmStart,
  title = '确认',
  content,
  confirmText = '确定',
  cancelText = '取消',
  danger = false,
  loading = false,
  preventAutoClose = false,
}: ConfirmModalProps) {
  const [confirming, setConfirming] = useState(false)
  const confirmTimerRef = useRef<number | null>(null)

  useEffect(() => () => {
    if (confirmTimerRef.current !== null) window.clearTimeout(confirmTimerRef.current)
  }, [])

  useEffect(() => {
    if (open) setConfirming(false)
  }, [open])

  const handleConfirm = () => {
    if (confirming || loading) return

    if (preventAutoClose) {
      onConfirmStart?.()
      void onConfirm()
      return
    }

    setConfirming(true)
    onConfirmStart?.()
    onClose()
    confirmTimerRef.current = window.setTimeout(() => {
      confirmTimerRef.current = null
      void onConfirm()
    }, MODAL_EXIT_DURATION_MS)
  }

  const busy = confirming || loading

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      closable={!busy}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {cancelText}
          </Button>
          <Button
            variant={danger ? 'danger' : 'primary'}
            onClick={handleConfirm}
            loading={loading}
            disabled={busy}
          >
            {confirmText}
          </Button>
        </>
      }
    >
      <div className="text-[14px] leading-relaxed text-[#475467]">{content}</div>
    </Modal>
  )
}
