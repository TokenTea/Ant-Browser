import { cn } from '../utils/cn'
import { Button } from './Button'

export interface PaginationProps {
  total: number
  page: number
  pageSize: number
  pageSizeOptions?: readonly number[]
  onPageChange: (page: number) => void
  onPageSizeChange: (pageSize: number) => void
  className?: string
}

const DEFAULT_PAGE_SIZE_OPTIONS = [50, 100] as const

export function Pagination({
  total,
  page,
  pageSize,
  pageSizeOptions = DEFAULT_PAGE_SIZE_OPTIONS,
  onPageChange,
  onPageSizeChange,
  className,
}: PaginationProps) {
  if (total <= 0) {
    return null
  }

  const safePageSize = pageSize > 0 ? pageSize : DEFAULT_PAGE_SIZE_OPTIONS[0]
  const totalPages = Math.max(1, Math.ceil(total / safePageSize))
  const safePage = Math.min(Math.max(1, page), totalPages)
  const start = (safePage - 1) * safePageSize + 1
  const end = Math.min(total, safePage * safePageSize)

  return (
    <div
      className={cn(
        'flex flex-wrap items-center justify-between gap-3 border-t border-[var(--color-border-muted)] px-4 py-2.5 text-[12px] text-[var(--color-text-secondary)]',
        className,
      )}
    >
      <span className="font-mono-data whitespace-nowrap">
        共 {total} 条 · 显示 {start}-{end} 条
      </span>

      <div className="flex flex-wrap items-center gap-3">
        <div
          className="inline-flex items-center rounded-[6px] border border-[#E4E7EC] bg-[#F5F6F8] p-0.5"
          role="group"
          aria-label="每页显示条数"
        >
          {pageSizeOptions.map((option) => {
            const active = option === safePageSize
            return (
              <button
                key={option}
                type="button"
                onClick={() => {
                  if (option !== safePageSize) {
                    onPageSizeChange(option)
                  }
                }}
                className={cn(
                  'h-7 rounded-[4px] px-2.5 font-mono-data text-[12px] font-medium transition-colors duration-150 whitespace-nowrap',
                  active
                    ? 'bg-[#FFFFFF] text-[#101828] shadow-[0_1px_2px_rgba(16,24,40,0.06)]'
                    : 'text-[#667085] hover:text-[#101828]',
                )}
              >
                {option} 条/页
              </button>
            )
          })}
        </div>

        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            variant="secondary"
            disabled={safePage <= 1}
            onClick={() => onPageChange(1)}
          >
            首页
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={safePage <= 1}
            onClick={() => onPageChange(safePage - 1)}
          >
            上一页
          </Button>
          <span className="font-mono-data px-2 text-[12px] text-[var(--color-text-primary)] whitespace-nowrap">
            第 {safePage} / {totalPages} 页
          </span>
          <Button
            size="sm"
            variant="secondary"
            disabled={safePage >= totalPages}
            onClick={() => onPageChange(safePage + 1)}
          >
            下一页
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={safePage >= totalPages}
            onClick={() => onPageChange(totalPages)}
          >
            末页
          </Button>
        </div>
      </div>
    </div>
  )
}
