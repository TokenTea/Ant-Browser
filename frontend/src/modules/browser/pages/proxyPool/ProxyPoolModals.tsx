import { Button, Combobox, FormItem, Input, Modal, Select, Table, Textarea } from '../../../../shared/components'
import type { TableColumn } from '../../../../shared/components/Table'
import type { ProxyIPHealthResult } from '../../types'

import {
  parseChainSocks5Config,
  type DirectImportForm,
  type ProxyDisplayInfo,
  type ProxyImportMode,
} from './helpers'

export interface ProxyEditFormValue {
  proxyName: string
  proxyConfig: string
  dnsServers: string
  groupName: string
}

export { ProxyPoolImportModal } from './ProxyPoolImportModal'

interface ProxyPoolPreviewModalProps {
  open: boolean
  importMode: ProxyImportMode
  importDnsServers: string
  previewList: ProxyDisplayInfo[]
  removedPreviewProxyNames: string[]
  importing: boolean
  onClose: () => void
  onBack: () => void
  onConfirm: () => void
  onRemoveProxy: (proxyId: string) => void
}

export function ProxyPoolPreviewModal({
  open,
  importMode,
  importDnsServers,
  previewList,
  removedPreviewProxyNames,
  importing,
  onClose,
  onBack,
  onConfirm,
  onRemoveProxy,
}: ProxyPoolPreviewModalProps) {
  const previewColumns: TableColumn<ProxyDisplayInfo>[] = [
    { key: 'proxyName', title: '代理名称', width: '200px' },
    { key: 'type', title: '类型', width: '100px' },
    { key: 'server', title: '服务器', width: '200px' },
    { key: 'port', title: '端口', width: '100px', render: (value) => value || '-' },
    {
      key: 'actions',
      title: '操作',
      width: '96px',
      render: (_, record) => (
        <Button
          size="sm"
          variant="ghost"
          className="text-[#DC2626] hover:bg-[#FEF2F2] hover:text-[#B91C1C]"
          onClick={() => onRemoveProxy(record.proxyId)}
        >
          删除
        </Button>
      ),
    },
  ]

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="确认导入以下代理"
      size="lg"
      height="min(560px, 84vh)"
      footer={
        <>
          <Button variant="secondary" onClick={onBack}>
            返回修改
          </Button>
          <Button onClick={onConfirm} loading={importing} disabled={previewList.length === 0}>
            确认导入
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {importMode === 'clash' && importDnsServers.trim() && (
          <p className="text-xs text-[var(--color-text-secondary)] border border-[var(--color-border-muted)] bg-[var(--color-bg-primary)] px-3 py-2 rounded">
            已配置批量 DNS，将应用到以下所有代理
          </p>
        )}
        <p className="text-xs text-[var(--color-text-muted)]">
          保留 {previewList.length} 条，删除 {removedPreviewProxyNames.length} 条。已删除的节点不会参与本次导入。
        </p>
        <div className="rounded-[8px] border border-[var(--color-border-muted)] overflow-hidden">
          <Table columns={previewColumns} data={previewList} rowKey="proxyId" maxHeight="none" emptyText="无代理数据" />
        </div>
      </div>
    </Modal>
  )
}

interface ProxyPoolEditModalProps {
  open: boolean
  saving: boolean
  groups: string[]
  editForm: ProxyEditFormValue
  directEditMode: boolean
  directEditForm: DirectImportForm
  onClose: () => void
  onSave: () => void
  onChange: (patch: Partial<ProxyEditFormValue>) => void
  onDirectEditFormChange: (patch: Partial<DirectImportForm>) => void
}

export function ProxyPoolEditModal({
  open,
  saving,
  groups,
  editForm,
  directEditMode,
  directEditForm,
  onClose,
  onSave,
  onChange,
  onDirectEditFormChange,
}: ProxyPoolEditModalProps) {
  const isLegacyChain = !directEditMode && Boolean(parseChainSocks5Config(editForm.proxyConfig))

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="编辑代理"
      size="md"
      height="min(620px, 84vh)"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            取消
          </Button>
          <Button onClick={onSave} loading={saving}>
            保存
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormItem label="代理名称" required>
          <Input
            value={directEditMode ? directEditForm.proxyName : editForm.proxyName}
            onChange={(event) => {
              if (directEditMode) {
                onDirectEditFormChange({ proxyName: event.target.value })
                return
              }
              onChange({ proxyName: event.target.value })
            }}
            placeholder="代理名称"
          />
        </FormItem>
        <FormItem label="分组名称（可选）">
          <Combobox
            value={editForm.groupName}
            onChange={(nextGroup) => onChange({ groupName: nextGroup })}
            options={groups}
            placeholder="输入或选择分组名称"
          />
        </FormItem>
        {directEditMode ? (
          <div className="space-y-3 border-t border-[var(--color-border-muted)] pt-3">
            <h4 className="text-sm font-medium text-[var(--color-text-primary)]">代理参数</h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <FormItem label="协议">
                <Select
                  value={directEditForm.protocol}
                  onChange={(event) => onDirectEditFormChange({ protocol: event.target.value as DirectImportForm['protocol'] })}
                  options={[
                    { value: 'http', label: 'HTTP' },
                    { value: 'https', label: 'HTTPS' },
                    { value: 'socks5', label: 'SOCKS5' },
                  ]}
                />
              </FormItem>
              <FormItem label="代理地址" required>
                <Input
                  value={directEditForm.server}
                  onChange={(event) => onDirectEditFormChange({ server: event.target.value })}
                />
              </FormItem>
              <FormItem label="代理端口" required>
                <Input
                  type="number"
                  min={1}
                  max={65535}
                  value={directEditForm.port}
                  onChange={(event) => onDirectEditFormChange({ port: event.target.value })}
                />
              </FormItem>
              <FormItem label="账号（可选）">
                <Input
                  value={directEditForm.username}
                  onChange={(event) => onDirectEditFormChange({ username: event.target.value })}
                />
              </FormItem>
              <FormItem label="密码（可选）">
                <Input
                  type="password"
                  value={directEditForm.password}
                  onChange={(event) => onDirectEditFormChange({ password: event.target.value })}
                />
              </FormItem>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {isLegacyChain && (
              <div className="rounded-[6px] border border-[#F59E0B]/40 bg-[#FFFBEB] px-3 py-2 text-xs leading-5 text-[#92400E]">
                检测到旧版链式代理格式，当前已由多跳代理链（chain://）取代。请在「代理链」标签页通过「新建代理链」重新创建。
              </div>
            )}
            <FormItem label="代理配置">
              <Textarea
                value={editForm.proxyConfig}
                onChange={(event) => onChange({ proxyConfig: event.target.value })}
                rows={10}
                placeholder="支持 Clash YAML、chain:// 或其它高级配置"
              />
            </FormItem>
          </div>
        )}
        <FormItem label="DNS 服务器（可选）" hint="节点 DNS 会随订阅刷新同步；要固定请用全局设置里的『自定义桥接 DNS』。每行一个地址或 dns: YAML">
          <Textarea
            value={editForm.dnsServers}
            onChange={(event) => onChange({ dnsServers: event.target.value })}
            rows={6}
            placeholder={`dns:\n  enable: true\n  nameserver:\n    - 119.29.29.29\n    - 223.5.5.5`}
          />
        </FormItem>
      </div>
    </Modal>
  )
}

interface ProxyPoolIPHealthDetailModalProps {
  open: boolean
  detail: ProxyIPHealthResult | null
  onClose: () => void
}

export function ProxyPoolIPHealthDetailModal({
  open,
  detail,
  onClose,
}: ProxyPoolIPHealthDetailModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="IP 健康原始返回"
      size="lg"
      height="min(580px, 84vh)"
      footer={
        <Button variant="secondary" onClick={onClose}>
          关闭
        </Button>
      }
    >
      <div className="space-y-3">
        {detail && (
          <>
            <div className="text-xs text-[var(--color-text-muted)]">
              代理 ID：{detail.proxyId} | 来源：{detail.source} | 时间：{detail.updatedAt}
            </div>
            {!detail.ok && <div className="text-sm text-[var(--color-error)]">{detail.error || '检测失败'}</div>}
            <pre className="overflow-x-auto font-mono-data text-xs leading-5 rounded-lg bg-[var(--color-bg-primary)] border border-[var(--color-border-muted)] p-3">
              {JSON.stringify(detail.rawData || {}, null, 2)}
            </pre>
          </>
        )}
      </div>
    </Modal>
  )
}
