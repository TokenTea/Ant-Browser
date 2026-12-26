import { useEffect, useRef, useState } from 'react'
import { Plus, Trash2, RotateCcw, GripVertical, RefreshCw, Loader2, ShieldCheck } from 'lucide-react'
import { Button, Card, Checkbox, ConfirmModal, Input, PageHeader, Tooltip, toast } from '../../../shared/components'
import { extractErrorMessage } from '../../../shared/utils/errors'
import type { BrowserBookmark } from '../types'
import { fetchBookmarks, fetchBrowserSettings, resetBookmarks, saveBookmarks, syncBookmarksToProfiles } from '../api'

const DEFAULT_FINGERPRINT_CHECK_URL = 'https://fingerprint.horizon2nd.com/'

interface BookmarkRow {
  rowKey: string
  bookmark: BrowserBookmark
}

export function BookmarkSettingsPage() {
  const rowSeqRef = useRef(0)
  const nextRowKey = () => {
    rowSeqRef.current += 1
    return `bookmark-row-${rowSeqRef.current}`
  }
  const toRows = (list: BrowserBookmark[]): BookmarkRow[] =>
    list.map((bookmark) => ({ rowKey: nextRowKey(), bookmark }))

  const [rows, setRows] = useState<BookmarkRow[]>([])
  const rowsRef = useRef<BookmarkRow[]>(rows)
  rowsRef.current = rows
  const [loading, setLoading] = useState(true)
  const [addingCheckBookmark, setAddingCheckBookmark] = useState(false)
  const [saving, setSaving] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [resetOpen, setResetOpen] = useState(false)
  const [syncOpen, setSyncOpen] = useState(false)
  const [dragIndex, setDragIndex] = useState<number | null>(null)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    fetchBookmarks()
      .then((list) => {
        if (!cancelled) {
          setRows(toRows(list))
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          toast.error(extractErrorMessage(error, '加载默认书签失败'))
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false)
        }
      })
    return () => {
      cancelled = true
    }
  }, [])

  const handleChange = (index: number, field: keyof BrowserBookmark, value: string) => {
    setRows(prev => prev.map((row, i) => i === index
      ? { ...row, bookmark: { ...row.bookmark, [field]: value } }
      : row))
  }

  const handleAdd = () => {
    setRows(prev => [...prev, { rowKey: nextRowKey(), bookmark: { name: '', url: '', openOnStart: false } }])
  }

  const handleAddCheckBookmark = async () => {
    if (addingCheckBookmark) return
    setAddingCheckBookmark(true)
    try {
      let targetUrl = DEFAULT_FINGERPRINT_CHECK_URL
      try {
        const settings = await fetchBrowserSettings()
        if (settings.fingerprintCheckUrl?.trim()) {
          targetUrl = settings.fingerprintCheckUrl.trim()
        }
      } catch (error: unknown) {
        console.warn('读取自定义体检地址失败，使用默认地址:', error)
      }
      const normalizedTarget = targetUrl.toLowerCase().replace(/\/+$/, '')
      const exists = rowsRef.current.some(r => r.bookmark.url.trim().toLowerCase().replace(/\/+$/, '') === normalizedTarget)
      if (exists) {
        toast.info('体检书签已存在，无需重复添加')
        return
      }
      setRows((prev) => {
        if (prev.some(r => r.bookmark.url.trim().toLowerCase().replace(/\/+$/, '') === normalizedTarget)) {
          return prev
        }
        return [...prev, { rowKey: nextRowKey(), bookmark: { name: 'TokenT Fingerprint', url: targetUrl, openOnStart: false } }]
      })
      toast.success('已加入「TokenT Fingerprint」书签，请点击右上角保存并同步')
    } finally {
      setAddingCheckBookmark(false)
    }
  }

  const handleDelete = (index: number) => {
    setRows(prev => prev.filter((_, i) => i !== index))
  }

  const handleOpenOnStartChange = (index: number, checked: boolean) => {
    setRows(prev => prev.map((row, i) => i === index
      ? { ...row, bookmark: { ...row.bookmark, openOnStart: checked } }
      : row))
  }

  const handleSave = async () => {
    const items = rows.map(row => row.bookmark)
    const valid = items.filter(i => i.name.trim() && i.url.trim())
    if (valid.length !== items.length) {
      toast.error('存在空的名称或 URL，请填写完整后保存', undefined, { title: '输入校验', persistent: false })
      return
    }
    setSaving(true)
    try {
      await saveBookmarks(items)
      const result = await syncBookmarksToProfiles()
      const parts = ['书签已保存']
      if (result.synced > 0) parts.push(`已同步 ${result.synced} 个已有实例`)
      if (result.skipped > 0) parts.push(`跳过运行中 ${result.skipped} 个，停止后再同步`)
      if (result.failed > 0) parts.push(`失败 ${result.failed} 个`)
      const message = parts.join('，')
      if (result.failed > 0 || result.skipped > 0) {
        toast.warning(message)
      } else {
        toast.success(message)
      }
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '保存书签失败'))
    } finally {
      setSaving(false)
    }
  }

  const handleReset = async () => {
    try {
      await resetBookmarks()
      const fresh = await fetchBookmarks()
      setRows(toRows(fresh))
      toast.success('已恢复默认书签')
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '恢复默认书签失败'))
    }
  }

  const handleSync = async () => {
    setSyncing(true)
    try {
      const result = await syncBookmarksToProfiles()
      const parts = [`已同步 ${result.synced} 个实例`]
      if (result.skipped > 0) parts.push(`跳过运行中 ${result.skipped} 个，停止后再同步`)
      if (result.failed > 0) parts.push(`失败 ${result.failed} 个`)
      const message = parts.join('，')
      if (result.failed > 0 || result.skipped > 0) {
        toast.warning(message)
      } else {
        toast.success(message)
      }
      setSyncOpen(false)
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '同步失败'))
    } finally {
      setSyncing(false)
    }
  }

  // 拖拽排序
  const handleDragStart = (index: number) => {
    setDragIndex(index)
  }
  const handleDragOver = (e: React.DragEvent, index: number) => {
    e.preventDefault()
    if (dragIndex === null || dragIndex === index) return
    setRows(prev => {
      const next = [...prev]
      const [moved] = next.splice(dragIndex, 1)
      next.splice(index, 0, moved)
      return next
    })
    setDragIndex(index)
  }
  const handleDragEnd = () => setDragIndex(null)

  return (
    <div className="w-full max-w-[1440px] space-y-5 animate-fade-in">
      <PageHeader
        title="默认书签"
        actions={(
          <>
            <Button variant="secondary" onClick={() => setSyncOpen(true)} loading={syncing} disabled={loading}>
              <RefreshCw className="w-4 h-4" />
              手动同步
            </Button>
            <Button variant="secondary" onClick={() => setResetOpen(true)} disabled={loading}>
              <RotateCcw className="w-4 h-4" />
              恢复默认
            </Button>
            <Button onClick={handleSave} loading={saving} disabled={loading}>保存</Button>
          </>
        )}
      />

      <Card title={`书签列表（${rows.length} 项）`}>
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-8 text-[14px] text-[var(--color-text-muted)]">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>加载默认书签中...</span>
          </div>
        ) : (
          <div className="space-y-2">
            {rows.map(({ rowKey, bookmark }, index) => (
              <div
                key={rowKey}
                draggable
                onDragStart={() => handleDragStart(index)}
                onDragOver={e => handleDragOver(e, index)}
                onDragEnd={handleDragEnd}
                className={`flex items-center gap-2 p-2.5 rounded-lg border border-[var(--color-border-muted)] transition-colors duration-150 ${
                  dragIndex === index
                    ? 'bg-[var(--color-bg-elevated)] ring-1 ring-[var(--color-border-strong)]'
                    : 'bg-[var(--color-bg-primary)] hover:bg-[var(--color-bg-elevated)]'
                }`}
              >
                <GripVertical className="w-4 h-4 text-[var(--color-text-muted)] cursor-grab shrink-0" />
                <Input
                  value={bookmark.name}
                  onChange={e => handleChange(index, 'name', e.target.value)}
                  placeholder="名称，如 Google"
                  aria-label="书签名称"
                  className="w-36 shrink-0"
                />
                <Input
                  value={bookmark.url}
                  onChange={e => handleChange(index, 'url', e.target.value)}
                  placeholder="https://..."
                  aria-label="书签地址"
                  className="flex-1 min-w-0"
                />
                <Checkbox
                  checked={Boolean(bookmark.openOnStart)}
                  onChange={checked => handleOpenOnStartChange(index, checked)}
                  label="启动打开"
                  className="px-2 text-[13px] text-[var(--color-text-secondary)]"
                />
                <Tooltip content="删除书签" side="top">
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    aria-label="删除书签"
                    onClick={() => handleDelete(index)}
                    className="text-[var(--color-text-muted)] hover:text-[#DC2626] hover:bg-[#FEF2F2]"
                  >
                    <Trash2 className="w-4 h-4" />
                  </Button>
                </Tooltip>
              </div>
            ))}

            {rows.length === 0 && (
              <p className="text-sm text-[var(--color-text-muted)] text-center py-6">
                暂无书签，点击下方按钮添加
              </p>
            )}
          </div>
        )}

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            onClick={handleAdd}
            disabled={loading}
            className="flex-1 min-w-[160px]"
          >
            <Plus className="w-4 h-4" />
            添加书签
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={() => { void handleAddCheckBookmark() }}
            disabled={loading || addingCheckBookmark}
            loading={addingCheckBookmark}
          >
            {!addingCheckBookmark && <ShieldCheck className="w-4 h-4" />}
            添加体检书签
          </Button>
        </div>
      </Card>

      <ConfirmModal
        open={resetOpen}
        onClose={() => setResetOpen(false)}
        onConfirm={handleReset}
        title="恢复默认书签"
        content="将清除当前所有自定义书签，恢复为内置默认列表。确定继续？"
        confirmText="确定恢复"
        danger
      />

      <ConfirmModal
        open={syncOpen}
        onClose={() => setSyncOpen(false)}
        onConfirm={handleSync}
        title="手动同步已有实例"
        content="只会增量追加缺失的默认书签，不会删除、改名或移动用户已有书签。运行中的实例会跳过。"
        confirmText="开始同步"
      />
    </div>
  )
}
