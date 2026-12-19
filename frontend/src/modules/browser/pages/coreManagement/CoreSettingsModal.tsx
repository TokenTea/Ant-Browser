import type { Dispatch, SetStateAction } from 'react'
import { Button, FormItem, Input, Modal, Switch, Textarea } from '../../../../shared/components'
import type { CoreSettingsForm } from '../coreManagement.types'

interface CoreSettingsModalProps {
  open: boolean
  form: CoreSettingsForm
  saving: boolean
  setForm: Dispatch<SetStateAction<CoreSettingsForm>>
  onClose: () => void
  onSave: () => void
}

export function CoreSettingsModal({ open, form, saving, setForm, onClose, onSave }: CoreSettingsModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="编辑全局设置"
      width="550px"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>取消</Button>
          <Button onClick={onSave} loading={saving}>保存</Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormItem label="用户数据根目录">
          <Input
            value={form.userDataRoot}
            onChange={e => setForm(prev => ({ ...prev, userDataRoot: e.target.value }))}
            placeholder="例如：data"
          />
        </FormItem>
        <FormItem label="默认指纹参数">
          <Textarea
            value={form.defaultFingerprintArgs}
            onChange={e => setForm(prev => ({ ...prev, defaultFingerprintArgs: e.target.value }))}
            rows={4}
            placeholder="每行一个参数，如 --fingerprint-brand=Chrome"
          />
        </FormItem>
        <FormItem label="默认启动参数">
          <Textarea
            value={form.defaultLaunchArgs}
            onChange={e => setForm(prev => ({ ...prev, defaultLaunchArgs: e.target.value }))}
            rows={4}
            placeholder="每行一个参数，如 --disable-sync"
          />
        </FormItem>
        <FormItem label="默认启动页面" hint="每行一个 URL，留空则启动时不自动打开页面">
          <Textarea
            value={form.defaultStartUrls}
            onChange={e => setForm(prev => ({ ...prev, defaultStartUrls: e.target.value }))}
            rows={4}
            placeholder="启动 URL"
          />
        </FormItem>
        <FormItem label="自定义桥接 DNS" hint="优先级高于节点/订阅 DNS，留空则跟随订阅；每行一个地址（如 1.1.1.1 或 https://doh.example.com/dns-query），也可粘贴完整 dns: YAML。对新建桥接立即生效，运行中的实例重启或重新测速后生效">
          <Textarea
            value={form.bridgeCustomDns}
            onChange={e => setForm(prev => ({ ...prev, bridgeCustomDns: e.target.value }))}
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
              checked={form.restoreLastSession}
              onChange={checked => setForm(prev => ({ ...prev, restoreLastSession: checked }))}
            />
          </div>
        </FormItem>
        <FormItem label="高分屏自适应缩放（Aliasmode）" hint="默认开启。非 100% 缩放宿主机启动 Aliasmode 内核时自动注入 --force-device-scale-factor 以避免模糊；关闭后不自动注入，保留内核原生 dpr=1（仍支持在指纹/启动参数中手动显式指定）。">
          <div className="flex items-center justify-between rounded-lg border border-[var(--color-border-default)] px-3 py-2">
            <span className="text-sm text-[var(--color-text-primary)]">跟随宿主 DPI</span>
            <Switch
              checked={form.autoSyncDisplayScale}
              onChange={checked => setForm(prev => ({ ...prev, autoSyncDisplayScale: checked }))}
            />
          </div>
        </FormItem>
      </div>
    </Modal>
  )
}
