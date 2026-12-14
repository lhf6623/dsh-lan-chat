import { interpolate, toInt, toNumber, timestamp } from './lib/util'
import type { LogEntry, RemoteDisplay, RemotePending, RemoteSession, RemoteState, ServiceClient, ServiceSettings, ServiceState, ServiceStatus, ServiceUrl, SettingsForm } from './types'

export const MAX_LOGS = 100
export const SHOWN_LOGS = 40

export function statusFrom(source: any): ServiceStatus {
  const raw = source && (source.status !== undefined ? source.status : source.state !== undefined ? source.state : source.phase)
  if (typeof raw === 'string') {
    const status = raw.trim().toLowerCase()
    if (['running', 'started', 'up', 'listening', 'online', 'active'].indexOf(status) >= 0) return 'running'
    if (['starting', 'booting', 'pending', 'opening'].indexOf(status) >= 0) return 'starting'
    if (['stopping', 'closing', 'shutting-down', 'shutdown'].indexOf(status) >= 0) return 'stopping'
    if (['stopped', 'idle', 'down', 'offline', 'closed', 'disabled'].indexOf(status) >= 0) return 'stopped'
    if (['error', 'failed', 'failure', 'crashed'].indexOf(status) >= 0) return 'error'
  }
  // Host contract has independent running / starting / error flags: error wins,
  // then starting (running may still be true while restarting), then running.
  if (source && (source.error || source.lastError)) return 'error'
  if (source && source.starting === true) return 'starting'
  if (source && source.running === true) return 'running'
  if (source && source.running === false) return 'stopped'
  return 'unknown'
}

export function statusKey(status: ServiceStatus | string): string {
  if (status === 'running') return 'statusRunning'
  if (status === 'stopped') return 'statusStopped'
  if (status === 'starting') return 'statusStarting'
  if (status === 'stopping') return 'statusStopping'
  if (status === 'error') return 'statusError'
  return 'statusUnknown'
}

export function normalizeUrls(items: any, fallbackPort?: number | null): ServiceUrl[] {
  const result: ServiceUrl[] = []
  const seen = Object.create(null)
  for (const item of items || []) {
    let url = ''
    let label = ''
    if (typeof item === 'string') {
      url = item
    } else if (item && typeof item === 'object') {
      if (typeof item.url === 'string') url = item.url
      else if (typeof item.href === 'string') url = item.href
      else {
        const host = item.address || item.host || item.ip || item.name
        const port = toInt(item.port) != null ? toInt(item.port) : fallbackPort
        if (host) url = /^https?:\/\//i.test(String(host)) ? String(host) : 'http://' + host + (port != null ? ':' + port : '')
      }
      if (typeof item.label === 'string') label = item.label
      else if (typeof item.name === 'string' && !url) label = item.name
    }
    if (!url) continue
    if (!/^https?:\/\//i.test(url)) url = 'http://' + url
    if (seen[url]) continue
    seen[url] = true
    result.push({ url, label: label || url.replace(/^https?:\/\//i, '') })
  }
  return result
}

export function normalizeClients(items: any): ServiceClient[] {
  const result: ServiceClient[] = []
  const seen = Object.create(null)
  for (let index = 0; index < (items || []).length; index += 1) {
    const item = items[index]
    if (typeof item === 'string') {
      result.push({ id: item, name: item, ip: '', joinedAt: null })
      continue
    }
    if (!item || typeof item !== 'object') continue
    if (item.online === false || item.connected === false) continue
    const id = item.id != null ? item.id : item.clientId != null ? item.clientId : item.peerId != null ? item.peerId : item.name != null ? item.name : 'client-' + index
    if (seen[id]) continue
    seen[id] = true
    const name = item.name != null ? item.name : item.nick != null ? item.nick : item.displayName != null ? item.displayName : item.clientName != null ? item.clientName : ''
    const ip = item.ip != null ? item.ip : item.address != null ? item.address : item.host != null ? item.host : ''
    const joinedAt = item.joinedAt != null ? item.joinedAt : item.joined != null ? item.joined : item.connectedAt != null ? item.connectedAt : item.at != null ? item.at : item.time
    result.push({ id: String(id), name: String(name || ''), ip: String(ip || ''), joinedAt: joinedAt != null ? joinedAt : null })
  }
  return result
}

export function triState(value: any): boolean | null {
  if (value === true || value === 'true') return true
  if (value === false || value === 'false') return false
  return null
}

export function normalizeRemotePending(items: any): RemotePending[] {
  const result: RemotePending[] = []
  const seen = Object.create(null)
  if (!Array.isArray(items)) return result
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index]
    if (!item || typeof item !== 'object') continue
    const rawId = item.id != null ? item.id : item.requestId != null ? item.requestId : ''
    const id = rawId === '' ? '' : String(rawId)
    if (!id || seen[id]) continue
    seen[id] = true
    const rawName = item.clientName != null ? item.clientName : item.name != null ? item.name : item.client != null ? item.client : ''
    const at = item.at != null ? item.at : item.requestedAt != null ? item.requestedAt : item.time != null ? item.time : null
    result.push({ id, clientName: rawName == null ? '' : String(rawName), at })
  }
  return result
}

export function normalizeRemoteSessions(items: any): RemoteSession[] {
  const result: RemoteSession[] = []
  if (!Array.isArray(items)) return result
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index]
    if (!item || typeof item !== 'object') continue
    const rawId = item.id != null ? item.id : item.sessionId != null ? item.sessionId : 'session-' + index
    const rawName = item.clientName != null ? item.clientName : item.name != null ? item.name : item.client != null ? item.client : ''
    const startedAt = item.startedAt != null ? item.startedAt : item.started != null ? item.started : item.at != null ? item.at : null
    const lastSeenAt = item.lastSeenAt != null ? item.lastSeenAt : item.lastSeen != null ? item.lastSeen : null
    result.push({
      id: String(rawId),
      clientName: rawName == null ? '' : String(rawName),
      control: item.control === true || item.control === 'true',
      displayId: item.displayId != null ? String(item.displayId) : '',
      displayLabel: item.displayLabel != null ? String(item.displayLabel) : '',
      startedAt,
      lastSeenAt,
    })
  }
  return result
}

export function normalizeRemoteDisplays(items: any): RemoteDisplay[] {
  const result: RemoteDisplay[] = []
  if (!Array.isArray(items)) return result
  const seen = Object.create(null)
  for (const item of items) {
    if (!item || typeof item !== 'object') continue
    const id = item.id != null ? String(item.id) : ''
    if (!id || seen[id]) continue
    seen[id] = true
    result.push({
      id,
      label: typeof item.label === 'string' && item.label ? item.label : 'Display ' + id,
      width: Number(item.width) || 0,
      height: Number(item.height) || 0,
      primary: item.primary === true,
    })
  }
  return result
}

export function normalizeRemote(input: any, previous?: RemoteState | null): RemoteState | null {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : null
  const prev: RemoteState | null = previous && typeof previous === 'object' && !Array.isArray(previous) ? previous : null
  if (!source) return prev
  const prevPermissions: { screen?: unknown; accessibility?: unknown } = prev && prev.permissions && typeof prev.permissions === 'object' ? prev.permissions : {}
  const rawPermissions = source.permissions && typeof source.permissions === 'object' && !Array.isArray(source.permissions) ? source.permissions : null
  const boolFrom = (key: string): boolean => {
    if (source[key] !== undefined) return source[key] === true || source[key] === 'true'
    const previousValue = prev ? (prev as unknown as Record<string, unknown>)[key] : undefined
    return !!(previousValue === true || previousValue === 'true')
  }
  let screen = triState(prevPermissions.screen)
  let accessibility = triState(prevPermissions.accessibility)
  if (rawPermissions) {
    if (rawPermissions.screen !== undefined) screen = triState(rawPermissions.screen)
    if (rawPermissions.accessibility !== undefined) accessibility = triState(rawPermissions.accessibility)
  }
  return {
    enabled: boolFrom('enabled'),
    supported: boolFrom('supported'),
    platform: typeof source.platform === 'string' ? source.platform : prev && typeof prev.platform === 'string' ? prev.platform : '',
    active: boolFrom('active'),
    pending: Array.isArray(source.pending) ? normalizeRemotePending(source.pending) : prev && Array.isArray(prev.pending) ? prev.pending : [],
    sessions: Array.isArray(source.sessions) ? normalizeRemoteSessions(source.sessions) : prev && Array.isArray(prev.sessions) ? prev.sessions : [],
    displays: Array.isArray(source.displays) ? normalizeRemoteDisplays(source.displays) : prev && Array.isArray(prev.displays) ? prev.displays : [],
    permissions: { screen, accessibility },
    error: source.error !== undefined ? (source.error == null ? '' : String(source.error)) : prev && prev.error != null ? String(prev.error) : '',
  }
}

let LOG_SEQ = 0
function nextLogId() {
  LOG_SEQ += 1
  return 'dlan-log-' + LOG_SEQ
}

export function normalizeLog(entry: any): LogEntry | null {
  if (entry == null) return null
  if (typeof entry === 'string') return { id: nextLogId(), at: null, level: 'info', message: entry }
  if (typeof entry !== 'object') return null
  const message = entry.message != null ? entry.message : entry.text != null ? entry.text : entry.msg != null ? entry.msg : entry.line
  if (message == null || message === '') return null
  const at = entry.at != null ? entry.at : entry.time != null ? entry.time : entry.timestamp != null ? entry.timestamp : entry.ts
  const rawLevel = String(entry.level != null ? entry.level : entry.kind != null ? entry.kind : entry.type != null ? entry.type : 'info').toLowerCase()
  const level = rawLevel === 'warning' ? 'warn' : rawLevel === 'err' ? 'error' : rawLevel
  return { id: entry.id != null ? String(entry.id) : nextLogId(), at: at != null ? at : null, level, message: String(message) }
}

export function normalizeSettings(input: any): ServiceSettings {
  const source = input && typeof input === 'object' ? input : {}
  const port = toInt(source.port)
  const maxClients = toInt(source.maxClients != null ? source.maxClients : source.max)
  return {
    port: port != null ? port : null,
    roomName: typeof source.roomName === 'string' ? source.roomName : typeof source.room === 'string' ? source.room : '',
    autoStart: source.autoStart === true || source.autoStart === 'true',
    maxClients: maxClients != null ? maxClients : null,
    remoteControl: source.remoteControl === true || source.remoteControl === 'true',
  }
}

export function formFromSettings(input: any): SettingsForm {
  const source = input && typeof input === 'object' ? input : {}
  return {
    port: source.port != null && source.port !== '' ? String(source.port) : '',
    roomName: typeof source.roomName === 'string' ? source.roomName : '',
    autoStart: source.autoStart === true,
    maxClients: source.maxClients != null && source.maxClients !== '' ? String(source.maxClients) : '',
  }
}

export function sameForm(left: SettingsForm, right: SettingsForm): boolean {
  return left.port === right.port && left.roomName === right.roomName && left.autoStart === right.autoStart && left.maxClients === right.maxClients
}

export function baseService(): ServiceState {
  return {
    status: 'unknown',
    running: false,
    port: null,
    urls: [],
    clients: [],
    logs: [],
    onlineCount: 0,
    uptimeMs: null,
    uptimeAt: 0,
    uptimeText: '',
    roomName: '',
    maxClients: null,
    error: '',
    settings: null,
    remote: null,
    updatedAt: 0,
  }
}

export function unwrapService(input: any): any {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  if (input.service && typeof input.service === 'object' && !Array.isArray(input.service)) return input.service
  if (input.state && typeof input.state === 'object' && !Array.isArray(input.state)) return input.state
  return input
}

export function mergeService(previous: ServiceState | null | undefined, input: any): ServiceState {
  const base: ServiceState = previous ? Object.assign({}, previous) : baseService()
  const source = unwrapService(input)
  if (!source) return base

  const explicitStatus = source.status !== undefined || source.state !== undefined || source.phase !== undefined || source.running !== undefined || source.starting !== undefined || source.error !== undefined || source.lastError !== undefined
  if (explicitStatus) base.status = statusFrom(source)
  base.running = base.status === 'running' || base.status === 'starting'

  const settingsSource = source.settings && typeof source.settings === 'object' && !Array.isArray(source.settings) ? source.settings : null
  const port = toInt(source.port != null ? source.port : source.listenPort != null ? source.listenPort : source.httpPort != null ? source.httpPort : settingsSource ? settingsSource.port : null)
  if (port != null) base.port = port

  const rawUrls = source.urls != null ? source.urls : source.accessUrls != null ? source.accessUrls : source.addresses != null ? source.addresses : typeof source.url === 'string' ? [source.url] : null
  if (Array.isArray(rawUrls)) base.urls = normalizeUrls(rawUrls, base.port)

  const rawClients = source.clients != null ? source.clients : source.onlineClients != null ? source.onlineClients : source.peers != null ? source.peers : source.connections
  if (Array.isArray(rawClients)) base.clients = normalizeClients(rawClients)

  const rawLogs = source.logs != null ? source.logs : source.recentLogs
  if (Array.isArray(rawLogs)) {
    base.logs = rawLogs.map(normalizeLog).filter((entry: LogEntry | null): entry is LogEntry => entry !== null).slice(-MAX_LOGS)
  }

  const online = toInt(source.onlineCount != null ? source.onlineCount : source.clientCount != null ? source.clientCount : source.online)
  base.onlineCount = online != null ? Math.max(0, online) : base.clients.length

  const room = source.roomName != null ? source.roomName : source.room
  if (typeof room === 'string') base.roomName = room

  const maxClients = toInt(source.maxClients != null ? source.maxClients : source.max != null ? source.max : settingsSource ? settingsSource.maxClients : null)
  if (maxClients != null) base.maxClients = maxClients
  if (settingsSource) base.settings = Object.assign({}, base.settings || {}, settingsSource)
  if (source.remote && typeof source.remote === 'object' && !Array.isArray(source.remote)) {
    base.remote = normalizeRemote(source.remote, base.remote)
  }

  const error = source.error != null ? source.error : source.lastError
  if (error != null && error !== '') base.error = String(error)
  else if (base.status !== 'error') base.error = ''

  if (base.status === 'stopped' || base.status === 'error') {
    base.uptimeMs = null
    base.uptimeText = ''
  } else {
    const startedAt = timestamp(source.startedAt != null ? source.startedAt : source.started_at != null ? source.started_at : source.startTime)
    const uptimeMs = toNumber(source.uptimeMs)
    const uptimeSec = toNumber(source.uptimeSec != null ? source.uptimeSec : typeof source.uptime === 'number' ? source.uptime : null)
    if (startedAt != null) {
      base.uptimeMs = Math.max(0, Date.now() - startedAt)
      base.uptimeAt = Date.now()
    } else if (uptimeMs != null) {
      base.uptimeMs = uptimeMs
      base.uptimeAt = Date.now()
    } else if (uptimeSec != null) {
      base.uptimeMs = uptimeSec * 1000
      base.uptimeAt = Date.now()
    } else if (typeof source.uptime === 'string') {
      base.uptimeText = source.uptime
      base.uptimeMs = null
    }
  }

  base.updatedAt = Date.now()
  return base
}

export function appendLog(previous: ServiceState | null | undefined, raw: any): ServiceState {
  const entry = normalizeLog(raw)
  if (!entry) return previous || baseService()
  const base: ServiceState = previous ? Object.assign({}, previous) : baseService()
  base.logs = (base.logs || []).concat(entry).slice(-MAX_LOGS)
  return base
}

export function pickService(payload: any): any {
  if (!payload || typeof payload !== 'object') return null
  if (payload.service && typeof payload.service === 'object' && !Array.isArray(payload.service)) return payload.service
  if (payload.state && typeof payload.state === 'object' && !Array.isArray(payload.state)) return payload.state
  const type = typeof payload.type === 'string' ? payload.type : ''
  if (type === 'service' || type === 'status' || type === 'ready') return payload
  if (payload.running !== undefined || payload.status !== undefined || payload.port !== undefined || payload.urls !== undefined || payload.clients !== undefined) return payload
  return null
}

export function pickLog(payload: any): any {
  if (!payload || typeof payload !== 'object') return null
  if (payload.log && typeof payload.log === 'object' && !Array.isArray(payload.log)) return payload.log
  if (payload.entry && typeof payload.entry === 'object' && !Array.isArray(payload.entry)) return payload.entry
  if (payload.type === 'log') return payload
  return null
}
