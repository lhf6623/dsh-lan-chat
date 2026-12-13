// HubServer：局域网里的 HTTP 服务。
//
// 一个端口同时提供：
//   /                 浏览器聊天页（web/ 静态文件）
//   /api/chat/*       加入、状态、发消息、SSE、WebRTC 信令
//   /healthz          探活
//
// 服务本身不持久化任何聊天/文件内容；只有 ChatRoom 的内存状态。
import http from 'node:http'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ChatRoom } from './chat-room.js'
import { localAddresses } from './store.js'
import {
  HEARTBEAT_MS,
  MAX_SIGNAL_BYTES,
  MAX_MESSAGE_CHARS,
} from './constants.js'
import {
  checkFence,
  getCookie,
  mimeFor,
  newClientId,
  readJson,
  sanitizeName,
  sendJson,
  setCookie,
  sseHead,
  ssePing,
  sseSend,
  validClientId,
} from './http.js'

const LOCAL_API = '/api/chat'
const WEB_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'web')
const CSP = [
  "default-src 'self'",
  "connect-src 'self'",
  "img-src 'self' data: blob:",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self'",
  "media-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join('; ')

function remoteIp(req) {
  const raw = String(req.socket?.remoteAddress ?? '')
  return raw.replace(/^::ffff:/, '')
}

function parseUrl(req) {
  return new URL(req.url ?? '/', 'http://hub.internal')
}

export class HubServer {
  #server = null
  #room = null
  #port = 0
  #startedAt = 0
  #settings
  #logger

  constructor({ settings = {}, logger } = {}) {
    this.#settings = settings
    this.#logger = logger
  }

  get port() {
    return this.#port
  }

  get room() {
    return this.#room
  }

  get running() {
    return Boolean(this.#server)
  }

  async start() {
    if (this.#server) throw new Error('HubServer already started')
    const server = http.createServer((req, res) => {
      this.#handle(req, res).catch((error) => {
        this.#logger?.warn?.(`[lan-chat] 请求处理失败：${error?.message ?? error}`)
        try {
          sendJson(res, 500, { ok: false, error: 'internal' })
        } catch {
          /* headers 已发出 */
        }
      })
    })
    server.keepAliveTimeout = 30_000
    server.headersTimeout = 35_000
    this.#server = server
    try {
      this.#port = await this.#listen(server, this.#settings.port ?? 0)
    } catch (error) {
      this.#server = null
      throw error
    }
    this.#room = new ChatRoom({
      name: this.#settings.roomName || '局域网聊天',
      maxClients: this.#settings.maxClients || 100,
      logger: this.#logger,
    })
    this.#startedAt = Date.now()
    this.#logger?.info?.(`[lan-chat] Hub 已启动：http://0.0.0.0:${this.#port}`)
    return this.status()
  }

  async stop() {
    const server = this.#server
    this.#server = null
    this.#room?.close()
    this.#room = null
    this.#startedAt = 0
    if (!server) return
    await new Promise((resolve) => {
      server.close(() => resolve())
      server.closeAllConnections?.()
      const timer = setTimeout(resolve, 800)
      timer.unref?.()
    })
    this.#port = 0
    this.#logger?.info?.('[lan-chat] Hub 已停止')
  }

  status() {
    const clients = this.#room?.clients() ?? []
    return {
      running: Boolean(this.#server),
      port: this.#port || null,
      urls: this.#server ? this.urls() : [],
      startedAt: this.#startedAt || null,
      roomName: this.#room?.name ?? this.#settings.roomName ?? '局域网聊天',
      clients,
      online: clients.filter((client) => client.online).length,
    }
  }

  urls() {
    if (!this.#port) return []
    const addresses = localAddresses()
    const urls = addresses.map(({ address }) => `http://${address}:${this.#port}`)
    return urls.length ? urls : [`http://localhost:${this.#port}`]
  }

  setRoomName(name) {
    if (this.#room) this.#room.name = name
  }

  setMaxClients(value) {
    if (this.#room) this.#room.maxClients = value
  }

  #limits() {
    return {
      maxMessageChars: MAX_MESSAGE_CHARS,
      maxFileBytes: this.#settings.maxFileBytes || 64 * 1024 * 1024,
      maxClients: this.#settings.maxClients || 100,
    }
  }

  #listen(server, wanted) {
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
    return attempt(wanted).catch(async (error) => {
      if (error?.code !== 'EADDRINUSE' || wanted === 0) throw error
      this.#logger?.warn?.(`[lan-chat] 端口 ${wanted} 被占用，改用随机端口`)
      return attempt(0)
    })
  }

  async #handle(req, res) {
    if (!checkFence(req)) {
      sendJson(res, 403, { ok: false, error: 'forbidden' })
      return
    }
    const url = parseUrl(req)
    const pathname = url.pathname

    if (pathname === '/healthz') {
      sendJson(res, 200, { ok: true, name: 'dsh-lan-chat', room: this.#room?.name ?? '' })
      return
    }

    if (pathname === '/api/chat/join' && req.method === 'POST') {
      await this.#join(req, res)
      return
    }
    if (pathname === '/api/chat/state' && (req.method === 'GET' || req.method === 'HEAD')) {
      this.#state(req, res)
      return
    }
    if (pathname === '/api/chat/send' && req.method === 'POST') {
      await this.#send(req, res)
      return
    }
    if (pathname === '/api/chat/signal' && req.method === 'POST') {
      await this.#signal(req, res)
      return
    }
    if (pathname === '/api/chat/events' && req.method === 'GET') {
      this.#events(req, res, url)
      return
    }
    if (pathname.startsWith(LOCAL_API + '/')) {
      sendJson(res, 404, { ok: false, error: 'not-found' })
      return
    }

    if (req.method === 'GET' || req.method === 'HEAD') {
      await this.#static(req, res, pathname)
      return
    }
    sendJson(res, 405, { ok: false, error: 'method-not-allowed' })
  }

  #clientId(req) {
    const id = getCookie(req, 'lan_client')
    return validClientId(id) ? id : null
  }

  async #join(req, res) {
    let body
    try {
      body = await readJson(req, 8 * 1024)
    } catch {
      sendJson(res, 400, { ok: false, error: 'bad-json' })
      return
    }
    const cookieId = this.#clientId(req)
    const id = cookieId || newClientId()
    const fallback = `同事-${id.slice(0, 4)}`
    const name = sanitizeName(body.name, this.#room.getClient(id)?.name || fallback)
    try {
      const self = this.#room.join({ id, name, ip: remoteIp(req) })
      setCookie(res, 'lan_client', id)
      const snapshot = this.#room.snapshot()
      sendJson(res, 200, { ok: true, self, ...snapshot, limits: this.#limits() })
    } catch (error) {
      if (error?.code === 'room-full') {
        sendJson(res, 429, { ok: false, error: 'room-full' })
        return
      }
      throw error
    }
  }

  #state(req, res) {
    const id = this.#clientId(req)
    const self = id ? this.#room.getClient(id) : null
    if (!self) {
      sendJson(res, 200, {
        ok: true,
        self: null,
        room: { name: this.#room.name },
        clients: [],
        messages: [],
      })
      return
    }
    this.#room.touch(id)
    sendJson(res, 200, { ok: true, self, ...this.#room.snapshot(), limits: this.#limits() })
  }

  async #send(req, res) {
    const id = this.#clientId(req)
    if (!id || !this.#room.hasClient(id)) {
      sendJson(res, 401, { ok: false, error: 'not-joined' })
      return
    }
    let body
    try {
      body = await readJson(req, 16 * 1024)
    } catch {
      sendJson(res, 400, { ok: false, error: 'bad-json' })
      return
    }
    try {
      const message = this.#room.sendText(id, body.text)
      sendJson(res, 200, { ok: true, message })
    } catch (error) {
      const status = error?.code === 'rate-limited' ? 429 : 400
      sendJson(res, status, { ok: false, error: error?.code || 'bad-message' })
    }
  }

  async #signal(req, res) {
    const id = this.#clientId(req)
    if (!id || !this.#room.hasClient(id)) {
      sendJson(res, 401, { ok: false, error: 'not-joined' })
      return
    }
    let body
    try {
      body = await readJson(req, MAX_SIGNAL_BYTES)
    } catch {
      sendJson(res, 413, { ok: false, error: 'signal-too-large' })
      return
    }
    const to = typeof body.to === 'string' ? body.to : ''
    const data = body.data
    if (!validClientId(to) || !data || typeof data !== 'object') {
      sendJson(res, 400, { ok: false, error: 'bad-signal' })
      return
    }
    let encoded
    try {
      encoded = Buffer.byteLength(JSON.stringify(data))
    } catch {
      sendJson(res, 400, { ok: false, error: 'bad-signal' })
      return
    }
    if (encoded > MAX_SIGNAL_BYTES) {
      sendJson(res, 413, { ok: false, error: 'signal-too-large' })
      return
    }
    const delivered = this.#room.routeSignal(id, to, data)
    sendJson(res, 200, { ok: true, delivered })
  }

  #events(req, res, url) {
    const id = this.#clientId(req)
    if (!id || !this.#room.hasClient(id)) {
      sendJson(res, 401, { ok: false, error: 'not-joined' })
      return
    }
    const since = Number.parseInt(url.searchParams.get('since') ?? '', 10) || 0
    const self = this.#room.getClient(id)
    sseHead(res)
    const unsubscribe = this.#room.subscribe(id, (payload) => sseSend(res, payload))
    sseSend(res, { type: 'ready', self, ...this.#room.snapshot({ since }), limits: this.#limits() })
    this.#room.broadcastPresence()
    const heartbeat = setInterval(() => ssePing(res), HEARTBEAT_MS)
    heartbeat.unref?.()
    req.on('close', () => {
      clearInterval(heartbeat)
      unsubscribe()
    })
  }

  async #static(req, res, pathname) {
    let relative
    try {
      relative = decodeURIComponent(pathname === '/' ? '/index.html' : pathname)
    } catch {
      sendJson(res, 400, { ok: false, error: 'bad-path' })
      return
    }
    if (relative.includes('\u0000') || relative.includes('..') || relative.includes('\\')) {
      sendJson(res, 404, { ok: false, error: 'not-found' })
      return
    }
    const file = path.resolve(WEB_DIR, `.${relative.startsWith('/') ? relative : `/${relative}`}`)
    if (!file.startsWith(WEB_DIR + path.sep)) {
      sendJson(res, 404, { ok: false, error: 'not-found' })
      return
    }
    let stat
    try {
      stat = await fs.stat(file)
    } catch {
      sendJson(res, 404, { ok: false, error: 'not-found' })
      return
    }
    if (!stat.isFile()) {
      sendJson(res, 404, { ok: false, error: 'not-found' })
      return
    }
    const body = await fs.readFile(file)
    res.writeHead(200, {
      'content-type': mimeFor(file),
      'content-length': body.length,
      'cache-control': 'no-cache',
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'referrer-policy': 'no-referrer',
      'content-security-policy': CSP,
    })
    if (req.method === 'HEAD') res.end()
    else res.end(body)
  }
}
