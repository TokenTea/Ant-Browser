import { Button, Combobox, FormItem, Input, Modal, OverlayScrollArea, Select, Switch, Tabs, TabsContent, TabsList, TabsTrigger, Textarea } from '../../../../shared/components'
import type { BrowserProxy } from '../../types'
import {
  DIRECT_QUICK_IMPORT_TEMPLATE,
  DIRECT_PROXY_PROTOCOL_OPTIONS,
  type DirectImportForm,
  type ProxyImportMode,
} from './helpers'

interface ProxyPoolImportModalProps {
  open: boolean
  groups: string[]
  showAutoRefresh?: boolean
  importMode: ProxyImportMode
  importUrl: string
  importFetchProxyId: string
  importAutoRefresh?: boolean
  importRefreshIntervalM?: number
  importResolvedUrl: string
  importText: string
  importDnsServers: string
  importNamePrefix: string
  importGroupName: string
  directImportText: string
  directImportForm: DirectImportForm
  fetchingImportUrl: boolean
  fetchProxyOptions: BrowserProxy[]
  canParseImport: boolean
  onClose: () => void
  onParse: () => void
  onFetchImportUrl: () => void
  onImportModeChange: (nextMode: ProxyImportMode) => void
  onImportUrlChange: (nextValue: string) => void
  onImportFetchProxyIdChange: (nextValue: string) => void
  onImportAutoRefreshChange?: (nextValue: boolean) => void
  onImportRefreshIntervalMChange?: (nextValue: number) => void
  onImportTextChange: (nextValue: string) => void
  onImportDnsServersChange: (nextValue: string) => void
  onImportNamePrefixChange: (nextValue: string) => void
  onImportGroupNameChange: (nextValue: string) => void
  onDirectImportTextChange: (nextValue: string) => void
  onApplyDirectText: () => void
  onFillDirectTemplate: () => void
  onCopyDirectTemplate: () => void
  onDirectImportFormChange: (patch: Partial<DirectImportForm>) => void
}

const importModeTabs: Array<{ value: ProxyImportMode; label: string; hint: string }> = [
  { value: 'clash', label: 'Clash 订阅 / YAML', hint: '订阅或 Clash 节点列表' },
  { value: 'direct', label: 'HTTP / SOCKS5', hint: '单层代理或批量文本' },
]

export function ProxyPoolImportModal({
  open,
  groups,
  showAutoRefresh = true,
  importMode,
  importUrl,
  importFetchProxyId,
  importAutoRefresh = false,
  importRefreshIntervalM = 1440,
  importResolvedUrl,
  importText,
  importDnsServers,
  importNamePrefix,
  importGroupName,
  directImportText,
  directImportForm,
  fetchingImportUrl,
  fetchProxyOptions,
  canParseImport,
  onClose,
  onParse,
  onFetchImportUrl,
  onImportModeChange,
  onImportUrlChange,
  onImportFetchProxyIdChange,
  onImportAutoRefreshChange,
  onImportRefreshIntervalMChange,
  onImportTextChange,
  onImportDnsServersChange,
  onImportNamePrefixChange,
  onImportGroupNameChange,
  onDirectImportTextChange,
  onApplyDirectText,
  onFillDirectTemplate,
  onCopyDirectTemplate,
  onDirectImportFormChange,
}: ProxyPoolImportModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="导入代理配置"
      size="lg"
      height="min(680px, 86vh)"
      noPadding
      bodyClassName="overflow-hidden flex flex-col"
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose} disabled={fetchingImportUrl}>
            取消
          </Button>
          <Button type="button" onClick={onParse} disabled={fetchingImportUrl || !canParseImport}>
            解析
          </Button>
        </>
      }
    >
      <Tabs
        value={importMode}
        onValueChange={(value) => onImportModeChange(value as ProxyImportMode)}
        className="flex flex-col flex-1 min-h-0"
      >
        <div className="flex-shrink-0 border-b border-[#E4E7EC] bg-[#FFFFFF] px-5 py-3">
          <TabsList className="grid h-auto w-full grid-cols-2 gap-1.5 p-1">
            {importModeTabs.map(tab => (
              <TabsTrigger
                key={tab.value}
                value={tab.value}
                className="h-auto flex-col items-start justify-center px-3 py-2 text-left"
              >
                <span className="block text-[13px] font-semibold leading-5">{tab.label}</span>
                <span className="mt-0.5 block text-[12px] font-normal text-[#667085]">{tab.hint}</span>
              </TabsTrigger>
            ))}
          </TabsList>
        </div>

        <OverlayScrollArea className="flex-1 min-h-0" viewportClassName="px-5 py-4 space-y-4">
          <TabsContent value="clash" className="mt-0 space-y-4">
            <FormItem label="订阅 URL（可选）">
              <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_150px_auto] items-center gap-2">
                <Input
                  value={importUrl}
                  onChange={(event) => onImportUrlChange(event.target.value)}
                  placeholder="订阅 URL"
                  className="flex-1 min-w-0"
                />
                <Select
                  aria-label="拉取代理"
                  value={importFetchProxyId}
                  onChange={(event) => onImportFetchProxyIdChange(event.target.value)}
                  disabled={fetchingImportUrl}
                  options={[
                    { value: '', label: '直连拉取' },
                    ...fetchProxyOptions.map(proxy => {
                      const latency = proxy.lastLatencyMs
                      return {
                        value: proxy.proxyId,
                        label: `${proxy.proxyName || proxy.proxyId}${typeof latency === 'number' && latency > 0 ? ` · ${latency}ms` : ''}`,
                      }
                    }),
                  ]}
                />
                <Button
                  type="button"
                  variant="secondary"
                  onClick={onFetchImportUrl}
                  loading={fetchingImportUrl}
                  disabled={!importUrl.trim()}
                >
                  从 URL 获取
                </Button>
              </div>
              {importResolvedUrl.trim() && (
                <p className="mt-1.5 rounded-[6px] border border-[var(--color-border-muted)] bg-[var(--color-bg-primary)] px-2.5 py-1.5 text-xs text-[var(--color-success)] break-all">
                  已绑定订阅：{importResolvedUrl}
                </p>
              )}
            </FormItem>

            <FormItem label="Clash YAML 内容">
              <Textarea
                value={importText}
                onChange={(event) => onImportTextChange(event.target.value)}
                rows={10}
                placeholder={`proxies:\n  - name: vless-v6\n    type: vless\n    server: example.com\n    port: 443\n    uuid: your-uuid\n    ...`}
              />
            </FormItem>
          </TabsContent>

          <TabsContent value="direct" className="mt-0 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <FormItem label="代理协议" required>
                <Select
                  options={[...DIRECT_PROXY_PROTOCOL_OPTIONS]}
                  value={directImportForm.protocol}
                  onChange={(event) =>
                    onDirectImportFormChange({ protocol: event.target.value as DirectImportForm['protocol'] })
                  }
                />
              </FormItem>
              <FormItem label="代理名称（可选）">
                <Input
                  value={directImportForm.proxyName}
                  onChange={(event) => onDirectImportFormChange({ proxyName: event.target.value })}
                  placeholder="节点名称"
                />
              </FormItem>
              <FormItem label="代理地址" required>
                <Input
                  value={directImportForm.server}
                  onChange={(event) => onDirectImportFormChange({ server: event.target.value })}
                  placeholder="例如：127.0.0.1 或 hk.example.com"
                />
              </FormItem>
              <FormItem label="代理端口" required>
                <Input
                  type="number"
                  min={1}
                  max={65535}
                  value={directImportForm.port}
                  onChange={(event) => onDirectImportFormChange({ port: event.target.value })}
                  placeholder="例如：1080"
                />
              </FormItem>
              <FormItem label="账号（可选）">
                <Input
                  value={directImportForm.username}
                  onChange={(event) => onDirectImportFormChange({ username: event.target.value })}
                  placeholder="留空则不使用认证"
                />
              </FormItem>
              <FormItem label="密码（可选）">
                <Input
                  type="password"
                  value={directImportForm.password}
                  onChange={(event) => onDirectImportFormChange({ password: event.target.value })}
                  placeholder="留空则不使用密码"
                />
              </FormItem>
            </div>
            <FormItem label="文本辅助（可选）" hint="支持单个 JSON、JSON 数组，或多行 http:// / https:// / socks5:// / socks5h://，每行一个">
              <Textarea
                value={directImportText}
                onChange={(event) => onDirectImportTextChange(event.target.value)}
                rows={8}
                placeholder={DIRECT_QUICK_IMPORT_TEMPLATE}
              />
              <div className="mt-2 flex gap-2">
                <Button type="button" size="sm" variant="secondary" onClick={onFillDirectTemplate}>
                  填入模板
                </Button>
                <Button type="button" size="sm" variant="secondary" onClick={onCopyDirectTemplate}>
                  复制模板
                </Button>
                <Button type="button" size="sm" variant="secondary" onClick={onApplyDirectText} disabled={!directImportText.trim()}>
                  应用文本
                </Button>
              </div>
              <p className="mt-2 text-xs text-[var(--color-text-muted)]">
                留空则按上方表单导入；有内容则点击“解析”按文本直接导入，可批量。
              </p>
            </FormItem>
          </TabsContent>

          <FormItem label="分组名称（可选）">
            <Combobox
              value={importGroupName}
              onChange={onImportGroupNameChange}
              options={groups}
              placeholder="输入或选择分组名称"
            />
            <p className="text-xs text-[var(--color-text-muted)] mt-1">
              填写后本次导入的代理将归入该分组，可按分组筛选
            </p>
          </FormItem>

          {importMode === 'clash' && (
            <FormItem label="名称前缀（可选）">
              <Input
                value={importNamePrefix}
                onChange={(event) => onImportNamePrefixChange(event.target.value)}
                placeholder="例如：HK、US、机场A"
              />
              <p className="text-xs text-[var(--color-text-muted)] mt-1">
                填写后代理名称将变为 <code className="px-1.5 py-0.5 bg-[var(--color-bg-primary)] border border-[var(--color-border-muted)] rounded-[4px] font-mono-data text-[#101828]">前缀-原名称</code>，留空则保持原名
              </p>
            </FormItem>
          )}

          {importMode === 'clash' && showAutoRefresh && (
            <FormItem label="定时刷新">
              <div className="flex items-center gap-3">
                <Switch
                  checked={importAutoRefresh}
                  onChange={(next) => onImportAutoRefreshChange?.(next)}
                />
                <Select
                  aria-label="定时刷新间隔"
                  value={String(importRefreshIntervalM)}
                  disabled={!importAutoRefresh}
                  onChange={(event) => onImportRefreshIntervalMChange?.(Number(event.target.value) || 1440)}
                  className="w-40"
                  options={[
                    { value: '60', label: '每 1 小时' },
                    { value: '360', label: '每 6 小时' },
                    { value: '720', label: '每 12 小时' },
                    { value: '1440', label: '每 24 小时' },
                  ]}
                />
              </div>
              <p className="text-xs text-[var(--color-text-muted)] mt-1">
                {importAutoRefresh
                  ? '开启后按所选间隔在后台拉取同步；应用没开也不会错过，下次启动时自动补拉。节点按名称/国家自动匹配更新'
                  : '关闭：仅手动点“刷新订阅”时拉取'}
              </p>
            </FormItem>
          )}

          {importMode === 'clash' && (
            <FormItem label="批量 DNS 配置（可选）">
              <Textarea
                value={importDnsServers}
                onChange={(event) => onImportDnsServersChange(event.target.value)}
                rows={5}
                placeholder={`dns:\n  enable: true\n  nameserver:\n    - 119.29.29.29\n    - 223.5.5.5`}
              />
              <p className="text-xs text-[var(--color-text-muted)] mt-1">
                留空则不配置 DNS，填写后将应用到本次导入的所有代理；订阅刷新会同步该源 DNS，想固定请用全局「自定义桥接 DNS」
              </p>
            </FormItem>
          )}
        </OverlayScrollArea>
      </Tabs>
    </Modal>
  )
}
