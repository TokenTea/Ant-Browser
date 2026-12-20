import { useEffect, useState, type ReactNode } from 'react'
import { ChevronDown, ChevronUp, HelpCircle, RefreshCw } from 'lucide-react'
import { Button, Combobox, ConfirmModal, FormItem, Input, Modal, Select, Switch, Textarea, Tooltip } from '../../../shared/components'
import type { CoreEngineType } from '../types'
import {
  type FingerprintConfig,
  FINGERPRINT_PRESETS,
  PRESET_RESOLUTIONS,
  buildAcceptLanguage,
  buildFingerprintConfigFromPersona,
  buildFingerprintConfigFromPreset,
  deserialize,
  getSystemTimezone,
  randomFingerprintSeed,
  serialize,
  validateFingerprintArgs,
} from '../utils/fingerprintSerializer'
import { FINGERPRINT_PERSONAS } from '../utils/fingerprintCapabilities'

interface FingerprintPanelProps {
  value: string[]
  onChange: (args: string[]) => void
  engineType?: CoreEngineType | string
}

const BRAND_OPTIONS = [
  { value: '', label: '不设置' },
  { value: 'Chrome', label: 'Chrome' },
  { value: 'Edge', label: 'Edge' },
  { value: 'Opera', label: 'Opera' },
  { value: 'Vivaldi', label: 'Vivaldi' },
]

const PLATFORM_OPTIONS = [
  { value: '', label: '不设置' },
  { value: 'windows', label: 'Windows' },
  { value: 'macos', label: 'macOS' },
  { value: 'linux', label: 'Linux' },
]

const LANG_OPTIONS = [
  { value: '', label: '不设置' },
  { value: 'zh-CN', label: '中文 (zh-CN)' },
  { value: 'zh-HK', label: '繁體中文香港 (zh-HK)' },
  { value: 'zh-TW', label: '繁體中文台灣 (zh-TW)' },
  { value: 'en-US', label: 'English US (en-US)' },
  { value: 'en-GB', label: 'English UK (en-GB)' },
  { value: 'en-CA', label: 'English Canada (en-CA)' },
  { value: 'en-AU', label: 'English Australia (en-AU)' },
  { value: 'en-SG', label: 'English Singapore (en-SG)' },
  { value: 'en-IN', label: 'English India (en-IN)' },
  { value: 'ja-JP', label: '日本語 (ja-JP)' },
  { value: 'ko-KR', label: '한국어 (ko-KR)' },
  { value: 'fr-FR', label: 'Français (fr-FR)' },
  { value: 'de-DE', label: 'Deutsch (de-DE)' },
  { value: 'nl-NL', label: 'Nederlands (nl-NL)' },
  { value: 'ru-RU', label: 'Русский (ru-RU)' },
  { value: 'pt-BR', label: 'Português Brasil (pt-BR)' },
]

const BRAND_VERSION_OPTIONS = [
  { value: '144.0.7559.132', label: '144.0.7559.132' },
  { value: '143.0.7499.10', label: '143.0.7499.10' },
  { value: '148.0.7778.215', label: '148.0.7778.215' },
]

const PLATFORM_VERSION_OPTIONS = [
  { value: '10.0.0', label: 'Windows 10 / 10.0.0' },
  { value: '13.0.0', label: 'Windows 11 / 13.0.0' },
  { value: '14.0.0', label: 'macOS 14 / 14.0.0' },
  { value: '15.2.0', label: 'macOS 15.2 / 15.2.0' },
  { value: '15.6.0', label: 'macOS 15.6 / 15.6.0' },
]

const ACCEPT_LANG_OPTIONS = LANG_OPTIONS
  .filter(option => option.value)
  .map(option => ({ value: buildAcceptLanguage(option.value), label: buildAcceptLanguage(option.value) }))

const TIMEZONE_OPTIONS = [
  { value: '', label: '不设置' },
  { value: 'system', label: '跟随系统时区' },
  { value: 'Asia/Shanghai', label: 'Asia/Shanghai (UTC+8)' },
  { value: 'Asia/Tokyo', label: 'Asia/Tokyo (UTC+9)' },
  { value: 'Asia/Seoul', label: 'Asia/Seoul (UTC+9)' },
  { value: 'Asia/Singapore', label: 'Asia/Singapore (UTC+8)' },
  { value: 'Asia/Hong_Kong', label: 'Asia/Hong_Kong (UTC+8)' },
  { value: 'Asia/Taipei', label: 'Asia/Taipei (UTC+8)' },
  { value: 'Asia/Dubai', label: 'Asia/Dubai (UTC+4)' },
  { value: 'Asia/Kolkata', label: 'Asia/Kolkata (UTC+5:30)' },
  { value: 'America/New_York', label: 'America/New_York (UTC-5)' },
  { value: 'America/Los_Angeles', label: 'America/Los_Angeles (UTC-8)' },
  { value: 'America/Chicago', label: 'America/Chicago (UTC-6)' },
  { value: 'America/Denver', label: 'America/Denver (UTC-7)' },
  { value: 'America/Toronto', label: 'America/Toronto (UTC-5)' },
  { value: 'America/Vancouver', label: 'America/Vancouver (UTC-8)' },
  { value: 'America/Phoenix', label: 'America/Phoenix (UTC-7)' },
  { value: 'America/Sao_Paulo', label: 'America/Sao_Paulo (UTC-3)' },
  { value: 'Europe/London', label: 'Europe/London (UTC+0)' },
  { value: 'Europe/Paris', label: 'Europe/Paris (UTC+1)' },
  { value: 'Europe/Berlin', label: 'Europe/Berlin (UTC+1)' },
  { value: 'Europe/Amsterdam', label: 'Europe/Amsterdam (UTC+1)' },
  { value: 'Europe/Moscow', label: 'Europe/Moscow (UTC+3)' },
  { value: 'Australia/Sydney', label: 'Australia/Sydney (UTC+10)' },
  { value: 'Australia/Melbourne', label: 'Australia/Melbourne (UTC+10)' },
  { value: 'Australia/Perth', label: 'Australia/Perth (UTC+8)' },
  { value: 'Pacific/Auckland', label: 'Pacific/Auckland (UTC+12)' },
]

function formatTimezoneOffset(timezone: string): string {
  const resolvedTimezone = timezone === 'system' ? getSystemTimezone() : timezone
  if (!resolvedTimezone) return ''
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: resolvedTimezone,
      timeZoneName: 'shortOffset',
    }).formatToParts(new Date())
    const offset = parts.find(part => part.type === 'timeZoneName')?.value || ''
    if (offset === 'GMT') return 'UTC'
    const match = offset.match(/^GMT([+-])(\d{1,2})(?::(\d{2}))?$/)
    if (!match) return offset.replace(/^GMT/, 'UTC')
    return `UTC${match[1]}${match[2].padStart(2, '0')}:${match[3] || '00'}`
  } catch {
    return ''
  }
}

function formatTimezoneOptionLabel(option: { value: string; label: string }, engineType?: CoreEngineType | string): string {
  if (option.value === '') return option.label
  if (option.value === 'system') {
    if (engineType === 'aliasmode-chromium') {
      return '跟随系统时区（不锁定固定时区，Aliasmode 下不传递时区参数）'
    }
    if (engineType === 'vanilla-chromium') {
      return '跟随系统时区（原生模式继承宿主机时区）'
    }
    const systemTimezone = getSystemTimezone()
    const offset = formatTimezoneOffset('system')
    return `跟随系统时区（不锁定目标时区，当前宿主: ${systemTimezone}${offset ? `, ${offset}` : ''}）`
  }
  const offset = formatTimezoneOffset(option.value)
  return offset ? `${option.value} (${offset})` : option.value
}

const RESOLUTION_OPTIONS = [
  { value: '', label: '不设置' },
  ...PRESET_RESOLUTIONS.map(r => ({ value: r, label: r })),
  { value: 'custom', label: '自定义...' },
]

const HARDWARE_CONCURRENCY_OPTIONS = [
  { value: '', label: '不设置' },
  { value: '8', label: '8 个逻辑处理器' },
  { value: '12', label: '12 个逻辑处理器' },
  { value: '16', label: '16 个逻辑处理器' },
  { value: '24', label: '24 个逻辑处理器' },
  { value: '32', label: '32 个逻辑处理器' },
]

const WEBRTC_OPTIONS = [
  { value: '', label: '不设置' },
  { value: 'disable_non_proxied_udp', label: '禁用非代理 UDP' },
  { value: 'default_public_interface_only', label: '仅公网接口' },
  { value: 'default_public_and_private_interfaces', label: '公网+私网接口' },
]

const WEBRTC_UDP_OPTIONS = [
  { value: '', label: '默认（由 WebRTC 策略推导）' },
  { value: 'block', label: 'block（阻止非代理 UDP）' },
  { value: 'proxy', label: 'proxy（强制经 SOCKS5 代理）' },
  { value: 'direct', label: 'direct（允许直连）' },
  { value: 'allow', label: 'allow（放行 UDP）' },
]

const NOISE_OPTIONS = [
  { value: '', label: '默认（不注入噪声开关）' },
  { value: '0', label: '显式关闭' },
  { value: '1', label: '显式开启' },
]

const SPOOFING_OPTIONS = [
  { value: 'font', label: '字体' },
  { value: 'audio', label: '音频' },
  { value: 'canvas', label: 'Canvas' },
  { value: 'clientrects', label: 'ClientRects' },
  { value: 'gpu', label: 'GPU' },
]

const PRESET_OPTIONS = [
  { value: '', label: '选择预设...' },
  ...FINGERPRINT_PRESETS.map(p => ({ value: p.id, label: p.name })),
]

const PERSONA_OPTIONS = [
  { value: '', label: '选择高级画像...' },
  ...FINGERPRINT_PERSONAS.map(item => ({ value: item.id, label: item.name })),
]

const ADVANCED_ARG_HELP_ROWS = [
  { arg: '--fingerprint=<seed>', usage: '统一指纹种子；留空时启动按实例 ID 补稳定种子', example: '--fingerprint=123456' },
  { arg: '--fingerprint-brand=<brand>', usage: '浏览器品牌；影响 UA / UA-CH 品牌口径', example: '--fingerprint-brand=Chrome' },
  { arg: '--fingerprint-brand-version=<version>', usage: '浏览器版本；完整版本优先，检测时 UA 降级按主版本口径匹配', example: '--fingerprint-brand-version=144.0.7559.132' },
  { arg: '--fingerprint-platform=<platform>', usage: '系统平台画像；支持 windows、macos、linux', example: '--fingerprint-platform=windows' },
  { arg: '--fingerprint-platform-version=<version>', usage: '系统版本；检测时按 UA / UA-CH 可见版本前缀匹配', example: '--fingerprint-platform-version=10.0.0' },
  { arg: '--lang=<locale>', usage: '主语言；同时会补默认 Accept-Language（Aliasmode 下自动映射为 --fingerprint-locale）', example: '--lang=ja-JP' },
  { arg: '--accept-lang=<list>', usage: '语言列表；逗号分隔，按 navigator.languages 前缀比对', example: '--accept-lang=ja-JP,ja' },
  { arg: '--timezone=<iana>', usage: '时区；使用 IANA 时区名或 system（保持 system 不固化宿主时区；Aliasmode 下 system 会被忽略）', example: '--timezone=Asia/Tokyo' },
  { arg: '--fingerprint-locale=<locale>', usage: 'Aliasmode 原生区域语言开关；控制语言、TTS 语音包及系统字体隔离', example: '--fingerprint-locale=en-US' },
  { arg: '--fingerprint-timezone=<iana>', usage: 'Aliasmode 原生时区开关；传 system/local 或空值时不向内核传递', example: '--fingerprint-timezone=America/New_York' },
  { arg: '--window-size=<w,h>', usage: '启动窗口外框尺寸；检测比对 outerWidth/outerHeight', example: '--window-size=1600,900' },
  { arg: '--fingerprint-hardware-concurrency=<n>', usage: '逻辑处理器数；1 到 128 的整数', example: '--fingerprint-hardware-concurrency=8' },
  { arg: '--disable-non-proxied-udp', usage: 'WebRTC 防泄漏；禁用非代理 UDP（Aliasmode 下自动映射为 --fingerprint-webrtc-udp=block）', example: '--disable-non-proxied-udp' },
  { arg: '--force-webrtc-ip-handling-policy=<policy>', usage: 'WebRTC 策略；控制公私网 IP 暴露（旧参数 --webrtc-ip-handling-policy 会自动转换）', example: '--force-webrtc-ip-handling-policy=disable_non_proxied_udp' },
  { arg: '--fingerprint-webrtc-udp=<mode>', usage: 'Aliasmode 原生 WebRTC UDP 策略；可选 block / proxy / direct / allow（显式配置优先）', example: '--fingerprint-webrtc-udp=proxy' },
  { arg: '--fingerprinting-canvas-image-data-noise', usage: '可选启用 Canvas ImageData 噪声；默认不注入（由 --fingerprint 种子统一派生）', example: '--fingerprinting-canvas-image-data-noise' },
  { arg: '--fingerprinting-client-rects-noise', usage: '旧版 ClientRects 噪声；144+ 内核叠加 --fingerprint 会导致 getClientRects() 畸变，启动时自动剥离', example: '--fingerprinting-client-rects-noise' },
  { arg: '--disable-spoofing=<items>', usage: '禁用指定伪装项；可选 font、audio、canvas、clientrects、gpu（Aliasmode 将 gpu 转为 --fingerprint-gpu-host）', example: '--disable-spoofing=font,audio' },
  { arg: '--fingerprint-gpu-host', usage: 'Aliasmode 原生 GPU 透传开关；直接透传宿主机真实显卡，保持 WebGL 与 WebGPU 一致', example: '--fingerprint-gpu-host' },
]

interface EditableOptionInputProps {
  value: string
  onChange: (value: string) => void
  options: { value: string; label: string }[]
  placeholder?: string
}

interface FingerprintSectionProps {
  title: string
  subtitle?: string
  children: ReactNode
}

function FingerprintSection({ title, subtitle, children }: FingerprintSectionProps) {
  return (
    <section className="pt-5 border-t border-[var(--color-border-muted)] first:pt-0 first:border-t-0 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
        <h4 className="text-[13px] font-semibold text-[var(--color-text-primary)]">{title}</h4>
        {subtitle && <span className="text-xs text-[var(--color-text-muted)]">{subtitle}</span>}
      </div>
      {children}
    </section>
  )
}

function cloneFingerprintConfig(cfg: FingerprintConfig): FingerprintConfig {
  return {
    ...cfg,
    ...(cfg.disableSpoofing ? { disableSpoofing: [...cfg.disableSpoofing] } : {}),
    ...(cfg.unknownArgs ? { unknownArgs: [...cfg.unknownArgs] } : {}),
  }
}

function EditableOptionInput({ value, onChange, options, placeholder }: EditableOptionInputProps) {
  return (
    <Combobox
      value={value}
      onChange={onChange}
      options={options}
      placeholder={placeholder}
    />
  )
}

export function FingerprintPanel({ value, onChange, engineType }: FingerprintPanelProps) {
  const [config, setConfig] = useState<FingerprintConfig>(() => cloneFingerprintConfig(deserialize(value || [])))
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [advancedHelpOpen, setAdvancedHelpOpen] = useState(false)
  const [confirmSeedOpen, setConfirmSeedOpen] = useState(false)
  const [ignoredAliasOpen, setIgnoredAliasOpen] = useState(false)

  const valueKey = (value || []).map(item => item.trim()).join('\n')

  useEffect(() => {
    setConfig(cloneFingerprintConfig(deserialize(value || [])))
  }, [valueKey])

  const update = (patch: Partial<FingerprintConfig>) => {
    const next = cloneFingerprintConfig({ ...config, ...patch })
    setConfig(next)
    onChange(serialize(next))
  }

  const handlePresetChange = (presetId: string) => {
    if (!presetId) return
    const preset = FINGERPRINT_PRESETS.find(p => p.id === presetId)
    if (!preset) return
    const next = cloneFingerprintConfig({
      ...buildFingerprintConfigFromPreset(preset),
      unknownArgs: [...(config.unknownArgs ?? [])],
    })
    setConfig(next)
    onChange(serialize(next))
  }

  const handleAdvancedChange = (text: string) => {
    const args = text.split('\n').map(s => s.trim()).filter(Boolean)
    const parsed = cloneFingerprintConfig(deserialize(args))
    setConfig(parsed)
    onChange(serialize(parsed))
  }

  const handlePersonaChange = (personaId: string) => {
    if (!personaId) return
    const persona = FINGERPRINT_PERSONAS.find(item => item.id === personaId)
    if (!persona) return
    const next = cloneFingerprintConfig({
      ...buildFingerprintConfigFromPersona(persona),
      unknownArgs: [...(config.unknownArgs ?? [])],
    })
    setConfig(next)
    onChange(serialize(next))
  }

  const toggleDisableSpoofing = (key: string, checked: boolean) => {
    const current = config.disableSpoofing ?? []
    const next = checked
      ? (current.includes(key) ? [...current] : [...current, key])
      : current.filter(item => item !== key)
    update({ disableSpoofing: next.length ? next : undefined })
  }

  const isAliasmode = engineType === 'aliasmode-chromium'
  const isVanilla = engineType === 'vanilla-chromium'
  const effectiveLang = config.fingerprintLocale || config.lang || ''
  const effectiveTimezone = config.fingerprintTimezone || config.timezone || ''
  const showWebrtcUdpControl = isAliasmode || Boolean(config.fingerprintWebrtcUdp)

  const advancedText = serialize(config).join('\n')
  const validation = validateFingerprintArgs(value || [])
  const validationErrors = validation.issues.filter(issue => issue.level === 'error')

  return (
    <div className="space-y-5">
      {validationErrors.length > 0 && (
        <div className="rounded-lg border px-3 py-2 text-sm border-red-200 bg-red-50 text-red-700">
          <div className="font-medium">配置需要修正</div>
          <ul className="mt-1 space-y-1">
            {validationErrors.slice(0, 4).map((issue, index) => (
              <li key={`error-${index}`} className="text-xs">{issue.message}</li>
            ))}
            {validationErrors.length > 4 && <li className="text-xs">还有 {validationErrors.length - 4} 项错误</li>}
          </ul>
        </div>
      )}

      {!isVanilla && (
        <>
          <div className="p-3.5 rounded-[8px] bg-[var(--color-bg-elevated)] border border-[var(--color-border-muted)] space-y-2">
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-medium text-[var(--color-text-secondary)]">指纹种子</span>
              <button
                type="button"
                className="inline-flex items-center gap-1 text-xs font-medium text-[var(--color-primary)] hover:underline"
                onClick={() => setConfirmSeedOpen(true)}
              >
                <RefreshCw className="w-3 h-3" />
                重新生成
              </button>
            </div>
            <Input value={config.seed ?? ''} onChange={e => update({ seed: e.target.value || undefined })} placeholder="留空则启动时按实例 ID 自动生成" />
          </div>

          <ConfirmModal
            open={confirmSeedOpen}
            onClose={() => setConfirmSeedOpen(false)}
            onConfirm={() => update({ seed: randomFingerprintSeed() })}
            title="重新生成指纹种子"
            content="重新生成后，会影响当前内核支持的随机指纹项；具体生效范围以检测结果为准。确定继续？"
            confirmText="确定重新生成"
          />
        </>
      )}

      <Modal
        open={advancedHelpOpen}
        onClose={() => setAdvancedHelpOpen(false)}
        title="原始参数使用方式"
        width="980px"
        footer={<Button variant="secondary" onClick={() => setAdvancedHelpOpen(false)}>关闭</Button>}
      >
        <div className="rounded-lg border border-[var(--color-border)] overflow-hidden">
          <div className="grid grid-cols-[220px_minmax(0,1fr)_minmax(220px,0.8fr)] gap-3 px-3 py-2 text-xs font-medium text-[var(--color-text-muted)] border-b border-[var(--color-border)] bg-[var(--color-bg-elevated)]">
            <div>参数</div>
            <div>用途</div>
            <div>示例</div>
          </div>
          {ADVANCED_ARG_HELP_ROWS.map(row => (
            <div key={row.arg} className="grid grid-cols-[220px_minmax(0,1fr)_minmax(220px,0.8fr)] gap-3 px-3 py-2 text-xs border-b last:border-b-0 border-[var(--color-border)]">
              <code className="break-all text-[var(--color-text-primary)]">{row.arg}</code>
              <div className="text-[var(--color-text-secondary)]">{row.usage}</div>
              <code className="break-all text-[var(--color-text-muted)]">{row.example}</code>
            </div>
          ))}
        </div>
      </Modal>

      {!isVanilla && (
        <FingerprintSection
          title="快速生成"
          subtitle={isAliasmode ? 'Aliasmode 下应用预设仅生效种子、语言、时区、窗口大小与 WebRTC 策略' : undefined}
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <FormItem label="快速预设">
              <Select value="" onChange={e => handlePresetChange(e.target.value)} options={PRESET_OPTIONS} />
            </FormItem>

            <FormItem label="高级画像">
              <Select value="" onChange={e => handlePersonaChange(e.target.value)} options={PERSONA_OPTIONS} />
            </FormItem>
          </div>
        </FingerprintSection>
      )}

      <FingerprintSection
        title="身份与定位"
        subtitle={
          isAliasmode
            ? 'Aliasmode 下仅映射语言与时区，品牌/平台由种子自动推导'
            : isVanilla
              ? 'Vanilla 原生模式仅保留语言设置；时区继承宿主机'
              : undefined
        }
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {!isAliasmode && !isVanilla && (
            <>
              <FormItem label="浏览器品牌">
                <Select value={config.brand ?? ''} onChange={e => update({ brand: e.target.value || undefined })} options={BRAND_OPTIONS} />
              </FormItem>
              <FormItem label="品牌版本">
                <EditableOptionInput value={config.brandVersion ?? ''} onChange={nextValue => update({ brandVersion: nextValue || undefined })} options={BRAND_VERSION_OPTIONS} placeholder="默认跟随内核" />
              </FormItem>
              <FormItem label="平台">
                <Select value={config.platform ?? ''} onChange={e => update({ platform: e.target.value || undefined })} options={PLATFORM_OPTIONS} />
              </FormItem>
              <FormItem label="系统版本">
                <EditableOptionInput value={config.platformVersion ?? ''} onChange={nextValue => update({ platformVersion: nextValue || undefined })} options={PLATFORM_VERSION_OPTIONS} placeholder="如 15.2.0" />
              </FormItem>
            </>
          )}
          <FormItem label="语言" hint={config.fingerprintLocale ? `当前包含显式 --fingerprint-locale=${config.fingerprintLocale}` : undefined}>
            <Select
              value={effectiveLang}
              onChange={e => {
                const nextLang = e.target.value || undefined
                update({
                  lang: nextLang,
                  acceptLang: undefined,
                  ...(config.fingerprintLocale !== undefined ? { fingerprintLocale: nextLang } : {}),
                })
              }}
              options={LANG_OPTIONS}
            />
          </FormItem>
          <FormItem label="语言列表">
            <EditableOptionInput value={config.acceptLang ?? ''} onChange={nextValue => update({ acceptLang: nextValue || undefined })} options={ACCEPT_LANG_OPTIONS} placeholder={effectiveLang ? `默认 ${effectiveLang.split(/[-_]/)[0] === effectiveLang ? effectiveLang : `${effectiveLang},${effectiveLang.split(/[-_]/)[0]}`}` : '如 ja-JP,ja'} />
          </FormItem>
          <FormItem
            label="时区"
            hint={isAliasmode
              ? '支持任意 IANA 时区；选择「跟随系统时区」时不会向 Aliasmode 传入时区参数，避免固化宿主机时区'
              : '常用值可直接选择，也可以输入任意受支持的 IANA 时区，例如 America/Indiana/Indianapolis'}
          >
            <EditableOptionInput
              value={effectiveTimezone}
              onChange={nextValue => {
                const nextTz = nextValue || undefined
                update({
                  timezone: nextTz,
                  ...(config.fingerprintTimezone !== undefined ? { fingerprintTimezone: nextTz } : {}),
                })
              }}
              options={TIMEZONE_OPTIONS.map(option => ({ ...option, label: formatTimezoneOptionLabel(option, engineType) }))}
              placeholder="如 America/New_York"
            />
          </FormItem>
        </div>
      </FingerprintSection>

      <FingerprintSection
        title="设备与网络"
        subtitle={isAliasmode ? 'Aliasmode 下逻辑处理器数由种子自动推导，支持原生 WebRTC UDP 策略' : undefined}
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <FormItem label="窗口大小">
            <Select value={config.resolution ?? ''} onChange={e => update({ resolution: e.target.value || undefined })} options={RESOLUTION_OPTIONS} />
          </FormItem>
          {config.resolution === 'custom' && (
            <FormItem label="自定义分辨率">
              <Input value={config.customResolution ?? ''} onChange={e => update({ customResolution: e.target.value || undefined })} placeholder="1920,1080" />
            </FormItem>
          )}
          {!isAliasmode && !isVanilla && (
            <FormItem label="逻辑处理器数" hint="对应 navigator.hardwareConcurrency，不等同于 CPU 型号中的物理核心数；可直接输入 1 到 128 的整数">
              <EditableOptionInput
                value={config.hardwareConcurrency ?? ''}
                onChange={nextValue => update({ hardwareConcurrency: nextValue || undefined })}
                options={HARDWARE_CONCURRENCY_OPTIONS}
                placeholder="如 16"
              />
            </FormItem>
          )}
          <FormItem label="WebRTC 策略">
            <Select value={config.webrtcPolicy ?? ''} onChange={e => update({ webrtcPolicy: e.target.value || undefined })} options={WEBRTC_OPTIONS} />
          </FormItem>
          {showWebrtcUdpControl && (
            <FormItem
              label="WebRTC UDP (Aliasmode)"
              hint="显式设置 --fingerprint-webrtc-udp；proxy 可强制 WebRTC UDP 经 SOCKS5 代理转发"
            >
              <Select
                value={config.fingerprintWebrtcUdp ?? ''}
                onChange={e => update({ fingerprintWebrtcUdp: e.target.value || undefined })}
                options={WEBRTC_UDP_OPTIONS}
              />
            </FormItem>
          )}
        </div>
      </FingerprintSection>

      {!isVanilla && (
        <FingerprintSection
          title="兼容伪装"
          subtitle={isAliasmode ? 'Aliasmode 驱动仅映射「禁用 GPU」为 --fingerprint-gpu-host 透传真实显卡' : undefined}
        >
          {!isAliasmode && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <FormItem label="Canvas 噪声" hint="默认不注入额外 Canvas 噪声开关，由 --fingerprint 种子统一派生；仅排障或特定站点需要时可显式开启">
                <Select value={config.canvasNoise ?? ''} onChange={e => update({ canvasNoise: e.target.value || undefined })} options={NOISE_OPTIONS} />
              </FormItem>
              <FormItem label="ClientRects 噪声" hint="144+ 内核叠加 --fingerprint 会导致 getClientRects() 畸变，启动时会自动剥离，建议保持默认">
                <Select value={config.clientRectsNoise ?? ''} onChange={e => update({ clientRectsNoise: e.target.value || undefined })} options={NOISE_OPTIONS} />
                {config.clientRectsNoise === '1' && (
                  <p className="mt-1.5 text-xs text-[#92400E]">
                    当前已显式开启：144+ 内核叠加 --fingerprint 可能导致 getClientRects() 畸变，启动时会被自动剥离（仅 144 以下旧内核保留）。
                  </p>
                )}
              </FormItem>
            </div>
          )}

          <div className={isAliasmode ? 'space-y-3' : 'pt-2 border-t border-[var(--color-border-muted)] space-y-3'}>
            <div className="flex items-center justify-between gap-3">
              <div className="text-[14px] font-medium text-[var(--color-text-primary)]">
                {isAliasmode ? 'GPU 真实显卡透传（--fingerprint-gpu-host）' : '禁用某项伪装'}
              </div>
              <div className="text-[12px] text-[var(--color-text-muted)]">关闭开关 = 保持伪装</div>
            </div>
            <p className="text-[12px] text-[var(--color-text-muted)]">
              {isAliasmode
                ? '独显物理机如遇 WebGL 与 WebGPU 厂商冲突或人机验证循环，可开启「禁用 GPU」透传宿主机真实显卡（Aliasmode 映射为 --fingerprint-gpu-host）。'
                : <>独显物理机如遇 WebGL 与 WebGPU 厂商冲突或人机验证循环，可开启「禁用 GPU」（<code className="font-mono text-[var(--color-text-secondary)]">--disable-spoofing=gpu</code>）消除硬件矛盾。</>}
            </p>
            <div className="grid grid-cols-2 lg:grid-cols-3 gap-2.5">
              {(isAliasmode ? SPOOFING_OPTIONS.filter((opt) => opt.value === 'gpu') : SPOOFING_OPTIONS).map(option => (
                <label key={option.value} className="flex items-center justify-between gap-2 rounded-[6px] border border-[var(--color-border-muted)] bg-[var(--color-bg-elevated)] px-3 py-2 text-[13px] text-[var(--color-text-primary)]">
                  <span className="truncate">禁用 {option.label}</span>
                  <Switch
                    checked={(config.disableSpoofing ?? []).includes(option.value)}
                    onChange={checked => toggleDisableSpoofing(option.value, checked)}
                  />
                </label>
              ))}
            </div>
          </div>
        </FingerprintSection>
      )}

      {isAliasmode && (
        <div className="rounded-[8px] border border-[var(--color-border-muted)] bg-[var(--color-bg-primary)]">
          <button
            type="button"
            aria-expanded={ignoredAliasOpen}
            onClick={() => setIgnoredAliasOpen((prev) => !prev)}
            className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left text-[13px] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] transition-colors"
          >
            <span className="font-medium">当前内核不支持的扩展参数（已被 Aliasmode 内核忽略）</span>
            {ignoredAliasOpen ? <ChevronUp className="w-4 h-4 shrink-0" /> : <ChevronDown className="w-4 h-4 shrink-0" />}
          </button>
          {ignoredAliasOpen && (
            <div className="border-t border-[var(--color-border-muted)] px-3.5 py-3 text-[12px] text-[var(--color-text-muted)] space-y-2">
              <p>Aliasmode 驱动由统一指纹种子直接派生浏览器身份、硬件并发与渲染特征，以下参数即使历史配置中保留，启动时也会被驱动忽略（只读展示）：</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 font-mono-data text-[12px]">
                <div>浏览器品牌：{config.brand || '（未设置，内核自动）'}</div>
                <div>品牌版本：{config.brandVersion || '（未设置，内核自动）'}</div>
                <div>系统平台：{config.platform || '（未设置，内核自动）'}</div>
                <div>系统版本：{config.platformVersion || '（未设置，内核自动）'}</div>
                <div>逻辑处理器数：{config.hardwareConcurrency || '（未设置，内核自动）'}</div>
                <div>Canvas / ClientRects 噪声：{config.canvasNoise || config.clientRectsNoise ? `canvas=${config.canvasNoise || '-'}, clientRects=${config.clientRectsNoise || '-'}` : '（未设置，由种子派生）'}</div>
                <div>非 GPU 排除项：{(config.disableSpoofing || []).filter((item) => item !== 'gpu').join(', ') || '（无）'}</div>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="pt-4 border-t border-[var(--color-border-muted)]">
        <div className="flex items-center justify-between py-1 text-[14px] text-[var(--color-text-primary)]">
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              className="text-left font-medium hover:text-[var(--color-accent)] transition-colors"
              aria-expanded={advancedOpen}
              onClick={() => setAdvancedOpen(v => !v)}
            >
              <span>高级模式（原始参数）</span>
            </button>
            <Tooltip content="查看原始参数使用方式" side="top">
              <button
                type="button"
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-bg-muted)] hover:text-[var(--color-text-primary)]"
                onClick={() => setAdvancedHelpOpen(true)}
                aria-label="查看原始参数使用方式"
              >
                <HelpCircle className="h-4 w-4" />
              </button>
            </Tooltip>
          </div>
          <button
            type="button"
            aria-expanded={advancedOpen}
            aria-label={advancedOpen ? '收起高级模式' : '展开高级模式'}
            onClick={() => setAdvancedOpen(v => !v)}
            className="p-1 rounded-[4px] text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]"
          >
            {advancedOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
        </div>
        {advancedOpen && (
          <div className="pt-3">
            <p className="text-xs text-[var(--color-text-muted)] mb-2">未在上方面板列出的自定义参数会原样保留；已确认无效的旧版参数会在保存时自动清理。</p>
            <Textarea
              value={advancedText}
              onChange={e => handleAdvancedChange(e.target.value)}
              rows={6}
              placeholder="--fingerprint-brand=Chrome"
            />
          </div>
        )}
      </div>
    </div>
  )
}
