import type { RefObject } from 'react'
import { Link } from 'react-router-dom'
import { ArrowDownToLine, CheckCircle, ChevronDown, ChevronRight, ChevronUp, FolderKanban, Layers, LayoutGrid, List, Plus, RefreshCw, Sliders, Trash2, XCircle } from 'lucide-react'

import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  FormItem,
  Input,
  Modal,
  PageHeader,
  Tooltip,
} from '../../../shared/components'

import type { BrowserCore, BrowserCoreInput, BrowserGroupWithCount, BrowserProxy } from '../types'
import { InstanceFilterBar } from './InstanceFilterBar'
import type { InstanceFilters } from './InstanceFilterBar'

export type BrowserViewMode = 'card' | 'table'

interface BrowserListHeaderProps {
  profileCount: number
  filteredProfileCount: number
  runningCount: number
  trashCount?: number
  headerCollapsed: boolean
  viewMode: BrowserViewMode
  proxies: BrowserProxy[]
  cores: BrowserCore[]
  groups: BrowserGroupWithCount[]
  allTags: string[]
  filters: InstanceFilters
  searchInputRef?: RefObject<HTMLInputElement>
  onFiltersChange: (next: InstanceFilters) => void
  onToggleHeaderCollapsed: () => void
  onRefresh: () => void
  onOpenSettings: () => void
  onOpenGroups: () => void
  onOpenTrash: () => void
  onOpenBatchCreate: () => void
  onImportProfiles: () => void
  importingProfiles?: boolean
  onViewModeChange: (next: BrowserViewMode) => void
}

export function BrowserListHeader({
  profileCount,
  filteredProfileCount,
  runningCount,
  trashCount = 0,
  headerCollapsed,
  viewMode,
  proxies,
  cores,
  groups,
  allTags,
  filters,
  searchInputRef,
  onFiltersChange,
  onToggleHeaderCollapsed,
  onRefresh,
  onOpenSettings,
  onOpenGroups,
  onOpenTrash,
  onOpenBatchCreate,
  onImportProfiles,
  importingProfiles = false,
  onViewModeChange,
}: BrowserListHeaderProps) {
  const stoppedCount = Math.max(0, profileCount - runningCount)

  return (
    <PageHeader
      title="实例列表"
      meta={(
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] text-[var(--color-text-secondary)]">
          <span>
            共 <span className="font-mono-data font-semibold text-[var(--color-text-primary)]">{profileCount}</span> 个实例
          </span>
          <span className="text-[var(--color-border-default)]">·</span>
          <span className="inline-flex items-center gap-1.5">
            <span className={`h-2 w-2 shrink-0 rounded-full ${runningCount > 0 ? 'bg-[#059669]' : 'bg-[#98A2B3]'}`} />
            <span>运行中</span>
            <span className="font-mono-data font-semibold text-[var(--color-text-primary)]">{runningCount}</span>
          </span>
          {stoppedCount > 0 && (
            <>
              <span className="text-[var(--color-border-default)]">·</span>
              <span>
                停止 <span className="font-mono-data font-medium text-[var(--color-text-primary)]">{stoppedCount}</span>
              </span>
            </>
          )}
          {filteredProfileCount !== profileCount && (
            <>
              <span className="text-[var(--color-border-default)]">·</span>
              <span className="text-[#2563EB]">
                筛选出 <span className="font-mono-data font-semibold">{filteredProfileCount}</span>
              </span>
            </>
          )}
        </div>
      )}
      actions={(
        <>
          <Button
            variant="secondary"
            onClick={onToggleHeaderCollapsed}
            title={headerCollapsed ? '展开筛选' : '收起筛选'}
          >
            {headerCollapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
            筛选
          </Button>
          <Button variant="secondary" onClick={onRefresh}>
            <RefreshCw className="w-4 h-4" />刷新
          </Button>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="secondary">
                <span>更多</span>
                {trashCount > 0 && (
                  <Badge size="sm" variant="default" className="px-1.5 py-0 text-[12px]">
                    {trashCount}
                  </Badge>
                )}
                <ChevronDown className="w-4 h-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem
                disabled={importingProfiles}
                onSelect={() => onImportProfiles()}
              >
                <ArrowDownToLine className="w-4 h-4 text-[var(--color-text-muted)]" />
                <span>{importingProfiles ? '导入中...' : '导入实例'}</span>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onOpenGroups()}>
                <FolderKanban className="w-4 h-4 text-[var(--color-text-muted)]" />
                <span>管理分组</span>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onOpenSettings()}>
                <Sliders className="w-4 h-4 text-[var(--color-text-muted)]" />
                <span>全局设置</span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => onOpenTrash()}>
                <Trash2 className="w-4 h-4 text-[var(--color-text-muted)]" />
                <span>回收站</span>
                {trashCount > 0 && (
                  <Badge size="sm" variant="default" className="ml-auto">
                    {trashCount}
                  </Badge>
                )}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <div className="flex h-9 items-center rounded-[6px] border border-[var(--color-border-default)] bg-[var(--color-bg-surface)] p-1" role="group" aria-label="视图切换">
            <Tooltip content="表格视图" side="top">
              <button
                type="button"
                aria-label="表格视图"
                aria-pressed={viewMode === 'table'}
                className={`flex h-full w-7 items-center justify-center rounded-[4px] transition-colors ${viewMode === 'table' ? 'bg-[#F0F2F5] text-[var(--color-text-primary)]' : 'text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]'}`}
                onClick={() => onViewModeChange('table')}
              >
                <List className="w-4 h-4" />
              </button>
            </Tooltip>
            <Tooltip content="卡片视图" side="top">
              <button
                type="button"
                aria-label="卡片视图"
                aria-pressed={viewMode === 'card'}
                className={`flex h-full w-7 items-center justify-center rounded-[4px] transition-colors ${viewMode === 'card' ? 'bg-[#F0F2F5] text-[var(--color-text-primary)]' : 'text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]'}`}
                onClick={() => onViewModeChange('card')}
              >
                <LayoutGrid className="w-4 h-4" />
              </button>
            </Tooltip>
          </div>

          <div className="inline-flex items-center shrink-0">
            <Link to="/browser/edit/new" className="shrink-0">
              <Button className="rounded-r-none">
                <Plus className="w-4 h-4" />新建实例
              </Button>
            </Link>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  size="icon-md"
                  aria-label="更多新建方式"
                  className="rounded-l-none border-l border-white/20 w-8"
                >
                  <ChevronDown className="w-4 h-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-40">
                <DropdownMenuItem onSelect={() => onOpenBatchCreate()}>
                  <Layers className="w-4 h-4 text-[var(--color-text-muted)]" />
                  <span>批量创建实例</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </>
      )}
      toolbar={!headerCollapsed ? (
        <InstanceFilterBar
          filters={filters}
          onChange={onFiltersChange}
          proxies={proxies}
          cores={cores}
          allTags={allTags}
          groups={groups}
          searchInputRef={searchInputRef}
        />
      ) : undefined}
    />
  )
}

interface BrowserCoreEditorModalProps {
  open: boolean
  coreForm: BrowserCoreInput
  coreValidation: { valid: boolean; message: string } | null
  savingCore: boolean
  onClose: () => void
  onSave: () => void
  onValidate: () => void
  onCoreFormChange: (patch: Partial<BrowserCoreInput>) => void
}

export function BrowserCoreEditorModal({
  open,
  coreForm,
  coreValidation,
  savingCore,
  onClose,
  onSave,
  onValidate,
  onCoreFormChange,
}: BrowserCoreEditorModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={coreForm.coreId ? '编辑内核' : '新增内核'}
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>取消</Button>
          <Button onClick={onSave} loading={savingCore}>保存</Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormItem label="内核名称" required>
          <Input
            value={coreForm.coreName}
            onChange={(event) => onCoreFormChange({ coreName: event.target.value })}
            placeholder="例如：Chrome 148"
          />
        </FormItem>
        <FormItem label="内核路径" required>
          <div className="flex gap-2">
            <Input
              value={coreForm.corePath}
              onChange={(event) => onCoreFormChange({ corePath: event.target.value })}
              placeholder="相对路径（如 chrome/aliasmode-chromium）或绝对路径"
              className="flex-1 min-w-0"
            />
            <Button variant="secondary" onClick={onValidate}>验证</Button>
          </div>
          {coreValidation && (
            <div className={`flex items-center gap-1 mt-1 text-sm ${coreValidation.valid ? 'text-[var(--color-success)]' : 'text-[var(--color-error)]'}`}>
              {coreValidation.valid ? <CheckCircle className="w-4 h-4" /> : <XCircle className="w-4 h-4" />}
              {coreValidation.message}
            </div>
          )}
        </FormItem>
      </div>
    </Modal>
  )
}
