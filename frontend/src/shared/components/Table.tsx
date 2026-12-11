import { ReactNode } from 'react'
import { cn } from '../utils/cn'
import { ArrowUp, ArrowDown, Inbox } from 'lucide-react'

export type SortOrder = 'asc' | 'desc' | undefined

export interface SorterResult {
  column: string
  order: SortOrder
}

export interface TableColumn<T> {
  key: string
  title: ReactNode
  width?: string | number
  align?: 'left' | 'center' | 'right'
  render?: (value: any, record: T, index: number) => ReactNode
  sortable?: boolean // 是否可排序
}

interface TableProps<T> {
  columns: TableColumn<T>[]
  data: T[]
  rowKey: string | ((record: T) => string)
  loading?: boolean
  emptyText?: string
  onRowClick?: (record: T) => void
  className?: string
  tableMinWidth?: string | number
  tableLayout?: 'auto' | 'fixed'
  maxHeight?: string
  stickyHeader?: boolean
  onSort?: (sorterResult: SorterResult) => void
  sortColumn?: string
  sortOrder?: SortOrder
}

export function Table<T extends Record<string, any>>({
  columns,
  data,
  rowKey,
  loading = false,
  emptyText = '暂无数据',
  onRowClick,
  className,
  tableMinWidth,
  tableLayout = 'auto',
  maxHeight = 'calc(100vh - 320px)',
  stickyHeader = true,
  onSort,
  sortColumn,
  sortOrder,
}: TableProps<T>) {
  const getRowKey = (record: T, index: number): string => {
    if (typeof rowKey === 'function') {
      return rowKey(record)
    }
    return record[rowKey] ?? index.toString()
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-8" style={{ maxHeight }}>
        <div className="flex items-center gap-2 text-[13px] text-[var(--color-text-muted)]">
          <div className="w-4 h-4 border-2 border-[var(--color-border-default)] border-t-[var(--color-accent)] rounded-full animate-spin" />
          <span>加载中...</span>
        </div>
      </div>
    )
  }

  const handleSortClick = (column: TableColumn<T>) => {
    if (!column.sortable || !onSort) return

    let newOrder: SortOrder
    if (sortColumn !== column.key) {
      newOrder = 'asc'
    } else {
      newOrder = sortOrder === 'asc' ? 'desc' : sortOrder === 'desc' ? undefined : 'asc'
    }

    onSort({ column: column.key, order: newOrder })
  }

  const renderSortIcon = (column: TableColumn<T>) => {
    if (!column.sortable) return null

    if (sortColumn === column.key) {
      if (sortOrder === 'asc') {
        return <ArrowUp className="w-3.5 h-3.5 ml-1 text-[var(--color-accent)]" />
      }
      if (sortOrder === 'desc') {
        return <ArrowDown className="w-3.5 h-3.5 ml-1 text-[var(--color-accent)]" />
      }
    }

    return (
      <span className="text-[var(--color-text-muted)] ml-1 opacity-40 group-hover:opacity-70">
        <ArrowUp className="w-3 h-3" />
      </span>
    )
  }

  return (
    <div
      className={cn(
        'w-full min-w-0',
        maxHeight === 'none' ? 'overflow-x-auto overflow-y-hidden' : 'overflow-auto',
        className,
      )}
      style={{ maxHeight }}
    >
      <table className="w-full border-collapse" style={{ minWidth: data.length > 0 ? tableMinWidth : undefined, tableLayout }}>
        <thead className={cn(stickyHeader && maxHeight !== 'none' && 'sticky top-0 z-10')}>
          <tr>
            {columns.map((col) => (
              <th
                key={col.key}
                className={cn(
                  'whitespace-nowrap px-4 py-3 text-[12px] font-medium text-[var(--color-text-muted)] bg-[#F9FAFB] border-b border-[var(--color-border-muted)]',
                  col.align === 'center' && 'text-center',
                  col.align === 'right' && 'text-right',
                  !col.align && 'text-left',
                  col.sortable && 'cursor-pointer group hover:text-[var(--color-text-primary)]',
                )}
                style={{ width: col.width }}
                onClick={() => col.sortable && handleSortClick(col)}
              >
                <span className={cn('inline-flex items-center', col.align === 'right' && 'justify-end', col.align === 'center' && 'justify-center')}>
                  {col.title}
                  {renderSortIcon(col)}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--color-border-muted)] bg-[var(--color-bg-surface)]">
          {data.length === 0 ? (
            <tr>
              <td colSpan={columns.length} className="px-4 py-14 text-center">
                <div className="inline-flex flex-col items-center gap-2 text-[var(--color-text-muted)]">
                  <Inbox className="w-10 h-10 stroke-[1.5] opacity-70" />
                  <span className="text-[14px]">{emptyText}</span>
                </div>
              </td>
            </tr>
          ) : (
            data.map((record, index) => (
              <tr
                key={getRowKey(record, index)}
                className={cn(
                  'hover:bg-[var(--color-bg-primary)] transition-colors duration-150',
                  onRowClick && 'cursor-pointer',
                )}
                onClick={() => onRowClick?.(record)}
              >
                {columns.map((col) => (
                  <td
                    key={col.key}
                    className={cn(
                      'px-4 py-3.5 text-[14px] text-[var(--color-text-primary)]',
                      col.align === 'center' && 'text-center',
                      col.align === 'right' && 'text-right',
                    )}
                  >
                    {col.render
                      ? col.render(record[col.key], record, index)
                      : record[col.key]}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  )
}
