import { useEffect, useState } from 'react'
import { AlertCircle, Archive, RotateCcw, Trash2 } from 'lucide-react'
import { Button, Card, ConfirmModal, Input, Table, toast } from '../../../shared/components'
import type { TableColumn } from '../../../shared/components/Table'
import { extractErrorMessage } from '../../../shared/utils/errors'
import { formatLocalDateTime } from '../../../shared/utils/format'
import type { SnapshotInfo } from '../types'
import { createSnapshot, deleteSnapshot, listSnapshots, restoreSnapshot } from '../api'

interface Props {
  profileId: string
  running: boolean
}

const defaultName = () => {
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `快照_${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}:${pad(now.getMinutes())}`
}

const formatSize = (mb: number) => (mb < 1 ? `${(mb * 1024).toFixed(0)} KB` : `${mb.toFixed(1)} MB`)

const formatTime = (value: string) => formatLocalDateTime(value)

export function SnapshotTab({ profileId, running }: Props) {
  const [snapshots, setSnapshots] = useState<SnapshotInfo[]>([])
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [creating, setCreating] = useState(false)
  const [newName, setNewName] = useState(defaultName)
  const [confirmRestore, setConfirmRestore] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [actionLoading, setActionLoading] = useState<string | null>(null)

  const load = async () => {
    setLoading(true)
    setLoadError('')
    try {
      setSnapshots(await listSnapshots(profileId))
    } catch (error: unknown) {
      const msg = extractErrorMessage(error, '加载快照列表失败')
      setLoadError(msg)
      toast.error(msg)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [profileId])

  const handleCreate = async () => {
    const targetName = newName.trim()
    if (!targetName) return
    setCreating(true)
    try {
      await createSnapshot(profileId, targetName)
      toast.success('快照创建成功')
      setNewName(defaultName())
      await load()
    } catch (error) {
      toast.error(`快照「${targetName}」创建失败：${extractErrorMessage(error, '未知错误')}`, undefined, { title: '快照操作失败' })
    } finally {
      setCreating(false)
    }
  }

  const handleRestore = async (snapshotId: string) => {
    const target = snapshots.find(s => s.snapshotId === snapshotId)
    const label = target?.name || snapshotId
    setActionLoading(snapshotId)
    try {
      await restoreSnapshot(profileId, snapshotId)
      toast.success('快照恢复成功')
    } catch (error) {
      toast.error(`快照「${label}」恢复失败：${extractErrorMessage(error, '未知错误')}`, undefined, { title: '快照操作失败' })
    } finally {
      setActionLoading(null)
      setConfirmRestore(null)
    }
  }

  const handleDelete = async (snapshotId: string) => {
    const target = snapshots.find(s => s.snapshotId === snapshotId)
    const label = target?.name || snapshotId
    setActionLoading(snapshotId)
    try {
      await deleteSnapshot(profileId, snapshotId)
      toast.success('快照已删除')
      await load()
    } catch (error) {
      toast.error(`快照「${label}」删除失败：${extractErrorMessage(error, '未知错误')}`, undefined, { title: '快照操作失败' })
    } finally {
      setActionLoading(null)
      setConfirmDelete(null)
    }
  }

  const columns: TableColumn<SnapshotInfo>[] = [
    { key: 'name', title: '名称' },
    { key: 'sizeMB', title: '大小', width: '110px', render: v => <span className="font-mono-data text-[13px]">{formatSize(v as number)}</span> },
    { key: 'createdAt', title: '创建时间', width: '180px', render: v => <span className="font-mono-data text-[13px]">{formatTime(v as string)}</span> },
    {
      key: 'snapshotId',
      title: '操作',
      width: '160px',
      align: 'right',
      render: (snapshotId) => {
        const sid = snapshotId as string
        return (
          <div className="inline-flex items-center justify-end gap-1.5">
            <Button
              size="sm"
              variant="ghost"
              disabled={running || actionLoading === sid}
              title={running ? '请先停止实例' : '恢复此快照'}
              onClick={() => setConfirmRestore(sid)}
            >
              <RotateCcw className="w-4 h-4" />
              恢复
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={actionLoading === sid}
              onClick={() => setConfirmDelete(sid)}
              className="text-[#DC2626] hover:bg-[#FEF2F2] hover:text-[#B91C1C]"
            >
              <Trash2 className="w-4 h-4" />
              删除
            </Button>
          </div>
        )
      },
    },
  ]

  return (
    <div className="space-y-4">
      <Card title="创建快照" subtitle={running ? '实例运行中，请先停止后再创建快照' : undefined}>
        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <Input
            value={newName}
            onChange={e => setNewName(e.target.value)}
            placeholder="快照名称"
            disabled={running || creating}
            className="flex-1 min-w-0"
          />
          <Button
            onClick={handleCreate}
            icon={<Archive className="w-4 h-4" />}
            loading={creating}
            disabled={running || !newName.trim()}
          >
            创建快照
          </Button>
        </div>
      </Card>

      <Card
        padding="none"
        title="快照列表"
        subtitle={loading ? '加载中...' : `共 ${snapshots.length} 个快照`}
      >
        {loadError && snapshots.length > 0 && (
          <div className="flex items-center justify-between gap-3 border-b border-[#FECACA] bg-[#FEF2F2] px-4 py-2 text-[12px] text-[#B91C1C]">
            <span className="truncate">刷新快照列表失败：{loadError}</span>
            <Button size="sm" variant="secondary" icon={<RotateCcw className="w-3.5 h-3.5" />} onClick={() => { void load() }}>
              重试
            </Button>
          </div>
        )}
        {loadError && snapshots.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-3 px-6 py-12 text-center">
            <AlertCircle className="h-8 w-8 text-[#DC2626]" />
            <div className="text-[14px] font-medium text-[var(--color-text-primary)]">加载快照列表失败</div>
            <p className="max-w-md text-[13px] text-[var(--color-text-muted)] break-words">{loadError}</p>
            <Button size="sm" variant="secondary" icon={<RotateCcw className="w-3.5 h-3.5" />} onClick={() => { void load() }}>
              重试
            </Button>
          </div>
        ) : (
          <Table
            columns={columns}
            data={snapshots}
            rowKey="snapshotId"
            loading={loading}
            emptyText="暂无快照"
            maxHeight="none"
          />
        )}
      </Card>

      <ConfirmModal
        open={confirmRestore !== null}
        onClose={() => { if (!actionLoading) setConfirmRestore(null) }}
        onConfirm={() => { if (confirmRestore) void handleRestore(confirmRestore) }}
        title="恢复快照"
        content="确定恢复到此快照吗？当前实例数据将被覆盖。"
        confirmText="恢复快照"
        loading={confirmRestore !== null && actionLoading === confirmRestore}
        preventAutoClose
        danger
      />

      <ConfirmModal
        open={confirmDelete !== null}
        onClose={() => { if (!actionLoading) setConfirmDelete(null) }}
        onConfirm={() => { if (confirmDelete) void handleDelete(confirmDelete) }}
        title="删除快照"
        content="确定删除此快照吗？删除后无法恢复。"
        confirmText="删除快照"
        loading={confirmDelete !== null && actionLoading === confirmDelete}
        preventAutoClose
        danger
      />
    </div>
  )
}
