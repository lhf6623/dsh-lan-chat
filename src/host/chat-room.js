// ChatRoom：一个单房间的内存状态机。
//
// 只存在内存里：客户端、最近消息、SSE 订阅者。进程停止即全部消失。
// 不写文件、不写数据库、不记录消息正文到日志。
import crypto from 'node:crypto'
import {
  CLIENT_TTL_MS,
  HISTORY_LIMIT,
  MAX_HISTORY_CHARS,
  MAX_IMAGE_MESSAGE_BYTES,
  MAX_MESSAGE_CHARS,
  SWEEP_INTERVAL_MS,
} from './constants.js'

const IMAGE_DATA_URL = /^data:(image\/(?:png|jpeg|gif|webp|bmp|avif|svg\+xml));base64,([A-Za-z0-9+/]+={0,2})$/
const IMAGE_EXTENSIONS = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp',
  'image/bmp': 'bmp', 'image/avif': 'avif', 'image/svg+xml': 'svg',
}

function imageMessageInfo(text) {
  const match = IMAGE_DATA_URL.exec(text)
  if (!match) return null
  const payload = match[2]
  if (payload.length % 4 !== 0) return null
  const padding = payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0
  const bytes = (payload.length / 4) * 3 - padding
  return { mime: match[1].toLowerCase(), bytes }
}

function cleanImageName(value, mime) {
  const cleaned = String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .trim()
    .slice(0, 180)
  return cleaned || '图片.' + (IMAGE_EXTENSIONS[mime] || 'bin')
}

function cleanImageCaption(value) {
  const caption = String(value ?? '').trim()
  if (!caption) return ''
  if (caption.length > MAX_MESSAGE_CHARS) {
    throw Object.assign(new Error('message too long'), { code: 'message-too-long' })
  }
  return caption
}

function publicClient(client) {
  return {
    id: client.id,
    name: client.name,
    ip: client.ip,
    joinedAt: client.joinedAt,
    lastSeen: client.lastSeen,
    online: client.online,
  }
}

export class ChatRoom {
  #clients = new Map()
  #subscribers = new Set()
  #messages = []
  #seq = 0
  #name
  #maxClients
  #historyLimit
  #historyCharsLimit
  #sweepTimer = null
  #logger
  #closed = false

  constructor({ name = '局域网聊天', maxClients = 100, historyLimit = HISTORY_LIMIT, historyCharsLimit = MAX_HISTORY_CHARS, logger } = {}) {
    this.#name = name
    this.#maxClients = maxClients
    this.#historyLimit = historyLimit
    this.#historyCharsLimit = Number.isFinite(historyCharsLimit) && historyCharsLimit > 0
      ? Math.floor(historyCharsLimit) : MAX_HISTORY_CHARS
    this.#logger = logger
    this.#sweepTimer = setInterval(() => this.sweep(), SWEEP_INTERVAL_MS)
    this.#sweepTimer.unref?.()
  }

  get name() {
    return this.#name
  }

  set name(value) {
    const next = String(value ?? '').trim().slice(0, 60)
    if (!next || next === this.#name) return
    this.#name = next
    this.#publish({ type: 'room', room: { name: this.#name } })
  }

  get maxClients() {
    return this.#maxClients
  }

  set maxClients(value) {
    const next = Number.parseInt(value, 10)
    if (Number.isInteger(next) && next > 0) this.#maxClients = Math.min(500, next)
  }

  hasClient(id) {
    return this.#clients.has(id)
  }

  getClient(id) {
    const client = this.#clients.get(id)
    return client ? publicClient(client) : null
  }

  onlineCount() {
    let count = 0
    for (const client of this.#clients.values()) if (client.online) count += 1
    return count
  }

  /** 加入或更新一个客户端；同名不合并，id 才是主键。 */
  join({ id, name, ip }) {
    const now = Date.now()
    let client = id ? this.#clients.get(id) : null
    if (!client) {
      if (this.onlineCount() >= this.#maxClients) {
        throw Object.assign(new Error('room full'), { code: 'room-full' })
      }
      client = {
        id: id || crypto.randomUUID(),
        name: name || '同事',
        ip: ip || '',
        joinedAt: now,
        lastSeen: now,
        online: true,
        connections: 0,
        rate: [],
      }
      this.#clients.set(client.id, client)
      this.#logger?.info?.(`[lan-chat] ${client.name} 加入（${client.ip || '未知地址'}）`)
    } else {
      if (name) client.name = name
      if (ip) client.ip = ip
      client.online = true
      client.lastSeen = now
    }
    this.#publish({ type: 'presence', clients: this.clients() })
    return publicClient(client)
  }

  touch(id) {
    const client = this.#clients.get(id)
    if (!client) return null
    client.lastSeen = Date.now()
    if (!client.online) {
      client.online = true
      this.#publish({ type: 'presence', clients: this.clients() })
    }
    return publicClient(client)
  }

  /** 订阅 SSE；返回取消函数。取消后客户端会保留一个 TTL 宽限期再标记离线。 */
  subscribe(clientId, send) {
    const client = this.#clients.get(clientId)
    if (!client) throw Object.assign(new Error('not joined'), { code: 'not-joined' })
    client.connections += 1
    client.online = true
    client.lastSeen = Date.now()
    const subscription = { clientId, send }
    this.#subscribers.add(subscription)
    return () => {
      if (!this.#subscribers.delete(subscription)) return
      client.connections = Math.max(0, client.connections - 1)
      client.lastSeen = Date.now()
    }
  }

  /** 发一条群聊文本或图片 data URL；返回事件，调用方负责回给发送者。 */
  sendText(clientId, text, options = {}) {
    const client = this.#clients.get(clientId)
    if (!client) throw Object.assign(new Error('not joined'), { code: 'not-joined' })
    const body = String(text ?? '').trim()
    if (!body) throw Object.assign(new Error('empty message'), { code: 'empty-message' })
    const image = imageMessageInfo(body)
    if (image && image.bytes > MAX_IMAGE_MESSAGE_BYTES) {
      throw Object.assign(new Error('image too large'), { code: 'image-too-large' })
    }
    if (!image && body.length > MAX_MESSAGE_CHARS) {
      throw Object.assign(new Error('message too long'), { code: 'message-too-long' })
    }
    // 说明文字只属于图片消息，普通文本消息不额外携带一段 caption。
    const caption = image ? cleanImageCaption(options?.caption) : ''
    const now = Date.now()
    client.rate = client.rate.filter((at) => now - at < 10_000)
    if (client.rate.length >= 20) {
      throw Object.assign(new Error('rate limited'), { code: 'rate-limited' })
    }
    client.rate.push(now)
    client.lastSeen = now

    const message = {
      id: crypto.randomUUID(),
      seq: ++this.#seq,
      at: now,
      kind: 'text',
      from: { id: client.id, name: client.name },
      text: body,
    }
    if (image) message.imageName = cleanImageName(options?.imageName, image.mime)
    if (caption) message.caption = caption
    this.#messages.push(message)
    while (this.#messages.length > this.#historyLimit) this.#messages.shift()
    // 图片消息体积远大于文字：除条数上限外，再按总字符数限制 Hub 内存里的历史。
    let historyChars = 0
    const messageSize = (item) => String(item.text ?? '').length + String(item.caption ?? '').length
    for (const item of this.#messages) historyChars += messageSize(item)
    while (historyChars > this.#historyCharsLimit && this.#messages.length > 1) {
      const dropped = this.#messages.shift()
      historyChars -= messageSize(dropped)
    }
    this.#publish({ type: 'message', message })
    return message
  }

  /**
   * 转发一条 WebRTC 信令到目标客户端；不保存。
   * 目标没有活跃 SSE 时返回 false（文件直传要求接收方在线）。
   */
  routeSignal(fromId, toId, data) {
    const from = this.#clients.get(fromId)
    const target = this.#clients.get(toId)
    if (!from || !target || !target.online) return false
    let delivered = false
    const signal = {
      id: crypto.randomUUID(),
      at: Date.now(),
      from: { id: from.id, name: from.name },
      to: target.id,
      data,
    }
    for (const subscription of this.#subscribers) {
      if (subscription.clientId !== target.id) continue
      delivered = true
      // `signal` 是规范字段；同时摊平 from/data，兼容按扁平结构写的客户端。
      this.#sendSubscription(subscription, { type: 'signal', signal, from: signal.from, data: signal.data })
    }
    return delivered
  }

  /** 主动广播一次在线列表（SSE 建立后由 Hub 调用）。 */
  broadcastPresence() {
    this.#publish({ type: 'presence', clients: this.clients() })
  }

  clients() {
    return [...this.#clients.values()]
      .map(publicClient)
      .sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name))
  }

  /** 首屏/重连快照；since > 0 时只回放比它新的消息。 */
  snapshot({ since = 0, limit = 100 } = {}) {
    let messages
    if (since > 0) {
      messages = this.#messages.filter((message) => message.seq > since)
    } else {
      messages = this.#messages.slice(-limit)
    }
    return {
      room: { name: this.#name },
      clients: this.clients(),
      messages,
    }
  }

  sweep() {
    if (this.#closed) return
    const now = Date.now()
    let changed = false
    for (const [id, client] of this.#clients) {
      if (client.connections === 0 && client.online && now - client.lastSeen > CLIENT_TTL_MS) {
        client.online = false
        changed = true
      }
      if (!client.online && client.connections === 0 && now - client.lastSeen > CLIENT_TTL_MS * 5) {
        this.#clients.delete(id)
        changed = true
      }
    }
    if (changed) this.#publish({ type: 'presence', clients: this.clients() })
  }

  close() {
    this.#closed = true
    if (this.#sweepTimer) clearInterval(this.#sweepTimer)
    this.#sweepTimer = null
    this.#subscribers.clear()
    this.#clients.clear()
    this.#messages = []
  }

  #publish(payload) {
    for (const subscription of [...this.#subscribers]) {
      this.#sendSubscription(subscription, payload)
    }
  }

  #sendSubscription(subscription, payload) {
    try {
      if (subscription.send(payload) === false) this.#subscribers.delete(subscription)
    } catch (error) {
      this.#subscribers.delete(subscription)
      this.#logger?.warn?.(`[lan-chat] SSE 推送失败：${error?.message ?? error}`)
    }
  }
}
