import { useMemo, useState } from 'react'
import { ArrowRight, Bell, Check, Trash2 } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Button, ConfirmModal, PageHeader, Tabs, TabsContent, TabsList, TabsTrigger } from '../../shared/components'
import { cn } from '../../shared/utils/cn'
import { notificationSourceLabels, notificationVisuals } from '../../shared/notifications/presentation'
import { NotificationMessage } from '../../shared/notifications/NotificationMessage'
import { useNotificationStore, type Notification } from '../../store/notificationStore'

type NotificationFilter = 'all' | 'unread' | 'error' | 'warning'

const filters: Array<{ value: NotificationFilter; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'unread', label: '未读' },
  { value: 'error', label: '错误' },
  { value: 'warning', label: '警告' },
]

function matchesFilter(notification: Notification, filter: NotificationFilter) {
  if (filter === 'unread') return !notification.read
  if (filter === 'error' || filter === 'warning') return notification.type === filter
  return true
}

export function NotificationsPage() {
  const { notifications, markAsRead, markAllAsRead, clearNotifications } = useNotificationStore()
  const [filter, setFilter] = useState<NotificationFilter>('all')
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false)

  const unreadCount = notifications.filter((notification) => !notification.read).length
  const filterCounts = useMemo(() => ({
    all: notifications.length,
    unread: unreadCount,
    error: notifications.filter((notification) => notification.type === 'error').length,
    warning: notifications.filter((notification) => notification.type === 'warning').length,
  }), [notifications, unreadCount])
  const filteredNotifications = useMemo(
    () => notifications.filter((notification) => matchesFilter(notification, filter)),
    [filter, notifications],
  )

  const notificationsContent = (
    <section
      id="notifications-list"
      aria-live="polite"
      className="space-y-2.5"
    >
      {filteredNotifications.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-[8px] border border-[var(--color-border-muted)] bg-[var(--color-bg-surface)] px-6 py-12 text-center text-[var(--color-text-muted)]">
          <Bell className="mb-2 h-7 w-7 stroke-[1.5] opacity-60" />
          <p className="text-[14px]">{notifications.length === 0 ? '暂无通知' : '当前筛选没有通知'}</p>
        </div>
      ) : (
        <div className="space-y-2">
          {filteredNotifications.map((notification) => {
            const visual = notificationVisuals[notification.type]
            const Icon = visual.icon
            const sourceLabel = notification.source
              ? notificationSourceLabels[notification.source]
              : '系统'

            return (
              <article
                key={notification.id}
                className={cn(
                  'relative grid grid-cols-[2rem_minmax(0,1fr)] gap-3 overflow-hidden rounded-[8px] border px-4 py-3 transition-colors duration-150 hover:bg-[var(--color-bg-primary)] sm:grid-cols-[2rem_minmax(0,1fr)_auto]',
                  notification.read
                    ? 'border-[var(--color-border-muted)] bg-[#FAFBFC]'
                    : 'border-[var(--color-border-default)] bg-[var(--color-bg-surface)]',
                )}
              >
                <span className={`flex h-8 w-8 items-center justify-center rounded-md ${visual.iconBackground}`}>
                  <Icon className={`h-4 w-4 ${visual.iconClass}`} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    {!notification.read && <span aria-label="未读" className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--color-error)]" />}
                    <h2 className={cn(
                      'break-words text-sm leading-5',
                      notification.read ? 'font-medium text-[var(--color-text-secondary)]' : 'font-semibold text-[var(--color-text-primary)]',
                    )}>
                      {notification.title}
                    </h2>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-[12px] leading-4 text-[var(--color-text-muted)]">
                    <span>{sourceLabel}</span>
                    <span aria-hidden="true" className="text-[var(--color-border-strong)]">·</span>
                    <time dateTime={notification.createdAt}>{notification.time}</time>
                  </div>
                  <NotificationMessage
                    message={notification.message}
                    context={notification.message.includes('备份') || notification.message.includes('OpenList') || notification.message.includes('S3') ? 'backup' : 'generic'}
                    className='mt-2 max-w-4xl text-[var(--color-text-secondary)]'
                  />
                  {notification.action?.type === 'navigate' && (
                    <Link
                      to={notification.action.path}
                      onClick={() => markAsRead(notification.id)}
                      className="mt-2 inline-flex cursor-pointer items-center gap-1 rounded-md border border-[var(--color-border-default)] bg-[var(--color-bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--color-text-primary)] transition-colors hover:border-[var(--color-border-strong)] hover:bg-[var(--color-bg-muted)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] focus-visible:ring-offset-1"
                    >
                      {notification.action.label}
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  )}
                </div>
                {!notification.read && (
                  <div className="col-start-2 sm:col-auto sm:pt-0.5">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => markAsRead(notification.id)}
                      aria-label={`标记为已读：${notification.title}`}
                      className="cursor-pointer whitespace-nowrap"
                    >
                      <Check className="h-3.5 w-3.5" />
                      标记已读
                    </Button>
                  </div>
                )}
              </article>
            )
          })}
        </div>
      )}
    </section>
  )

  return (
    <div className="w-full max-w-[1440px] animate-fade-in">
      <Tabs value={filter} onValueChange={(value) => setFilter(value as NotificationFilter)} className="space-y-5">
        <PageHeader
          title="通知中心"
          meta={unreadCount > 0 ? (
            <span className="font-mono-data rounded-[4px] bg-[#FEF3F2] px-2 py-0.5 text-[12px] font-medium text-[#B42318]">
              {unreadCount} 条未读
            </span>
          ) : undefined}
          actions={(
            <>
              {notifications.length > 0 && (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setClearConfirmOpen(true)}
                  className="text-[var(--color-error)] hover:border-[var(--color-error)]/40 hover:text-[var(--color-error)]"
                >
                  <Trash2 className="w-4 h-4" />
                  清空通知
                </Button>
              )}
              {unreadCount > 0 && (
                <Button type="button" onClick={markAllAsRead}>
                  <Check className="w-4 h-4" />
                  全部标为已读
                </Button>
              )}
            </>
          )}
          toolbar={(
            <TabsList size="sm" aria-label="通知筛选">
              {filters.map((item) => (
                <TabsTrigger key={item.value} value={item.value}>
                  <span>{item.label}</span>
                  <span className="font-mono-data text-[12px] text-[var(--color-text-muted)]">
                    {filterCounts[item.value]}
                  </span>
                </TabsTrigger>
              ))}
            </TabsList>
          )}
        />

        {filters.map((item) => (
          <TabsContent key={item.value} value={item.value}>
            {item.value === filter ? notificationsContent : null}
          </TabsContent>
        ))}
      </Tabs>

      <ConfirmModal
        open={clearConfirmOpen}
        onClose={() => setClearConfirmOpen(false)}
        onConfirm={clearNotifications}
        title="清空全部通知"
        content="确定清空所有历史通知记录吗？"
        confirmText="确认清空"
        danger
      />
    </div>
  )
}
