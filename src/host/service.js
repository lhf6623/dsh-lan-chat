// HubService：管理 HubServer 的启动/停止/重启，并维护管理面状态与日志。
// 不持久化聊天/文件内容；settings 只存端口、房间名这类配置。
import { HubServer } from './hub-server.js'

export class HubService {
  #server = null
  #settings
  #identity
  #logger
  #remoteProvider
  #remoteAddressOf
  #logs = []
  #subscribers = new Set()
  #starting = false
  #error = null
  #statusTimer = null
  #statusSignature = ''

  constructor({ identity, settings, logger, remoteProvider, remoteAddressOf } = {}) {
    this.#identity = identity
    this.#settings = settings ?? {}
    this.#logger = logger
    this.#remoteProvider = remoteProvider
    this.#remoteAddressOf = typeof remoteAddressOf === 'function' ? remoteAddressOf : undefined
  }

  get settings() {
    return this.#settings
  }

  get running() {
    return Boolean(this.#server?.running)
  }

  async start() {
    if (this.#server?.running) return this.status()
    if (this.#starting) return this.status()
    this.#starting = true
    this.#error = null
    this.#publish({ type: 'service', service: this.status() })
    try {
      const server = new HubServer({
        settings: this.#settings,
        logger: this.#logger,
        remoteProvider: this.#remoteProvider,
        remoteAddressOf: this.#remoteAddressOf,
        onRemoteChange: () => this.#publish({ type: 'service', service: this.status() }),
      })
      await server.start()
      this.#server = server
      this.log('info', `服务已启动：${server.urls().join(' / ') || `端口 ${server.port}`}`)
      this.#watchStatus()
      return this.status()
    } catch (error) {
      this.#server = null
      this.#error = error?.message ?? String(error)
      this.log('error', `启动失败：${this.#error}`)
      throw error
    } finally {
      this.#starting = false
      this.#publish({ type: 'service', service: this.status() })
    }
  }

  async stop() {
    const server = this.#server
    this.#server = null
    this.#stopStatusWatch()
    if (!server) return this.status()
    await server.stop()
    this.log('info', '服务已停止')
    this.#publish({ type: 'service', service: this.status() })
    return this.status()
  }

  async restart() {
    await this.stop()
    return this.start()
  }

  status() {
    const base = this.#server?.status() ?? {
      running: false,
      port: null,
      urls: [],
      startedAt: null,
      clients: [],
      online: 0,
      roomName: this.#settings.roomName || '局域网聊天',
    }
    return {
      ...base,
      remote: this.#server?.remoteState() ?? base.remote ?? {
        enabled: this.#settings.remoteControl === true,
        supported: false,
        platform: process.platform,
        active: false,
        sessions: [],
        permissions: { screen: null, accessibility: null },
        error: '',
        passwordSet: this.#hasRemotePassword(),
      },
      running: Boolean(this.#server?.running),
      starting: this.#starting,
      error: this.#error,
      settings: this.publicSettings(),
      logs: this.#logs.slice(-50),
    }
  }

  publicSettings() {
    return {
      port: this.#settings.port,
      autoStart: this.#settings.autoStart !== false,
      roomName: this.#settings.roomName || '局域网聊天',
      maxClients: this.#settings.maxClients || 100,
      maxFileBytes: this.#settings.maxFileBytes,
      remoteControl: this.#settings.remoteControl === true,
      remotePasswordSet: this.#hasRemotePassword(),
    }
  }

  #hasRemotePassword() {
    return Boolean(this.#settings.remotePasswordHash && this.#settings.remotePasswordSalt)
  }

  applySettings(next) {
    const previous = this.#settings
    this.#settings = next
    if (this.#server?.running) {
      this.#server.setRoomName(next.roomName)
      this.#server.setMaxClients(next.maxClients)
      this.#server.setRemoteControlEnabled(next.remoteControl === true)
      this.#server.setRemotePasswordCredentials(next.remotePasswordHash, next.remotePasswordSalt)
    }
    const restartRequired = Boolean(this.#server?.running) && previous.port !== next.port
    this.#statusSignature = ''
    this.#publish({ type: 'service', service: this.status() })
    return { restartRequired }
  }

  remoteState() {
    return this.#server?.remoteState() ?? {
      enabled: this.#settings.remoteControl === true,
      supported: false,
      platform: process.platform,
      active: false,
      sessions: [],
      permissions: { screen: null, accessibility: null },
      error: '',
      passwordSet: this.#hasRemotePassword(),
    }
  }

  async remoteAction(payload) {
    if (!this.#server) throw Object.assign(new Error('service-stopped'), { code: 'service-stopped' })
    return await this.#server.remoteAction(payload)
  }

  subscribe(listener) {
    this.#subscribers.add(listener)
    return () => this.#subscribers.delete(listener)
  }

  log(level, message) {
    const entry = { at: Date.now(), level, message: String(message).slice(0, 400) }
    this.#logs.push(entry)
    if (this.#logs.length > 200) this.#logs.splice(0, this.#logs.length - 200)
    this.#publish({ type: 'log', log: entry })
  }

  #publish(payload) {
    for (const listener of [...this.#subscribers]) {
      try {
        listener(payload)
      } catch (error) {
        this.#logger?.warn?.(`[lan-chat] 管理面订阅失败：${error?.message ?? error}`)
      }
    }
  }

  /** 在线客户端变化不会主动发事件；轮询签名变化，2 秒内把新状态推给管理面板。 */
  #watchStatus() {
    this.#stopStatusWatch()
    this.#statusSignature = ''
    this.#statusTimer = setInterval(() => {
      if (!this.#server?.running) return
      const status = this.status()
      const signature = JSON.stringify({
        running: status.running,
        port: status.port,
        online: status.online,
        roomName: status.roomName,
        clients: status.clients.map((client) => `${client.id}:${client.online ? 1 : 0}`).sort(),
      })
      if (signature === this.#statusSignature) return
      this.#statusSignature = signature
      this.#publish({ type: 'service', service: status })
    }, 2000)
    this.#statusTimer.unref?.()
  }

  #stopStatusWatch() {
    if (this.#statusTimer) clearInterval(this.#statusTimer)
    this.#statusTimer = null
  }
}
