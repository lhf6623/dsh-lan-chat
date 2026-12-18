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
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { networkInterfaces } from 'node:os'
import { ChatRoom } from './chat-room.js'
import { StunServer } from './stun.js'
import { RemoteControlManager } from './remote-control.js'
import { verifyRemotePassword } from './remote-password.js'
import { localAddresses } from './store.js'
import {
  HEARTBEAT_MS,
  MAX_IMAGE_MESSAGE_BYTES,
  MAX_MESSAGE_BODY_BYTES,
  MAX_SIGNAL_BYTES,
  MAX_MESSAGE_CHARS,
  MAX_RELAY_BYTES,
  RELAY_TTL_MS,
  RELAY_CHUNK_LIMIT,
} from './constants.js'
import {
  checkFence,
  getCookie,
  mimeFor,
  newClientId,
  readBody,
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

const REMOTE_PASSWORD_MAX_ATTEMPTS = 5
const REMOTE_PASSWORD_FAILURE_WINDOW_MS = 60_000

function normalizeAddress(value) {
  const raw = String(value ?? '').trim().toLowerCase()
  return (raw.startsWith('::ffff:') ? raw.slice(7) : raw).replace(/%.+$/, '')
}

// 一个请求是否来自 Hub 所在的这台机器：loopback 或本机的任意一块网卡地址。
// 浏览器就开在主机上时不能控制它自己：远程画面会把正在显示画面的屏幕再拍进去，形成镜像循环。
export function isHostAddress(value, interfaces = networkInterfaces()) {
  const ip = normalizeAddress(value)
  if (!ip) return false
  if (ip === '::1' || ip.startsWith('127.')) return true
  for (const rows of Object.values(interfaces || {})) {
    for (const info of rows || []) {
      if (normalizeAddress(info?.address) === ip) return true
    }
  }
  return false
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
  #files = new Map()
  #relayBytes = 0
  #fileTimer = null
  #stun = null
  #stunPort = 0
  #remote = null
  #remoteProvider
  #onRemoteChange
  #remoteAbortGraceMs
  #remoteAddressOf
  #remotePasswordHash = ''
  #remotePasswordSalt = ''
  #remoteAuthFailures = new Map()
  #remotePollGeneration = new Map()

  constructor({ settings = {}, logger, remoteProvider, onRemoteChange, remoteAbortGraceMs, remoteAddressOf } = {}) {
    this.#settings = settings
    this.#logger = logger
    this.#remoteProvider = remoteProvider
    this.#onRemoteChange = onRemoteChange
    this.#remoteAbortGraceMs = Number.isFinite(remoteAbortGraceMs) ? Math.max(0, remoteAbortGraceMs) : 4_000
    this.#remoteAddressOf = typeof remoteAddressOf === 'function' ? remoteAddressOf : null
    this.setRemotePasswordCredentials(settings.remotePasswordHash, settings.remotePasswordSalt)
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
    await this.#startStun()
    this.#room = new ChatRoom({
      name: this.#settings.roomName || '局域网聊天',
      maxClients: this.#settings.maxClients || 100,
      logger: this.#logger,
    })
    this.#remote = new RemoteControlManager({
      enabled: this.#settings.remoteControl === true,
      provider: this.#remoteProvider,
      logger: this.#logger,
      onChange: () => this.#notifyRemoteChange(),
    })
    this.#startedAt = Date.now()
    this.#fileTimer = setInterval(() => this.#sweepFiles(), 60_000)
    this.#fileTimer.unref?.()
    this.#logger?.info?.(`[lan-chat] Hub 已启动：http://0.0.0.0:${this.#port}`)
    return this.status()
  }

  async stop() {
    const server = this.#server
    this.#server = null
    const remote = this.#remote
    this.#remote = null
    const stun = this.#stun
    this.#stun = null
    this.#stunPort = 0
    await remote?.close()
    await stun?.stop()
    if (this.#fileTimer) clearInterval(this.#fileTimer)
    this.#fileTimer = null
    this.#files.clear()
    this.#relayBytes = 0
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
      stunPort: this.#stunPort || null,
      urls: this.#server ? this.urls() : [],
      startedAt: this.#startedAt || null,
      roomName: this.#room?.name ?? this.#settings.roomName ?? '局域网聊天',
      clients,
      online: clients.filter((client) => client.online).length,
      remote: this.remoteState(),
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

  remoteState() {
    const state = this.#remote ? this.#remote.state() : {
      enabled: this.#settings.remoteControl === true,
      supported: typeof this.#remoteProvider?.supported === 'boolean' ? this.#remoteProvider.supported : false,
      platform: this.#remoteProvider?.platform || process.platform,
      active: false,
      sessions: [],
      permissions: { screen: null, accessibility: null },
      error: '',
    }
    return { ...state, passwordSet: this.#hasRemotePassword() }
  }

  setRemoteControlEnabled(enabled) {
    if (this.#remote) this.#remote.setEnabled(enabled === true)
  }

  setRemotePasswordCredentials(hash, salt) {
    this.#remotePasswordHash = typeof hash === 'string' ? hash : ''
    this.#remotePasswordSalt = typeof salt === 'string' ? salt : ''
    this.#remoteAuthFailures.clear()
  }

  #hasRemotePassword() {
    return Boolean(this.#remotePasswordHash && this.#remotePasswordSalt)
  }

  async remoteAction(body = {}) {
    if (!this.#remote) throw Object.assign(new Error('service-stopped'), { code: 'service-stopped' })
    const action = String(body.action ?? '')
    if (action === 'stop') return this.#remote.stop(body.sessionId)
    throw Object.assign(new Error('bad-action'), { code: 'bad-action' })
  }

  #limits() {
    return {
      maxMessageChars: MAX_MESSAGE_CHARS,
      maxImageBytes: MAX_IMAGE_MESSAGE_BYTES,
      maxFileBytes: this.#settings.maxFileBytes || 64 * 1024 * 1024,
      maxClients: this.#settings.maxClients || 100,
    }
  }

  #ice() {
    return { stunPort: this.#stunPort || null }
  }

  /** 顺手起一个极简 STUN（UDP，仅局域网），帮两端绕开被拦的 mDNS 候选。 */
  async #startStun() {
    const wanted = this.#port > 0 && this.#port < 65535 ? this.#port + 1 : 0
    const stun = new StunServer({ port: wanted, logger: this.#logger })
    try {
      this.#stunPort = await stun.start()
      this.#stun = stun
    } catch (error) {
      this.#stun = null
      this.#stunPort = 0
      this.#logger?.warn?.(`[lan-chat] STUN 启动失败，直连可能受 mDNS 影响：${error?.message ?? error}`)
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
    if (pathname === '/api/chat/remote/status' && req.method === 'GET') {
      this.#remoteStatus(req, res)
      return
    }
    if (pathname === '/api/chat/remote/request' && req.method === 'POST') {
      await this.#remoteRequest(req, res)
      return
    }
    if (pathname === '/api/chat/remote/leave' && req.method === 'POST') {
      await this.#remoteLeave(req, res)
      return
    }
    if (pathname === '/api/chat/remote/display' && req.method === 'POST') {
      await this.#remoteDisplay(req, res)
      return
    }
    if (pathname === '/api/chat/remote/screen' && req.method === 'GET') {
      await this.#remoteScreen(req, res, url)
      return
    }
    if (pathname === '/api/chat/remote/input' && req.method === 'POST') {
      await this.#remoteInput(req, res)
      return
    }
    if (pathname === '/api/files' && req.method === 'POST') {
      await this.#fileCreate(req, res)
      return
    }
    const fileMatch = pathname.match(/^\/api\/files\/([a-zA-Z0-9-]+)(\/chunk)?$/)
    if (fileMatch && req.method === 'PUT' && fileMatch[2] === '/chunk') {
      await this.#fileChunk(req, res, fileMatch[1])
      return
    }
    if (fileMatch && req.method === 'GET' && !fileMatch[2]) {
      this.#fileDownload(req, res, fileMatch[1])
      return
    }
    if (fileMatch && req.method === 'DELETE' && !fileMatch[2]) {
      this.#fileDelete(req, res, fileMatch[1])
      return
    }
    if (pathname.startsWith('/api/files/')) {
      sendJson(res, 404, { ok: false, error: 'not-found' })
      return
    }
    if (pathname.startsWith(LOCAL_API + '/remote/')) {
      sendJson(res, 404, { ok: false, error: 'not-found' })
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

  // remoteAddressOf 只是测试用的地址注入；正常路径始终看 socket 的对端地址。
  #clientAddress(req) {
    const injected = this.#remoteAddressOf ? this.#remoteAddressOf(req) : ''
    return normalizeAddress(injected || req.socket?.remoteAddress)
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
      const self = this.#room.join({ id, name, ip: this.#clientAddress(req) })
      setCookie(res, 'lan_client', id)
      const snapshot = this.#room.snapshot()
      sendJson(res, 200, { ok: true, self, ...snapshot, limits: this.#limits(), ice: this.#ice() })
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
        ice: this.#ice(),
      })
      return
    }
    this.#room.touch(id)
    sendJson(res, 200, { ok: true, self, ...this.#room.snapshot(), limits: this.#limits(), ice: this.#ice() })
  }

  async #send(req, res) {
    const id = this.#clientId(req)
    if (!id || !this.#room.hasClient(id)) {
      sendJson(res, 401, { ok: false, error: 'not-joined' })
      return
    }
    let body
    try {
      body = await readJson(req, MAX_MESSAGE_BODY_BYTES)
    } catch (error) {
      const tooLarge = error?.code === 'too-large'
      sendJson(res, tooLarge ? 413 : 400, { ok: false, error: tooLarge ? 'message-too-large' : 'bad-json' })
      return
    }
    try {
      const message = this.#room.sendText(id, body.text, { imageName: body.imageName, caption: body.caption })
      sendJson(res, 200, { ok: true, message })
    } catch (error) {
      const status = error?.code === 'rate-limited' ? 429 : error?.code === 'image-too-large' ? 413 : 400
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
    sseSend(res, { type: 'ready', self, ...this.#room.snapshot({ since }), limits: this.#limits(), ice: this.#ice() })
    this.#room.broadcastPresence()
    const heartbeat = setInterval(() => ssePing(res), HEARTBEAT_MS)
    heartbeat.unref?.()
    req.on('close', () => {
      clearInterval(heartbeat)
      unsubscribe()
    })
  }

  // ---------------------------------------------------------------- 远程控制
  // 受控端 = Hub 所在电脑；只有本机管理员批准的浏览器会话能拉帧/注入键鼠。

  #remoteViewer(req, res) {
    const id = this.#clientId(req)
    if (!id || !this.#room.hasClient(id)) {
      sendJson(res, 401, { ok: false, error: 'not-joined' })
      return null
    }
    return this.#room.getClient(id)
  }

  #remoteStatus(req, res) {
    const client = this.#remoteViewer(req, res)
    if (!client) return
    // 刷新后的页面会先 /status 再重新拉帧；记一次活动，避免中止后的宽限误杀正在恢复的会话。
    this.#remotePollGeneration.set(client.id, (this.#remotePollGeneration.get(client.id) ?? 0) + 1)
    if (!this.#remote) {
      sendJson(res, 503, { ok: false, error: 'service-stopped' })
      return
    }
    const host = isHostAddress(this.#clientAddress(req))
    sendJson(res, 200, {
      ok: true,
      host,
      passwordSet: this.#hasRemotePassword(),
      ...this.#remote.viewerStatus(client.id),
    })
  }

  #remoteAuthWaitMs(key) {
    const entry = this.#remoteAuthFailures.get(key)
    if (!entry) return 0
    const remaining = entry.resetAt - Date.now()
    if (remaining <= 0) { this.#remoteAuthFailures.delete(key); return 0 }
    return entry.failures >= REMOTE_PASSWORD_MAX_ATTEMPTS ? remaining : 0
  }

  #recordRemoteAuthFailure(key) {
    const now = Date.now()
    let entry = this.#remoteAuthFailures.get(key)
    if (!entry || entry.resetAt <= now) entry = { failures: 0, resetAt: now + REMOTE_PASSWORD_FAILURE_WINDOW_MS }
    entry.failures += 1
    this.#remoteAuthFailures.set(key, entry)
    return entry.failures >= REMOTE_PASSWORD_MAX_ATTEMPTS ? entry.resetAt - now : 0
  }

  async #remoteRequest(req, res) {
    const client = this.#remoteViewer(req, res)
    if (!client) return
    if (!this.#remote) {
      sendJson(res, 503, { ok: false, error: 'service-stopped' })
      return
    }
    if (isHostAddress(this.#clientAddress(req))) {
      await readBody(req, 2 * 1024).catch(() => null)
      sendJson(res, 403, { ok: false, error: 'remote-self' })
      return
    }
    let body
    try { body = await readJson(req, 8 * 1024) } catch { sendJson(res, 400, { ok: false, error: 'bad-json' }); return }
    if (!this.#remote.enabled) { sendJson(res, 403, { ok: false, error: 'remote-disabled' }); return }
    if (!this.#remote.supported) { sendJson(res, 403, { ok: false, error: 'remote-unsupported' }); return }
    if (!this.#hasRemotePassword()) { sendJson(res, 403, { ok: false, error: 'remote-password-unset' }); return }
    const password = body && typeof body.password === 'string' ? body.password : ''
    if (!password) { sendJson(res, 400, { ok: false, error: 'remote-password-required' }); return }
    const authKey = this.#clientAddress(req) || client.id
    const waiting = this.#remoteAuthWaitMs(authKey)
    if (waiting > 0) {
      sendJson(res, 429, { ok: false, error: 'remote-password-rate-limited', retryAfterMs: waiting })
      return
    }
    if (!verifyRemotePassword(password, this.#remotePasswordSalt, this.#remotePasswordHash)) {
      const blocked = this.#recordRemoteAuthFailure(authKey)
      if (blocked > 0) sendJson(res, 429, { ok: false, error: 'remote-password-rate-limited', retryAfterMs: blocked })
      else sendJson(res, 403, { ok: false, error: 'remote-password-wrong' })
      return
    }
    this.#remoteAuthFailures.delete(authKey)
    try {
      const result = await this.#remote.claim(client.id, client.name)
      sendJson(res, 200, { ok: true, ...result })
    } catch (error) {
      const status = error?.code === 'remote-disabled' || error?.code === 'remote-unsupported' ? 403 : error?.code === 'remote-busy' ? 409 : 400
      sendJson(res, status, { ok: false, error: error?.code || 'remote-request-failed' })
    }
  }

  async #remoteLeave(req, res) {
    const client = this.#remoteViewer(req, res)
    if (!client) return
    await readBody(req, 2 * 1024).catch(() => null)
    this.#remote?.leave(client.id)
    sendJson(res, 200, { ok: true })
  }

  async #remoteDisplay(req, res) {
    const client = this.#remoteViewer(req, res)
    if (!client) return
    if (!this.#remote) {
      sendJson(res, 503, { ok: false, error: 'service-stopped' })
      return
    }
    let body
    try {
      body = await readJson(req, 2 * 1024)
    } catch {
      sendJson(res, 400, { ok: false, error: 'bad-json' })
      return
    }
    try {
      await this.#remote.setDisplay(client.id, body?.displayId)
      sendJson(res, 200, { ok: true, ...this.#remote.viewerStatus(client.id) })
    } catch (error) {
      const code = error?.code || 'bad-display'
      const status = code === 'remote-not-active' || code === 'forbidden' ? 403 : code === 'bad-display' ? 400 : 400
      sendJson(res, status, { ok: false, error: code })
    }
  }

  async #remoteScreen(req, res, url) {
    const client = this.#remoteViewer(req, res)
    if (!client) return
    if (!this.#remote) {
      sendJson(res, 503, { ok: false, error: 'service-stopped' })
      return
    }
    const after = url.searchParams.get('after') ?? '0'
    const generation = (this.#remotePollGeneration.get(client.id) ?? 0) + 1
    this.#remotePollGeneration.set(client.id, generation)
    let settled = false
    // 拉帧长轮询被中止时留一个很短的宽限：页面刷新会立刻重新发起 /screen，新请求到来就保留同一会话；
    // 真正关闭页面/断网时宽限内没有新请求，则撤销会话，不用等 45 秒空闲超时。
    res.once('close', () => {
      if (settled) return
      const timer = setTimeout(() => {
        if (this.#remotePollGeneration.get(client.id) === generation) this.#remote?.leave(client.id)
      }, this.#remoteAbortGraceMs)
      timer.unref?.()
    })
    const result = await this.#remote.waitFrame(client.id, after)
    settled = true
    if (res.writableEnded || res.destroyed) return
    if (result.error) {
      if (result.error === 'capture-failed') {
        sendJson(res, 503, { ok: false, error: 'capture-failed', detail: result.detail || '' })
      } else {
        sendJson(res, 403, { ok: false, error: result.error })
      }
      return
    }
    if (result.empty) {
      res.writeHead(204, { 'cache-control': 'no-store', 'x-frame-seq': String(result.seq || 0) })
      res.end()
      return
    }
    res.writeHead(200, {
      'content-type': result.mime || 'image/jpeg',
      'content-length': result.frame.length,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'x-frame-seq': String(result.seq),
      'x-frame-width': String(result.width || 0),
      'x-frame-height': String(result.height || 0),
      'x-frame-display': String(result.displayId ?? ''),
    })
    res.end(result.frame)
  }

  async #remoteInput(req, res) {
    const client = this.#remoteViewer(req, res)
    if (!client) return
    if (!this.#remote) {
      sendJson(res, 503, { ok: false, error: 'service-stopped' })
      return
    }
    let body
    try {
      body = await readJson(req, 64 * 1024)
    } catch {
      sendJson(res, 400, { ok: false, error: 'bad-json' })
      return
    }
    try {
      const count = await this.#remote.input(client.id, body?.events)
      sendJson(res, 200, { ok: true, count })
    } catch (error) {
      const code = error?.code || 'bad-input'
      const status = code === 'too-fast' ? 429 : code === 'input-unavailable' ? 503 : code === 'bad-input' ? 400 : 403
      sendJson(res, status, { ok: false, error: code })
    }
  }

  #notifyRemoteChange() {
    try { this.#onRemoteChange?.() } catch (error) {
      this.#logger?.warn?.(`[lan-chat] 远程控制状态回调失败：${error?.message ?? error}`)
    }
  }

  // ---------------------------------------------------------------- 文件内存中转
  // WebRTC 直连失败时的兜底：文件只放 Hub 内存，不写磁盘。

  async #fileCreate(req, res) {
    const clientId = this.#clientId(req)
    if (!clientId || !this.#room.hasClient(clientId)) {
      sendJson(res, 401, { ok: false, error: 'not-joined' })
      return
    }
    let body
    try {
      body = await readJson(req, 8 * 1024)
    } catch {
      sendJson(res, 400, { ok: false, error: 'bad-json' })
      return
    }
    const size = Number(body.size)
    if (!Number.isSafeInteger(size) || size < 0) {
      sendJson(res, 400, { ok: false, error: 'bad-size' })
      return
    }
    const maxFile = this.#settings.maxFileBytes || 64 * 1024 * 1024
    if (size > maxFile) {
      sendJson(res, 413, { ok: false, error: 'too-large' })
      return
    }
    if (this.#relayBytes + size > MAX_RELAY_BYTES) {
      sendJson(res, 429, { ok: false, error: 'relay-full' })
      return
    }
    const file = {
      id: crypto.randomUUID(),
      senderId: clientId,
      name: this.#safeFileName(body.name),
      size,
      mime: typeof body.mime === 'string' && body.mime ? body.mime.slice(0, 200) : 'application/octet-stream',
      chunks: [],
      received: 0,
      complete: false,
      createdAt: Date.now(),
      expiresAt: Date.now() + RELAY_TTL_MS,
    }
    this.#files.set(file.id, file)
    this.#relayBytes += size
    this.#logger?.info?.(`[lan-chat] 内存中转已创建：${size} 字节`)
    sendJson(res, 200, {
      ok: true,
      file: { id: file.id, name: file.name, size: file.size, mime: file.mime },
    })
  }

  async #fileChunk(req, res, fileId) {
    const clientId = this.#clientId(req)
    if (!clientId || !this.#room.hasClient(clientId)) {
      sendJson(res, 401, { ok: false, error: 'not-joined' })
      return
    }
    const file = this.#files.get(fileId)
    if (!file) {
      sendJson(res, 404, { ok: false, error: 'not-found' })
      return
    }
    if (file.senderId !== clientId) {
      sendJson(res, 403, { ok: false, error: 'forbidden' })
      return
    }
    if (file.complete) {
      sendJson(res, 409, { ok: false, error: 'complete' })
      return
    }
    const remaining = file.size - file.received
    if (remaining <= 0) {
      sendJson(res, 409, { ok: false, error: 'complete' })
      return
    }
    const limit = Math.min(RELAY_CHUNK_LIMIT, remaining)
    let raw
    try {
      raw = await readBody(req, limit + 1)
    } catch {
      sendJson(res, 413, { ok: false, error: 'chunk-too-large' })
      return
    }
    if (!raw.length) {
      sendJson(res, 400, { ok: false, error: 'empty-chunk' })
      return
    }
    if (raw.length > remaining) {
      sendJson(res, 413, { ok: false, error: 'too-large' })
      return
    }
    file.chunks.push(raw)
    file.received += raw.length
    if (file.received >= file.size) {
      file.complete = true
      file.expiresAt = Date.now() + RELAY_TTL_MS
    }
    sendJson(res, 200, { ok: true, received: file.received, complete: file.complete })
  }

  #fileDownload(req, res, fileId) {
    const clientId = this.#clientId(req)
    if (!clientId || !this.#room.hasClient(clientId)) {
      sendJson(res, 401, { ok: false, error: 'not-joined' })
      return
    }
    const file = this.#files.get(fileId)
    if (!file) {
      sendJson(res, 404, { ok: false, error: 'not-found' })
      return
    }
    if (!file.complete) {
      sendJson(res, 409, { ok: false, error: 'uploading' })
      return
    }
    const fallback = file.name.replace(/[^a-zA-Z0-9._-]/g, '_') || 'file'
    res.writeHead(200, {
      'content-type': file.mime || 'application/octet-stream',
      'content-length': file.size,
      'content-disposition': `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    })
    for (const chunk of file.chunks) res.write(chunk)
    res.end()
  }

  #fileDelete(req, res, fileId) {
    const clientId = this.#clientId(req)
    if (!clientId || !this.#room.hasClient(clientId)) {
      sendJson(res, 401, { ok: false, error: 'not-joined' })
      return
    }
    const file = this.#files.get(fileId)
    if (!file) {
      sendJson(res, 404, { ok: false, error: 'not-found' })
      return
    }
    if (file.senderId !== clientId) {
      sendJson(res, 403, { ok: false, error: 'forbidden' })
      return
    }
    this.#files.delete(file.id)
    this.#relayBytes = Math.max(0, this.#relayBytes - file.size)
    sendJson(res, 200, { ok: true })
  }

  #sweepFiles() {
    const now = Date.now()
    for (const [id, file] of this.#files) {
      if (now <= file.expiresAt) continue
      this.#files.delete(id)
      this.#relayBytes = Math.max(0, this.#relayBytes - file.size)
    }
  }

  #safeFileName(value) {
    const text = String(value ?? '')
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 200)
    return text || 'file'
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
