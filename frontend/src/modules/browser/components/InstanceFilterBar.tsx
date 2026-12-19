import { RotateCcw, Search } from 'lucide-react'
import { Input, Select } from '../../../shared/components'
import { TagFilterBar } from './TagFilterBar'
import type { BrowserCore, BrowserProxy, BrowserGroupWithCount } from '../types'

export interface InstanceFilters {
  keyword: string
  status: '' | 'running' | 'stopped'
  proxyId: string
  coreId: string
  tags: Set<string>
  kwSearch: string
  groupId: string   // '' = 全部, '__ungrouped__' = 未分组, 其他 = 具体分组ID
}

export const EMPTY_FILTERS: InstanceFilters = {
  keyword: '',
  status: '',
  proxyId: '',
  coreId: '',
  tags: new Set(),
  kwSearch: '',
  groupId: '',
}

interface Props {
  filters: InstanceFilters
  onChange: (f: InstanceFilters) => void
  proxies: BrowserProxy[]
  cores: BrowserCore[]
  allTags: string[]
  groups: BrowserGroupWithCount[]
}

export function InstanceFilterBar({ filters, onChange, proxies, cores, allTags, groups }: Props) {
  const set = <K extends keyof InstanceFilters>(key: K, value: InstanceFilters[K]) =>
    onChange({ ...filters, [key]: value })

  const searchValue = filters.keyword || filters.kwSearch
  const hasStructuredFilter = Boolean(filters.status || filters.proxyId || filters.coreId || filters.groupId || filters.tags.size > 0)

  return (
    <div className="space-y-2.5">
      <div className="flex items-center gap-2.5 flex-wrap">
        <Input
          leftIcon={<Search className="w-4 h-4" />}
          value={searchValue}
          onChange={e => onChange({ ...filters, keyword: e.target.value, kwSearch: '' })}
          onClear={() => onChange({ ...filters, keyword: '', kwSearch: '' })}
          placeholder="搜索实例名称/关键字..."
          className="flex-1 min-w-[200px]"
        />
        <Select
          value={filters.status}
          onChange={e => set('status', e.target.value as InstanceFilters['status'])}
          options={[
            { value: '', label: '全部状态' },
            { value: 'running', label: '运行中' },
            { value: 'stopped', label: '已停止' },
          ]}
          className="w-[116px]"
        />
        <Select
          value={filters.proxyId}
          onChange={e => set('proxyId', e.target.value)}
          options={[
            { value: '', label: '全部代理' },
            { value: '__none__', label: '无代理' },
            ...proxies.map(p => ({ value: p.proxyId, label: p.proxyName || p.proxyId })),
          ]}
          className="w-[132px]"
        />
        <Select
          value={filters.coreId}
          onChange={e => set('coreId', e.target.value)}
          options={[
            { value: '', label: '全部内核' },
            ...cores.map(c => ({ value: c.coreId, label: c.coreName })),
          ]}
          className="w-[124px]"
        />
        <Select
          value={filters.groupId}
          onChange={e => set('groupId', e.target.value)}
          options={[
            { value: '', label: '全部分组' },
            { value: '__ungrouped__', label: '未分组' },
            ...groups.map(g => ({ value: g.groupId, label: g.groupName })),
          ]}
          className="w-[124px]"
        />
      </div>
      <TagFilterBar
        tags={allTags}
        selected={filters.tags}
        onChange={tags => set('tags', tags)}
        trailing={hasStructuredFilter ? (
          <button
            type="button"
            onClick={() => onChange({ ...EMPTY_FILTERS, tags: new Set() })}
            className="inline-flex items-center gap-1 rounded-[4px] px-2 py-0.5 text-xs text-[var(--color-text-muted)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-text-primary)] transition-colors"
          >
            <RotateCcw className="w-3 h-3" />
            重置筛选
          </button>
        ) : undefined}
      />
    </div>
  )
}
