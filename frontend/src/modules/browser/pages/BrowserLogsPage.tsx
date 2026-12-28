import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, RefreshCw, RotateCcw, SlidersHorizontal, Trash2 } from 'lucide-react'
import {
  Badge,
  Button,
  Card,
  Checkbox,
  ConfirmModal,
  Input,
  LoadingState,
  OverlayScrollArea,
  PageHeader,
  Pagination,
  Select,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  toast,
} from '../../../shared/components'
import { extractErrorMessage } from '../../../shared/utils/errors'
import { ClearAppLogs, GetAppLogs } from '../../../wailsjs/go/main/App'
import type { logger } from '../../../wailsjs/go/models'

interface WailsAppWindow extends Window {
  go?: {
    main?: {
      App?: unknown
    }
  }
}

interface IndexedLogEntry {
  entry: logger.MemoryLogEntry
  method: string
  duration: number
  fieldsDisplay: string
  fieldsLower: string
  searchHaystack: string
}

const LEVELS = ['ALL', 'DEBUG', 'INFO', 'WARN', 'ERROR']

const levelColor = (level: string) => {
  switch (level) {
    case 'ERROR': return 'text-[#DC2626]'
    case 'WARN': return 'text-[#D97706]'
    case 'DEBUG': return 'text-[var(--color-text-muted)]'
    default: return 'text-[var(--color-text-secondary)]'
  }
}

type TimeRangePreset = 'all' | '15m' | '1h' | '24h' | 'custom'

function formatLocalTimestamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

function hasWailsAppBridge(): boolean {
  return typeof window !== 'undefined' && Boolean((window as WailsAppWindow).go?.main?.App)
}

function computeLogsFingerprint(entries: logger.MemoryLogEntry[]): string {
  if (entries.length === 0) return '0'
  const first = entries[0]
  const last = entries[entries.length - 1]
  return `${entries.length}|${first?.time ?? ''}|${first?.message ?? ''}|${last?.time ?? ''}|${last?.message ?? ''}`
}

async function fetchLogs(): Promise<logger.MemoryLogEntry[]> {
  if (!hasWailsAppBridge()) return []
  return (await GetAppLogs()) || []
}

async function clearLogs() {
  if (!hasWailsAppBridge()) return
  await ClearAppLogs()
}

export function BrowserLogsPage() {
  const [logs, setLogs] = useState<logger.MemoryLogEntry[]>([])
  const [levelFilter, setLevelFilter] = useState('ALL')
  const [componentFilter, setComponentFilter] = useState('ALL')
  const [methodFilter, setMethodFilter] = useState('ALL')
  const [keyword, setKeyword] = useState('')
  const [fieldKeyword, setFieldKeyword] = useState('')
  const [quickFilter, setQuickFilter] = useState('ALL')
  const [durationMin, setDurationMin] = useState('')
  const [timePreset, setTimePreset] = useState<TimeRangePreset>('all')
  const [timeFrom, setTimeFrom] = useState('')
  const [timeTo, setTimeTo] = useState('')
  const [nowTick, setNowTick] = useState(() => Date.now())
  const [autoScroll, setAutoScroll] = useState(false)
  const [advancedFiltersOpen, setAdvancedFiltersOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(100)

  const logContainerRef = useRef<HTMLDivElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const theadRef = useRef<HTMLTableSectionElement>(null)
  const initialScrollDoneRef = useRef(false)
  const inFlightRef = useRef(false)
  const logsFingerprintRef = useRef('')
  const prevFilteredCountRef = useRef(0)

  const deferredKeyword = useDeferredValue(keyword)
  const deferredFieldKeyword = useDeferredValue(fieldKeyword)

  useEffect(() => {
    const onFocusSearch = (event: Event) => {
      event.preventDefault()
      searchInputRef.current?.focus()
      searchInputRef.current?.select()
    }
    window.addEventListener('app:focus-search', onFocusSearch)
    return () => window.removeEventListener('app:focus-search', onFocusSearch)
  }, [])

  const scrollLogsToTop = useCallback((behavior: ScrollBehavior = 'auto') => {
    requestAnimationFrame(() => {
      const container = logContainerRef.current
      if (!container) return
      container.scrollTo({ top: 0, behavior })
    })
  }, [])

  const load = useCallback(async ({ silent = false }: { silent?: boolean } = {}) => {
    if (inFlightRef.current) return
    inFlightRef.current = true
    if (!silent) {
      setLoading(true)
    }
    try {
      const data = await fetchLogs()
      setLoadError('')
      setNowTick(Date.now())
      const fingerprint = computeLogsFingerprint(data)
      if (fingerprint !== logsFingerprintRef.current) {
        logsFingerprintRef.current = fingerprint
        setLogs(data)
      }
    } catch (error: unknown) {
      const message = extractErrorMessage(error, '加载运行日志失败')
      setLoadError(message)
      if (!silent) {
        toast.error(message)
      }
    } finally {
      inFlightRef.current = false
      if (!silent) {
        setLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    void load()
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return
      void load({ silent: true })
    }, 3000)
    return () => window.clearInterval(timer)
  }, [load])

  const handleClear = async () => {
    try {
      await clearLogs()
      logsFingerprintRef.current = '0'
      setLogs([])
      setPage(1)
      toast.success('运行日志已清空')
    } catch (error: unknown) {
      console.warn('清空运行日志失败:', error)
      toast.error(extractErrorMessage(error, '清空运行日志失败'))
    }
  }

  const indexedLogs = useMemo<IndexedLogEntry[]>(() => logs.map((entry) => {
    const method = String(entry.fields?.method || '')
    const duration = Number(entry.fields?.duration_ms || entry.fields?.durationMs || 0)
    const fieldsDisplay = entry.fields && Object.keys(entry.fields).length > 0
      ? Object.entries(entry.fields).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(' ')
      : ''
    const fieldsLower = fieldsDisplay.toLowerCase()
    const searchHaystack = `${entry.message || ''}\n${entry.component || ''}\n${method}\n${fieldsDisplay}`.toLowerCase()
    return {
      entry,
      method,
      duration,
      fieldsDisplay,
      fieldsLower,
      searchHaystack,
    }
  }), [logs])

  const components = useMemo(
    () => Array.from(new Set(indexedLogs.map(item => item.entry.component).filter(Boolean))).sort(),
    [indexedLogs],
  )
  const methods = useMemo(
    () => Array.from(new Set(indexedLogs.map(item => item.method).filter(Boolean))).sort(),
    [indexedLogs],
  )

  const filtered = useMemo(() => {
    const presetOffsetMs = timePreset === '15m'
      ? 15 * 60_000
      : timePreset === '1h'
        ? 3600_000
        : timePreset === '24h'
          ? 24 * 3600_000
          : 0
    const dynamicTimeFrom = presetOffsetMs > 0 ? formatLocalTimestamp(new Date(nowTick - presetOffsetMs)) : ''
    const normalizedTimeFrom = timePreset === 'custom' && timeFrom ? timeFrom.replace('T', ' ') : dynamicTimeFrom
    const normalizedTimeTo = timePreset === 'custom' && timeTo ? timeTo.replace('T', ' ') : ''
    const minDurationVal = durationMin ? Number(durationMin) : 0
    const q = deferredKeyword.trim().toLowerCase()
    const fq = deferredFieldKeyword.trim().toLowerCase()

    return indexedLogs.filter(({ entry, method, duration, fieldsLower, searchHaystack }) => {
      if (levelFilter !== 'ALL' && entry.level !== levelFilter) return false
      if (componentFilter !== 'ALL' && entry.component !== componentFilter) return false
      if (methodFilter !== 'ALL' && method !== methodFilter) return false
      if (quickFilter === 'ERRORS' && entry.level !== 'ERROR' && entry.level !== 'WARN') return false
      if (quickFilter === 'SLOW' && duration < 1000) return false
      if (quickFilter === 'FRONTEND' && entry.component !== 'Frontend') return false
      if (quickFilter === 'BACKEND' && entry.component === 'Frontend') return false
      if (durationMin && duration < minDurationVal) return false
      if (normalizedTimeFrom && entry.time < normalizedTimeFrom) return false
      if (normalizedTimeTo && entry.time > normalizedTimeTo) return false
      if (q && !searchHaystack.includes(q)) return false
      if (fq && !fieldsLower.includes(fq)) return false
      return true
    })
  }, [
    indexedLogs,
    levelFilter,
    componentFilter,
    methodFilter,
    quickFilter,
    durationMin,
    timePreset,
    nowTick,
    timeFrom,
    timeTo,
    deferredKeyword,
    deferredFieldKeyword,
  ])

  const orderedLogs = useMemo(() => [...filtered].reverse(), [filtered])
  const activeAdvancedCount =
    (fieldKeyword.trim() ? 1 : 0)
    + (componentFilter !== 'ALL' ? 1 : 0)
    + (methodFilter !== 'ALL' ? 1 : 0)
    + (durationMin.trim() ? 1 : 0)
    + (timePreset === 'custom' && (timeFrom.trim() || timeTo.trim()) ? 1 : 0)

  const totalPages = Math.max(1, Math.ceil(orderedLogs.length / pageSize))
  const safePage = Math.min(Math.max(1, page), totalPages)
  const pagedLogs = useMemo(
    () => orderedLogs.slice((safePage - 1) * pageSize, safePage * pageSize),
    [orderedLogs, safePage, pageSize],
  )

  useEffect(() => {
    setPage(1)
  }, [
    levelFilter,
    componentFilter,
    methodFilter,
    quickFilter,
    durationMin,
    timePreset,
    timeFrom,
    timeTo,
    deferredKeyword,
    deferredFieldKeyword,
    pageSize,
  ])

  useEffect(() => {
    if (!autoScroll && page > totalPages) {
      setPage(Math.max(1, totalPages))
    }
  }, [autoScroll, page, totalPages])

  useEffect(() => {
    if (initialScrollDoneRef.current || loading || logs.length === 0) return
    initialScrollDoneRef.current = true
    if (autoScroll) {
      setPage(1)
      scrollLogsToTop('auto')
    }
  }, [autoScroll, loading, logs.length, scrollLogsToTop])

  useEffect(() => {
    const prevCount = prevFilteredCountRef.current
    prevFilteredCountRef.current = orderedLogs.length
    if (!autoScroll) return
    if (orderedLogs.length > prevCount) {
      setPage(1)
    }
    scrollLogsToTop('smooth')
  }, [orderedLogs.length, autoScroll, scrollLogsToTop])

  const resetFilters = () => {
    setLevelFilter('ALL')
    setComponentFilter('ALL')
    setMethodFilter('ALL')
    setQuickFilter('ALL')
    setKeyword('')
    setFieldKeyword('')
    setDurationMin('')
    setTimePreset('all')
    setTimeFrom('')
    setTimeTo('')
    setNowTick(Date.now())
    setPage(1)
  }

  const handleTimePresetChange = (nextPreset: string) => {
    const preset = nextPreset as TimeRangePreset
    setTimePreset(preset)
    setNowTick(Date.now())
    if (preset !== 'custom') {
      setTimeFrom('')
      setTimeTo('')
    }
  }

  return (
    <div className="flex h-full min-h-0 w-full max-w-[1440px] flex-col gap-3 animate-fade-in">
      <PageHeader
        title="运行日志"
        actions={(
          <>
            <Button variant="secondary" onClick={() => { void load() }} icon={<RefreshCw className="w-4 h-4" />} loading={loading}>
              刷新
            </Button>
            <Button variant="secondary" onClick={() => setClearConfirmOpen(true)}>
              <Trash2 className="w-4 h-4" />清空
            </Button>
          </>
        )}
      />

      <Card padding="sm" className="shrink-0">
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <Tabs value={levelFilter} onValueChange={setLevelFilter}>
              <TabsList size="sm" aria-label="日志级别筛选">
                {LEVELS.map(l => (
                  <TabsTrigger key={l} value={l}>{l}</TabsTrigger>
                ))}
              </TabsList>
              {LEVELS.map(l => (
                <TabsContent key={l} value={l} className="hidden" />
              ))}
            </Tabs>

            <span className="h-4 w-px bg-[#E4E7EC]" aria-hidden="true" />

            <Tabs
              value={quickFilter}
              onValueChange={(nextQuick) => {
                setQuickFilter(nextQuick)
                if (nextQuick === 'ERRORS' && levelFilter !== 'ALL' && levelFilter !== 'WARN' && levelFilter !== 'ERROR') {
                  setLevelFilter('ALL')
                }
              }}
            >
              <TabsList size="sm" aria-label="快捷日志分类">
                {[
                  ['ALL', '全部'],
                  ['ERRORS', '只看异常'],
                  ['SLOW', '慢调用'],
                  ['FRONTEND', '前端操作'],
                  ['BACKEND', '后端组件'],
                ].map(([value, label]) => (
                  <TabsTrigger key={value} value={value}>{label}</TabsTrigger>
                ))}
              </TabsList>
              {['ALL', 'ERRORS', 'SLOW', 'FRONTEND', 'BACKEND'].map((value) => (
                <TabsContent key={value} value={value} className="hidden" />
              ))}
            </Tabs>

            <span className="ml-auto shrink-0 whitespace-nowrap font-mono-data text-[12px] text-[var(--color-text-muted)]">
              {filtered.length} / {logs.length} 条
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Input
              ref={searchInputRef}
              value={keyword}
              onChange={e => setKeyword(e.target.value)}
              onClear={() => setKeyword('')}
              placeholder="搜索消息 / 组件 / 方法"
              className="flex-1 min-w-[200px]"
            />
            <Select
              aria-label="时间范围筛选"
              value={timePreset}
              onValueChange={handleTimePresetChange}
              className="w-36 shrink-0"
              options={[
                { value: 'all', label: '全部时间' },
                { value: '15m', label: '近 15 分钟' },
                { value: '1h', label: '近 1 小时' },
                { value: '24h', label: '近 24 小时' },
                { value: 'custom', label: '自定义区间' },
              ]}
            />
            <Button
              type="button"
              variant="secondary"
              size="md"
              className="shrink-0 whitespace-nowrap"
              aria-expanded={advancedFiltersOpen || timePreset === 'custom'}
              onClick={() => setAdvancedFiltersOpen(open => !open)}
            >
              <SlidersHorizontal className="h-4 w-4" />
              高级筛选
              {activeAdvancedCount > 0 && (
                <span className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[4px] bg-[var(--color-bg-elevated)] px-1 font-mono-data text-[12px] font-semibold text-[var(--color-text-primary)]">
                  {activeAdvancedCount}
                </span>
              )}
            </Button>
            <Checkbox
              checked={autoScroll}
              onChange={setAutoScroll}
              label="自动滚动"
              className="shrink-0 text-[13px] text-[var(--color-text-muted)]"
            />
            <Button variant="secondary" size="md" className="shrink-0 whitespace-nowrap" onClick={resetFilters}>
              重置筛选
            </Button>
          </div>

          {(advancedFiltersOpen || timePreset === 'custom') && (
            <div className="space-y-2 border-t border-[var(--color-border-muted)] pt-2.5">
              <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
                <Input
                  value={fieldKeyword}
                  onChange={e => setFieldKeyword(e.target.value)}
                  onClear={() => setFieldKeyword('')}
                  placeholder="搜索字段"
                />
                <Select
                  aria-label="按组件筛选"
                  value={componentFilter}
                  onChange={e => setComponentFilter(e.target.value)}
                  options={[
                    { value: 'ALL', label: '全部组件' },
                    ...components.map(component => ({ value: component, label: component })),
                  ]}
                />
                <Select
                  aria-label="按方法筛选"
                  value={methodFilter}
                  onChange={e => setMethodFilter(e.target.value)}
                  options={[
                    { value: 'ALL', label: '全部方法' },
                    ...methods.map(method => ({ value: method, label: method })),
                  ]}
                />
                <Input
                  type="number"
                  min="0"
                  value={durationMin}
                  onChange={e => setDurationMin(e.target.value)}
                  placeholder="最小耗时 ms"
                />
              </div>
              {timePreset === 'custom' && (
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    value={timeFrom}
                    onChange={e => {
                      setTimePreset('custom')
                      setTimeFrom(e.target.value)
                    }}
                    placeholder="开始 YYYY-MM-DD HH:mm"
                    className="w-48 font-mono-data text-[13px]"
                  />
                  <span className="text-[13px] text-[var(--color-text-muted)]">到</span>
                  <Input
                    value={timeTo}
                    onChange={e => {
                      setTimePreset('custom')
                      setTimeTo(e.target.value)
                    }}
                    placeholder="结束 YYYY-MM-DD HH:mm"
                    className="w-48 font-mono-data text-[13px]"
                  />
                </div>
              )}
            </div>
          )}
        </div>
      </Card>

      {/* 日志列表 */}
      <Card
        padding="none"
        className="flex flex-1 min-h-[240px] flex-col"
        bodyClassName="flex flex-1 min-h-0 flex-col"
      >
        <OverlayScrollArea
          viewportRef={logContainerRef}
          className="flex-1 min-h-0"
          viewportClassName="font-mono-data text-[13px]"
          topInsetRef={theadRef}
        >
          {loadError && logs.length > 0 && (
            <div className="flex items-center justify-between gap-3 border-b border-[#FECACA] bg-[#FEF2F2] px-4 py-2 font-sans text-[12px] text-[#B91C1C]">
              <span className="truncate">刷新运行日志失败：{loadError}</span>
              <Button size="sm" variant="secondary" onClick={() => { void load() }}>
                <RotateCcw className="w-3.5 h-3.5" />重试
              </Button>
            </div>
          )}
          {loading && logs.length === 0 ? (
            <LoadingState text="加载运行日志中..." minHeight="240px" />
          ) : loadError && logs.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 py-14 px-6 text-center font-sans">
              <AlertCircle className="h-8 w-8 text-[#DC2626]" />
              <div className="text-[14px] font-medium text-[var(--color-text-primary)]">加载运行日志失败</div>
              <p className="max-w-md text-[13px] text-[var(--color-text-muted)] break-words">{loadError}</p>
              <Button size="sm" variant="secondary" onClick={() => { void load() }}>
                <RotateCcw className="w-3.5 h-3.5" />
                重试
              </Button>
            </div>
          ) : pagedLogs.length === 0 ? (
            <div className="py-12 text-center text-[14px] text-[var(--color-text-muted)]">暂无日志</div>
          ) : (
            <table className="w-full border-collapse">
              <thead ref={theadRef} className="sticky top-0 z-10 bg-[var(--color-bg-table-header)]">
                <tr>
                  <th className="whitespace-nowrap px-4 py-2.5 text-left text-[12px] font-medium text-[var(--color-text-muted)] border-b border-[var(--color-border-muted)] w-44">时间</th>
                  <th className="whitespace-nowrap px-4 py-2.5 text-left text-[12px] font-medium text-[var(--color-text-muted)] border-b border-[var(--color-border-muted)] w-24">级别</th>
                  <th className="whitespace-nowrap px-4 py-2.5 text-left text-[12px] font-medium text-[var(--color-text-muted)] border-b border-[var(--color-border-muted)] w-32">组件</th>
                  <th className="whitespace-nowrap px-4 py-2.5 text-left text-[12px] font-medium text-[var(--color-text-muted)] border-b border-[var(--color-border-muted)]">消息</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-border-muted)]">
                {pagedLogs.map(({ entry, fieldsDisplay }, i) => (
                  <tr
                    key={`${entry.time}-${entry.component}-${(safePage - 1) * pageSize + i}`}
                    className={`hover:bg-[var(--color-bg-row-hover)]${i === pagedLogs.length - 1 ? ' border-b border-[var(--color-border-muted)]' : ''}`}
                  >
                    <td className="px-4 py-1.5 text-[var(--color-text-muted)] whitespace-nowrap">{entry.time}</td>
                    <td className="px-4 py-1.5 whitespace-nowrap">
                      {entry.level === 'ERROR' || entry.level === 'WARN' ? (
                        <Badge variant={entry.level === 'ERROR' ? 'error' : 'warning'} size="sm">{entry.level}</Badge>
                      ) : (
                        <span className={entry.level === 'DEBUG' ? 'text-[12px] font-medium text-[var(--color-text-muted)]' : 'text-[12px] font-medium text-[var(--color-text-secondary)]'}>
                          {entry.level}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-1.5 text-[var(--color-text-muted)] truncate max-w-[140px]" title={entry.component}>
                      {entry.component}
                    </td>
                    <td className={`px-4 py-1.5 ${levelColor(entry.level)}`}>
                      <span>{entry.message}</span>
                      {fieldsDisplay && (
                        <span className="ml-2 text-[var(--color-text-muted)]">
                          {fieldsDisplay}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </OverlayScrollArea>
        <Pagination
          total={filtered.length}
          page={safePage}
          pageSize={pageSize}
          pageSizeOptions={[50, 100]}
          onPageChange={setPage}
          onPageSizeChange={(nextSize) => {
            setPageSize(nextSize)
            setPage(1)
          }}
        />
      </Card>

      <ConfirmModal
        open={clearConfirmOpen}
        onClose={() => setClearConfirmOpen(false)}
        onConfirm={() => { void handleClear() }}
        title="清空运行日志"
        content="确定清空当前所有运行日志记录吗？清空后无法恢复。"
        confirmText="清空日志"
        danger
      />
    </div>
  )
}
