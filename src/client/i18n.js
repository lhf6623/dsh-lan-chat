// Locale dictionaries are imported directly from the shared locale JSON files,
// so the DSH bundle and plugin metadata can never drift apart.
import zhLocale from '../../locale/zh.json'
import enLocale from '../../locale/en.json'

export const NS = 'dsh-lan-chat'
export const ZH = zhLocale.ui
export const EN = enLocale.ui
export const dictionaries = { zh: ZH, en: EN }

export function isZh(active) {
  return String(active || '').toLowerCase().startsWith('zh')
}

export function readLocale(ctx) {
  try {
    const snapshot = ctx && ctx.locale && typeof ctx.locale.getSnapshot === 'function' ? ctx.locale.getSnapshot() : null
    return String((snapshot && (snapshot.active || snapshot.locale)) || 'zh')
  } catch {
    return 'zh'
  }
}

export function translate(active, key) {
  const dict = isZh(active) ? ZH : EN
  return dict[key] != null ? dict[key] : key
}
