import { AlertCircle, CheckCircle, Info, XCircle } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { NotificationSource, NotificationType } from '../../store/notificationProtocol'

export interface NotificationVisual {
  icon: LucideIcon
  iconClass: string
  iconBackground: string
}

export const notificationVisuals: Record<NotificationType, NotificationVisual> = {
  success: {
    icon: CheckCircle,
    iconClass: 'text-[var(--color-success)]',
    iconBackground: 'bg-[#ECFDF5] ring-1 ring-inset ring-[#A7F3D0]',
  },
  warning: {
    icon: AlertCircle,
    iconClass: 'text-[var(--color-warning)]',
    iconBackground: 'bg-[#FFFBEB] ring-1 ring-inset ring-[#FDE68A]',
  },
  error: {
    icon: XCircle,
    iconClass: 'text-[var(--color-error)]',
    iconBackground: 'bg-[#FEF2F2] ring-1 ring-inset ring-[#FECACA]',
  },
  info: {
    icon: Info,
    iconClass: 'text-[var(--color-info)]',
    iconBackground: 'bg-[#EFF6FF] ring-1 ring-inset ring-[#BFDBFE]',
  },
}

export const notificationSourceLabels: Record<NotificationSource, string> = {
  operation: '操作',
  runtime: '运行时',
  frontend: '前端',
  system: '系统',
}
