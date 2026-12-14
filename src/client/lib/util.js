export function withDetail(base, error) {
  const detail = error && error.message ? String(error.message) : ''
  return detail && detail !== base ? base + ' (' + detail + ')' : base
}

export function toNumber(value) {
  if (value === null || value === undefined || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

export function toInt(value) {
  const number = toNumber(value)
  return number == null ? null : Math.trunc(number)
}

export function timestamp(value) {
  if (typeof value === 'string') {
    const parsed = Date.parse(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value < 1e11 ? value * 1000 : value
  }
  return null
}

export function interpolate(template, token, value) {
  return String(template == null ? '' : template).split(token).join(String(value == null ? '' : value))
}
