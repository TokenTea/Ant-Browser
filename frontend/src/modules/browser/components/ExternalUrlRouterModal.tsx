import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { AlertCircle, BookmarkCheck, Check, ChevronDown, ChevronUp, Copy, ExternalLink, Globe, Loader2, Play, RotateCcw, Search, Trash2 } from 'lucide-react'
import { Badge, Button, Checkbox, Input, Modal, toast } from '../../../shared/components'
import { cn } from '../../../shared/utils/cn'
import { extractErrorMessage } from '../../../shared/utils/errors'
import { EventsOn } from '../../../wailsjs/runtime/runtime'
import { fetchBrowserProfiles, fetchBrowserProxies } from '../api'
import type { BrowserProfile, BrowserProxy, ExternalURLRule } from '../types'
import { formatProfileProxySummary } from '../utils/proxyStatusDisplay'
import {
  consumePendingExternalURLs,
  deleteExternalURLRule,
  fetchExternalURLRules,
  fetchSystemBrowsers,
  openExternalURLInProfile,
  openExternalURLInSystemBrowser,
  saveExternalURLRule,
  type SystemBrowserOption,
} from '../../settings/api'

function extractUrlHost(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.toLowerCase()
  } catch {
    return ''
  }
}

function buildProfileSearchText(profile: BrowserProfile, proxies: BrowserProxy[]): string {
  return [
    profile.profileName,
    formatProfileProxySummary(profile, proxies),
    ...(profile.tags || []),
    ...(profile.keywords || []),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
}

type RouterCandidate =
  | { kind: 'profile'; key: string; profile: BrowserProfile }
  | { kind: 'system'; key: string; browser: SystemBrowserOption }

export function ExternalUrlRouterModal() {
  const [urlQueue, setUrlQueue] = useState<string[]>([])
  const [profiles, setProfiles] = useState<BrowserProfile[]>([])
  const [proxies, setProxies] = useState<BrowserProxy[]>([])
  const [systemBrowsers, setSystemBrowsers] = useState<SystemBrowserOption[]>([])
  const [rules, setRules] = useState<ExternalURLRule[]>([])
  const [rememberDomain, setRememberDomain] = useState(false)
  const [rulesExpanded, setRulesExpanded] = useState(false)
  const [loadingTargets, setLoadingTargets] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [submittingTargetKey, setSubmittingTargetKey] = useState('')
  const [query, setQuery] = useState('')
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [copiedUrl, setCopiedUrl] = useState(false)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const candidateRefs = useRef<Record<string, HTMLButtonElement | null>>({})

  const currentUrl = urlQueue[0] || ''
  const open = currentUrl !== ''
  const host = extractUrlHost(currentUrl)

  const enqueueFromBackend = useCallback(async () => {
    try {
      const pending = await consumePendingExternalURLs()
      if (pending.length === 0) return
      setUrlQueue((prev) => [...prev, ...pending])
    } catch (error: unknown) {
      toast.error(`读取待打开外部链接失败：${extractErrorMessage(error, '未知错误')}`)
    }
  }, [])

  useEffect(() => {
    void enqueueFromBackend()
    let off: (() => void) | undefined
    try {
      off = EventsOn('app:external-url', () => {
        void enqueueFromBackend()
      })
    } catch (error) {
      console.warn('EventsOn app:external-url failed:', error)
    }
    return () => {
      if (typeof off === 'function') {
        off()
      }
    }
  }, [enqueueFromBackend])

  const loadTargets = useCallback(async (aliveRef?: { current: boolean }) => {
    setLoadingTargets(true)
    setLoadError('')
    try {
      const [profileResult, browserResult, proxyResult, rulesResult] = await Promise.allSettled([
        fetchBrowserProfiles(),
        fetchSystemBrowsers(),
        fetchBrowserProxies(),
        fetchExternalURLRules(),
      ])
      if (aliveRef && !aliveRef.current) return
      if (profileResult.status !== 'fulfilled') {
        throw profileResult.reason
      }
      setProfiles(profileResult.value)
      setSystemBrowsers(browserResult.status === 'fulfilled' ? browserResult.value : [])
      setProxies(proxyResult.status === 'fulfilled' ? proxyResult.value : [])
      setRules(rulesResult.status === 'fulfilled' ? rulesResult.value : [])
    } catch (error: unknown) {
      if (aliveRef && !aliveRef.current) return
      setLoadError(extractErrorMessage(error, '加载浏览器实例列表失败'))
    } finally {
      if (!aliveRef || aliveRef.current) {
        setLoadingTargets(false)
      }
    }
  }, [])

  useEffect(() => {
    if (!currentUrl) return
    const aliveRef = { current: true }
    setQuery('')
    setSelectedIndex(0)
    setRememberDomain(false)
    setRulesExpanded(false)
    setCopiedUrl(false)
    void loadTargets(aliveRef)

    const focusTimer = window.setTimeout(() => {
      searchInputRef.current?.focus()
    }, 60)

    return () => {
      aliveRef.current = false
      window.clearTimeout(focusTimer)
    }
  }, [currentUrl, loadTargets])

  const shiftCurrentUrl = useCallback(() => {
    setUrlQueue((prev) => prev.slice(1))
  }, [])

  const clearAllUrls = useCallback(() => {
    if (submittingTargetKey) return
    setUrlQueue([])
  }, [submittingTargetKey])

  const filteredProfiles = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return profiles
    return profiles.filter((profile) => buildProfileSearchText(profile, proxies).includes(q))
  }, [profiles, proxies, query])

  const runningProfiles = useMemo(
    () => filteredProfiles.filter((profile) => profile.running),
    [filteredProfiles],
  )
  const stoppedProfiles = useMemo(
    () => filteredProfiles.filter((profile) => !profile.running),
    [filteredProfiles],
  )

  const filteredSystemBrowsers = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return systemBrowsers
    return systemBrowsers.filter((item) => item.name.toLowerCase().includes(q))
  }, [systemBrowsers, query])

  const candidates = useMemo<RouterCandidate[]>(() => {
    const list: RouterCandidate[] = []
    for (const profile of runningProfiles) {
      list.push({ kind: 'profile', key: `profile:${profile.profileId}`, profile })
    }
    for (const profile of stoppedProfiles) {
      list.push({ kind: 'profile', key: `profile:${profile.profileId}`, profile })
    }
    for (const browser of filteredSystemBrowsers) {
      list.push({ kind: 'system', key: `system:${browser.id}`, browser })
    }
    return list
  }, [runningProfiles, stoppedProfiles, filteredSystemBrowsers])

  const matchedRule = useMemo(() => {
    if (!host) return null
    const found = rules.find((rule) => rule.domain.toLowerCase() === host)
    if (!found) return null
    if (found.targetType === 'profile') {
      const profile = profiles.find((item) => item.profileId === found.targetId)
      if (!profile) return null
      return { rule: found, label: profile.profileName, target: { kind: 'profile' as const, profile } }
    }
    if (found.targetType === 'system') {
      const browser = systemBrowsers.find((item) => item.id === found.targetId)
      if (!browser) return null
      return { rule: found, label: browser.name, target: { kind: 'system' as const, browser } }
    }
    return null
  }, [host, profiles, rules, systemBrowsers])

  // 当命中域名规则且未输入搜索关键字时，默认高亮到该规则对应的候选行
  useEffect(() => {
    if (!matchedRule || query.trim() !== '') return
    const targetKey = matchedRule.rule.targetType === 'profile'
      ? `profile:${matchedRule.rule.targetId}`
      : `system:${matchedRule.rule.targetId}`
    const idx = candidates.findIndex((item) => item.key === targetKey)
    if (idx >= 0) {
      setSelectedIndex(idx)
    }
  }, [candidates, matchedRule, query])

  useEffect(() => {
    if (candidates.length === 0) {
      setSelectedIndex(0)
      return
    }
    if (selectedIndex >= candidates.length) {
      setSelectedIndex(0)
    }
  }, [candidates.length, selectedIndex])

  useEffect(() => {
    const active = candidates[selectedIndex]
    if (!active) return
    candidateRefs.current[active.key]?.scrollIntoView({ block: 'nearest' })
  }, [candidates, selectedIndex])

  const persistDomainRuleIfChecked = async (targetType: 'profile' | 'system', targetId: string) => {
    if (!rememberDomain || !host) return
    try {
      const updated = await saveExternalURLRule({
        domain: host,
        targetType,
        targetId,
        updatedAt: new Date().toISOString(),
      })
      setRules(updated)
    } catch (error: unknown) {
      toast.warning(`已打开链接，但保存域名规则失败：${extractErrorMessage(error, '未知错误')}`)
    }
  }

  const handleCopyUrl = async () => {
    if (!currentUrl) return
    try {
      await navigator.clipboard.writeText(currentUrl)
      setCopiedUrl(true)
      window.setTimeout(() => setCopiedUrl(false), 1500)
    } catch (error: unknown) {
      toast.error(`复制链接失败：${extractErrorMessage(error, '未知错误')}`, undefined, { title: '复制失败', persistent: false })
    }
  }

  const handleOpenInProfile = async (profile: BrowserProfile, skipPersist = false) => {
    if (!currentUrl || submittingTargetKey) return
    const key = `profile:${profile.profileId}`
    setSubmittingTargetKey(key)
    try {
      await openExternalURLInProfile(profile.profileId, currentUrl)
      if (!skipPersist) {
        await persistDomainRuleIfChecked('profile', profile.profileId)
      }
      toast.success(
        profile.running
          ? `已在「${profile.profileName}」当前会话中打开链接`
          : `已启动「${profile.profileName}」并打开链接`,
      )
      shiftCurrentUrl()
    } catch (error: unknown) {
      toast.error(`在「${profile.profileName}」打开链接失败：${extractErrorMessage(error, '未知错误')}`)
    } finally {
      setSubmittingTargetKey('')
    }
  }

  const handleOpenInSystemBrowser = async (browser: SystemBrowserOption, skipPersist = false) => {
    if (!currentUrl || submittingTargetKey) return
    const key = `system:${browser.id}`
    setSubmittingTargetKey(key)
    try {
      await openExternalURLInSystemBrowser(browser.id, currentUrl)
      if (!skipPersist) {
        await persistDomainRuleIfChecked('system', browser.id)
      }
      toast.success(`已交由 ${browser.name} 打开链接`)
      shiftCurrentUrl()
    } catch (error: unknown) {
      toast.error(`使用 ${browser.name} 打开链接失败：${extractErrorMessage(error, '未知错误')}`)
    } finally {
      setSubmittingTargetKey('')
    }
  }

  const handleDeleteRule = async (domain: string) => {
    try {
      const updated = await deleteExternalURLRule(domain)
      setRules(updated)
      toast.success(`已清除域名「${domain}」的打开规则`)
    } catch (error: unknown) {
      toast.error(`删除域名规则失败：${extractErrorMessage(error, '未知错误')}`)
    }
  }

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent.isComposing || isBusy) return
    if (event.key === 'ArrowDown') {
      if (candidates.length === 0) return
      event.preventDefault()
      setSelectedIndex((prev) => (prev + 1) % candidates.length)
      return
    }
    if (event.key === 'ArrowUp') {
      if (candidates.length === 0) return
      event.preventDefault()
      setSelectedIndex((prev) => (prev - 1 + candidates.length) % candidates.length)
      return
    }
    if (event.key === 'Enter') {
      if (
        event.target instanceof HTMLButtonElement
        && event.target.getAttribute('role') !== 'checkbox'
      ) {
        return
      }
      const target = candidates[selectedIndex]
      if (!target) return
      event.preventDefault()
      if (target.kind === 'profile') {
        void handleOpenInProfile(target.profile)
      } else {
        void handleOpenInSystemBrowser(target.browser)
      }
    }
  }

  const isBusy = submittingTargetKey !== ''

  const resolveRuleTargetLabel = (rule: ExternalURLRule): string => {
    if (rule.targetType === 'profile') {
      const p = profiles.find((item) => item.profileId === rule.targetId)
      return p ? `实例：${p.profileName}` : `实例：${rule.targetId}（已不存在）`
    }
    const b = systemBrowsers.find((item) => item.id === rule.targetId)
    return b ? `系统浏览器：${b.name}` : `系统浏览器：${rule.targetId}`
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!isBusy) shiftCurrentUrl()
      }}
      title="选择打开方式"
      size="md"
      height="min(600px, 84vh)"
      closable={!isBusy}
      subheader={(
        <div className="space-y-2.5" onKeyDown={handleKeyDown}>
          <div className="rounded-lg border border-[var(--color-border-muted)] bg-[var(--color-bg-primary)] p-3">
            <div className="flex items-center justify-between gap-2 mb-1">
              <div className="flex items-center gap-2 min-w-0">
                <Globe className="h-4 w-4 text-[var(--color-accent)] shrink-0" />
                <span className="text-sm font-medium text-[var(--color-text-primary)] truncate">
                  {host || '外部链接'}
                </span>
                {urlQueue.length > 1 && (
                  <Badge variant="info" size="sm">
                    待处理 1 / {urlQueue.length}
                  </Badge>
                )}
              </div>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => { void handleCopyUrl() }}
                disabled={isBusy}
              >
                {copiedUrl ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedUrl ? '已复制' : '复制'}
              </Button>
            </div>
            <p className="text-xs text-[var(--color-text-secondary)] break-all max-h-14 overflow-y-auto">
              {currentUrl}
            </p>
          </div>

          <Input
            ref={searchInputRef}
            leftIcon={<Search className="w-4 h-4" />}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setSelectedIndex(0)
            }}
            onClear={() => {
              setQuery('')
              setSelectedIndex(0)
            }}
            placeholder="搜索实例名称、标签或系统浏览器..."
            disabled={isBusy}
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            {host ? (
              <Checkbox
                checked={rememberDomain}
                onChange={setRememberDomain}
                disabled={isBusy}
                label={<span className="text-[12px]">记住域名「{host}」的打开方式</span>}
              />
            ) : (
              <span />
            )}
            {rules.length > 0 && (
              <button
                type="button"
                onClick={() => setRulesExpanded((prev) => !prev)}
                className="inline-flex items-center gap-1 text-[12px] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
              >
                <span>管理域名规则 ({rules.length})</span>
                {rulesExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>
            )}
          </div>
        </div>
      )}
      footer={
        <div className="flex items-center justify-between gap-3 w-full">
          {urlQueue.length > 1 ? (
            <Button
              variant="ghost"
              size="md"
              onClick={clearAllUrls}
              disabled={isBusy}
              className="text-[#DC2626] hover:bg-[#FEF2F2] hover:text-[#B91C1C]"
            >
              清空全部（{urlQueue.length}）
            </Button>
          ) : (
            <span className="text-[12px] text-[var(--color-text-muted)]">
              ↑/↓ 选择 · Enter 打开 · Esc 跳过
            </span>
          )}
          <div className="flex items-center gap-2.5 shrink-0">
            {urlQueue.length > 1 && (
              <span className="text-[12px] text-[var(--color-text-muted)]">↑/↓ · Enter · Esc</span>
            )}
            <Button variant="secondary" size="md" onClick={shiftCurrentUrl} disabled={isBusy}>
              取消
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4" onKeyDown={handleKeyDown}>
        {rulesExpanded && rules.length > 0 && (
          <div className="rounded-lg border border-[var(--color-border-muted)] bg-[var(--color-bg-primary)] p-2.5 space-y-1.5">
            <div className="text-xs font-medium text-[var(--color-text-secondary)] px-1">已记住的域名规则</div>
            <div className="max-h-36 overflow-y-auto divide-y divide-[var(--color-border-muted)]">
              {rules.map((rule) => (
                <div key={rule.domain} className="flex items-center justify-between gap-2 py-1.5 px-1 text-xs">
                  <div className="min-w-0">
                    <div className="font-mono-data font-medium text-[var(--color-text-primary)] truncate">{rule.domain}</div>
                    <div className="text-[var(--color-text-muted)] truncate">{resolveRuleTargetLabel(rule)}</div>
                  </div>
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`删除域名规则 ${rule.domain}`}
                    onClick={() => void handleDeleteRule(rule.domain)}
                    className="text-[#DC2626] hover:bg-[#FEF2F2] shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </Button>
                </div>
              ))}
            </div>
          </div>
        )}

        {matchedRule && (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-2.5">
            <div className="flex items-center gap-2 min-w-0">
              <BookmarkCheck className="w-4 h-4 text-[#2563EB] shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-medium text-[#1D4ED8] truncate">
                  默认命中记忆规则：{matchedRule.label}
                </div>
                <div className="text-[12px] text-[#1E40AF]/80 truncate">
                  按 Enter 或点击右侧按钮即可直接打开
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <Button
                size="sm"
                variant="secondary"
                disabled={isBusy}
                onClick={() => void handleDeleteRule(matchedRule.rule.domain)}
              >
                清除
              </Button>
              <Button
                size="sm"
                disabled={isBusy}
                onClick={() => {
                  if (matchedRule.target.kind === 'profile') {
                    void handleOpenInProfile(matchedRule.target.profile, true)
                  } else {
                    void handleOpenInSystemBrowser(matchedRule.target.browser, true)
                  }
                }}
              >
                立即打开
              </Button>
            </div>
          </div>
        )}

        {loadingTargets ? (
          <div className="flex items-center justify-center gap-2 py-12 text-sm text-[var(--color-text-muted)]">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>正在加载浏览器实例列表...</span>
          </div>
        ) : loadError ? (
          <div className="flex flex-col items-center justify-center gap-3 py-12 text-center">
            <AlertCircle className="w-8 h-8 text-[#DC2626]" />
            <div className="text-sm font-medium text-[var(--color-text-primary)]">加载可选浏览器失败</div>
            <p className="max-w-md text-xs text-[var(--color-text-muted)]">{loadError}</p>
            <Button size="sm" variant="secondary" onClick={() => void loadTargets()}>
              <RotateCcw className="w-3.5 h-3.5" />
              重试
            </Button>
          </div>
        ) : (
          <>
            {runningProfiles.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-xs font-medium text-[var(--color-text-muted)] px-1">
                  运行中的指纹实例（{runningProfiles.length}）
                </div>
                {runningProfiles.map((profile) => {
                  const key = `profile:${profile.profileId}`
                  const candidateIdx = candidates.findIndex((item) => item.key === key)
                  const selected = candidateIdx === selectedIndex
                  const marker = (profile.windowMarkerCode || '').trim().toUpperCase()
                  return (
                    <button
                      key={profile.profileId}
                      ref={(el) => { candidateRefs.current[key] = el }}
                      type="button"
                      disabled={isBusy}
                      onMouseEnter={() => { if (candidateIdx >= 0) setSelectedIndex(candidateIdx) }}
                      onClick={() => { void handleOpenInProfile(profile) }}
                      className={cn(
                        'w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg border transition-colors text-left disabled:opacity-60',
                        selected
                          ? 'border-[#2563EB] bg-[var(--color-bg-hover)]'
                          : 'border-[var(--color-border-muted)] bg-[var(--color-bg-surface)] hover:border-[var(--color-border-default)] hover:bg-[var(--color-bg-row-hover)]',
                      )}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {marker ? (
                          <span className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-[var(--color-accent)]/15 text-[var(--color-accent)] text-xs font-semibold shrink-0">
                            {marker}
                          </span>
                        ) : (
                          <span className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-[var(--color-success)]/15 text-[var(--color-success)] text-xs font-semibold shrink-0">
                            开
                          </span>
                        )}
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-medium text-[var(--color-text-primary)] truncate">
                              {profile.profileName}
                            </span>
                            <Badge variant="success" size="sm" dot>运行中</Badge>
                          </div>
                          <div className="text-xs text-[var(--color-text-muted)] truncate">
                            {formatProfileProxySummary(profile, proxies)}
                          </div>
                        </div>
                      </div>
                      <span className="text-xs text-[var(--color-accent)] shrink-0">
                        {submittingTargetKey === key ? '打开中...' : '当前窗口打开'}
                      </span>
                    </button>
                  )
                })}
              </div>
            )}

            {stoppedProfiles.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-xs font-medium text-[var(--color-text-muted)] px-1">
                  未运行的指纹实例（{stoppedProfiles.length}）
                </div>
                {stoppedProfiles.map((profile) => {
                  const key = `profile:${profile.profileId}`
                  const candidateIdx = candidates.findIndex((item) => item.key === key)
                  const selected = candidateIdx === selectedIndex
                  return (
                    <button
                      key={profile.profileId}
                      ref={(el) => { candidateRefs.current[key] = el }}
                      type="button"
                      disabled={isBusy}
                      onMouseEnter={() => { if (candidateIdx >= 0) setSelectedIndex(candidateIdx) }}
                      onClick={() => { void handleOpenInProfile(profile) }}
                      className={cn(
                        'w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg border transition-colors text-left disabled:opacity-60',
                        selected
                          ? 'border-[#2563EB] bg-[var(--color-bg-hover)]'
                          : 'border-[var(--color-border-muted)] bg-[var(--color-bg-surface)] hover:border-[var(--color-border-default)] hover:bg-[var(--color-bg-row-hover)]',
                      )}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-[var(--color-bg-muted)] text-[var(--color-text-muted)] shrink-0">
                          <Play className="w-3.5 h-3.5" />
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-medium text-[var(--color-text-primary)] truncate">
                              {profile.profileName}
                            </span>
                            <Badge variant="stopped" size="sm" dot>已停止</Badge>
                            {profile.tags?.slice(0, 2).map((tag) => (
                              <Badge key={tag} variant="default" size="sm">{tag}</Badge>
                            ))}
                          </div>
                          <div className="text-xs text-[var(--color-text-muted)] truncate">
                            {formatProfileProxySummary(profile, proxies)}
                          </div>
                        </div>
                      </div>
                      <span className="text-xs text-[var(--color-text-secondary)] shrink-0">
                        {submittingTargetKey === key ? '启动中...' : '启动并打开'}
                      </span>
                    </button>
                  )
                })}
              </div>
            )}

            {filteredSystemBrowsers.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-xs font-medium text-[var(--color-text-muted)] px-1">
                  本机其他浏览器（{filteredSystemBrowsers.length}）
                </div>
                {filteredSystemBrowsers.map((browser) => {
                  const key = `system:${browser.id}`
                  const candidateIdx = candidates.findIndex((item) => item.key === key)
                  const selected = candidateIdx === selectedIndex
                  return (
                    <button
                      key={browser.id}
                      ref={(el) => { candidateRefs.current[key] = el }}
                      type="button"
                      disabled={isBusy}
                      onMouseEnter={() => { if (candidateIdx >= 0) setSelectedIndex(candidateIdx) }}
                      onClick={() => { void handleOpenInSystemBrowser(browser) }}
                      className={cn(
                        'w-full flex items-center justify-between gap-3 px-3 py-2 rounded-lg border transition-colors text-left disabled:opacity-60',
                        selected
                          ? 'border-[#2563EB] bg-[var(--color-bg-hover)]'
                          : 'border-[var(--color-border-muted)] bg-[var(--color-bg-surface)] hover:border-[var(--color-border-default)] hover:bg-[var(--color-bg-row-hover)]',
                      )}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <ExternalLink className="w-4 h-4 text-[var(--color-text-muted)] shrink-0" />
                        <span className="text-sm text-[var(--color-text-primary)] truncate">
                          {browser.name}
                        </span>
                      </div>
                      <span className="text-xs text-[var(--color-text-muted)] shrink-0">
                        {submittingTargetKey === key ? '正在唤起...' : '回退打开'}
                      </span>
                    </button>
                  )
                })}
              </div>
            )}

            {runningProfiles.length === 0 &&
              stoppedProfiles.length === 0 &&
              filteredSystemBrowsers.length === 0 && (
                <div className="py-8 text-center text-sm text-[var(--color-text-muted)]">
                  没有匹配的浏览器实例或系统浏览器
                </div>
              )}
          </>
        )}
      </div>
    </Modal>
  )
}
