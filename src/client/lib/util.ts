export function withDetail(base: unknown, error: unknown): string {
  const message = error && typeof error === 'object' && 'message' in error
    ? (error as { message?: unknown }).message
    : ''
  const detail = message ? String(message) : ''
  return detail && detail !== base ? String(base) + ' (' + detail + ')' : String(base)
}

export function toNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

export function toInt(value: unknown): number | null {
  const number = toNumber(value)
  return number == null ? null : Math.trunc(number)
}

export function timestamp(value: unknown): number | null {
  if (typeof value === 'string') {
    const parsed = Date.parse(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value < 1e11 ? value * 1000 : value
  }
  return null
}

export function interpolate(template: unknown, token: string, value: unknown): string {
  return String(template == null ? '' : template).split(token).join(String(value == null ? '' : value))
}
