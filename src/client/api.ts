import type { ApiFailure } from './types'

export async function requestJson(path: string, options?: RequestInit): Promise<any> {
  const init: RequestInit = Object.assign({ cache: 'no-store', credentials: 'same-origin' }, options || {})
  let timer: ReturnType<typeof setTimeout> | null = null
  if (typeof AbortController === 'function') {
    const controller = new AbortController()
    init.signal = controller.signal
    timer = setTimeout(() => {
      try { controller.abort() } catch { /* already finished */ }
    }, 10000)
  }
  try {
    const response = await fetch(path, init)
    const text = await response.text()
    let payload: any = null
    try { payload = text ? JSON.parse(text) : null } catch { payload = null }
    if (!response.ok) {
      const detail = payload && (payload.error || payload.message) ? String(payload.error || payload.message) : 'HTTP ' + response.status
      const failure = new Error(detail) as ApiFailure
      failure.payload = payload
      throw failure
    }
    if (!payload || typeof payload !== 'object') throw new Error('invalid response')
    if (payload.ok === false) {
      const failure = new Error(payload.error || payload.message || 'failed') as ApiFailure
      failure.payload = payload
      throw failure
    }
    return payload
  } finally {
    if (timer != null) clearTimeout(timer)
  }
}

export async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch { /* fall back to a textarea */ }
  try {
    if (typeof document === 'undefined' || !document.body) return false
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    const ok = typeof document.execCommand === 'function' && document.execCommand('copy')
    document.body.removeChild(area)
    return !!ok
  } catch {
    return false
  }
}
