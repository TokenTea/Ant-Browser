import { useEffect, useMemo, useRef, useState } from 'react'
import { Plus, Tag, Trash2, X } from 'lucide-react'
import { Badge, Button, Card, Checkbox, Input, LoadingState, OverlayScrollArea, PageHeader, Select, Tooltip, toast } from '../../../shared/components'
import { extractErrorMessage } from '../../../shared/utils/errors'
import type { BrowserProfile } from '../types'
import { batchRemoveProfileTags, batchSetProfileTags, fetchBrowserProfiles, renameBrowserTag } from '../api'

// ─── 左侧标签面板 ────────────────────────────────────────────────────────────

interface TagPanelProps {
  tags: string[]
  selected: string | null
  profilesByTag: Record<string, number>
  totalCount: number
  onSelect: (tag: string | null) => void
  onCreateTag: (tag: string) => void
  onRenameTag: (oldName: string, newName: string) => void
}

function TagPanel({ tags, selected, profilesByTag, totalCount, onSelect, onCreateTag, onRenameTag }: TagPanelProps) {
  const [creating, setCreating] = useState(false)
  const [newTag, setNewTag] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  const [editingTag, setEditingTag] = useState<string | null>(null)
  const [editValue, setEditValue] = useState('')

  const commit = () => {
    const t = newTag.trim()
    if (t && !tags.includes(t)) {
      onCreateTag(t)
      onSelect(t)
    }
    setNewTag('')
    setCreating(false)
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') commit()
    if (e.key === 'Escape') { setNewTag(''); setCreating(false) }
  }

  const startEdit = (tag: string) => {
    setEditingTag(tag)
    setEditValue(tag)
  }

  const commitEdit = () => {
    const newVal = editValue.trim()
    if (newVal && editingTag && newVal !== editingTag) {
      onRenameTag(editingTag, newVal)
    }
    setEditingTag(null)
  }

  return (
    <div className="w-44 xl:w-52 shrink-0 overflow-hidden rounded-md border border-[var(--color-border)] bg-[var(--color-bg-surface)] flex flex-col">
      <div className="px-4 py-3 border-b border-[var(--color-border)] flex items-center justify-between">
        <span className="text-xs font-semibold text-[var(--color-text-muted)] uppercase tracking-wider">标签列表</span>
        <Tooltip content="新建标签" side="top">
          <button
            type="button"
            aria-label="新建标签"
            onClick={() => { setCreating(true); setTimeout(() => inputRef.current?.focus(), 50) }}
            className="p-0.5 rounded-[4px] text-[var(--color-text-muted)] hover:text-[#101828] hover:bg-[var(--color-bg-hover)] transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </Tooltip>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto py-2">
        <button
          type="button"
          onClick={() => onSelect(null)}
          className={`w-full text-left px-4 py-2 text-sm flex items-center justify-between transition-colors ${selected === null
              ? 'bg-[#EFF6FF] text-[#1D4ED8] font-medium'
              : 'text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-hover)]'
            }`}
        >
          <span>全部实例</span>
          <span className="text-xs opacity-60">{totalCount}</span>
        </button>
        {tags.map(tag => (
          editingTag === tag ? (
            <div
              key={tag}
              className="w-full px-3 py-1.5"
            >
              <input
                autoFocus
                aria-label={`重命名标签 ${tag}`}
                value={editValue}
                onChange={e => setEditValue(e.target.value)}
                onBlur={commitEdit}
                onKeyDown={e => {
                  if (e.key === 'Enter') commitEdit()
                  if (e.key === 'Escape') setEditingTag(null)
                }}
                className="w-full px-2 py-1 text-xs rounded border border-[var(--color-primary)] bg-[var(--color-bg-input)] text-[var(--color-text-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]/30"
              />
            </div>
          ) : (
            <button
              key={tag}
              type="button"
              onContextMenu={e => { e.preventDefault(); startEdit(tag) }}
              onKeyDown={e => {
                if (e.key === 'F2') {
                  e.preventDefault()
                  startEdit(tag)
                }
              }}
              onClick={() => onSelect(tag)}
              className={`w-full text-left px-4 py-2 text-sm flex items-center justify-between gap-2 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#2563EB]/40 ${selected === tag
                  ? 'bg-[#EFF6FF] text-[#1D4ED8] font-medium'
                  : 'text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-hover)]'
                }`}
              title="右键或按 F2 可重命名"
            >
              <span className="flex items-center gap-1.5 truncate">
                <Tag className="w-3.5 h-3.5 shrink-0 opacity-60" />
                <span className="truncate">{tag}</span>
              </span>
              <span className="text-xs opacity-60 shrink-0">{profilesByTag[tag] ?? 0}</span>
            </button>
          )
        ))}
        {tags.length === 0 && !creating && (
          <p className="px-4 py-3 text-xs text-[var(--color-text-muted)]">暂无标签，点击 + 创建</p>
        )}

        {/* 内联新建输入框 */}
        {creating && (
          <div className="px-3 py-2 flex items-center gap-1">
            <input
              ref={inputRef}
              value={newTag}
              onChange={e => setNewTag(e.target.value)}
              onKeyDown={handleKeyDown}
              onBlur={commit}
              placeholder="标签名称"
              className="flex-1 min-w-0 px-2 py-1 text-xs rounded border border-[var(--color-primary)] bg-[var(--color-bg-input)] text-[var(--color-text-primary)] placeholder-[var(--color-text-muted)] focus:outline-none"
            />
          </div>
        )}
      </div>
    </div>
  )
}

// ─── 批量操作工具栏 ───────────────────────────────────────────────────────────

interface ActionBarProps {
  selectedCount: number
  allTags: string[]
  saving: boolean
  onAddTags: (tags: string[]) => void
  onRemoveTags: (tags: string[]) => void
  onClear: () => void
}

function ActionBar({ selectedCount, allTags, saving, onAddTags, onRemoveTags, onClear }: ActionBarProps) {
  const [addInput, setAddInput] = useState('')
  const [removeTag, setRemoveTag] = useState('')

  if (selectedCount === 0) return null

  const handleAdd = () => {
    const tags = addInput.split(/[,，\s]+/).map(t => t.trim()).filter(Boolean)
    if (!tags.length) return
    onAddTags(tags)
    setAddInput('')
  }

  return (
    <div className="flex flex-wrap items-center gap-3 px-4 py-2.5 bg-[#EFF6FF] border border-[#BFDBFE] rounded-[8px] text-[14px]">
      <span className="text-[#1D4ED8] font-medium shrink-0">已选 {selectedCount} 个</span>
      <div className="flex items-center gap-3 flex-1 min-w-0 flex-wrap">
        {/* 添加标签 */}
        <div className="flex items-center gap-2">
          <Input
            value={addInput}
            onChange={e => setAddInput(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && !saving && handleAdd()}
            placeholder="输入标签，逗号分隔"
            disabled={saving}
            className="w-48"
          />
          <Button size="md" onClick={handleAdd} icon={<Plus className="w-4 h-4" />} loading={saving} disabled={!addInput.trim()}>
            添加标签
          </Button>
        </div>
        {/* 移除标签 */}
        {allTags.length > 0 && (
          <div className="flex items-center gap-2">
            <Select
              value={removeTag}
              onChange={e => setRemoveTag(e.target.value)}
              disabled={saving}
              className="w-44"
            >
              <option value="">选择要移除的标签</option>
              {allTags.map(t => <option key={t} value={t}>{t}</option>)}
            </Select>
            <Button
              size="md"
              variant="secondary"
              onClick={() => { if (removeTag) { onRemoveTags([removeTag]); setRemoveTag('') } }}
              icon={<Trash2 className="w-4 h-4" />}
              loading={saving}
              disabled={!removeTag}
            >
              移除
            </Button>
          </div>
        )}
      </div>
      <Button type="button" size="icon-sm" variant="ghost" aria-label="清空勾选" onClick={onClear} disabled={saving}>
        <X className="w-4 h-4" />
      </Button>
    </div>
  )
}

// ─── 主页面 ───────────────────────────────────────────────────────────────────

export function TagManagementPage() {
  const [profiles, setProfiles] = useState<BrowserProfile[]>([])
  const [loading, setLoading] = useState(true)
  const [selectedTag, setSelectedTag] = useState<string | null>(null)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [saving, setSaving] = useState(false)
  const theadRef = useRef<HTMLTableSectionElement>(null)
  // 用户新建但尚未分配给任何实例的标签（纯前端暂存）
  const [pendingTags, setPendingTags] = useState<string[]>([])

  // 合并：实例已有标签 + 用户新建的待分配标签
  const allTagsWithPending = useMemo(() => {
    const set = new Set<string>()
    profiles.forEach(p => p.tags?.forEach(t => set.add(t)))
    pendingTags.forEach(t => set.add(t))
    return Array.from(set).sort()
  }, [profiles, pendingTags])

  const handleCreateTag = (tag: string) => {
    if (!allTagsWithPending.includes(tag)) {
      setPendingTags(prev => [...prev, tag])
    }
  }

  const load = async () => {
    setLoading(true)
    try {
      const data = await fetchBrowserProfiles()
      setProfiles(data)
      // 清理已被实例使用的 pendingTags
      const usedTags = new Set<string>()
      data.forEach(p => p.tags?.forEach(t => usedTags.add(t)))
      setPendingTags(prev => prev.filter(t => !usedTags.has(t)))
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, '加载标签与实例列表失败'))
    } finally { setLoading(false) }
  }

  useEffect(() => { load() }, [])

  // 重置勾选当切换标签时
  useEffect(() => { setSelectedIds(new Set()) }, [selectedTag])

  const allTags = allTagsWithPending

  const profilesByTag = useMemo(() => {
    const map: Record<string, number> = {}
    profiles.forEach(p => p.tags?.forEach(t => { map[t] = (map[t] || 0) + 1 }))
    return map
  }, [profiles])

  const displayProfiles = useMemo(() => {
    if (selectedTag === null) return profiles
    return profiles.filter(p => p.tags?.includes(selectedTag))
  }, [profiles, selectedTag])

  // 勾选逻辑
  const isAllSelected = displayProfiles.length > 0 && displayProfiles.every(p => selectedIds.has(p.profileId))
  const isIndeterminate = !isAllSelected && displayProfiles.some(p => selectedIds.has(p.profileId))
  const toggleAll = () => {
    if (isAllSelected) setSelectedIds(new Set())
    else setSelectedIds(new Set(displayProfiles.map(p => p.profileId)))
  }
  const toggleOne = (id: string) => setSelectedIds(prev => {
    const next = new Set(prev); next.has(id) ? next.delete(id) : next.add(id); return next
  })

  // 批量添加标签
  const handleAddTags = async (tags: string[]) => {
    const ids = Array.from(selectedIds)
    setSaving(true)
    try {
      await batchSetProfileTags(ids, tags, false)
      toast.success(`已为 ${ids.length} 个实例添加标签`)
      await load()
    } catch (e: unknown) {
      toast.error(extractErrorMessage(e, '添加标签失败'), undefined, { title: '添加标签失败' })
    } finally { setSaving(false) }
  }

  // 批量移除标签
  const handleRemoveTags = async (tags: string[]) => {
    const ids = Array.from(selectedIds)
    setSaving(true)
    try {
      await batchRemoveProfileTags(ids, tags)
      toast.success(`已从 ${ids.length} 个实例移除标签`)
      await load()
    } catch (e: unknown) {
      toast.error(extractErrorMessage(e, '移除标签失败'), undefined, { title: '移除标签失败' })
    } finally { setSaving(false) }
  }

  // 重命名标签
  const handleRenameTag = async (oldName: string, newName: string) => {
    if (oldName === newName || !newName.trim()) return
    if (allTags.includes(newName.trim())) {
      toast.error(`标签「${newName.trim()}」已存在`, undefined, { title: '标签重命名', persistent: false })
      return
    }
    setSaving(true)
    try {
      await renameBrowserTag(oldName, newName.trim())
      toast.success('标签重命名成功')
      if (pendingTags.includes(oldName)) {
        setPendingTags(prev => prev.map(t => t === oldName ? newName.trim() : t))
      }
      if (selectedTag === oldName) {
        setSelectedTag(newName.trim())
      }
      await load()
    } catch (e: unknown) {
      toast.error(`${oldName}：${extractErrorMessage(e, '重命名标签失败')}`, undefined, { title: '重命名标签失败' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex h-full min-h-0 w-full max-w-[1440px] flex-col gap-4 animate-fade-in">
      <PageHeader
        title="标签管理"
        subtitle="右键左侧标签可重命名，勾选右侧实例可批量增删标签"
      />
      <div className="flex flex-1 min-h-0">
      {/* 左侧标签面板 */}
      <TagPanel
        tags={allTags}
        selected={selectedTag}
        profilesByTag={profilesByTag}
        totalCount={profiles.length}
        onSelect={setSelectedTag}
        onCreateTag={handleCreateTag}
        onRenameTag={handleRenameTag}
      />

      {/* 右侧内容区 */}
      <div className="flex-1 min-w-0 flex flex-col min-h-0 overflow-hidden pl-4 gap-4">
        {/* 批量操作栏 */}
        <ActionBar
          selectedCount={selectedIds.size}
          allTags={allTags}
          saving={saving}
          onAddTags={handleAddTags}
          onRemoveTags={handleRemoveTags}
          onClear={() => setSelectedIds(new Set())}
        />

        {/* 实例表格 */}
        <Card padding="none" className="flex flex-1 min-h-[240px] flex-col" bodyClassName="flex flex-1 min-h-0 flex-col">
          <OverlayScrollArea className="flex-1 min-h-0" topInsetRef={theadRef}>
            <table className="w-full border-collapse">
              <thead ref={theadRef} className="sticky top-0 z-10 bg-[var(--color-bg-table-header)]">
                <tr>
                  <th className="px-4 py-3 text-left bg-[var(--color-bg-table-header)] border-b border-[var(--color-border-muted)] w-12">
                    <Checkbox
                      aria-label="全选实例"
                      checked={isAllSelected}
                      indeterminate={isIndeterminate}
                      onChange={toggleAll}
                    />
                  </th>
                  <th className="whitespace-nowrap px-4 py-3 text-[12px] font-medium text-[var(--color-text-muted)] bg-[var(--color-bg-table-header)] border-b border-[var(--color-border-muted)] text-left">实例名称</th>
                  <th className="whitespace-nowrap px-4 py-3 text-[12px] font-medium text-[var(--color-text-muted)] bg-[var(--color-bg-table-header)] border-b border-[var(--color-border-muted)] text-left">当前标签</th>
                  <th className="whitespace-nowrap px-4 py-3 text-[12px] font-medium text-[var(--color-text-muted)] bg-[var(--color-bg-table-header)] border-b border-[var(--color-border-muted)] text-left">状态</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-border-muted)] bg-[var(--color-bg-surface)]">
                {loading ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-6">
                      <LoadingState text="加载标签与实例中..." minHeight="180px" />
                    </td>
                  </tr>
                ) : displayProfiles.length === 0 ? (
                  <tr><td colSpan={4} className="px-4 py-12 text-center text-[14px] text-[var(--color-text-muted)]">暂无实例</td></tr>
                ) : displayProfiles.map((p, idx) => (
                  <tr
                    key={p.profileId}
                    className={`transition-colors cursor-pointer ${idx === displayProfiles.length - 1 ? 'border-b border-[var(--color-border-muted)]' : ''} ${selectedIds.has(p.profileId) ? 'bg-[#EFF6FF]' : 'hover:bg-[var(--color-bg-row-hover)]'}`}
                    onClick={() => toggleOne(p.profileId)}
                  >
                    <td className="px-4 py-3.5" onClick={e => e.stopPropagation()}>
                      <Checkbox
                        aria-label={`选择 ${p.profileName}`}
                        checked={selectedIds.has(p.profileId)}
                        onChange={() => toggleOne(p.profileId)}
                      />
                    </td>
                    <td className="px-4 py-3.5 text-[14px] font-medium text-[var(--color-text-primary)]">{p.profileName}</td>
                    <td className="px-4 py-3.5">
                      <div className="flex flex-wrap gap-1.5">
                        {p.tags?.length ? p.tags.map(t => (
                          <Badge key={t} variant={t === selectedTag ? 'info' : 'default'}>{t}</Badge>
                        )) : <span className="text-[13px] text-[var(--color-text-muted)]">无标签</span>}
                      </div>
                    </td>
                    <td className="px-4 py-3.5">
                      <Badge variant={p.running ? 'success' : 'stopped'} dot>{p.running ? '运行中' : '已停止'}</Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </OverlayScrollArea>
        </Card>
      </div>
      </div>
    </div>
  )
}
