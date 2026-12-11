import { Card, Select, Switch } from '../../../shared/components'
import type { AppSettings, LogLevel } from '../types'

type SettingsChangeHandler = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => void

interface SettingsCardsProps {
  settings: AppSettings
  onChange: SettingsChangeHandler
}

export function SettingsRuntimeCard({ settings, onChange }: SettingsCardsProps) {
  return (
    <Card title="运行与通知">
      <div className="space-y-5">
        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="text-[14px] font-medium text-[#101828]">保存通知历史</p>
            <p className="text-[13px] text-[#667085] mt-1">
              控制运行事件与错误提示是否写入通知中心历史（不影响顶部 Toast 即时提示）
            </p>
          </div>
          <Switch
            aria-label="保存通知历史"
            checked={settings.enableNotifications}
            onChange={(v) => onChange('enableNotifications', v)}
          />
        </div>

        <div className="h-px bg-[#E4E7EC]" />

        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[14px] font-medium text-[#101828]">日志级别</p>
            <p className="text-[13px] text-[#667085] mt-1">
              控制后端与本地文件记录的日志详细程度（持久化到 config.yaml）
            </p>
          </div>
          <Select
            aria-label="日志级别"
            value={settings.logLevel}
            onValueChange={(val) => onChange('logLevel', val as LogLevel)}
            className="w-44 shrink-0"
            options={[
              { value: 'debug', label: 'Debug（调试）' },
              { value: 'info', label: 'Info（常规）' },
              { value: 'warn', label: 'Warn（警告）' },
              { value: 'error', label: 'Error（错误）' },
            ]}
          />
        </div>
      </div>
    </Card>
  )
}
