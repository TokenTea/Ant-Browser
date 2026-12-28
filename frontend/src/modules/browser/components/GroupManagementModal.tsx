import { useEffect, useMemo, useState } from 'react'
import { Edit2, FolderPlus, Trash2 } from 'lucide-react'
import {
  Badge,
  Button,
  FormItem,
  Input,
  Modal,
  OverlayScrollArea,
  Select,
  Tooltip,
  toast,
} from '../../../shared/components'
import { extractErrorMessage } from '../../../shared/utils/errors'
import { createGroup, deleteGroup, updateGroup } from '../api/groups'
import type { BrowserGroupWithCount } from '../types'

interface GroupManagementModalProps {
  open: boolean
  groups: BrowserGroupWithCount[]
  onClose: () => void
  onGroupsChanged: () => Promise<void> | void
}

export function GroupManagementModal({
  open,
  groups,
  onClose,
  onGroupsChanged,
}: GroupManagementModalProps) {
  const [editingGroupId, setEditingGroupId] = useState('')
  const [groupName, setGroupName] = useState('')
  const [parentId, setParentId] = useState('')
  const [sortOrder, setSortOrder] = useState('0')
  const [saving, setSaving] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<BrowserGroupWithCount | null>(null)
  const [deleting, setDeleting] = useState(false)

  const resetForm = () => {
    setEditingGroupId('')
    setGroupName('')
    setParentId('')
    setSortOrder('0')
  }

  useEffect(() => {
    if (!open) return
    resetForm()
    setDeleteTarget(null)
  }, [open])

  const sortedGroups = useMemo(
    () =>
      [...groups].sort(
        (a, b) => (a.sortOrder || 0) - (b.sortOrder || 0) || a.groupName.localeCompare(b.groupName, 'zh-CN'),
      ),
    [groups],
  )

  const groupNameMap = useMemo(() => {
    const map = new Map<string, string>()
    groups.forEach((group) => map.set(group.groupId, group.groupName))
    return map
  }, [groups])

  const parentOptions = useMemo(() => {
    const base = [{ value: '', label: '无（顶级分组）' }]
    for (const group of sortedGroups) {
      if (group.groupId === editingGroupId) continue
      base.push({ value: group.groupId, label: group.groupName })
    }
    return base
  }, [editingGroupId, sortedGroups])

  const handleStartEdit = (group: BrowserGroupWithCount) => {
    setEditingGroupId(group.groupId)
    setGroupName(group.groupName)
    setParentId(group.parentId || '')
    setSortOrder(String(group.sortOrder ?? 0))
  }

  const handleSubmit = async () => {
    const trimmedName = groupName.trim()
    if (!trimmedName) {
      toast.error('请输入分组名称')
      return
    }
    const parsedOrder = Number.parseInt(sortOrder, 10)
    const normalizedOrder = Number.isFinite(parsedOrder) ? parsedOrder : 0

    setSaving(true)
    try {
      const payload = {
        groupName: trimmedName,
        parentId: parentId || '',
        sortOrder: normalizedOrder,
      }
      if (editingGroupId) {
        await updateGroup(editingGroupId, payload)
        toast.success('分组已更新')
      } else {
        await createGroup(payload)
        toast.success('分组已创建')
      }
      resetForm()
      await onGroupsChanged()
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, editingGroupId ? '更新分组失败' : '创建分组失败'))
    } finally {
      setSaving(false)
    }
  }

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return
    setDeleting(true)
    try {
      await deleteGroup(deleteTarget.groupId)
      if (editingGroupId === deleteTarget.groupId) {
        resetForm()
      }
      setDeleteTarget(null)
      toast.success('分组已删除，原组内实例已移至未分组')
      await onGroupsChanged()
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '删除分组失败'))
    } finally {
      setDeleting(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!saving && !deleting) onClose()
      }}
      title="分组管理"
      size="md"
      height="min(560px, 82vh)"
      closable={!saving && !deleting}
      bodyClassName="flex flex-col gap-4 overflow-hidden"
      footer={
        <Button variant="secondary" onClick={onClose} disabled={saving || deleting}>
          关闭
        </Button>
      }
    >
      <div className="shrink-0 rounded-[8px] border border-[var(--color-border-muted)] bg-[var(--color-bg-primary)] p-3.5 space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-[13px] font-medium text-[var(--color-text-primary)]">
            {editingGroupId ? '编辑分组' : '新建分组'}
          </span>
          {editingGroupId && (
            <Button size="sm" variant="ghost" onClick={resetForm} disabled={saving}>
              取消编辑
            </Button>
          )}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_140px_88px] gap-2.5">
          <FormItem label="分组名称">
            <Input
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
              placeholder="输入分组名称"
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !saving) {
                  e.preventDefault()
                  void handleSubmit()
                }
              }}
            />
          </FormItem>
          <FormItem label="上级分组">
            <Select value={parentId} onValueChange={setParentId} options={parentOptions} />
          </FormItem>
          <FormItem label="排序">
            <Input
              type="number"
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value)}
              placeholder="0"
            />
          </FormItem>
        </div>
        <div className="flex justify-end">
          <Button
            size="sm"
            onClick={() => void handleSubmit()}
            loading={saving}
            icon={<FolderPlus className="w-4 h-4" />}
            disabled={!groupName.trim() || deleting}
          >
            {editingGroupId ? '保存分组' : '新建分组'}
          </Button>
        </div>
      </div>

      <div className="flex flex-col flex-1 min-h-0">
        <div className="mb-2 flex items-center justify-between text-[12px] text-[var(--color-text-muted)]">
          <span>已有分组（{sortedGroups.length}）</span>
          <span>删除分组后，组内实例自动移至「未分组」</span>
        </div>

        <OverlayScrollArea className="flex-1 min-h-0 rounded-[8px] border border-[var(--color-border-muted)] bg-[var(--color-bg-surface)]">
          {sortedGroups.length === 0 ? (
            <div className="py-12 text-center text-[13px] text-[var(--color-text-muted)]">
              暂无自定义分组，请在上方创建
            </div>
          ) : (
            <div className="divide-y divide-[var(--color-border-muted)]">
              {sortedGroups.map((group) => {
                const parentLabel = group.parentId ? groupNameMap.get(group.parentId) : ''
                const isEditing = editingGroupId === group.groupId
                const isConfirmingDelete = deleteTarget?.groupId === group.groupId
                return (
                  <div
                    key={group.groupId}
                    className={`px-3.5 py-2.5 transition-colors ${
                      isConfirmingDelete
                        ? 'bg-[#FEF2F2]'
                        : isEditing
                          ? 'bg-[#EFF6FF]'
                          : 'hover:bg-[var(--color-bg-row-hover)]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-[14px] font-medium text-[var(--color-text-primary)]">
                            {group.groupName}
                          </span>
                          <Badge size="sm" variant="default">
                            {group.instanceCount || 0} 个实例
                          </Badge>
                        </div>
                        <div className="mt-0.5 flex items-center gap-2 text-[12px] text-[var(--color-text-muted)]">
                          <span>排序：<span className="font-mono-data">{group.sortOrder ?? 0}</span></span>
                          {parentLabel && <span>· 上级：{parentLabel}</span>}
                        </div>
                      </div>
                      {!isConfirmingDelete && (
                        <div className="flex items-center gap-1 shrink-0">
                          <Tooltip content="编辑分组" side="top">
                            <Button
                              type="button"
                              size="icon-sm"
                              variant="ghost"
                              aria-label={`编辑分组 ${group.groupName}`}
                              onClick={() => {
                                setDeleteTarget(null)
                                handleStartEdit(group)
                              }}
                              disabled={saving || deleting}
                            >
                              <Edit2 className="w-4 h-4" />
                            </Button>
                          </Tooltip>
                          <Tooltip content="删除分组" side="top">
                            <Button
                              type="button"
                              size="icon-sm"
                              variant="ghost"
                              aria-label={`删除分组 ${group.groupName}`}
                              onClick={() => setDeleteTarget(group)}
                              disabled={saving || deleting}
                              className="text-[#DC2626] hover:bg-[#FEF2F2]"
                            >
                              <Trash2 className="w-4 h-4" />
                            </Button>
                          </Tooltip>
                        </div>
                      )}
                    </div>

                    {isConfirmingDelete && (
                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[#FECACA] pt-2">
                        <span className="text-[12px] text-[#B91C1C]">
                          组内 {group.instanceCount || 0} 个实例将移至「未分组」，实例本身不会被删除。
                        </span>
                        <div className="flex items-center gap-2 shrink-0">
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={() => setDeleteTarget(null)}
                            disabled={deleting}
                          >
                            取消
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="danger"
                            loading={deleting}
                            onClick={() => void handleConfirmDelete()}
                          >
                            删除分组
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </OverlayScrollArea>
      </div>
    </Modal>
  )
}
