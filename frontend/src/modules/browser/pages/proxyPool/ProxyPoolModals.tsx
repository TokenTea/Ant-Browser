import { useEffect, useMemo, useState } from 'react'
import { Check, ChevronRight, Copy } from 'lucide-react'
import { Badge, Button, Combobox, FormItem, Input, Modal, OverlayScrollArea, Select, Table, Textarea, toast } from '../../../../shared/components'
import type { TableColumn } from '../../../../shared/components/Table'
import { extractErrorMessage } from '../../../../shared/utils/errors'
import { formatLocalDateTime } from '../../../../shared/utils/format'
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

function getRiskMeta(score: number) {
  if (score < 30) {
    return {
      label: '低风险',
      textClass: 'text-[#059669]',
      barClass: 'bg-[#059669]',
      badgeVariant: 'success' as const,
    }
  }
  if (score < 70) {
    return {
      label: '中风险',
      textClass: 'text-[#D97706]',
      barClass: 'bg-[#D97706]',
      badgeVariant: 'warning' as const,
    }
  }
  return {
    label: '高风险',
    textClass: 'text-[#DC2626]',
    barClass: 'bg-[#DC2626]',
    badgeVariant: 'error' as const,
  }
}

export function ProxyPoolIPHealthDetailModal({
  open,
  detail,
  onClose,
}: ProxyPoolIPHealthDetailModalProps) {
  const [copiedIp, setCopiedIp] = useState(false)
  const [copiedJson, setCopiedJson] = useState(false)
  const [rawOpen, setRawOpen] = useState(false)

  useEffect(() => {
    if (!open) return
    setCopiedIp(false)
    setCopiedJson(false)
    setRawOpen(false)
  }, [open, detail?.proxyId, detail?.updatedAt])

  const formattedJson = useMemo(
    () => JSON.stringify(detail?.rawData || {}, null, 2),
    [detail?.rawData],
  )

  const copyText = async (text: string, kind: 'ip' | 'json') => {
    try {
      if (!navigator?.clipboard?.writeText) {
        throw new Error('当前环境不支持剪贴板写入')
      }
      await navigator.clipboard.writeText(text)
      if (kind === 'ip') {
        setCopiedIp(true)
        toast.success('出口 IP 已复制')
        window.setTimeout(() => setCopiedIp(false), 1500)
      } else {
        setCopiedJson(true)
        toast.success('原始 JSON 已复制')
        window.setTimeout(() => setCopiedJson(false), 1500)
      }
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '复制失败'))
    }
  }

  const locationText = detail
    ? [detail.country, detail.region, detail.city].filter(Boolean).join(' / ') || '-'
    : '-'
  const riskMeta = getRiskMeta(detail?.fraudScore ?? 0)
  const clampedScore = Math.min(100, Math.max(0, detail?.fraudScore ?? 0))

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="出口 IP 健康详情"
      size="lg"
      footer={
        <Button variant="secondary" onClick={onClose}>
          关闭
        </Button>
      }
    >
      {detail ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[var(--color-border-muted)] bg-[var(--color-bg-surface)] px-4 py-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <Badge variant={detail.ok ? 'success' : 'error'} dot>
                {detail.ok ? '检测正常' : '检测失败'}
              </Badge>
              <span className="text-[12px] text-[#667085] truncate">
                来源：<span className="font-mono-data text-[#101828]">{detail.source || '-'}</span>
              </span>
              <span className="text-[#D0D5DD]">·</span>
              <span className="text-[12px] text-[#667085] truncate">
                节点 ID：<span className="font-mono-data text-[#475467]">{detail.proxyId}</span>
              </span>
            </div>
            <span className="font-mono-data text-[12px] text-[#667085] shrink-0">
              {formatLocalDateTime(detail.updatedAt)}
            </span>
          </div>

          {!detail.ok && (
            <div className="rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-[13px] text-[#B91C1C]">
              <div className="font-medium text-[#991B1B]">原始错误信息</div>
              <div className="mt-1 font-mono-data text-[12px] leading-relaxed break-all select-text">
                {detail.error || '检测失败'}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 rounded-[8px] border border-[var(--color-border-muted)] bg-[var(--color-bg-primary)] p-4">
            <div className="space-y-1 min-w-0">
              <div className="text-[12px] font-medium text-[#667085]">出口 IP</div>
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="font-mono-data text-[14px] font-semibold text-[#101828] truncate">
                  {detail.ip || '-'}
                </span>
                {detail.ip && (
                  <button
                    type="button"
                    aria-label="复制出口 IP"
                    onClick={() => void copyText(detail.ip, 'ip')}
                    className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[4px] text-[#667085] hover:bg-[var(--color-bg-hover)] hover:text-[#101828] transition-colors"
                  >
                    {copiedIp ? <Check className="w-3.5 h-3.5 text-[#059669]" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                )}
              </div>
            </div>

            <div className="space-y-1 min-w-0">
              <div className="text-[12px] font-medium text-[#667085]">国家 / 省 / 城市</div>
              <div className="text-[14px] font-medium text-[#101828] truncate" title={locationText}>
                {locationText}
              </div>
            </div>

            <div className="space-y-1 min-w-0">
              <div className="text-[12px] font-medium text-[#667085]">ASN 组织</div>
              <div className="text-[14px] text-[#101828] truncate" title={detail.asOrganization || '-'}>
                {detail.asOrganization || '-'}
              </div>
            </div>

            <div className="space-y-1.5 min-w-0">
              <div className="text-[12px] font-medium text-[#667085]">属性判断</div>
              <div className="flex flex-wrap items-center gap-1.5">
                {detail.ok ? (
                  <>
                    <Badge variant={detail.isResidential ? 'success' : 'default'} size="sm">
                      {detail.isResidential ? '住宅 IP' : '机房 / 非住宅'}
                    </Badge>
                    <Badge variant={detail.isBroadcast ? 'warning' : 'default'} size="sm">
                      {detail.isBroadcast ? '广播 IP' : '原生 IP'}
                    </Badge>
                  </>
                ) : (
                  <span className="text-[13px] text-[#667085]">-</span>
                )}
              </div>
            </div>

            <div className="space-y-1.5 sm:col-span-2 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-medium text-[#667085]">欺诈风险分（Fraud Score）</span>
                {detail.ok ? (
                  <div className="flex items-center gap-2">
                    <span className={`font-mono-data text-[14px] font-semibold ${riskMeta.textClass}`}>
                      {detail.fraudScore} / 100
                    </span>
                    <Badge variant={riskMeta.badgeVariant} size="sm">{riskMeta.label}</Badge>
                  </div>
                ) : (
                  <span className="font-mono-data text-[13px] text-[#667085]">-</span>
                )}
              </div>
              <div className="h-2 w-full rounded-full bg-[#E6E8EC] overflow-hidden">
                <div
                  className={`h-full rounded-full transition-[width] duration-150 ${detail.ok ? riskMeta.barClass : 'bg-[#D0D5DD]'}`}
                  style={{ width: detail.ok ? `${clampedScore}%` : '0%' }}
                />
              </div>
            </div>
          </div>

          <details
            open={rawOpen}
            onToggle={(event) => setRawOpen((event.currentTarget as HTMLDetailsElement).open)}
            className="rounded-[8px] border border-[var(--color-border-muted)] bg-[var(--color-bg-surface)] overflow-hidden"
          >
            <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-2.5 text-[13px] font-medium text-[#475467] hover:bg-[var(--color-bg-row-hover)] hover:text-[#101828] transition-colors">
              <span className="inline-flex items-center gap-1.5">
                <ChevronRight className={`w-4 h-4 transition-transform duration-150 ${rawOpen ? 'rotate-90' : ''}`} />
                查看原始返回 JSON
              </span>
              <span className="font-mono-data text-[12px] text-[#667085]">
                {Object.keys(detail.rawData || {}).length} 个字段
              </span>
            </summary>
            <div className="border-t border-[var(--color-border-muted)]">
              <div className="flex items-center justify-between bg-[#FAFAFB] px-4 py-2 border-b border-[var(--color-border-muted)]">
                <span className="text-[12px] text-[#667085]">已格式化 Raw Response Payload</span>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => void copyText(formattedJson, 'json')}
                >
                  {copiedJson ? <Check className="w-3.5 h-3.5 text-[#059669]" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedJson ? '已复制' : '复制 JSON'}
                </Button>
              </div>
              <OverlayScrollArea maxHeight="220px" className="bg-[var(--color-bg-primary)]">
                <pre className="p-3.5 font-mono-data text-xs leading-5 text-[#344054] whitespace-pre-wrap break-all select-text">
                  {formattedJson}
                </pre>
              </OverlayScrollArea>
            </div>
          </details>
        </div>
      ) : null}
    </Modal>
  )
}
