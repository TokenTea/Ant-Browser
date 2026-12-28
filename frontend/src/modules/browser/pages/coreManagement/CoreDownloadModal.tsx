import type { Dispatch, SetStateAction } from 'react'
import { Button, FormItem, Input, Modal, Progress, Select, toast } from '../../../../shared/components'
import { BrowserOpenURL } from '../../../../wailsjs/runtime/runtime'
import type { BrowserProxy } from '../../types'
import type { CoreDownloadForm, CoreDownloadProgress, CoreDownloadSource } from '../coreManagement.types'
import { getCoreDownloadSourceInfo } from './coreDownloadRecommendation'
import type { CoreDownloadRecommendation } from './coreDownloadRecommendation'

interface CoreDownloadModalProps {
  open: boolean
  form: CoreDownloadForm
  progress: CoreDownloadProgress | null
  recommendation: CoreDownloadRecommendation | null
  recommendationLoading: boolean
  recommendationError: string
  proxies: BrowserProxy[]
  setForm: Dispatch<SetStateAction<CoreDownloadForm>>
  setProgress: Dispatch<SetStateAction<CoreDownloadProgress | null>>
  onSourceChange: (source: CoreDownloadSource) => void
  onRefreshRecommendation: () => void
  onClose: () => void
  onStart: () => void
}

export function CoreDownloadModal({
  open,
  form,
  progress,
  recommendation,
  recommendationLoading,
  recommendationError,
  proxies,
  setForm,
  setProgress,
  onSourceChange,
  onRefreshRecommendation,
  onClose,
  onStart,
}: CoreDownloadModalProps) {
  const downloading = progress !== null && progress.phase !== 'error' && progress.phase !== 'done'
  const isRedownload = form.mode === 'redownload'
  const sourceInfo = getCoreDownloadSourceInfo(form.source)

  const handleClose = () => {
    if (progress && progress.phase !== 'done' && progress.phase !== 'error') {
      toast.warning('正在下载中，请稍候...')
      return
    }
    onClose()
    setProgress(null)
  }

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title={isRedownload ? '重新下载内核' : '下载内核'}
      size="md"
      minHeight="480px"
      closable={!downloading}
      footer={
        <>
          <Button variant="secondary" onClick={handleClose} disabled={downloading}>取消</Button>
          <Button onClick={onStart} loading={downloading}>{isRedownload ? '开始重新下载' : '开始下载'}</Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormItem label="内核来源">
          <Select
            value={form.source}
            onValueChange={value => onSourceChange(value as CoreDownloadSource)}
            disabled={downloading || isRedownload}
          >
            <option value="aliasmode-chromium">Aliasmode Chromium（主力推荐）</option>
            <option value="fingerprint-chromium">Fingerprint Chromium（传统兼容 · 严格 Cloudflare 验证站点易循环）</option>
          </Select>
        </FormItem>

        {form.source === 'aliasmode-chromium' ? (
          <div className="rounded-[6px] border border-[#2563EB]/25 bg-[#EFF6FF] px-3 py-2 text-xs leading-5 text-[#1D4ED8]">
            主力推荐内核：对 Cloudflare Turnstile 等人机验证兼容性更好；按指纹种子统一生成一致的设备特征，并支持语音与字体隔离。
          </div>
        ) : (
          <div className="rounded-[6px] border border-[#D97706]/30 bg-[#FFFBEB] px-3 py-2 text-xs leading-5 text-[#92400E]">
            传统兼容内核（148）：严格 Cloudflare 验证站点易出现循环校验，建议切换 Aliasmode 或 Vanilla（本机 Chrome / Edge）。
          </div>
        )}

        <FormItem label="内核名称" required>
          <Input
            value={form.name}
            onChange={e => setForm(prev => ({ ...prev, name: e.target.value }))}
            placeholder={recommendation?.namePlaceholder || sourceInfo.namePlaceholder}
            disabled={downloading || isRedownload}
          />
          {!isRedownload && (
            <p className="text-xs text-[var(--color-text-muted)] mt-1">该名称将同时作为数据存放的子文件夹名。</p>
          )}
        </FormItem>

        {isRedownload && (
          <div className="rounded-lg border border-[var(--color-warning)]/40 bg-[var(--color-warning)]/10 p-3 text-xs leading-5 text-[var(--color-warning)]">
            重新下载会在校验新压缩包可用后替换当前内核目录；替换失败会自动恢复旧目录。正在使用该内核的实例请先停止。
          </div>
        )}

        <FormItem label="下载地址" required>
          <Input
            value={form.url}
            onChange={e => setForm(prev => ({ ...prev, url: e.target.value }))}
            placeholder={recommendationLoading ? '正在匹配当前系统的推荐版本...' : 'https://github.com/.../chromium.zip'}
            disabled={downloading}
          />
          <div className="text-xs text-[var(--color-text-muted)] mt-2 flex items-center justify-between gap-3 bg-[var(--color-bg-muted)] p-2 rounded">
            <span className="min-w-0 truncate">
              {recommendation
                ? `已按 ${recommendation.target.label} 推荐：${recommendation.assetName}${recommendation.isPrerelease ? '（预发布）' : ''}`
                : recommendationLoading
                  ? '正在按当前环境获取推荐地址...'
                  : recommendationError || '未获取到当前环境推荐地址，请前往 Releases 页面复制'}
            </span>
            <div className="flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => { if (recommendation) setForm(prev => ({ ...prev, url: recommendation.downloadUrl })) }}
                className="text-[var(--color-accent)] hover:underline cursor-pointer font-medium disabled:opacity-40 disabled:cursor-not-allowed disabled:no-underline"
                disabled={downloading || recommendationLoading || !recommendation}
              >
                使用推荐
              </button>
              <button
                type="button"
                onClick={onRefreshRecommendation}
                className="text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:underline cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:no-underline"
                disabled={downloading || recommendationLoading}
              >
                {recommendation || recommendationLoading ? '刷新' : '重试'}
              </button>
              <button
                type="button"
                onClick={() => BrowserOpenURL(recommendation?.releasesUrl || sourceInfo.releasesUrl)}
                className="text-[var(--color-accent)] hover:underline cursor-pointer font-medium"
              >
                打开 Releases
              </button>
            </div>
          </div>
        </FormItem>

        <FormItem label="下载代理设置">
          <Select
            value={form.proxyMode}
            onChange={e => {
              const mode = e.target.value
              setForm(prev => ({
                ...prev,
                proxyMode: mode,
                proxyId: mode === 'custom' && proxies.length > 0 ? proxies[0].proxyId : '',
              }))
            }}
            disabled={downloading}
          >
            <option value="system">跟随系统全局代理</option>
            <option value="direct">直连模式 (不使用代理)</option>
            {proxies.length > 0 && <option value="custom">指定应用代理配置...</option>}
          </Select>
        </FormItem>

        {form.proxyMode === 'custom' && (
          <FormItem label="选择代理池节点" required>
            <Select
              value={form.proxyId}
              onChange={e => setForm(prev => ({ ...prev, proxyId: e.target.value }))}
              disabled={downloading}
            >
              {proxies.map(proxy => (
                <option key={proxy.proxyId} value={proxy.proxyId}>
                  {proxy.proxyName || proxy.proxyId}
                  {typeof proxy.lastLatencyMs === 'number' && proxy.lastLatencyMs > 0 ? ` · ${proxy.lastLatencyMs}ms` : ''}
                </option>
              ))}
            </Select>
          </FormItem>
        )}

        {progress && (
          <div className="mt-4 p-4 border border-[var(--color-border-muted)] rounded-lg bg-[var(--color-bg-primary)] space-y-2">
            <div className="flex justify-between text-sm">
              <span className="font-medium text-[var(--color-text-primary)]">{progress.message}</span>
            </div>
            <Progress
              percent={progress.progress}
              status={progress.phase === 'error' ? 'error' : progress.phase === 'done' ? 'success' : 'normal'}
              size="md"
            />
          </div>
        )}
      </div>
    </Modal>
  )
}
