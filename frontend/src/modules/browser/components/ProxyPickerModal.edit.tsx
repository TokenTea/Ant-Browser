import type { Dispatch, SetStateAction } from 'react'
import { Button, FormItem, Input, Modal, Textarea } from '../../../shared/components'
import { isChainProxyConfig } from '../utils/proxyStatusDisplay'
import { parseChainSocks5Config } from './ProxyPickerModal.helpers'

interface ProxyEditModalProps {
  open: boolean
  editName: string
  editConfig: string
  editGroup: string
  editDnsServers: string
  saving: boolean
  setEditName: Dispatch<SetStateAction<string>>
  setEditConfig: Dispatch<SetStateAction<string>>
  setEditGroup: Dispatch<SetStateAction<string>>
  setEditDnsServers: Dispatch<SetStateAction<string>>
  onClose: () => void
  onSave: () => void
}

export function ProxyEditModal({
  open,
  editName,
  editConfig,
  editGroup,
  editDnsServers,
  saving,
  setEditName,
  setEditConfig,
  setEditGroup,
  setEditDnsServers,
  onClose,
  onSave,
}: ProxyEditModalProps) {
  const isLegacyChain = Boolean(parseChainSocks5Config(editConfig))
  const isChain = isChainProxyConfig(editConfig)

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="编辑代理"
      width="520px"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>取消</Button>
          <Button onClick={onSave} loading={saving}>保存</Button>
        </>
      }
    >
      <div className="space-y-3">
        <FormItem label="代理名称" required>
          <Input
            value={editName}
            onChange={e => setEditName(e.target.value)}
            placeholder="节点名称"
          />
        </FormItem>

        <FormItem label="分组名称（可选）">
          <Input value={editGroup} onChange={e => setEditGroup(e.target.value)} placeholder="分组名称" />
        </FormItem>

        {isLegacyChain && (
          <div className="rounded-[6px] border border-[#F59E0B]/40 bg-[#FFFBEB] px-3 py-2 text-xs leading-5 text-[#92400E]">
            检测到旧版链式代理格式，当前已由多跳代理链（chain://）取代。请在「代理池 → 代理链」页面通过「新建代理链」重新创建。
          </div>
        )}

        {isChain && (
          <div className="rounded-[6px] border border-[#F59E0B]/40 bg-[#FFFBEB] px-3 py-2 text-xs leading-5 text-[#92400E]">
            多跳代理链请通过代理链编辑器修改转发节点，不建议直接手写 chain:// 配置。
          </div>
        )}

        <FormItem label="代理配置" required>
          <Textarea
            value={editConfig}
            onChange={e => setEditConfig(e.target.value)}
            rows={6}
            placeholder="支持 http://、https://、socks5://、socks5h:// 或 Clash YAML"
          />
        </FormItem>

        <FormItem label="DNS 服务器（可选）" hint="节点 DNS 会随订阅刷新同步；要固定请用全局设置里的『自定义桥接 DNS』。每行一个地址或 dns: YAML">
          <Textarea
            value={editDnsServers}
            onChange={e => setEditDnsServers(e.target.value)}
            rows={4}
            placeholder={`dns:\n  enable: true\n  nameserver:\n    - 119.29.29.29\n    - 223.5.5.5`}
          />
        </FormItem>
      </div>
    </Modal>
  )
}
