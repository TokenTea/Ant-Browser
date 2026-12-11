import { useEffect, useRef, useState } from 'react'
import { RefreshCw, Trash2 } from 'lucide-react'
import {
  Badge,
  Button,
  Card,
  Checkbox,
  ConfirmModal,
  Input,
  PageHeader,
  Select,
  Tabs,
  TabsList,
  TabsTrigger,
} from '../../../shared/components'

interface LogEntry {
  time: string
  level: string
  component: string
  message: string
  fields?: Record<string, any>
}

const LEVELS = ['ALL', 'DEBUG', 'INFO', 'WARN', 'ERROR']

const levelVariant = (level: string) => {
  switch (level) {
    case 'ERROR': return 'error'
    case 'WARN': return 'warning'
    case 'DEBUG': return 'default'
    default: return 'info'
  }
}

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

async function fetchLogs(): Promise<LogEntry[]> {
  try {
    const bindings: any = await import('../../../wailsjs/go/main/App')
    return (await bindings.GetAppLogs()) || []
  } catch { return [] }
}

async function clearLogs() {
  try {
    const bindings: any = await import('../../../wailsjs/go/main/App')
    await bindings.ClearAppLogs()
  } catch { /* ignore */ }
}

export function BrowserLogsPage() {
  const [logs, setLogs] = useState<LogEntry[]>([])
  const [levelFilter, setLevelFilter] = useState('INFO')
  const [componentFilter, setComponentFilter] = useState('ALL')
  const [methodFilter, setMethodFilter] = useState('ALL')
  const [keyword, setKeyword] = useState('')
  const [fieldKeyword, setFieldKeyword] = useState('')
  const [quickFilter, setQuickFilter] = useState('ALL')
  const [durationMin, setDurationMin] = useState('')
  const [timePreset, setTimePreset] = useState<TimeRangePreset>('all')
  const [timeFrom, setTimeFrom] = useState('')
  const [timeTo, setTimeTo] = useState('')
  const [autoScroll, setAutoScroll] = useState(false)
  const [loading, setLoading] = useState(false)
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false)
  const logContainerRef = useRef<HTMLDivElement>(null)
  const initialScrollDoneRef = useRef(false)

  const scrollLogsToBottom = (behavior: ScrollBehavior = 'auto') => {
    requestAnimationFrame(() => {
      const container = logContainerRef.current
      if (!container) return
      container.scrollTo({ top: container.scrollHeight, behavior })
    })
  }

  const load = async () => {
    setLoading(true)
    try {
      const data = await fetchLogs()
      setLogs(data)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
    const timer = setInterval(load, 3000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    if (autoScroll) {
      scrollLogsToBottom('smooth')
    }
  }, [logs, autoScroll])

  const handleClear = async () => {
    await clearLogs()
    setLogs([])
  }

  const filtered = logs.filter(entry => {
    if (levelFilter !== 'ALL' && entry.level !== levelFilter) return false
    if (componentFilter !== 'ALL' && entry.component !== componentFilter) return false
    const method = String(entry.fields?.method || '')
    const duration = Number(entry.fields?.duration_ms || entry.fields?.durationMs || 0)
    if (methodFilter !== 'ALL' && method !== methodFilter) return false
    if (quickFilter === 'ERRORS' && entry.level !== 'ERROR') return false
    if (quickFilter === 'SLOW' && duration < 1000) return false
    if (quickFilter === 'FRONTEND' && entry.component !== 'Frontend') return false
    if (quickFilter === 'BACKEND' && entry.component === 'Frontend') return false
    if (durationMin && duration < Number(durationMin)) return false
    if (timeFrom && entry.time < timeFrom.replace('T', ' ')) return false
    if (timeTo && entry.time > timeTo.replace('T', ' ')) return false
    const fieldText = entry.fields ? JSON.stringify(entry.fields).toLowerCase() : ''
    const q = keyword.trim().toLowerCase()
    if (q && !entry.message.toLowerCase().includes(q) &&
        !entry.component.toLowerCase().includes(q) &&
        !method.toLowerCase().includes(q) &&
        !fieldText.includes(q)) return false
    const fq = fieldKeyword.trim().toLowerCase()
    if (fq && !fieldText.includes(fq)) return false
    return true
  })
  useEffect(() => {
    if (initialScrollDoneRef.current || loading || logs.length === 0) return
    initialScrollDoneRef.current = true
    scrollLogsToBottom('auto')
  }, [filtered.length, loading, logs.length])

  const components = Array.from(new Set(logs.map(entry => entry.component).filter(Boolean))).sort()
  const methods = Array.from(new Set(logs.map(entry => String(entry.fields?.method || '')).filter(Boolean))).sort()
  const resetFilters = () => {
    setLevelFilter('INFO')
    setComponentFilter('ALL')
    setMethodFilter('ALL')
    setQuickFilter('ALL')
    setKeyword('')
    setFieldKeyword('')
    setDurationMin('')
    setTimePreset('all')
    setTimeFrom('')
    setTimeTo('')
  }

  const handleTimePresetChange = (nextPreset: string) => {
    const preset = nextPreset as TimeRangePreset
    setTimePreset(preset)
    if (preset === 'all') {
      setTimeFrom('')
      setTimeTo('')
      return
    }
    if (preset === 'custom') {
      return
    }
    const offsetMs = preset === '15m' ? 15 * 60_000 : preset === '1h' ? 3600_000 : 24 * 3600_000
    setTimeFrom(formatLocalTimestamp(new Date(Date.now() - offsetMs)))
    setTimeTo('')
  }

  return (
    <div className="flex h-full w-full max-w-[1440px] flex-col gap-5 animate-fade-in">
      <PageHeader
        title="运行日志"
        actions={(
          <>
            <Button variant="secondary" onClick={load} loading={loading}>
              <RefreshCw className="w-4 h-4" />刷新
            </Button>
            <Button variant="secondary" onClick={() => setClearConfirmOpen(true)}>
              <Trash2 className="w-4 h-4" />清空
            </Button>
          </>
        )}
      />

      <Card padding="sm" className="shrink-0">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <Tabs value={levelFilter} onValueChange={setLevelFilter}>
              <TabsList size="sm" aria-label="日志级别筛选">
                {LEVELS.map(l => (
                  <TabsTrigger key={l} value={l}>{l}</TabsTrigger>
                ))}
              </TabsList>
            </Tabs>

            <span className="h-4 w-px bg-[#E4E7EC]" aria-hidden="true" />

            <Tabs value={quickFilter} onValueChange={setQuickFilter}>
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
            </Tabs>

            <span className="ml-auto shrink-0 whitespace-nowrap font-mono-data text-[12px] text-[var(--color-text-muted)]">
              {filtered.length} / {logs.length} 条
            </span>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
            <Input
              value={keyword}
              onChange={e => setKeyword(e.target.value)}
              placeholder="搜索消息 / 组件 / 方法"
              className="lg:col-span-2"
            />
            <Input
              value={fieldKeyword}
              onChange={e => setFieldKeyword(e.target.value)}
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

          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <Select
                aria-label="时间范围筛选"
                value={timePreset}
                onValueChange={handleTimePresetChange}
                className="w-40"
                options={[
                  { value: 'all', label: '全部时间' },
                  { value: '15m', label: '近 15 分钟' },
                  { value: '1h', label: '近 1 小时' },
                  { value: '24h', label: '近 24 小时' },
                  { value: 'custom', label: '自定义区间' },
                ]}
              />
              {timePreset === 'custom' && (
                <>
                  <Input
                    value={timeFrom}
                    onChange={e => setTimeFrom(e.target.value)}
                    placeholder="开始 YYYY-MM-DD HH:mm"
                    className="w-48 font-mono-data text-[13px]"
                  />
                  <span className="text-[13px] text-[var(--color-text-muted)]">到</span>
                  <Input
                    value={timeTo}
                    onChange={e => setTimeTo(e.target.value)}
                    placeholder="结束 YYYY-MM-DD HH:mm"
                    className="w-48 font-mono-data text-[13px]"
                  />
                </>
              )}
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <Checkbox
                checked={autoScroll}
                onChange={setAutoScroll}
                label="自动滚动"
                className="text-[13px] text-[var(--color-text-muted)]"
              />
              <Button variant="secondary" size="md" onClick={resetFilters}>重置筛选</Button>
            </div>
          </div>
        </div>
      </Card>

      {/* 日志列表 */}
      <Card
        padding="none"
        className="flex flex-1 min-h-[240px] flex-col"
        bodyClassName="flex flex-1 min-h-0 flex-col"
      >
        <div
          ref={logContainerRef}
          className="flex-1 min-h-0 overflow-auto font-mono-data text-[13px]"
        >
          {filtered.length === 0 ? (
            <div className="py-12 text-center text-[14px] text-[var(--color-text-muted)]">暂无日志</div>
          ) : (
            <table className="w-full border-collapse">
              <thead className="sticky top-0 z-10 bg-[#F9FAFB]">
                <tr>
                  <th className="whitespace-nowrap px-4 py-3 text-left text-[12px] font-medium text-[var(--color-text-muted)] border-b border-[var(--color-border-muted)] w-44">时间</th>
                  <th className="whitespace-nowrap px-4 py-3 text-left text-[12px] font-medium text-[var(--color-text-muted)] border-b border-[var(--color-border-muted)] w-24">级别</th>
                  <th className="whitespace-nowrap px-4 py-3 text-left text-[12px] font-medium text-[var(--color-text-muted)] border-b border-[var(--color-border-muted)] w-32">组件</th>
                  <th className="whitespace-nowrap px-4 py-3 text-left text-[12px] font-medium text-[var(--color-text-muted)] border-b border-[var(--color-border-muted)]">消息</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-border-muted)]">
                {filtered.map((entry, i) => (
                  <tr key={i} className="hover:bg-[var(--color-bg-primary)]">
                    <td className="px-4 py-2 text-[var(--color-text-muted)] whitespace-nowrap">{entry.time}</td>
                    <td className="px-4 py-2 whitespace-nowrap">
                      <Badge variant={levelVariant(entry.level)} size="sm">{entry.level}</Badge>
                    </td>
                    <td className="px-4 py-2 text-[var(--color-text-muted)] truncate max-w-[140px]" title={entry.component}>
                      {entry.component}
                    </td>
                    <td className={`px-4 py-2 ${levelColor(entry.level)}`}>
                      <span>{entry.message}</span>
                      {entry.fields && Object.keys(entry.fields).length > 0 && (
                        <span className="ml-2 text-[var(--color-text-muted)]">
                          {Object.entries(entry.fields).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(' ')}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </Card>

      <ConfirmModal
        open={clearConfirmOpen}
        onClose={() => setClearConfirmOpen(false)}
        onConfirm={() => { void handleClear() }}
        title="清空运行日志"
        content="确定清空当前所有运行日志记录吗？清空后无法恢复。"
        confirmText="确认清空"
        danger
      />
    </div>
  )
}
