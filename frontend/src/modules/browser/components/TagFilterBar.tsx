import type { ReactNode } from 'react'

interface TagFilterBarProps {
  tags: string[]
  selected: Set<string>
  onChange: (next: Set<string>) => void
  trailing?: ReactNode
}

export function TagFilterBar({ tags, selected, onChange, trailing }: TagFilterBarProps) {
  if (tags.length === 0 && !trailing) return null

  const toggle = (tag: string) => {
    const next = new Set(selected)
    next.has(tag) ? next.delete(tag) : next.add(tag)
    onChange(next)
  }

  const isAllSelected = selected.size === 0

  return (
    <div className="flex items-center justify-between gap-2 flex-wrap">
      {tags.length > 0 ? (
        <div className="flex items-center gap-1.5 flex-wrap min-w-0">
          <span className="text-xs text-[var(--color-text-muted)] shrink-0">标签：</span>
          <button
            type="button"
            onClick={() => onChange(new Set())}
            className={`px-2 py-0.5 rounded-[4px] text-xs font-medium transition-colors cursor-pointer ${
              isAllSelected
                ? 'bg-[var(--color-accent)] text-white'
                : 'bg-[var(--color-bg-muted)] text-[var(--color-text-muted)] hover:bg-[var(--color-bg-subtle)]'
            }`}
          >
            全部
          </button>
          {tags.map(tag => (
            <button
              type="button"
              key={tag}
              onClick={() => toggle(tag)}
              className={`px-2 py-0.5 rounded-[4px] text-xs font-medium transition-colors cursor-pointer ${
                selected.has(tag)
                  ? 'bg-[var(--color-accent)] text-white'
                  : 'bg-[var(--color-bg-muted)] text-[var(--color-text-muted)] hover:bg-[var(--color-bg-subtle)]'
              }`}
            >
              {tag}
            </button>
          ))}
        </div>
      ) : (
        <span />
      )}
      {trailing && <div className="ml-auto shrink-0">{trailing}</div>}
    </div>
  )
}
