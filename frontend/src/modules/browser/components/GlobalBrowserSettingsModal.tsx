import { Edit2, Plus, Star, Trash2 } from 'lucide-react'
import {
  Button,
  FormItem,
  Input,
  Modal,
  Switch,
  Table,
  Textarea,
  Tooltip,
} from '../../../shared/components'
import type { TableColumn } from '../../../shared/components/Table'
import type { BrowserCore, BrowserSettings } from '../types'

interface GlobalBrowserSettingsModalProps {
  open: boolean
  settings: BrowserSettings
  fingerprintText: string
  launchText: string
  startUrlsText: string
  savingSettings: boolean
  onClose: () => void
  onSave: () => void
  onSettingsChange: (patch: Partial<BrowserSettings>) => void
  onFingerprintTextChange: (next: string) => void
  onLaunchTextChange: (next: string) => void
  onStartUrlsTextChange: (next: string) => void
  cores?: BrowserCore[]
  onAddCore?: () => void
  onEditCore?: (core: BrowserCore) => void
  onDeleteCore?: (core: BrowserCore) => void
  onSetDefaultCore?: (coreId: string) => void
}

export function GlobalBrowserSettingsModal({
  open,
  settings,
  fingerprintText,
  launchText,
  startUrlsText,
  savingSettings,
  onClose,
  onSave,
  onSettingsChange,
  onFingerprintTextChange,
  onLaunchTextChange,
  onStartUrlsTextChange,
  cores,
  onAddCore,
  onEditCore,
  onDeleteCore,
  onSetDefaultCore,
}: GlobalBrowserSettingsModalProps) {
  const showCoresSection = Array.isArray(cores) && Boolean(onAddCore || onEditCore || onDeleteCore || onSetDefaultCore)

  const coreColumns: TableColumn<BrowserCore>[] = [
    {
      key: 'coreName',
      title: '名称',
      width: 140,
      render: (value) => (
        <span className="block truncate font-medium text-[var(--color-text-primary)]" title={String(value || '')}>
          {value || '-'}
        </span>
      ),
    },
    {
      key: 'corePath',
      title: '路径',
      render: (value) => (
        <span className="block truncate font-mono-data text-[12px] text-[var(--color-text-secondary)]" title={String(value || '')}>
          {value || '-'}
        </span>
      ),
    },
    {
      key: 'isDefault',
      title: '默认',
      width: 56,
      align: 'center',
      render: (value) => (value ? <Star className="w-4 h-4 text-[#D97706] fill-[#D97706]" /> : null),
    },
    {
      key: 'actions',
      title: '操作',
      width: 116,
      align: 'right',
      render: (_, record) => (
        <div className="inline-flex items-center justify-end gap-1">
          {!record.isDefault && onSetDefaultCore && (
            <Tooltip content="设为默认" side="top">
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label="设为默认"
                onClick={() => onSetDefaultCore(record.coreId)}
              >
                <Star className="w-4 h-4" />
              </Button>
            </Tooltip>
          )}
          {onEditCore && (
            <Tooltip content="编辑" side="top">
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label="编辑"
                onClick={() => onEditCore(record)}
              >
                <Edit2 className="w-4 h-4" />
              </Button>
            </Tooltip>
          )}
          {onDeleteCore && (
            <Tooltip content="删除" side="top">
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label="删除"
                onClick={() => onDeleteCore(record)}
                className="text-[#DC2626] hover:bg-[#FEF2F2]"
              >
                <Trash2 className="w-4 h-4" />
              </Button>
            </Tooltip>
          )}
        </div>
      ),
    },
  ]

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!savingSettings) onClose()
      }}
      title="全局浏览器设置"
      size="lg"
      closable={!savingSettings}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={savingSettings}>
            取消
          </Button>
          <Button onClick={onSave} loading={savingSettings}>
            保存
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {showCoresSection && (
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-[14px] font-medium text-[var(--color-text-primary)]">内核管理</span>
              {onAddCore && (
                <div className="flex gap-2">
                  <Button size="sm" variant="secondary" onClick={onAddCore}>
                    <Plus className="w-4 h-4" />新增内核
                  </Button>
                </div>
              )}
            </div>
            <div className="overflow-hidden rounded-[8px] border border-[var(--color-border-muted)]">
              <Table
                columns={coreColumns}
                data={cores || []}
                rowKey="coreId"
                tableLayout="fixed"
                compact
                maxHeight="none"
              />
            </div>
          </div>
        )}

        <FormItem label="用户数据根目录">
          <Input
            value={settings.userDataRoot}
            onChange={(event) => onSettingsChange({ userDataRoot: event.target.value })}
            placeholder="data"
          />
        </FormItem>
        <FormItem label="默认指纹参数" hint="每行一个参数">
          <Textarea
            value={fingerprintText}
            onChange={(event) => onFingerprintTextChange(event.target.value)}
            rows={3}
            placeholder="--fingerprint-brand=Chrome"
          />
        </FormItem>
        <FormItem label="默认启动参数" hint="每行一个参数">
          <Textarea
            value={launchText}
            onChange={(event) => onLaunchTextChange(event.target.value)}
            rows={3}
            placeholder="--disable-sync"
          />
        </FormItem>
        <FormItem
          label="默认启动页面"
          hint="每行一个 URL，留空则启动时不再自动打开页面"
        >
          <Textarea
            value={startUrlsText}
            onChange={(event) => onStartUrlsTextChange(event.target.value)}
            rows={4}
            placeholder="启动 URL"
          />
        </FormItem>
        <FormItem
          label="环境体检页地址（可选）"
          hint="留空使用默认官方检测站（https://fingerprint.horizon2nd.com/，支持 HTTP 请求头回显）；也可填写自建地址覆盖"
        >
          <Input
            value={settings.fingerprintCheckUrl ?? ''}
            onChange={(event) => onSettingsChange({ fingerprintCheckUrl: event.target.value })}
            placeholder="https://fingerprint.horizon2nd.com/"
          />
        </FormItem>
        <FormItem
          label="自定义桥接 DNS"
          hint="优先级高于节点/订阅 DNS，留空则跟随订阅；每行一个地址（如 1.1.1.1 或 https://doh.example.com/dns-query），也可粘贴完整 dns: YAML。对新建桥接立即生效，运行中的实例重启或重新测速后生效"
        >
          <Textarea
            value={settings.bridgeCustomDns}
            onChange={(event) => onSettingsChange({ bridgeCustomDns: event.target.value })}
            rows={4}
            placeholder="留空跟随订阅 DNS"
          />
        </FormItem>
        <FormItem label="默认恢复历史标签" hint="实例选择「跟随全局默认」时生效，不影响启动页和启动书签。">
          <div className="flex items-center justify-between rounded-lg border border-[var(--color-border-default)] px-3 py-2">
            <div>
              <p className="text-sm text-[var(--color-text-primary)]">默认开启</p>
            </div>
            <Switch
              aria-label="默认恢复历史标签"
              checked={settings.restoreLastSession}
              onChange={(checked) => onSettingsChange({ restoreLastSession: checked })}
            />
          </div>
        </FormItem>
        <FormItem
          label="高分屏自适应缩放（Aliasmode）"
          hint="默认开启。非 100% 缩放宿主机启动 Aliasmode 内核时自动注入 --force-device-scale-factor 以避免模糊；关闭后不自动注入，保留内核原生 dpr=1（仍支持在指纹/启动参数中手动显式指定）。"
        >
          <div className="flex items-center justify-between rounded-lg border border-[var(--color-border-default)] px-3 py-2">
            <span className="text-sm text-[var(--color-text-primary)]">跟随宿主 DPI</span>
            <Switch
              aria-label="高分屏自适应缩放"
              checked={settings.autoSyncDisplayScale}
              onChange={(checked) => onSettingsChange({ autoSyncDisplayScale: checked })}
            />
          </div>
        </FormItem>
        <FormItem
          label="安全控制 · 同时运行实例数上限"
          hint="0 = 不限制。达到上限后，新启动请求自动排队等待，有实例停止腾出名额后按顺序启动。"
        >
          <div className="flex items-center gap-2">
            <Input
              type="number"
              min={0}
              max={999}
              value={String(settings.maxConcurrentInstances ?? 0)}
              onChange={(event) => {
                const parsed = Math.max(0, Math.min(999, Math.floor(Number(event.target.value) || 0)))
                onSettingsChange({ maxConcurrentInstances: parsed })
              }}
              className="w-32"
            />
            <span className="shrink-0 whitespace-nowrap text-[14px] text-[var(--color-text-muted)]">
              个（0 = 不限制）
            </span>
          </div>
        </FormItem>
      </div>
    </Modal>
  )
}
