// Locale dictionaries come straight from the shared locale JSON files,
// so the DSH bundle and plugin metadata can never drift apart.
import zhLocale from '../../locale/zh.json'
import enLocale from '../../locale/en.json'

export const NS = 'dsh-lan-chat'
export const ZH = zhLocale.ui
export const EN = enLocale.ui
export const dictionaries = { zh: ZH, en: EN }

interface LocaleSnapshot { active?: unknown; locale?: unknown }
interface LocaleContext {
  locale?: {
    getSnapshot?: () => LocaleSnapshot | null
    subscribe?: (callback: () => void) => () => void
    bind?: (namespace: string) => (key: string) => string
  }
}

export function isZh(active: unknown): boolean {
  return String(active || '').toLowerCase().startsWith('zh')
}

export function readLocale(ctx: unknown): string {
  try {
    const locale = (ctx as LocaleContext | null | undefined)?.locale
    const snapshot = locale && typeof locale.getSnapshot === 'function' ? locale.getSnapshot() : null
    return String((snapshot && (snapshot.active || snapshot.locale)) || 'zh')
  } catch {
    return 'zh'
  }
}

export function translate(active: unknown, key: string): string {
  const dict: Record<string, string> = isZh(active) ? ZH : EN
  return dict[key] != null ? dict[key] : key
}
