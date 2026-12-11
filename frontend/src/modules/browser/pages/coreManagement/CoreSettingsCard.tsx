import { Edit2 } from 'lucide-react'
import { Badge, Button, Card } from '../../../../shared/components'
import type { BrowserSettings } from '../../types'

interface CoreSettingsCardProps {
  settings: BrowserSettings
  onEdit: () => void
}

export function CoreSettingsCard({ settings, onEdit }: CoreSettingsCardProps) {
  const customDns = settings.bridgeCustomDns.trim()

  return (
    <Card
      title="全局设置"
      actions={(
        <Button size="sm" variant="secondary" onClick={onEdit}>
          <Edit2 className="w-4 h-4" />
          编辑
        </Button>
      )}
    >
      <div className="space-y-4">
        <dl className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-[#E4E7EC] rounded-[8px] border border-[#E4E7EC] bg-[#F9FAFB]">
          <MetricCell label="恢复历史标签">
            <Badge variant={settings.restoreLastSession ? 'success' : 'default'} size="sm" dot>
              {settings.restoreLastSession ? '开启' : '关闭'}
            </Badge>
          </MetricCell>
          <MetricCell label="轻启动模式">
            <Badge variant={settings.lightStartEnabled ? 'success' : 'default'} size="sm" dot>
              {settings.lightStartEnabled ? '开启' : '关闭'}
            </Badge>
          </MetricCell>
          <MetricCell label="桥接 DNS">
            <Badge variant={customDns ? 'info' : 'default'} size="sm">
              {customDns ? '自定义' : '跟随订阅'}
            </Badge>
          </MetricCell>
          <MetricCell label="启动就绪超时">
            <span className="font-mono-data text-[14px] font-medium text-[#101828]">
              {settings.startReadyTimeoutMs} ms
            </span>
          </MetricCell>
          <MetricCell label="启动稳定窗口">
            <span className="font-mono-data text-[14px] font-medium text-[#101828]">
              {settings.startStableWindowMs} ms
            </span>
          </MetricCell>
        </dl>

        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2 items-stretch">
          <div className="flex h-full flex-col min-w-0">
            <p className="mb-1.5 text-[12px] font-medium text-[#667085]">用户数据根目录</p>
            <div
              className="flex-1 min-h-[40px] rounded-[8px] border border-[#E4E7EC] bg-[#F9FAFB] px-3 py-2.5 font-mono-data text-[13px] leading-5 text-[#101828] break-all"
              title={settings.userDataRoot || '-'}
            >
              {settings.userDataRoot || '-'}
            </div>
          </div>
          <SettingsList label="默认启动页面" values={settings.defaultStartUrls} />
        </div>

        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2 items-stretch">
          <SettingsList label="默认指纹参数" values={settings.defaultFingerprintArgs} />
          <SettingsList label="默认启动参数" values={settings.defaultLaunchArgs} />
        </div>
      </div>
    </Card>
  )
}

function MetricCell({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col justify-between gap-1.5 px-3.5 py-2.5 min-w-0">
      <dt className="text-[12px] font-medium text-[#667085] whitespace-nowrap">{label}</dt>
      <dd className="flex items-center min-h-[24px]">{children}</dd>
    </div>
  )
}

function SettingsList({ label, values }: { label: string; values: string[] }) {
  return (
    <div className="flex h-full flex-col min-w-0">
      <p className="mb-1.5 text-[12px] font-medium text-[#667085] whitespace-nowrap">{label}</p>
      {values.length > 0 ? (
        <pre className="flex-1 min-h-[40px] max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-[8px] border border-[#E4E7EC] bg-[#F9FAFB] px-3 py-2.5 font-mono-data text-[12.5px] leading-5 text-[#101828]">
          {values.join('\n')}
        </pre>
      ) : (
        <div className="flex-1 min-h-[40px] rounded-[8px] border border-[#E4E7EC] bg-[#F9FAFB] px-3 py-2.5 text-[13px] leading-5 text-[#667085]">
          -
        </div>
      )}
    </div>
  )
}
