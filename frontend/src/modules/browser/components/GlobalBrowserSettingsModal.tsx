import { useEffect, useRef, useState } from 'react'
import {
  Button,
  FormItem,
  Input,
  Modal,
  Switch,
  Textarea,
} from '../../../shared/components'
import type { BrowserSettings } from '../types'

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
  onOpenCoreManagement?: () => void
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
  onOpenCoreManagement,
}: GlobalBrowserSettingsModalProps) {
  const [maxConcurrentDraft, setMaxConcurrentDraft] = useState(() => String(settings.maxConcurrentInstances ?? 0))
  const maxConcurrentFocusedRef = useRef(false)

  useEffect(() => {
    if (!open) {
      maxConcurrentFocusedRef.current = false
      return
    }
    if (!maxConcurrentFocusedRef.current) {
      setMaxConcurrentDraft(String(settings.maxConcurrentInstances ?? 0))
    }
  }, [open, settings.maxConcurrentInstances])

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
          {onOpenCoreManagement && (
            <Button
              type="button"
              variant="ghost"
              className="mr-auto"
              onClick={onOpenCoreManagement}
              disabled={savingSettings}
            >
              管理内核 →
            </Button>
          )}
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
              <p className="text-sm text-[var(--color-text-primary)]">按全局配置自动恢复上次关闭前的标签页</p>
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
              value={maxConcurrentDraft}
              onFocus={() => {
                maxConcurrentFocusedRef.current = true
              }}
              onChange={(event) => {
                const raw = event.target.value
                setMaxConcurrentDraft(raw)
                if (raw.trim() === '') {
                  onSettingsChange({ maxConcurrentInstances: 0 })
                  return
                }
                const num = Number(raw)
                if (Number.isFinite(num)) {
                  const parsed = Math.max(0, Math.min(999, Math.floor(num)))
                  onSettingsChange({ maxConcurrentInstances: parsed })
                }
              }}
              onBlur={() => {
                maxConcurrentFocusedRef.current = false
                const parsed = Math.max(0, Math.min(999, Math.floor(Number(maxConcurrentDraft) || 0)))
                setMaxConcurrentDraft(String(parsed))
                onSettingsChange({ maxConcurrentInstances: parsed })
              }}
              className="w-32"
            />
            <span className="shrink-0 whitespace-nowrap text-[14px] text-[var(--color-text-muted)]">
              个
            </span>
          </div>
        </FormItem>
      </div>
    </Modal>
  )
}
