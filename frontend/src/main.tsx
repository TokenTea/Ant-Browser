import ReactDOM from 'react-dom/client'
import App from './App'
import './index.css'

interface FallbackWailsWindow extends Window {
  __ANT_APP_BOOTED__?: boolean
  runtime?: Record<string, unknown>
}

function installBrowserWailsRuntimeFallback() {
  if (typeof window === 'undefined') return
  const win = window as FallbackWailsWindow
  if (win.runtime) return

  const noopUnsubscribe = () => {}
  const noop = () => {}

  win.runtime = {
    LogPrint: noop,
    LogTrace: noop,
    LogDebug: noop,
    LogInfo: noop,
    LogWarning: noop,
    LogError: noop,
    LogFatal: noop,
    EventsOnMultiple: () => noopUnsubscribe,
    EventsOn: () => noopUnsubscribe,
    EventsOff: noop,
    EventsOffAll: noop,
    EventsOnce: () => noopUnsubscribe,
    EventsEmit: noop,
    WindowReload: () => window.location.reload(),
    WindowReloadApp: () => window.location.reload(),
    WindowSetAlwaysOnTop: noop,
    WindowSetSystemDefaultTheme: noop,
    WindowSetLightTheme: noop,
    WindowSetDarkTheme: noop,
    WindowCenter: noop,
    WindowSetTitle: noop,
    WindowFullscreen: noop,
    WindowUnfullscreen: noop,
    WindowIsFullscreen: async () => false,
    WindowSetSize: noop,
    WindowGetSize: async () => ({ w: window.innerWidth, h: window.innerHeight }),
    WindowSetMinSize: noop,
    WindowSetMaxSize: noop,
    WindowSetPosition: noop,
    WindowGetPosition: async () => ({ x: 0, y: 0 }),
    WindowMaximise: noop,
    WindowUnmaximise: noop,
    WindowIsMaximised: async () => false,
    WindowToggleMaximise: noop,
    WindowMinimise: noop,
    WindowUnminimise: noop,
    WindowIsMinimised: async () => false,
    WindowShow: noop,
    WindowHide: noop,
    WindowSetBackgroundColour: noop,
    Quit: noop,
    Show: noop,
    Hide: noop,
    Environment: async () => ({
      buildType: 'dev',
      platform: 'windows',
      arch: 'amd64',
    }),
    BrowserOpenURL: (url: string) => {
      if (url) window.open(url, '_blank', 'noopener,noreferrer')
    },
    ClipboardGetText: async () => '',
    ClipboardSetText: async () => false,
  }
}

installBrowserWailsRuntimeFallback()

;(window as FallbackWailsWindow).__ANT_APP_BOOTED__ = true

ReactDOM.createRoot(document.getElementById('root')!).render(<App />)
