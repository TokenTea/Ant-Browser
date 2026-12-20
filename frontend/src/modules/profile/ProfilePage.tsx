import {
  Github,
  Mail,
  Globe,
  BookOpen,
  MessageSquare,
  Coffee,
  ExternalLink,
  RefreshCw,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import logoImage from '../../resources/images/logo.png'
import { Badge, Button, Card, PageHeader, toast } from '../../shared/components'
import { openExternalURL } from '../../shared/utils/externalUrl'
import { useLayoutStore } from '../../store/layoutStore'
import {
  createDefaultProfilePageData,
  loadCurrentAppVersion,
  loadProfilePageData,
} from './api'
import type { IconKey, ProfilePageData } from './types'
import { resolveUpdateError } from './updateErrors'

const ICON_MAP = {
  'book-open': BookOpen,
  globe: Globe,
  'message-square': MessageSquare,
  github: Github,
  mail: Mail,
  'external-link': ExternalLink,
}

const CHANNEL_ICON_CLASS: Partial<Record<IconKey, string>> = {
  'book-open': 'text-[#1e80ff]',
  globe: 'text-[#0f766e]',
  'message-square': 'text-[#16a34a]',
  github: 'text-[var(--color-text-primary)]',
  mail: 'text-[var(--color-accent)]',
}

export function ProfilePage() {
  const [pageData, setPageData] = useState<ProfilePageData>(() => createDefaultProfilePageData())
  const [appVersion, setAppVersion] = useState('')
  const appUpdateAvailable = useLayoutStore((state) => state.appUpdateAvailable)
  const setActiveGlobalModal = useLayoutStore((state) => state.setActiveGlobalModal)

  useEffect(() => {
    let active = true

    const syncProfile = async () => {
      try {
        const data = await loadProfilePageData()
        if (!active) return
        setPageData(data)
      } catch (error: unknown) {
        if (!active) return
        console.warn('加载关于信息失败:', error)
        toast.error(resolveUpdateError(error, '加载关于信息失败'))
      }
    }

    void syncProfile()

    void loadCurrentAppVersion()
      .then((version) => {
        if (active) setAppVersion(version)
      })
      .catch((error: unknown) => {
        console.warn('读取当前应用版本失败:', error)
        if (active) setAppVersion('')
      })

    return () => {
      active = false
    }
  }, [])

  const openExternal = (url: string) => {
    openExternalURL(url)
  }

  const authorInfo = pageData.author
  const projectInfo = pageData.project

  return (
    <div className="w-full max-w-[1440px] space-y-5 animate-fade-in">
      <PageHeader title="关于" />
      <Card padding="lg">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="flex min-w-0 flex-col gap-4 sm:flex-row sm:items-start">
            <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full text-[22px] font-bold tracking-tight text-white">
              <img
                src={logoImage}
                alt={authorInfo.name}
                className="h-full w-full object-contain"
                onError={(e) => {
                  e.currentTarget.style.display = 'none'
                  e.currentTarget.parentElement?.classList.add('fallback-logo')
                }}
              />
              <span className="hidden fallback-content">{authorInfo.initial}</span>
            </div>

            <div className="min-w-0 space-y-2.5">
              <div className="space-y-0.5">
                <h2 className="text-[18px] font-semibold leading-tight tracking-tight text-[var(--color-text-primary)]">
                  {authorInfo.name}
                </h2>
                <p className="text-[13px] text-[var(--color-text-muted)]">{authorInfo.title}</p>
              </div>

              <p className="max-w-3xl text-[13px] leading-relaxed text-[var(--color-text-secondary)]">
                {authorInfo.bio}
              </p>

              {authorInfo.website ? (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[12px] text-[var(--color-text-muted)]">
                  <button
                    type="button"
                    className="inline-flex items-center gap-1.5 text-[var(--color-text-primary)] transition-colors hover:text-[#2563EB]"
                    onClick={() => openExternal(authorInfo.website)}
                  >
                    <Globe className="h-3.5 w-3.5" />
                    {stripProtocol(authorInfo.website)}
                  </button>
                </div>
              ) : null}
            </div>
          </div>

          <div className="flex flex-wrap gap-2 lg:justify-end">
            {authorInfo.github ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => openExternal(authorInfo.github)}
              >
                <Github className="h-3.5 w-3.5" />
                GitHub
              </Button>
            ) : null}
          </div>
        </div>
      </Card>

      <div className="grid gap-3 grid-cols-1 md:grid-cols-2 xl:grid-cols-3">
        {authorInfo.channels.map((channel) => {
          const Icon = getIcon(channel.icon)
          const iconClassName = CHANNEL_ICON_CLASS[channel.icon || 'globe'] || 'text-[var(--color-text-primary)]'
          const content = (
            <Card
              className="h-full border-[var(--color-border-muted)] transition-colors duration-150 hover:border-[var(--color-border-default)]"
              padding="md"
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[var(--color-bg-elevated)]">
                    <Icon className={`h-4 w-4 ${iconClassName}`} />
                  </div>
                  <div className="min-w-0 flex-1 space-y-0.5 text-left">
                    <p className="truncate text-[15px] font-semibold leading-tight text-[var(--color-text-primary)]">
                      {channel.name}
                    </p>
                    <p className="text-[12px] text-[var(--color-text-muted)]">{channel.description}</p>
                    <p className="truncate font-mono-data text-[12px] text-[var(--color-text-secondary)]" title={channel.detail}>{channel.detail}</p>
                  </div>
                </div>
                {channel.href ? <ExternalLink className="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" /> : null}
              </div>
            </Card>
          )

          if (!channel.href) {
            return <div key={channel.name} className="h-full">{content}</div>
          }

          return (
            <button
              key={channel.name}
              type="button"
              onClick={() => openExternal(channel.href!)}
              className="block h-full w-full text-left"
            >
              {content}
            </button>
          )
        })}
      </div>

      <Card
        title="关于本项目"
        actions={<Coffee className="h-4 w-4 text-[var(--color-text-muted)]" />}
        padding="lg"
      >
        <div className="space-y-4 text-[14px] leading-6 text-[var(--color-text-secondary)]">
          <div className="flex flex-col gap-3 border-b border-[var(--color-border-muted)] pb-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span className="font-mono-data font-semibold text-[var(--color-text-primary)]">
                当前版本 {appVersion ? `v${appVersion}` : '未知'}
              </span>
              {appUpdateAvailable ? (
                <Badge variant="info" size="sm" dot>有可用更新</Badge>
              ) : null}
            </div>
            <div className="flex flex-wrap gap-2 sm:justify-end">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setActiveGlobalModal('update_check')}
              >
                <RefreshCw className="h-4 w-4" />
                检查更新
              </Button>
            </div>
          </div>
          <p>
            <Badge className="mr-1.5">{projectInfo.introBadge}</Badge>
            {projectInfo.introText}
          </p>
          <div className="flex flex-wrap gap-1.5">
            {projectInfo.techStack.map((item) => (
              <Badge key={item}>
                {item}
              </Badge>
            ))}
          </div>
          <p>{projectInfo.description}</p>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {projectInfo.actions.map((action) => {
              const Icon = getIcon(action.icon)
              return (
                <Button
                  key={action.label}
                  variant="secondary"
                  size="sm"
                  onClick={() => openExternal(action.href)}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {action.label}
                  <ExternalLink className="h-3 w-3" />
                </Button>
              )
            })}
          </div>
        </div>
      </Card>
    </div>
  )
}

function getIcon(icon?: IconKey) {
  return ICON_MAP[icon || 'globe'] || Globe
}

function stripProtocol(value: string): string {
  return value.replace(/^https?:\/\//, '').replace(/\/$/, '')
}
