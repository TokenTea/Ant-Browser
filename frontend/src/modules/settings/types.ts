// Settings 模块类型定义
export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

export interface AppSettings {
  enableNotifications: boolean
  logLevel: LogLevel
}

export const defaultSettings: AppSettings = {
  enableNotifications: true,
  logLevel: 'info',
}
