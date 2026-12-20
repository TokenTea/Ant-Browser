import type { RefObject } from 'react'
import { RotateCcw, Search } from 'lucide-react'
import { Input, Select } from '../../../shared/components'
import { TagFilterBar } from './TagFilterBar'
import type { BrowserCore, BrowserProxy, BrowserGroupWithCount } from '../types'

export type BrowserSortOption =
  | 'created_desc'
  | 'running_first'
  | 'last_start_desc'
  | 'latency_asc'
  | 'name_asc'

export interface InstanceFilters {
  keyword: string
  status: '' | 'running' | 'stopped'
  proxyId: string
  coreId: string
  tags: Set<string>
  kwSearch: string
  groupId: string // '' = 全部, '__ungrouped__' = 未分组, 其他 = 具体分组ID
  sortBy: BrowserSortOption
}

export const EMPTY_FILTERS: InstanceFilters = {
  keyword: '',
  status: '',
  proxyId: '',
  coreId: '',
  tags: new Set(),
  kwSearch: '',
  groupId: '',
  sortBy: 'created_desc',
}

interface Props {
  filters: InstanceFilters
  onChange: (f: InstanceFilters) => void
  proxies: BrowserProxy[]
  cores: BrowserCore[]
  allTags: string[]
  groups: BrowserGroupWithCount[]
  searchInputRef?: RefObject<HTMLInputElement>
}

export function InstanceFilterBar({
  filters,
  onChange,
  proxies,
  cores,
  allTags,
  groups,
  searchInputRef,
}: Props) {
  const set = <K extends keyof InstanceFilters>(key: K, value: InstanceFilters[K]) =>
    onChange({ ...filters, [key]: value })

  const searchValue = filters.keyword || filters.kwSearch
  const hasStructuredFilter = Boolean(
    filters.status
    || filters.proxyId
    || filters.coreId
    || filters.groupId
    || filters.tags.size > 0
    || (filters.sortBy && filters.sortBy !== 'created_desc'),
  )

  return (
    <div className="space-y-2.5">
      <div className="flex items-center gap-2 flex-wrap">
        <Input
          ref={searchInputRef}
          leftIcon={<Search className="w-4 h-4" />}
          value={searchValue}
          onChange={(e) => onChange({ ...filters, keyword: e.target.value, kwSearch: '' })}
          onClear={() => onChange({ ...filters, keyword: '', kwSearch: '' })}
          placeholder="搜索实例名称/关键字..."
          className="flex-1 min-w-[180px]"
        />
        <Select
          aria-label="按运行状态筛选"
          value={filters.status}
          onChange={(e) => set('status', e.target.value as InstanceFilters['status'])}
          options={[
            { value: '', label: '全部状态' },
            { value: 'running', label: '运行中' },
            { value: 'stopped', label: '已停止' },
          ]}
          className="w-[108px]"
        />
        <Select
          aria-label="按代理筛选"
          value={filters.proxyId}
          onChange={(e) => set('proxyId', e.target.value)}
          options={[
            { value: '', label: '全部代理' },
            { value: '__none__', label: '无代理' },
            { value: '__dynamic__', label: '动态代理' },
            ...proxies.map((p) => ({ value: p.proxyId, label: p.proxyName || p.proxyId })),
          ]}
          className="w-[124px]"
        />
        <Select
          aria-label="按内核筛选"
          value={filters.coreId}
          onChange={(e) => set('coreId', e.target.value)}
          options={[
            { value: '', label: '全部内核' },
            ...cores.map((c) => ({ value: c.coreId, label: c.coreName })),
          ]}
          className="w-[116px]"
        />
        <Select
          aria-label="按分组筛选"
          value={filters.groupId}
          onChange={(e) => set('groupId', e.target.value)}
          options={[
            { value: '', label: '全部分组' },
            { value: '__ungrouped__', label: '未分组' },
            ...groups.map((g) => ({ value: g.groupId, label: g.groupName })),
          ]}
          className="w-[116px]"
        />
        <Select
          aria-label="排序方式"
          value={filters.sortBy || 'created_desc'}
          onChange={(e) => set('sortBy', e.target.value as BrowserSortOption)}
          options={[
            { value: 'created_desc', label: '创建时间' },
            { value: 'running_first', label: '运行中优先' },
            { value: 'last_start_desc', label: '最近启动' },
            { value: 'latency_asc', label: '延迟升序' },
            { value: 'name_asc', label: '名称排序' },
          ]}
          className="w-[116px]"
        />
      </div>
      <TagFilterBar
        tags={allTags}
        selected={filters.tags}
        onChange={(tags) => set('tags', tags)}
        trailing={
          hasStructuredFilter ? (
            <button
              type="button"
              onClick={() => onChange({ ...EMPTY_FILTERS, tags: new Set() })}
              className="inline-flex items-center gap-1 rounded-[4px] px-2 py-0.5 text-xs text-[var(--color-text-muted)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-text-primary)] transition-colors"
            >
              <RotateCcw className="w-3 h-3" />
              重置筛选
            </button>
          ) : undefined
        }
      />
    </div>
  )
}
