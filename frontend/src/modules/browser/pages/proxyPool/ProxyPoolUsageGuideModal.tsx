import { useState } from 'react'

import { Button, Modal, OverlayScrollArea, Tabs, TabsContent, TabsList, TabsTrigger } from '../../../../shared/components'

type UsageGuideTab = 'clash' | 'direct' | 'chain'

interface ProxyPoolUsageGuideModalProps {
  open: boolean
  onClose: () => void
}

const usageTabs: Array<{ value: UsageGuideTab; label: string; hint: string }> = [
  { value: 'clash', label: 'Clash 订阅 / YAML', hint: '订阅拉取或粘贴 YAML' },
  { value: 'direct', label: 'HTTP / SOCKS5', hint: '单跳代理导入' },
  { value: 'chain', label: '多跳代理链 & 落地', hint: 'Mihomo dialer-proxy' },
]

const clashYAML = `proxies:
  - name: hk-vless
    type: vless
    server: example.com
    port: 443
    uuid: your-uuid
    network: ws
    tls: true
    servername: example.com
    ws-opts:
      path: /proxy`

const directJSON = `{
  "name": "hk-socks5",
  "group": "海外出口",
  "protocol": "socks5",
  "server": "ep.example.com",
  "port": "6616",
  "username": "账号",
  "password": "密码"
}`

const directLines = `http://账号:密码@gw.example.com:8080
https://账号:密码@gw.example.com:8443
socks5://账号:密码@ep.example.com:6616
socks5h://账号:密码@ep.example.com:6616`

const chainBatchNodesJSON = `[
  {
    "name": "本机中转",
    "group": "链式中转",
    "protocol": "socks5",
    "server": "127.0.0.1",
    "port": 7890
  },
  {
    "name": "渠道落地-出口",
    "group": "链式出口",
    "protocol": "socks5",
    "server": "ep.example.com",
    "port": 6616,
    "username": "账号",
    "password": "密码"
  }
]`

export function ProxyPoolUsageGuideModal({ open, onClose }: ProxyPoolUsageGuideModalProps) {
  const [activeTab, setActiveTab] = useState<UsageGuideTab>('clash')

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="代理池使用说明"
      size="xl"
      height="min(640px, 84vh)"
      noPadding
      bodyClassName="overflow-hidden flex flex-col"
      footer={<Button type="button" variant="secondary" onClick={onClose}>关闭</Button>}
    >
      <Tabs
        value={activeTab}
        onValueChange={(value) => setActiveTab(value as UsageGuideTab)}
        className="flex flex-col flex-1 min-h-0"
      >
        <div className="flex-shrink-0 border-b border-[#E4E7EC] bg-[#FFFFFF] px-5 py-3">
          <TabsList className="grid h-auto w-full grid-cols-3 gap-1.5 p-1">
            {usageTabs.map(tab => (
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

        <OverlayScrollArea className="flex-1 min-h-0" viewportClassName="px-5 py-4">
          <TabsContent value="clash" className="mt-0">
            <ClashGuide />
          </TabsContent>
          <TabsContent value="direct" className="mt-0">
            <DirectGuide />
          </TabsContent>
          <TabsContent value="chain" className="mt-0">
            <ChainGuide />
          </TabsContent>
        </OverlayScrollArea>
      </Tabs>
    </Modal>
  )
}

function ClashGuide() {
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <GuideCard title="1. 获取内容" text="填订阅 URL 后点击从 URL 获取；无法直连时选择已有代理拉取。" />
        <GuideCard title="2. 检查 YAML" text="文本里必须有 proxies 列表，每个节点至少包含 name、type、server、port。" />
        <GuideCard title="3. 解析写入" text="解析后先看节点数量和名称，再确认导入到代理池。" />
      </div>
      <div className="grid gap-3 lg:grid-cols-[0.95fr_1.05fr]">
        <InfoPanel
          title="支持内容"
          items={[
            '完整 Clash 订阅地址，可直连拉取，也可借助代理拉取。',
            '完整 Clash YAML，或只包含 proxies 的 YAML 片段。',
            '常见节点类型统一由内置 Mihomo 引擎解析与转发（支持 VMess / VLESS / Trojan / Shadowsocks / Hysteria2 / TUIC / WireGuard 等）。',
          ]}
        />
        <CodeBlock value={clashYAML} />
      </div>
      <InfoPanel
        title="导入前检查"
        items={[
          '订阅拉取失败时，先换“拉取代理”，不要把订阅 URL 当 YAML 粘贴。',
          '节点重名会影响后续识别，导入前给订阅来源或节点名称做区分。',
          '解析为空时，直接检查 YAML 缩进、proxies 拼写、port 是否是数字。',
        ]}
      />
    </div>
  )
}

function DirectGuide() {
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <GuideCard title="1. 单个导入" text="用表单填写协议、地址、端口、账号密码；留空文本辅助。" />
        <GuideCard title="2. 批量导入" text="在文本辅助填 JSON、JSON 数组或多行代理 URL，再点击应用文本或解析。" />
        <GuideCard title="3. 写入代理池" text="解析后确认名称、分组和数量，再保存到代理池。" />
      </div>
      <div className="grid gap-3 lg:grid-cols-[0.95fr_1.05fr]">
        <InfoPanel
          title="字段规则"
          items={[
            '表单地址只填域名或 IP，不带 http://、https://、socks5://、socks5h://。',
            '文本 URL 必须带协议头，格式是 协议://账号:密码@地址:端口。',
            '支持 http、https、socks5（兼容 socks5h，自动归一化为 socks5）；密码有值时账号也必须填写。',
          ]}
        />
        <CodeBlock value={directJSON} />
      </div>
      <div className="grid gap-3 lg:grid-cols-[0.95fr_1.05fr]">
        <InfoPanel
          title="批量文本"
          items={[
            '每行一个代理 URL，空行会忽略。',
            '以 # 或 // 开头的行会忽略，可用来临时注释。',
            '需要分组时用 JSON 的 group 字段；纯 URL 行不带分组。',
          ]}
        />
        <CodeBlock value={directLines} />
      </div>
    </div>
  )
}

function ChainGuide() {
  return (
    <div className="space-y-4">
      <div className="rounded-[8px] border border-[var(--color-border-muted)] bg-[var(--color-bg-primary)] p-4 text-[var(--color-text-primary)]">
        <div className="text-sm font-semibold">基于单进程内置 Mihomo 的链式代理（chain:// / dialer-proxy）</div>
        <div className="mt-2 text-xs leading-5 text-[var(--color-text-secondary)]">
          先分别导入单跳节点（例如：入口填本机中转端口或中转代理节点，出口填住宅 / 出口代理节点），再到「代理链」标签页点击「新建代理链」按顺序串联。流量路径：浏览器 → 内置 Mihomo（chain://）→ 入口/中继节点 → 出口代理节点 → 目标网站。
        </div>
      </div>
      <div className="grid gap-3 lg:grid-cols-4">
        <GuideCard title="1. 导入入口/中继" text="导入本机代理（如 127.0.0.1:7890）或中转代理节点作为前跳。" />
        <GuideCard title="2. 导入出口节点" text="通过 HTTP / SOCKS5 导入住宅或出口代理节点。" />
        <GuideCard title="3. 组合代理链" text="在「代理链」标签页点击「新建代理链」，生成 chain:// 多跳链路。" />
        <GuideCard title="4. 测速与绑定" text="先测速确认链路存活、检测出口 IP 健康度后，再分配给实例。" />
      </div>
      <div className="grid gap-3 lg:grid-cols-[0.9fr_1.1fr]">
        <InfoPanel
          title="链式代理说明"
          items={[
            '所有单跳测速、出口 IP 检测与 chain:// 多跳链均由单进程内置 Mihomo 引擎统一执行。',
            '代理链支持 2 跳及以上串联，可在弹窗内拖拽或用上下移按钮调整转发顺序。',
            '若出口节点需经海外中转访问，建议在「检测设置」中适当调大超时时间（timeoutMs，如 10000 毫秒）。',
            '右侧为使用 HTTP / SOCKS5 文本辅助一次导入两个单跳节点的示例 JSON。',
          ]}
        />
        <CodeBlock value={chainBatchNodesJSON} />
      </div>
    </div>
  )
}

function GuideCard({ title, text }: { title: string; text: string }) {
  return (
    <div className="rounded-[8px] border border-[var(--color-border-muted)] bg-[var(--color-bg-primary)] p-4">
      <div className="text-sm font-semibold text-[var(--color-text-primary)]">{title}</div>
      <div className="mt-2 text-xs leading-5 text-[var(--color-text-secondary)]">{text}</div>
    </div>
  )
}

function InfoPanel({ title, items }: { title: string; items: string[] }) {
  return (
    <div className="rounded-[8px] border border-[var(--color-border-muted)] bg-[var(--color-bg-primary)] p-4">
      <div className="text-sm font-semibold text-[var(--color-text-primary)]">{title}</div>
      <ul className="mt-2 space-y-1.5 text-xs leading-5 text-[var(--color-text-secondary)]">
        {items.map(item => (
          <li key={item} className="flex gap-2">
            <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-[var(--color-text-muted)]" />
            <span>{item}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function CodeBlock({ value }: { value: string }) {
  return (
    <OverlayScrollArea
      maxHeight="288px"
      className="rounded-[8px] border border-[var(--color-border-muted)] bg-[var(--color-bg-primary)]"
    >
      <pre className="whitespace-pre-wrap break-words p-4 font-mono-data text-xs leading-5 text-[var(--color-text-secondary)]">
        {value}
      </pre>
    </OverlayScrollArea>
  )
}
