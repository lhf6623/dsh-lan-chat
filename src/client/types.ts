// Shared types for the DSH-side LAN service panel.

export type ServiceStatus = 'running' | 'starting' | 'stopping' | 'stopped' | 'error' | 'unknown'
export type Translator = (key: string) => string

export interface ServiceUrl {
  url: string
  label: string
}

export interface ServiceClient {
  id: string
  name: string
  ip: string
  joinedAt: unknown
}

export interface LogEntry {
  id: string
  at: unknown
  level: string
  message: string
}

export interface RemotePending {
  id: string
  clientName: string
  at: unknown
}

export interface RemoteSession {
  id: string
  clientName: string
  control: boolean
  displayId: string
  displayLabel: string
  startedAt: unknown
  lastSeenAt: unknown
}

export interface RemoteDisplay {
  id: string
  label: string
  width: number
  height: number
  primary: boolean
}

export interface RemotePermissions {
  screen: boolean | null
  accessibility: boolean | null
}

export interface RemoteState {
  enabled: boolean
  supported: boolean
  platform: string
  active: boolean
  pending: RemotePending[]
  sessions: RemoteSession[]
  displays: RemoteDisplay[]
  permissions: RemotePermissions
  error: string
}

export interface ServiceSettings {
  port: number | null
  roomName: string
  autoStart: boolean
  maxClients: number | null
  remoteControl: boolean
}

export interface SettingsForm {
  port: string
  roomName: string
  autoStart: boolean
  maxClients: string
}

export interface ServiceState {
  status: ServiceStatus
  running: boolean
  port: number | null
  urls: ServiceUrl[]
  clients: ServiceClient[]
  logs: LogEntry[]
  onlineCount: number
  uptimeMs: number | null
  uptimeAt: number
  uptimeText: string
  roomName: string
  maxClients: number | null
  error: string
  settings: ServiceSettings | null
  remote: RemoteState | null
  updatedAt: number
}

export interface ApiFailure extends Error {
  payload?: any
}
