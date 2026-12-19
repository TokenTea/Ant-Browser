export function extractErrorMessage(error: unknown, fallback: string): string {
  if (typeof error === 'string') {
    const trimmed = error.trim()
    return trimmed || fallback
  }
  if (error instanceof Error) {
    const trimmed = error.message.trim()
    return trimmed || fallback
  }
  if (error && typeof error === 'object') {
    const source = error as Record<string, unknown>
    for (const key of ['message', 'error', 'detail']) {
      if (typeof source[key] === 'string') {
        const trimmed = (source[key] as string).trim()
        if (trimmed) return trimmed
      }
    }
  }
  return fallback
}
