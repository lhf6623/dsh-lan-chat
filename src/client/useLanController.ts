import * as React from 'react'
import { withDetail } from './lib/util'
import { readLocale, translate } from './i18n'
import { requestJson, copyText } from './api'
import { formatUptime } from './format'
import {
  appendLog,
  formFromSettings,
  mergeService,
  normalizeRemote,
  normalizeSettings,
  pickLog,
  pickService,
  sameForm,
  statusKey,
} from './model'
import type { RemoteState, ServiceSettings, ServiceState, SettingsForm } from './types'

const { useState, useEffect, useCallback, useRef } = React

const errorPayload = (error: unknown): any => (error as { payload?: any } | null)?.payload
export function useLanController(ctx: any, isEmbedded: boolean) {
  const idBase = isEmbedded ? 'dlan-view' : 'dlan-panel'
  const [active, setActive] = useState(() => readLocale(ctx))
  useEffect(() => {
    try {
      if (!ctx.locale || typeof ctx.locale.subscribe !== 'function') return undefined
      const sync = () => setActive(readLocale(ctx))
      return ctx.locale.subscribe(sync)
    } catch {
      return undefined
    }
  }, [ctx])

  const t = useCallback((key: string) => translate(active, key), [active])
  const tRef = useRef(t)
  tRef.current = t

  const [open, setOpen] = useState(!!isEmbedded)
  const [tab, setTab] = useState('service')
  const [service, setService] = useState<ServiceState | null>(null)
  const [settings, setSettings] = useState<ServiceSettings | null>(null)
  const [form, setForm] = useState<SettingsForm>({ port: '', roomName: '', autoStart: false, maxClients: '' })
  const formDirtyRef = useRef(false)
  const [loadError, setLoadError] = useState('')
  const [settingsError, setSettingsError] = useState('')
  const [actionError, setActionError] = useState('')
  const [actionPending, setActionPending] = useState<string | null>(null)
  const [sseState, setSseState] = useState('connecting')
  const [saving, setSaving] = useState(false)
  const [saveNote, setSaveNote] = useState('')
  const [saveError, setSaveError] = useState('')
  const [copiedUrl, setCopiedUrl] = useState('')
  const [remotePendingAction, setRemotePendingAction] = useState('')
  const [remoteError, setRemoteError] = useState('')
  const [now, setNow] = useState(() => Date.now())
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const remotePendingRef = useRef('')

  const applySettings = useCallback((next: ServiceSettings | null) => {
    setSettings(next)
    if (!formDirtyRef.current) {
      setForm((current) => {
        const target = formFromSettings(next)
        return sameForm(current, target) ? current : target
      })
    }
  }, [])

  const applyRemote = useCallback((nextRemote: any) => {
    setService((previous) => {
      if (!previous) return previous
      return Object.assign({}, previous, {
        remote: normalizeRemote(nextRemote, previous.remote),
        updatedAt: Date.now(),
      })
    })
  }, [])

  const refreshService = useCallback(async () => {
    try {
      const payload = await requestJson('/api/lan/service')
      const value = payload.service != null ? payload.service : payload.state != null ? payload.state : payload
      if (!value || typeof value !== 'object') throw new Error('empty service')
      setService((previous) => mergeService(previous, value))
      setLoadError('')
    } catch (error) {
      setLoadError(withDetail(tRef.current('loadFailed'), error))
    }
  }, [])

  const loadSettings = useCallback(async () => {
    try {
      const payload = await requestJson('/api/lan/settings')
      applySettings(normalizeSettings(payload.settings != null ? payload.settings : payload.config != null ? payload.config : payload))
      setSettingsError('')
    } catch (error) {
      setSettingsError(withDetail(tRef.current('settingsLoadFailed'), error))
    }
  }, [applySettings])

  const handleEvent = useCallback((payload: any) => {
    if (!payload || typeof payload !== 'object') return
    const type = typeof payload.type === 'string' ? payload.type : ''
    const nextService = pickService(payload)
    if (nextService) {
      setService((previous) => mergeService(previous, nextService))
      setLoadError('')
      if (nextService.settings && typeof nextService.settings === 'object') {
        applySettings(normalizeSettings(nextService.settings))
        setSettingsError('')
      }
    }
    if (type === 'remote') {
      const rawRemote = payload.remote && typeof payload.remote === 'object' && !Array.isArray(payload.remote) ? payload.remote : payload
      applyRemote(rawRemote)
    }
    const nextLog = pickLog(payload)
    if (nextLog) setService((previous) => appendLog(previous, nextLog))
    if (type === 'settings' && payload.settings && typeof payload.settings === 'object') {
      applySettings(normalizeSettings(payload.settings))
      setSettingsError('')
      if (typeof payload.settings.remoteControl === 'boolean') applyRemote({ enabled: payload.settings.remoteControl })
    }
    if (type === 'error') setLoadError(String(payload.message || payload.error || tRef.current('requestFailed')))
  }, [applySettings, applyRemote])

  useEffect(() => {
    refreshService()
    loadSettings()
  }, [refreshService, loadSettings])

  useEffect(() => {
    let source = null
    if (typeof EventSource !== 'function') {
      setSseState('down')
      return undefined
    }
    try {
      source = new EventSource('/api/lan/events')
    } catch {
      setSseState('down')
      return undefined
    }
    source.onopen = () => setSseState('live')
    source.onmessage = (event) => {
      let payload = null
      try { payload = JSON.parse(event.data) } catch { return }
      handleEvent(payload)
    }
    source.onerror = () => setSseState('down')
    return () => {
      try { source.close() } catch { /* already closed */ }
    }
  }, [handleEvent])

  useEffect(() => {
    if (sseState !== 'down') return undefined
    const timer = setInterval(() => { refreshService() }, 12000)
    return () => clearInterval(timer)
  }, [sseState, refreshService])

  useEffect(() => {
    if (!open) return undefined
    setNow(Date.now())
    if (!service || service.status !== 'running') return undefined
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [open, service])

  useEffect(() => {
    if (!open) return undefined
    refreshService()
    loadSettings()
    return undefined
  }, [open, refreshService, loadSettings])

  useEffect(() => {
    if (!open || isEmbedded) return undefined
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [open, isEmbedded])

  useEffect(() => () => {
    if (copyTimerRef.current != null) clearTimeout(copyTimerRef.current)
  }, [])

  useEffect(() => {
    const node = bodyRef.current
    if (node) node.scrollTop = 0
  }, [tab])

  // Sync the form when settings first arrive or the service carries config;
  // never overwrite values the user has already edited.
  useEffect(() => {
    if (formDirtyRef.current) return
    const source = settings || (service && service.settings) || (service ? {
      port: service.port,
      roomName: service.roomName,
      autoStart: service.settings ? service.settings.autoStart : false,
      maxClients: service.maxClients,
    } : null)
    if (!source) return
    const target = formFromSettings(source)
    setForm((current) => (sameForm(current, target) ? current : target))
  }, [settings, service])

  const status = service ? service.status : 'unknown'
  const statusLabel = t(statusKey(status))
  const onlineCount = service && Number.isFinite(service.onlineCount) ? service.onlineCount : service ? service.clients.length : 0
  const urls = service ? service.urls : []
  const clients = service ? service.clients : []
  const logs = service ? service.logs : []
  const bannerText = loadError || actionError
  const primaryUrl = urls.length > 0 ? urls[0].url : ''
  const fallbackHost = typeof window !== 'undefined' && window.location && window.location.hostname ? window.location.hostname : '127.0.0.1'
  const chatUrl = primaryUrl || (service && service.port != null ? 'http://' + fallbackHost + ':' + service.port : '')
  const canOpenChat = !!(service && status === 'running' && chatUrl)
  const openChatHint = status === 'running' ? t('noAddresses') : t('openChatStopped')
  const remote = service && service.remote && typeof service.remote === 'object'
    ? service.remote
    : {
        enabled: !!(settings && settings.remoteControl === true),
        supported: false,
        platform: '',
        active: false,
        pending: [],
        sessions: [],
        displays: [],
        permissions: { screen: null, accessibility: null },
        error: '',
      }
  let uptimeText = ''
  if (service) {
    if (service.uptimeText) uptimeText = service.uptimeText
    else if (service.uptimeMs != null) {
      const elapsed = Math.max(0, now - (service.uptimeAt || now))
      uptimeText = formatUptime(service.uptimeMs + elapsed, t)
    }
  }

  const toggle = () => {
    setOpen((value) => {
      if (!value) setActionError('')
      return !value
    })
  }

  const updateForm = (patch: Partial<SettingsForm>) => {
    formDirtyRef.current = true
    setSaveNote('')
    setSaveError('')
    setForm((current) => Object.assign({}, current, patch))
  }

  const retryAll = () => {
    setLoadError('')
    setActionError('')
    setSaveError('')
    refreshService()
    loadSettings()
  }

  const runAction = async (action: string) => {
    if (actionPending) return
    setActionPending(action)
    setActionError('')
    try {
      const payload = await requestJson('/api/lan/service', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action }),
      })
      if (payload.service && typeof payload.service === 'object') {
        setService((previous) => mergeService(previous, payload.service))
      } else {
        setService((previous) => {
          if (!previous) return previous
          const nextStatus = action === 'stop' ? 'stopped' : 'starting'
          return Object.assign({}, previous, { status: nextStatus, starting: nextStatus === 'starting', running: false, updatedAt: Date.now() })
        })
      }
      setLoadError('')
      await refreshService()
    } catch (error) {
      const failedService = errorPayload(error)?.service
      if (failedService && typeof failedService === 'object') setService((previous) => mergeService(previous, failedService))
      else refreshService()
      setActionError(withDetail(tRef.current('actionFailed'), error))
    } finally {
      setActionPending(null)
    }
  }

  const remoteErrorMessage = (error: any) => {
    const rawCode = error && error.payload && error.payload.error != null ? error.payload.error : error && error.message != null ? error.message : ''
    const code = String(rawCode || '').trim()
    if (code === 'service-stopped') return tRef.current('remoteErrServiceStopped')
    if (code === 'not-found') return tRef.current('remoteErrNotFound')
    if (code === 'remote-busy') return tRef.current('remoteErrBusy')
    if (code === 'bad-action') return tRef.current('remoteErrBadAction')
    return withDetail(tRef.current('remoteActionFailed'), error)
  }

  const runRemoteRequest = async (pendingKey: string, path: string, body: Record<string, any>) => {
    if (remotePendingRef.current) return
    remotePendingRef.current = pendingKey
    setRemotePendingAction(pendingKey)
    setRemoteError('')
    try {
      const payload = await requestJson(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      const remoteControl = body && typeof body.remoteControl === 'boolean' ? body.remoteControl : null
      let responseRemote = payload.remote && typeof payload.remote === 'object' && !Array.isArray(payload.remote) ? payload.remote : null
      if (responseRemote && remoteControl != null && responseRemote.enabled === undefined) {
        responseRemote = Object.assign({}, responseRemote, { enabled: remoteControl })
      }
      if (responseRemote) applyRemote(responseRemote)
      const responseService = payload.service && typeof payload.service === 'object' && !Array.isArray(payload.service) ? payload.service : null
      if (responseService) {
        setService((previous) => {
          const merged = mergeService(previous, responseService)
          const serviceRemote = responseService.remote && typeof responseService.remote === 'object' ? responseService.remote : null
          if (remoteControl != null && !(serviceRemote && serviceRemote.enabled !== undefined)) {
            merged.remote = normalizeRemote({ enabled: remoteControl }, merged.remote)
          }
          return merged
        })
      } else if (remoteControl != null && !responseRemote) {
        setService((previous) => {
          if (!previous) return previous
          return Object.assign({}, previous, {
            remote: normalizeRemote({ enabled: remoteControl }, previous.remote),
            updatedAt: Date.now(),
          })
        })
      }
      if (payload.settings && typeof payload.settings === 'object' && !Array.isArray(payload.settings)) {
        const nextSettings = normalizeSettings(payload.settings)
        if (remoteControl != null && payload.settings.remoteControl === undefined) nextSettings.remoteControl = remoteControl
        applySettings(nextSettings)
      }
    } catch (error) {
      const failurePayload = errorPayload(error)
      const failedService = failurePayload?.service
      if (failedService && typeof failedService === 'object') setService((previous) => mergeService(previous, failedService))
      const failedRemote = failurePayload?.remote
      if (failedRemote && typeof failedRemote === 'object') applyRemote(failedRemote)
      setRemoteError(remoteErrorMessage(error))
    } finally {
      remotePendingRef.current = ''
      setRemotePendingAction('')
    }
  }

  const toggleRemote = () => {
    runRemoteRequest('toggle', '/api/lan/settings', { remoteControl: remote.enabled !== true })
  }

  const respondRemoteRequest = (requestId: string, control: boolean) => {
    runRemoteRequest('approve:' + requestId + ':' + (control ? 'control' : 'view'), '/api/lan/remote', { action: 'approve', requestId, control })
  }

  const denyRemoteRequest = (requestId: string) => {
    runRemoteRequest('deny:' + requestId, '/api/lan/remote', { action: 'deny', requestId })
  }

  const stopRemote = () => {
    runRemoteRequest('stop', '/api/lan/remote', { action: 'stop' })
  }

  const copyAddress = async (url: string) => {
    const ok = await copyText(url)
    if (!ok) {
      setActionError(tRef.current('copyFailed'))
      return
    }
    setCopiedUrl(url)
    if (copyTimerRef.current != null) clearTimeout(copyTimerRef.current)
    copyTimerRef.current = setTimeout(() => setCopiedUrl(''), 1600)
  }

  const openChat = () => {
    if (!chatUrl) return
    try {
      window.open(chatUrl, '_blank', 'noopener,noreferrer')
    } catch {
      setActionError(tRef.current('openChatBlocked'))
    }
  }

  const saveSettings = async () => {
    if (saving) return
    const port = Number.parseInt(form.port, 10)
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      setSaveError(tRef.current('invalidPort'))
      return
    }
    const maxClients = form.maxClients === '' ? 100 : Number.parseInt(form.maxClients, 10)
    if (!Number.isInteger(maxClients) || maxClients < 1 || maxClients > 100) {
      setSaveError(tRef.current('invalidMaxClients'))
      return
    }
    setSaving(true)
    setSaveError('')
    setSaveNote('')
    const body = { port, roomName: String(form.roomName || '').trim(), autoStart: !!form.autoStart, maxClients }
    try {
      const payload = await requestJson('/api/lan/settings', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      const raw = payload.settings && typeof payload.settings === 'object' ? payload.settings : payload.config && typeof payload.config === 'object' ? payload.config : {}
      const saved = normalizeSettings(Object.assign({}, settings || {}, body, raw))
      applySettings(saved)
      formDirtyRef.current = false
      setForm(formFromSettings(saved))
      const responseService = payload.service && typeof payload.service === 'object' ? payload.service : null
      if (responseService) setService((previous) => mergeService(previous, responseService))
      const appliedPort = responseService && responseService.port != null ? responseService.port : service && service.port != null ? service.port : null
      const needsRestart = payload.restartRequired === true || (appliedPort != null && saved.port != null && saved.port !== appliedPort)
      setSaveNote(needsRestart ? tRef.current('saved') + ' ' + tRef.current('restartHint') : tRef.current('saved'))
      setSettingsError('')
      refreshService()
    } catch (error) {
      const failedService = errorPayload(error)?.service
      if (failedService && typeof failedService === 'object') setService((previous) => mergeService(previous, failedService))
      setSaveError(withDetail(tRef.current('saveFailed'), error))
    } finally {
      setSaving(false)
    }
  }

  const onTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const next = tab === 'service' ? 'settings' : 'service'
    setTab(next)
    try {
      const node = document.getElementById(idBase + '-tab-' + next)
      if (node && typeof node.focus === 'function') node.focus()
    } catch { /* ignore when there is no DOM */ }
  }

  return {
    idBase,
    active,
    t,
    open,
    setOpen,
    toggle,
    tab,
    setTab,
    onTabKeyDown,
    service,
    form,
    loadError,
    settingsError,
    actionError,
    actionPending,
    sseState,
    saving,
    saveNote,
    saveError,
    copiedUrl,
    remotePendingAction,
    remoteError,
    bodyRef,
    status,
    statusLabel,
    onlineCount,
    urls,
    clients,
    logs,
    bannerText,
    remote,
    uptimeText,
    canOpenChat,
    openChatHint,
    updateForm,
    retryAll,
    runAction,
    toggleRemote,
    respondRemoteRequest,
    denyRemoteRequest,
    stopRemote,
    copyAddress,
    openChat,
    saveSettings,
  }
}
