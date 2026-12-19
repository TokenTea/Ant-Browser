export type FingerprintCapabilityMode = 'configurable' | 'seed' | 'platform_limited' | 'unconfirmed' | 'removed'

export interface FingerprintCapabilityItem {
  id: string
  name: string
  mode: FingerprintCapabilityMode
  coverage: string
  args: string[]
}

export interface FingerprintPersona {
  id: string
  name: string
  region: string
  platform: 'windows' | 'macos' | 'linux'
  brand: 'Chrome' | 'Edge' | 'Opera' | 'Vivaldi'
  lang: string
  timezone: string
  resolution: string
  hardwareConcurrency: string
  brandVersion?: string
  platformVersion?: string
}

export const FINGERPRINT_CAPABILITIES: FingerprintCapabilityItem[] = [
  {
    id: 'seed',
    name: '核心种子',
    mode: 'configurable',
    coverage: '启用内核已接入的指纹伪装并保持同实例稳定；Aliasmode 驱动由此种子推导整机硬件与渲染画像',
    args: ['--fingerprint'],
  },
  {
    id: 'identity',
    name: '浏览器身份',
    mode: 'configurable',
    coverage: '在 Fingerprint Chromium 控制 UA、navigator.platform、UA-CH 的品牌和平台画像（Aliasmode 由种子自动推导，Vanilla 原生剥离）',
    args: ['--fingerprint-brand', '--fingerprint-brand-version', '--fingerprint-platform', '--fingerprint-platform-version'],
  },
  {
    id: 'locale',
    name: '语言与时区',
    mode: 'configurable',
    coverage: '控制语言与 Intl 时区；Aliasmode 映射为 --fingerprint-locale / --fingerprint-timezone（跟随系统时区时不传出，不固化宿主时区）',
    args: ['--lang', '--accept-lang', '--timezone', '--fingerprint-locale', '--fingerprint-timezone'],
  },
  {
    id: 'hardware',
    name: 'CPU',
    mode: 'configurable',
    coverage: '逻辑处理器数在 Fingerprint Chromium 144+ 实测生效；设备内存、色深和触控点实测无效，不再作为运行参数传递',
    args: ['--fingerprint-hardware-concurrency'],
  },
  {
    id: 'canvas-audio',
    name: 'Canvas / Audio',
    mode: 'configurable',
    coverage: '默认不额外注入 Canvas ImageData 噪声（避免与 --fingerprint 种子叠加触发异常）；仅显式开启时传递 --fingerprinting-canvas-image-data-noise，Audio 独立参数实测无效',
    args: ['--fingerprinting-canvas-image-data-noise', '--disable-spoofing=canvas,audio'],
  },
  {
    id: 'fonts-clientrects',
    name: '字体 / ClientRects',
    mode: 'configurable',
    coverage: '144+ 内核叠加 --fingerprint 种子会导致 getClientRects() 畸变，默认不开启且启动时自动剥离 --fingerprinting-client-rects-noise；跨平台画像自动使用宿主真实字体，避免中日韩缺字',
    args: ['--fingerprinting-client-rects-noise', '--disable-spoofing=font,clientrects'],
  },
  {
    id: 'webgl',
    name: 'WebGL 图像与 GPU',
    mode: 'unconfirmed',
    coverage: 'WebGL Vendor / Renderer 独立参数 144+ 实测无效；可通过 --disable-spoofing=gpu 关闭 GPU 伪装（Aliasmode 转为 --fingerprint-gpu-host 使用本机真实显卡）',
    args: ['--disable-spoofing=gpu', '--fingerprint-gpu-host'],
  },
  {
    id: 'webrtc',
    name: 'WebRTC 防泄漏',
    mode: 'configurable',
    coverage: '支持 --disable-non-proxied-udp、--force-webrtc-ip-handling-policy（旧 --webrtc-ip-handling-policy 自动转换）及 Aliasmode 原生 --fingerprint-webrtc-udp',
    args: ['--disable-non-proxied-udp', '--force-webrtc-ip-handling-policy', '--fingerprint-webrtc-udp'],
  },
  {
    id: 'gpu-legacy',
    name: '旧 GPU 指定参数',
    mode: 'removed',
    coverage: '当前适配矩阵不再把旧 GPU vendor / renderer 参数作为独立运行参数',
    args: ['--fingerprint-gpu-vendor', '--fingerprint-gpu-renderer', '--disable-gpu-fingerprint'],
  },
]

export const FINGERPRINT_PERSONAS: FingerprintPersona[] = [
  {
    id: 'us-win-chrome-office',
    name: '美国 Windows Chrome 办公',
    region: 'US',
    platform: 'windows',
    brand: 'Chrome',
    lang: 'en-US',
    timezone: 'America/New_York',
    resolution: '1920,1080',
    hardwareConcurrency: '8',
    platformVersion: '10.0.0',
  },
  {
    id: 'jp-mac-chrome-light',
    name: '日本 macOS Chrome 轻办公',
    region: 'JP',
    platform: 'macos',
    brand: 'Chrome',
    lang: 'ja-JP',
    timezone: 'Asia/Tokyo',
    resolution: '1440,900',
    hardwareConcurrency: '8',
    platformVersion: '15.2.0',
  },
  {
    id: 'uk-win-edge-enterprise',
    name: '英国 Windows Edge 企业',
    region: 'GB',
    platform: 'windows',
    brand: 'Edge',
    lang: 'en-GB',
    timezone: 'Europe/London',
    resolution: '1920,1080',
    hardwareConcurrency: '8',
    platformVersion: '10.0.0',
  },
  {
    id: 'sg-win-chrome-business',
    name: '新加坡 Windows Chrome 商务',
    region: 'SG',
    platform: 'windows',
    brand: 'Chrome',
    lang: 'en-SG',
    timezone: 'Asia/Singapore',
    resolution: '1920,1080',
    hardwareConcurrency: '8',
    platformVersion: '10.0.0',
  },
  {
    id: 'de-linux-chrome-dev',
    name: '德国 Linux Chrome 开发',
    region: 'DE',
    platform: 'linux',
    brand: 'Chrome',
    lang: 'de-DE',
    timezone: 'Europe/Berlin',
    resolution: '1920,1080',
    hardwareConcurrency: '12',
  },
]

export function capabilityModeLabel(mode: FingerprintCapabilityMode): string {
  if (mode === 'configurable') return '可配置'
  if (mode === 'seed') return '种子驱动'
  if (mode === 'platform_limited') return '平台限制'
  if (mode === 'unconfirmed') return '实测无效'
  return '已移除'
}
