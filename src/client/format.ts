import { timestamp } from './lib/util'
import { isZh } from './i18n'

export function formatTime(value: unknown, active: unknown): string {
  const ms = timestamp(value)
  if (ms == null) return ''
  try {
    const date = new Date(ms)
    const now = new Date()
    const sameDay = date.toDateString() === now.toDateString()
    const options: Intl.DateTimeFormatOptions = sameDay
      ? { hour: '2-digit', minute: '2-digit', second: '2-digit' }
      : { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }
    return date.toLocaleTimeString(isZh(active) ? 'zh-CN' : 'en-US', options)
  } catch {
    return ''
  }
}

export function formatUptime(ms: number, t: (key: string) => string): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const days = Math.floor(total / 86400)
  const hours = Math.floor((total % 86400) / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  if (days > 0) return days + t('uptimeDay') + ' ' + hours + t('uptimeHour')
  if (hours > 0) return hours + t('uptimeHour') + ' ' + minutes + t('uptimeMinute')
  if (minutes > 0) return minutes + t('uptimeMinute') + ' ' + seconds + t('uptimeSecond')
  return seconds + t('uptimeSecond')
}
