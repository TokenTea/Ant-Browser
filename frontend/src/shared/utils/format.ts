export interface FormatLocalDateTimeOptions {
  fallback?: string
  hour12?: boolean
  preserveInvalid?: boolean
}

export function formatLocalDateTime(
  value?: string,
  options: FormatLocalDateTimeOptions = {},
): string {
  const { fallback = '-', hour12, preserveInvalid = false } = options
  if (!value) return fallback
  const timestamp = Date.parse(value)
  if (!Number.isFinite(timestamp)) {
    return preserveInvalid ? value : fallback
  }
  const date = new Date(timestamp)
  if (hour12 === undefined) {
    return date.toLocaleString('zh-CN')
  }
  return date.toLocaleString('zh-CN', { hour12 })
}

export interface FormatFileSizeOptions {
  zeroLabel?: string
}

export function formatFileSize(
  sizeBytes: number,
  options: FormatFileSizeOptions = {},
): string {
  const { zeroLabel = '0 B' } = options
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) return zeroLabel
  if (sizeBytes < 1024) return `${sizeBytes} B`
  if (sizeBytes < 1024 * 1024) return `${(sizeBytes / 1024).toFixed(1)} KB`
  if (sizeBytes < 1024 * 1024 * 1024) return `${(sizeBytes / 1024 / 1024).toFixed(1)} MB`
  return `${(sizeBytes / 1024 / 1024 / 1024).toFixed(2)} GB`
}
