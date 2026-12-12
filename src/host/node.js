// LanNode：一个 DSH 进程在局域网里的"节点"。
//
// 职责（M1）：
//   · 在 0.0.0.0:<port> 上开 HTTP 服务，暴露 /v1/info、/v1/handshake、/v1/message、/v1/events
//   · 通过 Discovery 找到同网段的其它节点，回探并维护 online/offline
//   · 收发聊天事件，把事件推给本机订阅者（本机面板）
//
// 与 DSH 无关：这个类只依赖 node:http / node:crypto / 内置 fetch，所以可以脱离 DSH 单测。
import http from 'node:http'
import crypto from 'node:crypto'
import { EventEmitter } from 'node:events'
import { Discovery } from './discovery.js'
import {
  PROTOCOL_VERSION,
  FEATURES,
  PEER_TTL_MS,
  HISTORY_LIMIT,
  MAX_MESSAGE_BYTES,
  MAX_PEERS,
} from './constants.js'

const TOKEN_MESSAGE = 'lan/v1'
const PROBE_TIMEOUT_MS = 1500
const POST_TIMEOUT_MS = 4000
const MAX_TEXT_LENGTH = 8000

function tokenFor(secret) {
  return crypto.createHmac('sha256', secret).update(TOKEN_MESSAGE).digest('hex')
}

function json(res, status, value) {
  const body = Buffer.from(JSON.stringify(value))
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': body.length, 'cache-control': 'no-store' })
  res.end(body)
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

export class LanNode extends EventEmitter {
  #server = null
  #discovery = null
  #identity
  #settings
  #peers = new Map()
  #history = []
  #subscribers = new Set()
  #seen = new Set()
  #seq = 0
  #timers = []
  #stopped = false

  /**
   * @param {{ identity: { id: string, name: string }, settings: Record<string, any>, logger?: { warn?: Function, info?: Function } }} options
   */
  constructor({ identity, settings, logger } = {}) {
    super()
    this.#identity = identity
    this.#settings = settings ?? {}
    this.logger = logger
    this.port = 0
    this.discoveryPort = 0
  }

  get identity() {
    return this.#identity
  }

  get settings() {
    return this.#settings
  }

  // ---------------------------------------------------------------- 生命周期

  async start() {
    if (this.#stopped) throw new Error('LanNode already stopped')
    const server = http.createServer((req, res) => {
      this.#handle(req, res).catch((error) => {
        this.logger?.warn?.(`[lan-chat] request failed: ${error?.message ?? error}`)
        try {
          json(res, 500, { ok: false, error: 'internal' })
        } catch {
          /* headers already sent */
        }
      })
    })
    server.keepAliveTimeout = 30_000
    this.#server = server
    this.port = await this.#listen(server, this.#settings.port ?? 0)

    if (this.#settings.autoDiscover !== false) {
      const discovery = new Discovery()
      this.#discovery = discovery
      discovery.on('announce', (peer) => this.#onAnnounce(peer))
      discovery.on('error', (error) => this.logger?.warn?.(`[lan-chat] discovery: ${error?.message ?? error}`))
      const ok = await discovery.start({
        id: this.#identity.id,
        name: this.#identity.name,
        port: this.port,
        discoveryPort: this.#settings.discoveryPort ?? 0,
        seeds: this.#settings.seeds ?? [],
      })
      this.discoveryPort = discovery.port
      if (!ok) this.logger?.warn?.('[lan-chat] UDP 发现端口绑定失败，暂时只能手动添加同事')
    }

    const sweep = setInterval(() => this.#sweepPeers(), 3000)
    sweep.unref?.()
    this.#timers.push(sweep)
    return { port: this.port, discoveryPort: this.discoveryPort }
  }

  async #listen(server, wanted) {
    const attempt = (port) =>
      new Promise((resolve, reject) => {
        const onListening = () => {
          server.off('error', onError)
          resolve(server.address()?.port ?? port)
        }
        const onError = (error) => {
          server.off('listening', onListening)
          reject(error)
        }
        server.once('listening', onListening)
        server.once('error', onError)
        server.listen(port, '0.0.0.0')
      })
    try {
      return await attempt(wanted)
    } catch (error) {
      if (error?.code !== 'EADDRINUSE' || wanted === 0) throw error
      this.logger?.warn?.(`[lan-chat] 端口 ${wanted} 被占用，改用随机端口`)
      return await attempt(0)
    }
  }

  async stop() {
    this.#stopped = true
    for (const timer of this.#timers) clearInterval(timer)
    this.#timers = []
    this.#subscribers.clear()
    await this.#discovery?.stop()
    this.#discovery = null
    const server = this.#server
    this.#server = null
    if (server) {
      await new Promise((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections?.()
        setTimeout(resolve, 500).unref?.()
      })
    }
  }

  // ---------------------------------------------------------------- 对外（本机 UI / index.js）

  state() {
    return {
      self: { id: this.#identity.id, name: this.#identity.name, port: this.port, discoveryPort: this.discoveryPort, features: FEATURES },
      settings: this.#publicSettings(),
      peers: [...this.#peers.values()]
        .map((peer) => ({ id: peer.id, name: peer.name, host: peer.host, port: peer.port, online: peer.online, lastSeen: peer.lastSeen }))
        .sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name)),
      messages: this.#history.slice(-HISTORY_LIMIT),
    }
  }

  #publicSettings() {
    const { roomSecret, ...rest } = this.#settings
    return { ...rest, hasRoomSecret: Boolean(roomSecret), seeds: rest.seeds ?? [] }
  }

  /** 订阅本机事件：{ type: 'message'|'peers'|'self'|'error', ... }。返回取消函数。 */
  subscribe(listener) {
    this.#subscribers.add(listener)
    return () => this.#subscribers.delete(listener)
  }

  #notify(payload) {
    for (const listener of [...this.#subscribers]) {
      try {
        listener(payload)
      } catch (error) {
        this.logger?.warn?.(`[lan-chat] subscriber failed: ${error?.message ?? error}`)
      }
    }
  }

  applySettings(next) {
    this.#settings = next
    if (this.#discovery) this.#discovery.announceNow()
    this.#notify({ type: 'self', state: this.state() })
  }

  rename(name) {
    const trimmed = String(name ?? '').trim().slice(0, 60)
    if (!trimmed || trimmed === this.#identity.name) return this.#identity
    this.#identity = { ...this.#identity, name: trimmed }
    if (this.#discovery) this.#discovery.announceNow()
    this.#notify({ type: 'self', state: this.state() })
    return this.#identity
  }

  /** 单播一条 announce（手动添加 peer、自测用）。 */
  announce(host, port) {
    this.#discovery?.announceTo(host, port)
  }

  /**
   * 手动添加一个同事（广播被挡时的兜底）。
   *
   * 直接打对方的 /v1/info 并采用它报的 id——不能用「地址」当 id，
   * 否则后续再收到同一台机器的 UDP announce 时会变成两个 peer。
   */
  async addPeer(host, port) {
    this.#discovery?.announceTo(host, port)
    try {
      const response = await fetch(`http://${host}:${port}/v1/info`, {
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
        headers: { 'cache-control': 'no-store' },
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const info = await response.json()
      if (!info?.id) throw new Error('missing id')
      const peer = this.#upsertPeer({
        id: String(info.id),
        name: String(info.name || `${host}:${port}`).slice(0, 60),
        host,
        port,
      })
      peer.online = info.proto === PROTOCOL_VERSION
      peer.lastSeen = Date.now()
      if (!peer.online) throw new Error('protocol mismatch')
      this.#notify({ type: 'peers', peers: this.state().peers })
      return peer
    } catch (error) {
      const peer = this.#upsertPeer({ id: `manual:${host}:${port}`, name: `${host}:${port}`, host, port, manual: true })
      peer.online = false
      this.#notify({ type: 'peers', peers: this.state().peers })
      this.logger?.warn?.(`[lan-chat] 添加 ${host}:${port} 失败: ${error?.message ?? error}`)
      return peer
    }
  }

  /** 广播聊天；to 传 peerId 时只发给这一个。 */
  sendText(text, to) {
    const body = String(text ?? '')
    if (!body.trim()) return null
    if (body.length > MAX_TEXT_LENGTH) throw new Error('message too long')
    const event = this.#record({ kind: 'text', text: body })
    const targets = this.#targets(to)
    for (const peer of targets) this.#deliver(peer, event)
    return event
  }

  // ---------------------------------------------------------------- peer 管理

  #targets(to) {
    const online = [...this.#peers.values()].filter((peer) => peer.online)
    if (!to) return online
    const target = this.#peers.get(to)
    return target?.online ? [target] : []
  }

  #onAnnounce(announce) {
    if (!announce?.port || !announce?.id) return
    const existing = this.#peers.get(announce.id)
    if (existing && !existing.manual && Date.now() - (existing.lastSeen ?? 0) < 1000) {
      existing.lastSeen = Date.now()
      return
    }
    const peer = this.#upsertPeer({
      id: announce.id,
      name: announce.name || `${announce.address}:${announce.port}`,
      host: announce.address,
      port: announce.port,
    })
    peer.lastSeen = Date.now()
    this.#probe(peer).catch(() => {})
  }

  #upsertPeer(input) {
    if (!this.#peers.has(input.id) && this.#peers.size >= MAX_PEERS) {
      // 超量时丢掉最久没露面的离线 peer
      let victim = null
      for (const peer of this.#peers.values()) {
        if (peer.online) continue
        if (!victim || (peer.lastSeen ?? 0) < (victim.lastSeen ?? 0)) victim = peer
      }
      if (victim) this.#peers.delete(victim.id)
      else return { ...input, online: false, lastSeen: 0 }
    }
    const previous = this.#peers.get(input.id)
    const peer = {
      id: input.id,
      name: input.name || previous?.name || input.id,
      host: input.host,
      port: input.port,
      manual: input.manual === true || previous?.manual === true,
      online: previous?.online ?? false,
      lastSeen: previous?.lastSeen ?? 0,
      probe: previous?.probe ?? null,
    }
    this.#peers.set(peer.id, peer)
    this.#notify({ type: 'peers', peers: this.state().peers })
    return peer
  }

  async #probe(peer) {
    if (peer.probe) return peer.probe
    peer.probe = (async () => {
      try {
        const response = await fetch(`http://${peer.host}:${peer.port}/v1/info`, {
          signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
          headers: { 'cache-control': 'no-store' },
        })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const info = await response.json()
        if (info?.id !== peer.id) throw new Error('identity mismatch')
        if (info?.proto !== PROTOCOL_VERSION) throw new Error(`protocol ${info?.proto} incompatible`)
        peer.name = info.name || peer.name
        peer.online = true
        peer.lastSeen = Date.now()
      } catch {
        peer.online = false
      } finally {
        peer.probe = null
        this.#notify({ type: 'peers', peers: this.state().peers })
      }
    })()
    return peer.probe
  }

  #sweepPeers() {
    const now = Date.now()
    let changed = false
    for (const peer of this.#peers.values()) {
      if (!peer.online) continue
      if (now - (peer.lastSeen ?? 0) > PEER_TTL_MS) {
        peer.online = false
        changed = true
      }
    }
    if (changed) this.#notify({ type: 'peers', peers: this.state().peers })
  }

  // ---------------------------------------------------------------- 事件

  #record(partial) {
    const event = {
      seq: ++this.#seq,
      id: crypto.randomUUID(),
      at: Date.now(),
      from: { id: this.#identity.id, name: this.#identity.name },
      ...partial,
    }
    this.#remember(event)
    this.#notify({ type: 'message', message: event })
    return event
  }

  /** 收到对端事件：去重、入库、推给本机 UI。 */
  #accept(raw) {
    if (!raw || typeof raw !== 'object') return null
    const id = typeof raw.id === 'string' ? raw.id : null
    if (!id || this.#seen.has(id)) return null
    const kind = typeof raw.kind === 'string' ? raw.kind : ''
    if (kind !== 'text' && kind !== 'system') return null
    const from = raw.from && typeof raw.from === 'object' ? raw.from : null
    if (!from?.id || from.id === this.#identity.id) return null
    const event = {
      seq: ++this.#seq,
      id,
      at: Number(raw.at) || Date.now(),
      kind,
      from: { id: String(from.id), name: String(from.name ?? '同事').slice(0, 60) },
      text: typeof raw.text === 'string' ? raw.text.slice(0, MAX_TEXT_LENGTH) : '',
    }
    this.#seen.add(id)
    if (this.#seen.size > 2000) this.#seen = new Set([...this.#seen].slice(-500))
    this.#remember(event)
    this.#notify({ type: 'message', message: event })
    return event
  }

  #remember(event) {
    this.#history.push(event)
    if (this.#history.length > HISTORY_LIMIT) this.#history.splice(0, this.#history.length - HISTORY_LIMIT)
  }

  async #deliver(peer, event) {
    const secret = this.#settings.roomSecret
    try {
      const response = await fetch(`http://${peer.host}:${peer.port}/v1/message`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(secret ? { 'x-lan-token': tokenFor(secret) } : {}),
        },
        body: JSON.stringify(event),
        signal: AbortSignal.timeout(POST_TIMEOUT_MS),
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
    } catch (error) {
      peer.online = false
      this.logger?.warn?.(`[lan-chat] 发送给 ${peer.name} 失败: ${error?.message ?? error}`)
      this.#notify({ type: 'peers', peers: this.state().peers })
      this.#notify({ type: 'error', message: `发送给 ${peer.name} 失败` })
    }
  }

  // ---------------------------------------------------------------- HTTP（同事 → 本机）

  #authorised(req) {
    const secret = this.#settings.roomSecret
    if (!secret) return true
    return req.headers['x-lan-token'] === tokenFor(secret)
  }

  async #handle(req, res) {
    const url = new URL(req.url ?? '/', 'http://lan.internal')
    const pathname = url.pathname

    if (pathname === '/v1/info' && req.method === 'GET') {
      return json(res, 200, {
        v: 1,
        proto: PROTOCOL_VERSION,
        id: this.#identity.id,
        name: this.#identity.name,
        port: this.port,
        features: FEATURES,
      })
    }

    if (pathname === '/v1/handshake' && req.method === 'POST') {
      if (!this.#authorised(req)) return json(res, 403, { ok: false, error: 'bad-token' })
      await readBody(req, 16_384).catch(() => Buffer.alloc(0))
      return json(res, 200, { ok: true, to: { id: this.#identity.id, name: this.#identity.name, proto: PROTOCOL_VERSION } })
    }

    if (pathname === '/v1/message' && req.method === 'POST') {
      if (!this.#authorised(req)) return json(res, 403, { ok: false, error: 'bad-token' })
      let raw
      try {
        raw = await readBody(req, MAX_MESSAGE_BYTES)
      } catch {
        return json(res, 413, { ok: false, error: 'too-large' })
      }
      let event
      try {
        event = JSON.parse(raw.toString('utf8'))
      } catch {
        return json(res, 400, { ok: false, error: 'bad-json' })
      }
      const accepted = this.#accept(event)
      if (!accepted) return json(res, 202, { ok: true, ignored: true })
      return json(res, 200, { ok: true, seq: accepted.seq })
    }

    if (pathname === '/v1/events' && req.method === 'GET') {
      if (!this.#authorised(req)) return json(res, 403, { ok: false, error: 'bad-token' })
      const since = Number(url.searchParams.get('since') ?? 0) || 0
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store',
        connection: 'keep-alive',
      })
      for (const event of this.#history.filter((item) => item.seq > since)) {
        res.write(`id: ${event.seq}\ndata: ${JSON.stringify(event)}\n\n`)
      }
      res.write(': ready\n\n')
      const unsubscribe = this.subscribe((payload) => {
        if (payload.type !== 'message') return
        try {
          res.write(`id: ${payload.message.seq}\ndata: ${JSON.stringify(payload.message)}\n\n`)
        } catch {
          /* socket gone */
        }
      })
      const heartbeat = setInterval(() => res.write(': ping\n\n'), 20_000)
      heartbeat.unref?.()
      req.on('close', () => {
        clearInterval(heartbeat)
        unsubscribe()
      })
      return undefined
    }

    return json(res, 404, { ok: false, error: 'not-found' })
  }
}
