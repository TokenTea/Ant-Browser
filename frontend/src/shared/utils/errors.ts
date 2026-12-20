function unwrapError(error: unknown, depth = 0): string {
  if (depth > 4) return ''
  if (typeof error === 'string') {
    return error.trim()
  }
  if (error instanceof Error) {
    const trimmed = error.message.trim()
    if (trimmed) return trimmed
  }
  if (error && typeof error === 'object') {
    const source = error as Record<string, unknown>
    for (const key of ['message', 'error', 'detail', 'cause']) {
      const value = source[key]
      if (typeof value === 'string') {
        const trimmed = value.trim()
        if (trimmed) return trimmed
      } else if (value && typeof value === 'object') {
        const nested = unwrapError(value, depth + 1)
        if (nested) return nested
      }
    }
  }
  return ''
}

export function extractErrorMessage(error: unknown, fallback: string): string {
  const extracted = unwrapError(error)
  return extracted || fallback
}
