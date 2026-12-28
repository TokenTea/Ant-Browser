import { useState } from 'react'
import { ChevronDown, ChevronUp, Edit2 } from 'lucide-react'
import { Badge, Button, Card, Skeleton, Tooltip } from '../../../../shared/components'
import type { BrowserSettings } from '../../types'

interface CoreSettingsCardProps {
  settings: BrowserSettings
  loading?: boolean
  onEdit: () => void
}

export function CoreSettingsCard({ settings, loading = false, onEdit }: CoreSettingsCardProps) {
  const [detailsOpen, setDetailsOpen] = useState(false)
  const customDns = settings.bridgeCustomDns.trim()
  const startCount = settings.defaultStartUrls.length
  const fpCount = settings.defaultFingerprintArgs.length
  const launchCount = settings.defaultLaunchArgs.length
  const hasAnyList = !loading && (startCount > 0 || fpCount > 0 || launchCount > 0)

  return (
    <Card
      title="全局设置"
      actions={(
        <Button size="sm" variant="secondary" onClick={onEdit} disabled={loading}>
          <Edit2 className="w-4 h-4" />
          编辑
        </Button>
      )}
    >
      <div className="space-y-3">
        <dl className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#E4E7EC] rounded-[8px] border border-[#E4E7EC] bg-[#F9FAFB]">
          <MetricCell label="恢复历史标签">
            {loading ? (
              <Skeleton className="h-5 w-12" />
            ) : (
              <Badge variant={settings.restoreLastSession ? 'default' : 'stopped'} size="sm" dot>
                {settings.restoreLastSession ? '开启' : '关闭'}
              </Badge>
            )}
          </MetricCell>
          <MetricCell label="高分屏自适应缩放">
            {loading ? (
              <Skeleton className="h-5 w-12" />
            ) : (
              <Badge variant={settings.autoSyncDisplayScale ? 'default' : 'stopped'} size="sm" dot>
                {settings.autoSyncDisplayScale ? '开启' : '关闭'}
              </Badge>
            )}
          </MetricCell>
          <MetricCell label="桥接 DNS">
            {loading ? (
              <Skeleton className="h-5 w-16" />
            ) : (
              <Badge variant="default" size="sm">
                {customDns ? '自定义' : '跟随订阅'}
              </Badge>
            )}
          </MetricCell>
          <MetricCell label="同时运行上限">
            {loading ? (
              <Skeleton className="h-5 w-14" />
            ) : (
              <span className="font-mono-data text-[13px] font-semibold text-[#101828]">
                {settings.maxConcurrentInstances > 0 ? `${settings.maxConcurrentInstances} 个` : '不限制'}
              </span>
            )}
          </MetricCell>
        </dl>

        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
          <div className="flex min-w-0 items-center gap-2 rounded-[8px] border border-[#E4E7EC] bg-[#F9FAFB] px-3 py-2">
            <span className="shrink-0 text-[12px] font-medium text-[#667085] whitespace-nowrap">用户数据根目录</span>
            {loading ? (
              <Skeleton className="h-4 flex-1" />
            ) : (
              <Tooltip content={settings.userDataRoot || '-'} side="top" className="max-w-[420px] break-all">
                <span className="min-w-0 flex-1 truncate font-mono-data text-[12.5px] text-[#101828]">
                  {settings.userDataRoot || '-'}
                </span>
              </Tooltip>
            )}
          </div>
          <div className="flex min-w-0 items-center justify-between gap-2 rounded-[8px] border border-[#E4E7EC] bg-[#F9FAFB] px-3 py-2">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <span className="shrink-0 text-[12px] font-medium text-[#667085] whitespace-nowrap">默认参数</span>
              {loading ? (
                <Skeleton className="h-4 w-44" />
              ) : (
                <span className="min-w-0 truncate font-mono-data text-[12px] text-[#475467]">
                  {`启动页 ${startCount} · 指纹 ${fpCount} · 启动参数 ${launchCount}`}
                </span>
              )}
            </div>
            {hasAnyList && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-6 shrink-0 px-2 text-[12px]"
                onClick={() => setDetailsOpen((prev) => !prev)}
                aria-expanded={detailsOpen}
              >
                {detailsOpen ? '收起明细' : '展开明细'}
                {detailsOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              </Button>
            )}
          </div>
        </div>

        {hasAnyList && detailsOpen && (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3 items-stretch">
            <SettingsList label="默认启动页面" values={settings.defaultStartUrls} />
            <SettingsList label="默认指纹参数" values={settings.defaultFingerprintArgs} />
            <SettingsList label="默认启动参数" values={settings.defaultLaunchArgs} />
          </div>
        )}
      </div>
    </Card>
  )
}

function MetricCell({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col justify-between gap-1 px-3.5 py-2 min-w-0">
      <dt className="text-[12px] font-medium text-[#667085] whitespace-nowrap">{label}</dt>
      <dd className="flex items-center min-h-[22px]">{children}</dd>
    </div>
  )
}

function SettingsList({ label, values }: { label: string; values: string[] }) {
  return (
    <div className="flex h-full flex-col min-w-0">
      <p className="mb-1 text-[12px] font-medium text-[#667085] whitespace-nowrap">{label}</p>
      {values.length > 0 ? (
        <pre className="flex-1 min-h-[40px] max-h-36 overflow-auto whitespace-pre-wrap break-all rounded-[8px] border border-[#E4E7EC] bg-[#F9FAFB] px-3 py-2 font-mono-data text-[12px] leading-5 text-[#101828]">
          {values.join('\n')}
        </pre>
      ) : (
        <div className="flex-1 min-h-[40px] rounded-[8px] border border-[#E4E7EC] bg-[#F9FAFB] px-3 py-2 text-[12.5px] leading-5 text-[#667085]">
          -
        </div>
      )}
    </div>
  )
}
