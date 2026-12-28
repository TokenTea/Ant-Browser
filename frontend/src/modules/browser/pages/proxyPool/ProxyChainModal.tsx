import { useEffect, useMemo, useState } from 'react'
import {
  DndContext,
  PointerSensor,
  KeyboardSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { AlertTriangle, ArrowDown, ArrowRight, ArrowUp, GripVertical, Plus, Trash2 } from 'lucide-react'
import { Badge, Button, Combobox, FormItem, Input, Modal, OverlayScrollArea, Select, toast } from '../../../../shared/components'
import type { BrowserProxy } from '../../types'
import { isDirectProxyConfig } from '../../utils/proxyStatusDisplay'
import { buildChainProxyConfig, isChainProxyConfig, parseChainHopIds, parseProxyInfo } from './helpers'

interface ProxyChainModalProps {
  open: boolean
  editingChain: BrowserProxy | null
  proxies: BrowserProxy[]
  groups: string[]
  saving: boolean
  onClose: () => void
  onSave: (payload: { proxyId?: string; proxyName: string; proxyConfig: string; groupName?: string }) => Promise<void>
}

interface SortableHopItemProps {
  proxyId: string
  index: number
  total: number
  proxy?: BrowserProxy
  onMoveUp: () => void
  onMoveDown: () => void
  onRemove: () => void
}

function SortableHopItem({
  proxyId,
  index,
  total,
  proxy,
  onMoveUp,
  onMoveDown,
  onRemove,
}: SortableHopItemProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: proxyId })
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  }
  const missing = !proxy || isDirectProxyConfig(proxy.proxyId, proxy.proxyConfig) || isChainProxyConfig(proxy.proxyConfig)
  const info = proxy ? parseProxyInfo(proxy.proxyConfig) : { type: '-', server: '-', port: 0 }
  const roleLabel = index === 0 ? '入口' : index === total - 1 ? '出口' : `中继 ${index}`

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`flex items-center gap-2 rounded-[6px] border px-2.5 py-2 transition-colors ${
        isDragging
          ? 'border-[#2563EB] bg-[#EFF6FF] shadow-sm z-10'
          : missing
            ? 'border-[#FECACA] bg-[#FEF2F2]'
            : 'border-[#E4E7EC] bg-[#FFFFFF]'
      }`}
    >
      <button
        type="button"
        className="cursor-grab active:cursor-grabbing rounded-[4px] text-[#667085] hover:text-[#101828] p-0.5 shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]/30"
        aria-label="拖拽排序"
        {...attributes}
        {...listeners}
      >
        <GripVertical className="w-4 h-4" />
      </button>

      <Badge variant={index === total - 1 ? 'info' : 'default'} size="sm">
        {index + 1} · {roleLabel}
      </Badge>

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-[13px] font-medium text-[#101828] truncate">
            {proxy ? proxy.proxyName : `节点已失效 (${proxyId})`}
          </span>
          {missing && (
            <Badge variant="error" size="sm">
              <AlertTriangle className="w-3 h-3" />
              不可用
            </Badge>
          )}
        </div>
        <div className="font-mono-data text-[12px] text-[#667085] truncate">
          {proxy ? `${info.type.toUpperCase()} · ${info.server}${info.port ? `:${info.port}` : ''}` : proxyId}
        </div>
      </div>

      <div className="flex items-center gap-0.5 shrink-0">
        <button
          type="button"
          onClick={onMoveUp}
          disabled={index === 0}
          aria-label="上移"
          className="p-1 rounded-[4px] text-[#667085] hover:text-[#101828] hover:bg-[#F5F6F8] disabled:opacity-30 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]/30"
        >
          <ArrowUp className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={onMoveDown}
          disabled={index === total - 1}
          aria-label="下移"
          className="p-1 rounded-[4px] text-[#667085] hover:text-[#101828] hover:bg-[#F5F6F8] disabled:opacity-30 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]/30"
        >
          <ArrowDown className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={onRemove}
          aria-label="移除此跳"
          className="p-1 rounded-[4px] text-[#667085] hover:text-[#DC2626] hover:bg-[#FEF2F2] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]/30"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  )
}

export function ProxyChainModal({
  open,
  editingChain,
  proxies,
  groups,
  saving,
  onClose,
  onSave,
}: ProxyChainModalProps) {
  const [proxyName, setProxyName] = useState('')
  const [groupName, setGroupName] = useState('')
  const [hopIds, setHopIds] = useState<string[]>([])
  const [pendingHopId, setPendingHopId] = useState('')

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const proxyById = useMemo(
    () => new Map(proxies.map((proxy) => [proxy.proxyId, proxy] as const)),
    [proxies],
  )

  const candidateNodes = useMemo(
    () =>
      proxies.filter((proxy) => {
        const cfg = proxy.proxyConfig.trim()
        if (!proxy.proxyId || isDirectProxyConfig(proxy.proxyId, cfg) || isChainProxyConfig(cfg)) return false
        return !hopIds.includes(proxy.proxyId)
      }),
    [proxies, hopIds],
  )

  useEffect(() => {
    if (!open) return
    if (editingChain) {
      setProxyName(editingChain.proxyName || '')
      setGroupName(editingChain.groupName || '')
      setHopIds(parseChainHopIds(editingChain.proxyConfig))
    } else {
      setProxyName('')
      setGroupName('')
      setHopIds([])
    }
    setPendingHopId('')
  }, [open, editingChain])

  useEffect(() => {
    if (!pendingHopId && candidateNodes.length > 0) {
      setPendingHopId(candidateNodes[0].proxyId)
    } else if (pendingHopId && !candidateNodes.some((node) => node.proxyId === pendingHopId)) {
      setPendingHopId(candidateNodes[0]?.proxyId || '')
    }
  }, [candidateNodes, pendingHopId])

  const handleAddHop = () => {
    if (!pendingHopId) return
    if (hopIds.includes(pendingHopId)) return
    setHopIds((prev) => [...prev, pendingHopId])
  }

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    if (!over || active.id === over.id) return
    setHopIds((prev) => {
      const oldIndex = prev.indexOf(String(active.id))
      const newIndex = prev.indexOf(String(over.id))
      if (oldIndex < 0 || newIndex < 0) return prev
      return arrayMove(prev, oldIndex, newIndex)
    })
  }

  const moveHop = (from: number, to: number) => {
    setHopIds((prev) => arrayMove(prev, from, to))
  }

  const removeHop = (proxyId: string) => {
    setHopIds((prev) => prev.filter((id) => id !== proxyId))
  }

  const hasMissingHop = hopIds.some((id) => {
    const matched = proxyById.get(id)
    return !matched || isDirectProxyConfig(matched.proxyId, matched.proxyConfig) || isChainProxyConfig(matched.proxyConfig)
  })

  const handleSubmit = async () => {
    const trimmedName = proxyName.trim()
    if (!trimmedName) {
      toast.error('请输入代理链名称', undefined, { title: '输入校验', persistent: false })
      return
    }
    if (hopIds.length < 2) {
      toast.error('代理链至少需要 2 个不同的单跳节点', undefined, { title: '输入校验', persistent: false })
      return
    }
    if (hasMissingHop) {
      toast.error('存在已失效或不支持串联的节点，请移除后重试', undefined, { title: '节点不可用', persistent: false })
      return
    }
    await onSave({
      proxyId: editingChain?.proxyId,
      proxyName: trimmedName,
      proxyConfig: buildChainProxyConfig(hopIds),
      groupName: groupName.trim() || undefined,
    })
  }

  const handleClose = () => {
    if (saving) return
    onClose()
  }

  return (
    <Modal
      open={open}
      onClose={handleClose}
      closable={!saving}
      title={editingChain ? '编辑代理链' : '新建代理链'}
      size="lg"
      height="min(620px, 84vh)"
      footer={
        <>
          <Button variant="secondary" onClick={handleClose} disabled={saving}>取消</Button>
          <Button
            onClick={() => void handleSubmit()}
            loading={saving}
            disabled={hopIds.length < 2 || hasMissingHop}
          >
            {editingChain ? '保存代理链' : '创建代理链'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <FormItem label="代理链名称" required>
            <Input
              value={proxyName}
              onChange={(e) => setProxyName(e.target.value)}
              placeholder="例如：香港中转 -> 美国住宅"
            />
          </FormItem>
          <FormItem label="分组名称（可选）">
            <Combobox
              value={groupName}
              onChange={setGroupName}
              options={groups}
              placeholder="例如：链式出口"
            />
          </FormItem>
        </div>

        <FormItem
          label="添加转发节点"
          hint="至少选择 2 个不同的单跳节点，流量将按列表顺序通过 Mihomo dialer-proxy 逐跳转发"
        >
          <div className="flex items-center gap-2">
            <Select
              value={pendingHopId}
              onValueChange={setPendingHopId}
              disabled={candidateNodes.length === 0}
              placeholder={candidateNodes.length === 0 ? '没有可添加的单跳节点' : '选择一个节点'}
              options={candidateNodes.map((node) => {
                const info = parseProxyInfo(node.proxyConfig)
                return {
                  value: node.proxyId,
                  label: `${node.proxyName} (${info.type.toUpperCase()})`,
                }
              })}
              className="flex-1 min-w-0"
            />
            <Button
              type="button"
              size="md"
              variant="secondary"
              onClick={handleAddHop}
              disabled={!pendingHopId || candidateNodes.length === 0}
            >
              <Plus className="w-4 h-4" />
              添加
            </Button>
          </div>
        </FormItem>

        <div className="space-y-2">
          <div className="flex items-center justify-between text-[12px] text-[#667085]">
            <span>链路跳数与顺序（支持拖拽排序，从上到下依次转发）</span>
            <span>{hopIds.length} 跳</span>
          </div>

          {hopIds.length === 0 ? (
            <div className="rounded-[6px] border border-dashed border-[var(--color-border-default)] bg-[var(--color-bg-primary)] px-4 py-6 text-center text-[13px] text-[#667085]">
              请从上方依次添加至少 2 个节点构成代理链
            </div>
          ) : (
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
              <SortableContext items={hopIds} strategy={verticalListSortingStrategy}>
                <OverlayScrollArea maxHeight="220px" className="rounded-[6px]">
                  <div className="space-y-2 pr-1">
                    {hopIds.map((id, idx) => (
                      <SortableHopItem
                        key={id}
                        proxyId={id}
                        index={idx}
                        total={hopIds.length}
                        proxy={proxyById.get(id)}
                        onMoveUp={() => moveHop(idx, idx - 1)}
                        onMoveDown={() => moveHop(idx, idx + 1)}
                        onRemove={() => removeHop(id)}
                      />
                    ))}
                  </div>
                </OverlayScrollArea>
              </SortableContext>
            </DndContext>
          )}
        </div>

        {hopIds.length > 0 && (
          <div className="rounded-[6px] border border-[var(--color-border-muted)] bg-[var(--color-bg-primary)] px-3 py-2 text-[12px] text-[#475467]">
            <div className="mb-1 text-[12px] font-medium text-[#667085]">转发路径预览</div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span>本机</span>
              {hopIds.map((id) => {
                const matched = proxyById.get(id)
                return (
                  <span key={id} className="inline-flex items-center gap-1.5">
                    <ArrowRight className="w-3 h-3 text-[#98A2B3]" />
                    <span className={matched ? 'font-medium text-[#101828]' : 'font-medium text-[#DC2626]'}>
                      {matched?.proxyName || `缺失(${id})`}
                    </span>
                  </span>
                )
              })}
              <ArrowRight className="w-3 h-3 text-[#98A2B3]" />
              <span>目标网站</span>
            </div>
          </div>
        )}
      </div>
    </Modal>
  )
}
