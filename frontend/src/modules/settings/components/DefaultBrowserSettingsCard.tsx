import { Globe, RefreshCw, RotateCcw, ShieldCheck } from 'lucide-react'
import { Badge, Button, Card } from '../../../shared/components'
import type { DefaultBrowserStatus } from '../api'

interface DefaultBrowserSettingsCardProps {
  status: DefaultBrowserStatus
  busy: boolean
  onEnable: () => void
  onRestore: () => void
  onRefresh: () => void
}

export function DefaultBrowserSettingsCard({
  status,
  busy,
  onEnable,
  onRestore,
  onRefresh,
}: DefaultBrowserSettingsCardProps) {
  const isDefaultBoth = status.isDefaultHttp && status.isDefaultHttps
  const isPartialDefault = !isDefaultBoth && (status.isDefaultHttp || status.isDefaultHttps)
  const canRestore = status.registered || isDefaultBoth || isPartialDefault
  const restoreLabel = status.previousBrowserName
    ? `一键还原（${status.previousBrowserName}）`
    : '一键还原'

  return (
    <Card title="默认浏览器与外部链接路由">
      <div className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Globe className="h-4 w-4 text-[var(--color-text-secondary)]" />
              <span className="text-sm font-medium text-[var(--color-text-primary)]">
                外部链接拦截选择
              </span>
              {!status.supported ? (
                <Badge variant="default" size="sm">当前系统不支持</Badge>
              ) : isDefaultBoth ? (
                <Badge variant="success" size="sm" dot>已是系统默认（HTTP / HTTPS）</Badge>
              ) : isPartialDefault ? (
                <Badge variant="warning" size="sm" dot>
                  {status.isDefaultHttp ? '仅 HTTP 默认' : '仅 HTTPS 默认'}
                </Badge>
              ) : status.registered ? (
                <Badge variant="info" size="sm" dot>已注册，待设为默认</Badge>
              ) : (
                <Badge variant="default" size="sm">未启用</Badge>
              )}
            </div>
            <p className="text-xs text-[var(--color-text-muted)]">
              点击后自动完成注册并打开 Windows 默认应用页，点一次「设为默认值」即生效；切回本窗口自动更新状态，全程零 CDP。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              variant="secondary"
              size="sm"
              onClick={onRefresh}
              disabled={busy}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              刷新
            </Button>
            {status.supported && (!isDefaultBoth || status.needsRefresh) && (
              <Button
                size="sm"
                onClick={onEnable}
                loading={busy}
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                {status.needsRefresh ? '更新并设为默认浏览器' : '一键设为默认浏览器'}
              </Button>
            )}
            {status.supported && canRestore && (
              <Button
                variant="secondary"
                size="sm"
                onClick={onRestore}
                disabled={busy}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {restoreLabel}
              </Button>
            )}
          </div>
        </div>

        {status.reason && (
          <div className="rounded-lg border border-[var(--color-warning)]/30 bg-[var(--color-warning)]/10 px-3 py-2 text-xs text-[var(--color-text-secondary)]">
            {status.reason}
          </div>
        )}
      </div>
    </Card>
  )
}
