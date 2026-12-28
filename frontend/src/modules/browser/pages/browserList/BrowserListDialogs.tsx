import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AlertTriangle, ArrowLeft, XCircle } from 'lucide-react'
import { Button, Checkbox, Input, LoadingState, Modal, OverlayScrollArea } from '../../../../shared/components'
import { formatFileSize, formatLocalDateTime } from '../../../../shared/utils/format'
import { BrowserProfileCopyForm } from '../../components/BrowserProfileCopyForm'
import { KeywordsModal } from '../../components/KeywordsModal'
import { ProfilePackageConflictModal } from '../../../backup/components/ProfilePackageConflictModal'
import type { BrowserProfile, BrowserProfileCopyOptions, BrowserProfilePackageImportAction, BrowserProfilePackageImportPreview, TrashProfileItem } from '../../types'

interface BrowserListDialogsProps {
  proxyErrorModal: boolean
  pendingStartId: string | null
  proxyErrorMsg: string
  onCloseProxyError: () => void
  onStartDirect: () => void
  startingDirect: boolean
  kwModal: { open: boolean; profile: BrowserProfile | null }
  onCloseKeywords: () => void
  onKeywordsSaved: (keywords: string[]) => void
  copyModal: { open: boolean; profile: BrowserProfile | null }
  copyName: string
  copyOptions: BrowserProfileCopyOptions
  onCopyNameChange: (value: string) => void
  onCopyOptionsChange: (value: BrowserProfileCopyOptions) => void
  onCloseCopy: () => void
  onConfirmCopy: () => void
  copyConfirmDisabled: boolean
  copying: boolean
  deleteConfirm: { open: boolean; mode: 'single' | 'batch'; profileName?: string; count: number }
  deleting: boolean
  onCloseDeleteConfirm: () => void
  onConfirmDelete: () => void
  trashModalOpen: boolean
  trashProfiles: TrashProfileItem[]
  trashLoading: boolean
  trashSelectedIds: Set<string>
  trashBatchBusy: boolean
  restoringId: string
  permanentlyDeletingId: string
  permanentDeleteConfirm: { open: boolean; profile: TrashProfileItem | null }
  batchPermanentDeleteConfirmOpen: boolean
  cleanupTrashConfirmOpen: boolean
  onCloseTrash: () => void
  onToggleTrashSelect: (profileId: string) => void
  onToggleTrashSelectAll: (checked: boolean) => void
  onBatchRestoreTrash: () => void
  onOpenBatchPermanentDelete: () => void
  onCloseBatchPermanentDelete: () => void
  onConfirmBatchPermanentDelete: () => void
  onOpenCleanupTrash: () => void
  onCloseCleanupTrash: () => void
  onConfirmCleanupTrash: () => void
  onRestoreProfile: (profileId: string) => void
  onOpenPermanentDelete: (profile: TrashProfileItem) => void
  onClosePermanentDelete: () => void
  onConfirmPermanentDelete: () => void
  opError: string
  onCloseOpError: () => void
  profileImportPreview: BrowserProfilePackageImportPreview | null
  profileImportBusy: boolean
  onCloseProfileImport: () => void
  onConfirmProfileImport: (actions: BrowserProfilePackageImportAction[]) => void
}

export function BrowserListDialogs({
  proxyErrorModal,
  pendingStartId,
  proxyErrorMsg,
  onCloseProxyError,
  onStartDirect,
  startingDirect,
  kwModal,
  onCloseKeywords,
  onKeywordsSaved,
  copyModal,
  copyName,
  copyOptions,
  onCopyNameChange,
  onCopyOptionsChange,
  onCloseCopy,
  onConfirmCopy,
  copyConfirmDisabled,
  copying,
  deleteConfirm,
  deleting,
  onCloseDeleteConfirm,
  onConfirmDelete,
  trashModalOpen,
  trashProfiles,
  trashLoading,
  trashSelectedIds,
  trashBatchBusy,
  restoringId,
  permanentlyDeletingId,
  permanentDeleteConfirm,
  batchPermanentDeleteConfirmOpen,
  cleanupTrashConfirmOpen,
  onCloseTrash,
  onToggleTrashSelect,
  onToggleTrashSelectAll,
  onBatchRestoreTrash,
  onOpenBatchPermanentDelete,
  onCloseBatchPermanentDelete,
  onConfirmBatchPermanentDelete,
  onOpenCleanupTrash,
  onCloseCleanupTrash,
  onConfirmCleanupTrash,
  onRestoreProfile,
  onOpenPermanentDelete,
  onClosePermanentDelete,
  onConfirmPermanentDelete,
  opError,
  onCloseOpError,
  profileImportPreview,
  profileImportBusy,
  onCloseProfileImport,
  onConfirmProfileImport,
}: BrowserListDialogsProps) {
  const navigate = useNavigate()
  const [trashSearch, setTrashSearch] = useState('')

  useEffect(() => {
    if (trashModalOpen) {
      setTrashSearch('')
    }
  }, [trashModalOpen])

  const formatTime = (value?: string) => formatLocalDateTime(value)

  const formatExpireTime = (value?: string) => {
    if (!value) return '-'
    const date = new Date(value)
    if (Number.isNaN(date.getTime())) return '-'
    date.setDate(date.getDate() + 3)
    return formatLocalDateTime(date.toISOString())
  }

  const filteredTrashProfiles = useMemo(() => {
    const q = trashSearch.trim().toLowerCase()
    if (!q) return trashProfiles
    return trashProfiles.filter((item) =>
      (item.profileName || '').toLowerCase().includes(q)
      || item.profileId.toLowerCase().includes(q),
    )
  }, [trashProfiles, trashSearch])

  const totalTrashBytes = trashProfiles.reduce((sum, item) => sum + (item.diskSizeBytes || 0), 0)
  const trashSelectedCount = trashProfiles.reduce((count, item) => count + (trashSelectedIds.has(item.profileId) ? 1 : 0), 0)
  const allTrashSelected = trashProfiles.length > 0 && trashSelectedCount === trashProfiles.length
  const partialTrashSelected = trashSelectedCount > 0 && trashSelectedCount < trashProfiles.length
  const trashBusy = trashBatchBusy || Boolean(restoringId) || Boolean(permanentlyDeletingId)

  const activeTrashConfirm: 'cleanup' | 'batch' | 'single' | null = cleanupTrashConfirmOpen
    ? 'cleanup'
    : batchPermanentDeleteConfirmOpen
      ? 'batch'
      : permanentDeleteConfirm.open && permanentDeleteConfirm.profile
        ? 'single'
        : null

  const cancelTrashConfirm = () => {
    if (trashBusy) return
    onCloseCleanupTrash()
    onCloseBatchPermanentDelete()
    onClosePermanentDelete()
  }

  const handleCloseTrashModal = () => {
    if (trashBusy) return
    cancelTrashConfirm()
    onCloseTrash()
  }

  return (
    <>
      <Modal
        open={proxyErrorModal}
        onClose={onCloseProxyError}
        title="代理链路不可用"
        width="420px"
        footer={
          <>
            <Button variant="secondary" onClick={onCloseProxyError} disabled={startingDirect}>取消</Button>
            {pendingStartId && (
              <Button variant="secondary" onClick={onStartDirect} loading={startingDirect}>
                直连启动
              </Button>
            )}
            {pendingStartId && (
              <Button
                onClick={() => {
                  onCloseProxyError()
                  navigate(`/browser/edit/${pendingStartId}`)
                }}
                disabled={startingDirect}
              >
                去修改代理
              </Button>
            )}
          </>
        }
      >
        <div className="space-y-3">
          <div className="flex items-start gap-3 p-3 rounded-lg border border-[var(--color-border-muted)] bg-[var(--color-bg-primary)]">
            <XCircle className="w-5 h-5 text-[var(--color-error)] mt-0.5 shrink-0" />
            <p className="text-sm text-[var(--color-text-primary)]">{proxyErrorMsg}</p>
          </div>
          <p className="text-sm text-[var(--color-text-muted)]">请前往编辑页面重新选择可用链路；如果是订阅导入，先刷新订阅并确认该节点仍存在。</p>
        </div>
      </Modal>

      {kwModal.profile && (
        <KeywordsModal
          open={kwModal.open}
          profileId={kwModal.profile.profileId}
          profileName={kwModal.profile.profileName}
          initialKeywords={kwModal.profile.keywords || []}
          onClose={onCloseKeywords}
          onSaved={onKeywordsSaved}
        />
      )}

      <Modal
        open={copyModal.open}
        onClose={onCloseCopy}
        title="复制实例"
        size="lg"
        minHeight="500px"
        footer={
          <>
            <Button variant="secondary" onClick={onCloseCopy}>取消</Button>
            <Button onClick={onConfirmCopy} loading={copying} disabled={copyConfirmDisabled}>复制实例</Button>
          </>
        }
      >
        <BrowserProfileCopyForm
          sourceName={copyModal.profile?.profileName}
          copyName={copyName}
          copyOptions={copyOptions}
          onCopyNameChange={onCopyNameChange}
          onCopyOptionsChange={onCopyOptionsChange}
          autoFocusName
        />
      </Modal>

      <Modal
        open={deleteConfirm.open}
        onClose={onCloseDeleteConfirm}
        title="删除实例"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={onCloseDeleteConfirm} disabled={deleting}>取消</Button>
            <Button variant="danger" onClick={onConfirmDelete} loading={deleting}>移入回收站</Button>
          </>
        }
      >
        <div className="text-sm text-[var(--color-text-secondary)]">
          {deleteConfirm.mode === 'batch'
            ? `确定将选中的 ${deleteConfirm.count} 个实例移入回收站？3 天内可恢复。`
            : `确定将实例「${deleteConfirm.profileName || '未命名实例'}」移入回收站？3 天内可恢复。`}
        </div>
      </Modal>

      <Modal
        open={trashModalOpen}
        onClose={handleCloseTrashModal}
        title={
          activeTrashConfirm === 'cleanup'
            ? '实例回收站 · 清空回收站'
            : activeTrashConfirm === 'batch'
              ? '实例回收站 · 批量彻底删除'
              : activeTrashConfirm === 'single'
                ? '实例回收站 · 彻底删除'
                : '实例回收站'
        }
        size="xl"
        height="min(580px, 84vh)"
        closable={!trashBusy}
        bodyClassName="flex flex-col gap-3 overflow-hidden"
        subheader={
          activeTrashConfirm !== null ? (
            <div className="flex min-h-[36px] items-center justify-between gap-3">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                icon={<ArrowLeft className="w-4 h-4" />}
                onClick={cancelTrashConfirm}
                disabled={trashBusy}
              >
                返回回收站列表
              </Button>
              <span className="text-[12px] text-[var(--color-text-muted)]">
                请核对以下不可恢复操作
              </span>
            </div>
          ) : (
            <div className="flex min-h-[36px] flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5 text-[13px] text-[var(--color-text-secondary)]">
                <Input
                  value={trashSearch}
                  onChange={(e) => setTrashSearch(e.target.value)}
                  onClear={() => setTrashSearch('')}
                  placeholder="搜索已删除实例"
                  disabled={trashLoading || trashProfiles.length === 0}
                  className="w-52"
                />
                <span>
                  共 <span className="font-mono-data font-semibold text-[var(--color-text-primary)]">{trashProfiles.length}</span> 个实例
                </span>
                <span className="text-[var(--color-border-default)]">·</span>
                <span>
                  占用 <span className="font-mono-data font-semibold text-[var(--color-text-primary)]">{formatFileSize(totalTrashBytes)}</span>
                </span>
                {trashSelectedCount > 0 && (
                  <>
                    <span className="text-[var(--color-border-default)]">·</span>
                    <span className="text-[#2563EB]">
                      已选 <span className="font-mono-data font-semibold">{trashSelectedCount}</span> 项
                    </span>
                  </>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={trashLoading || trashSelectedCount === 0 || trashBusy}
                  loading={trashBatchBusy}
                  onClick={onBatchRestoreTrash}
                >
                  批量恢复
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  className="text-[#DC2626] hover:bg-[#FEF2F2] hover:text-[#B91C1C]"
                  disabled={trashLoading || trashSelectedCount === 0 || trashBusy}
                  onClick={onOpenBatchPermanentDelete}
                >
                  批量彻底删除
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  disabled={trashLoading || trashProfiles.length === 0 || trashBusy}
                  onClick={onOpenCleanupTrash}
                >
                  一键清空
                </Button>
              </div>
            </div>
          )
        }
        footer={
          activeTrashConfirm === 'cleanup' ? (
            <>
              <Button variant="secondary" onClick={cancelTrashConfirm} disabled={trashBusy}>
                取消
              </Button>
              <Button variant="danger" onClick={onConfirmCleanupTrash} loading={trashBatchBusy}>
                清空回收站
              </Button>
            </>
          ) : activeTrashConfirm === 'batch' ? (
            <>
              <Button variant="secondary" onClick={cancelTrashConfirm} disabled={trashBusy}>
                取消
              </Button>
              <Button variant="danger" onClick={onConfirmBatchPermanentDelete} loading={trashBatchBusy}>
                彻底删除
              </Button>
            </>
          ) : activeTrashConfirm === 'single' ? (
            <>
              <Button variant="secondary" onClick={cancelTrashConfirm} disabled={trashBusy}>
                取消
              </Button>
              <Button variant="danger" onClick={onConfirmPermanentDelete} loading={Boolean(permanentlyDeletingId)}>
                彻底删除
              </Button>
            </>
          ) : (
            <Button variant="secondary" onClick={handleCloseTrashModal} disabled={trashBusy}>
              关闭
            </Button>
          )
        }
      >
        {activeTrashConfirm !== null ? (
          <div className="flex flex-1 items-center justify-center py-6">
            <div className="w-full max-w-[520px] rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] p-5 space-y-3">
              <div className="flex items-start gap-3">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#DC2626]" />
                <div className="space-y-1.5 text-[14px] text-[#7F1D1D]">
                  <div className="font-semibold text-[#991B1B]">
                    {activeTrashConfirm === 'cleanup'
                      ? `确定清空回收站中的全部 ${trashProfiles.length} 个实例吗？`
                      : activeTrashConfirm === 'batch'
                        ? `确定彻底删除选中的 ${trashSelectedCount} 个实例吗？`
                        : `确定彻底删除实例「${permanentDeleteConfirm.profile?.profileName || '未命名实例'}」吗？`}
                  </div>
                  <p className="text-[13px] leading-relaxed text-[#B91C1C]">
                    {activeTrashConfirm === 'cleanup'
                      ? `共占用磁盘 ${formatFileSize(totalTrashBytes)}。这将永久删除所有回收站实例的配置、浏览器用户数据、快照和插件绑定，操作不可恢复。`
                      : '这将永久删除对应实例的配置、浏览器用户数据、快照和插件绑定，删除后无法恢复。'}
                  </p>
                </div>
              </div>
            </div>
          </div>
        ) : trashLoading ? (
          <LoadingState minHeight="260px" text="加载回收站实例中..." />
        ) : trashProfiles.length === 0 ? (
          <div className="py-12 text-center text-sm text-[var(--color-text-muted)]">回收站为空</div>
        ) : filteredTrashProfiles.length === 0 ? (
          <div className="py-12 text-center text-sm text-[var(--color-text-muted)]">未找到匹配的回收站实例</div>
        ) : (
          <OverlayScrollArea className="flex-1 min-h-0">
            <table className="w-full text-sm border-collapse">
              <thead className="sticky top-0 z-10 bg-[var(--color-bg-table-header)]">
                <tr className="border-b border-[var(--color-border-default)] text-left text-xs text-[var(--color-text-muted)]">
                  <th className="py-2.5 pl-1 pr-2 w-10">
                    <Checkbox
                      aria-label="全选回收站实例"
                      checked={allTrashSelected}
                      indeterminate={partialTrashSelected}
                      disabled={trashBusy}
                      onChange={onToggleTrashSelectAll}
                    />
                  </th>
                  <th className="py-2.5 pr-3 font-medium">实例</th>
                  <th className="py-2.5 pr-3 font-medium">磁盘占用</th>
                  <th className="py-2.5 pr-3 font-medium">删除时间</th>
                  <th className="py-2.5 pr-3 font-medium">自动清理</th>
                  <th className="py-2.5 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody>
                {filteredTrashProfiles.map((profile) => (
                  <tr key={profile.profileId} className="border-b border-[var(--color-border-muted)] last:border-0 hover:bg-[var(--color-bg-row-hover)]">
                    <td className="py-3 pl-1 pr-2">
                      <Checkbox
                        aria-label={`选择回收站实例 ${profile.profileName}`}
                        checked={trashSelectedIds.has(profile.profileId)}
                        disabled={trashBusy}
                        onChange={() => onToggleTrashSelect(profile.profileId)}
                      />
                    </td>
                    <td className="py-3 pr-3 font-medium text-[var(--color-text-primary)]">{profile.profileName || '未命名实例'}</td>
                    <td className="py-3 pr-3 font-mono-data text-[12px] text-[var(--color-text-secondary)]">
                      {formatFileSize(profile.diskSizeBytes || 0)}
                    </td>
                    <td className="py-3 pr-3 font-mono-data text-[12px] text-[var(--color-text-secondary)]">{formatTime(profile.deletedAt)}</td>
                    <td className="py-3 pr-3 font-mono-data text-[12px] text-[var(--color-text-secondary)]">{formatExpireTime(profile.deletedAt)}</td>
                    <td className="py-3 text-right">
                      <div className="flex justify-end gap-2">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => onRestoreProfile(profile.profileId)}
                          loading={restoringId === profile.profileId}
                          disabled={trashBusy}
                        >
                          恢复
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-[#DC2626] hover:bg-[#FEF2F2] hover:text-[#B91C1C]"
                          onClick={() => onOpenPermanentDelete(profile)}
                          loading={permanentlyDeletingId === profile.profileId}
                          disabled={trashBusy}
                        >
                          彻底删除
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </OverlayScrollArea>
        )}
      </Modal>

      <ProfilePackageConflictModal
        preview={profileImportPreview}
        busy={profileImportBusy}
        onClose={onCloseProfileImport}
        onConfirm={onConfirmProfileImport}
      />

      <Modal
        open={!!opError}
        onClose={onCloseOpError}
        title="操作失败"
        width="420px"
        footer={<Button onClick={onCloseOpError}>知道了</Button>}
      >
        <div className="text-[var(--color-text-secondary)] whitespace-pre-line">{opError}</div>
      </Modal>
    </>
  )
}
