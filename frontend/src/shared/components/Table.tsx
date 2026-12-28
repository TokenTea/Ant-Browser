import { ReactNode, Ref, useRef } from 'react'
import { cn } from '../utils/cn'
import { ArrowUp, ArrowDown, Inbox } from 'lucide-react'
import { OverlayScrollArea } from './OverlayScrollArea'
import { Skeleton } from './Loading'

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
  compact?: boolean
  trailingBorder?: boolean
  viewportRef?: Ref<HTMLDivElement>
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
  compact = false,
  trailingBorder,
  viewportRef,
}: TableProps<T>) {
  const theadRef = useRef<HTMLTableSectionElement | null>(null)

  const getRowKey = (record: T, index: number): string => {
    if (typeof rowKey === 'function') {
      return rowKey(record)
    }
    return record[rowKey] ?? index.toString()
  }

  const SKELETON_ROW_COUNT = 5
  const SKELETON_WIDTH_CLASSES = ['w-3/4', 'w-2/3', 'w-1/2', 'w-4/5', 'w-3/5']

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

  const isAutoHeight = maxHeight === 'none'
  const showTrailingBorder = trailingBorder ?? maxHeight === '100%'
  const showSkeletonRows = loading && data.length === 0
  const isRefreshing = loading && data.length > 0

  const tableElement = (
    <table
      className="w-full border-collapse"
      style={{ minWidth: data.length > 0 || loading ? tableMinWidth : undefined, tableLayout }}
      aria-busy={loading || undefined}
    >
      <thead ref={theadRef} className={cn(stickyHeader && !isAutoHeight && 'sticky top-0 z-10')}>
        <tr>
          {columns.map((col) => (
            <th
              key={col.key}
              className={cn(
                'whitespace-nowrap text-[12px] font-medium text-[var(--color-text-muted)] bg-[var(--color-bg-table-header)] border-b border-[var(--color-border-muted)]',
                compact ? 'px-3 py-2.5 first:pl-4 last:pr-4' : 'px-4 py-3 first:pl-5 last:pr-5',
                stickyHeader && !isAutoHeight && 'shadow-[inset_0_-1px_0_var(--color-border-muted)]',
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
      <tbody
        className={cn(
          'divide-y divide-[var(--color-border-muted)] bg-[var(--color-bg-surface)]',
          isRefreshing && 'opacity-70 transition-opacity duration-150',
        )}
      >
        {showSkeletonRows ? (
          Array.from({ length: SKELETON_ROW_COUNT }).map((_, rowIndex) => (
            <tr
              key={`skeleton-${rowIndex}`}
              className={cn(
                showTrailingBorder && rowIndex === SKELETON_ROW_COUNT - 1 && 'border-b border-[var(--color-border-muted)]',
              )}
            >
              {columns.map((col, colIndex) => {
                const widthClass = SKELETON_WIDTH_CLASSES[(rowIndex + colIndex) % SKELETON_WIDTH_CLASSES.length]
                return (
                  <td
                    key={col.key}
                    className={cn(
                      'text-[14px]',
                      compact ? 'px-3 py-3 first:pl-4 last:pr-4' : 'px-4 py-3.5 first:pl-5 last:pr-5',
                      col.align === 'center' && 'text-center',
                      col.align === 'right' && 'text-right',
                    )}
                  >
                    <Skeleton
                      className={cn(
                        'h-3.5',
                        widthClass,
                        col.align === 'center' && 'mx-auto',
                        col.align === 'right' && 'ml-auto',
                      )}
                    />
                  </td>
                )
              })}
            </tr>
          ))
        ) : data.length === 0 ? (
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
                'hover:bg-[var(--color-bg-row-hover)] transition-colors duration-150',
                showTrailingBorder && index === data.length - 1 && 'border-b border-[var(--color-border-muted)]',
                onRowClick && 'cursor-pointer',
              )}
              onClick={() => onRowClick?.(record)}
            >
              {columns.map((col) => (
                <td
                  key={col.key}
                  className={cn(
                    'text-[14px] text-[var(--color-text-primary)]',
                    compact ? 'px-3 py-3 first:pl-4 last:pr-4' : 'px-4 py-3.5 first:pl-5 last:pr-5',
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
  )

  return (
    <OverlayScrollArea
      className={cn('w-full min-w-0', className)}
      viewportRef={viewportRef}
      maxHeight={isAutoHeight ? undefined : maxHeight}
      viewportClassName={isAutoHeight ? 'overflow-y-hidden' : undefined}
      topInsetRef={stickyHeader && !isAutoHeight ? theadRef : undefined}
    >
      {tableElement}
    </OverlayScrollArea>
  )
}
