export type NotificationMessageContext = 'generic' | 'backup'

export interface NotificationMessageView {
  summary: string
  details?: string
  copyText?: string
}

const SUMMARY_LIMIT = 180

function compactWhitespace(value: string) {
  return value.replace(/\s+/g, ' ').trim()
}

function truncate(value: string, limit = SUMMARY_LIMIT) {
  if (value.length <= limit) return value
  return `${value.slice(0, limit - 1).trimEnd()}…`
}

function findStructuredPayloadStart(value: string) {
  const objectStart = value.indexOf('{')
  const arrayStart = value.indexOf('[')
  if (objectStart >= 0) {
    try {
      JSON.parse(value.slice(objectStart).trim())
      return objectStart
    } catch {
      return arrayStart >= 0 ? arrayStart : -1
    }
  }
  if (arrayStart >= 0) {
    try {
      JSON.parse(value.slice(arrayStart).trim())
      return arrayStart
    } catch {
      return -1
    }
  }
  return -1
}

function formatTechnicalDetails(value: string) {
  const payloadStart = findStructuredPayloadStart(value)
  if (payloadStart < 0) return value

  const prefix = value.slice(0, payloadStart).trim()
  const payload = value.slice(payloadStart).trim()
  try {
    const parsed = JSON.parse(payload)
    return prefix ? `${prefix}\n${JSON.stringify(parsed, null, 2)}` : JSON.stringify(parsed, null, 2)
  } catch {
    return value
  }
}

function getTechnicalPrefix(value: string) {
  const payloadStart = findStructuredPayloadStart(value)
  if (payloadStart < 0) return undefined
  const prefix = value.slice(0, payloadStart)
  const compact = compactWhitespace(prefix).replace(/[:：]\s*$/, '').trim()
  if (!compact) return undefined
  return truncate(compact)
}

export function getNotificationMessageView(
  message: string,
  _context: NotificationMessageContext = 'generic',
): NotificationMessageView {
  const normalized = message.trim() || '未提供详细信息'
  const payloadStart = findStructuredPayloadStart(normalized)
  const needsDetails = payloadStart >= 0 || normalized.length > SUMMARY_LIMIT

  if (!needsDetails) return { summary: normalized }

  // 保留原始错误码与英文/底层原因，不将长报错或结构化报错折叠成失去上下文的模糊中文。
  const summary = getTechnicalPrefix(normalized) || truncate(compactWhitespace(normalized))
  return {
    summary,
    details: formatTechnicalDetails(normalized),
    copyText: normalized,
  }
}
