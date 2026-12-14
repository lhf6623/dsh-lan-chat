// 极简 STUN（RFC 5389 Binding）服务：只回 XOR-MAPPED-ADDRESS。
//
// 为什么需要它：局域网点对点时，浏览器会把 host 候选伪装成 mDNS（*.local）。
// 有些路由器/AP 不转发组播，双方解析不到这些名字，P2P 就只能退回中转。
// 在 Hub 上顺手起一个 UDP STUN，两端能拿到「真实 IP:端口」的 srflx 候选来绕开 mDNS。
// 只服务局域网，不存储任何内容，只回一个绑定响应。
import dgram from 'node:dgram'

const MAGIC_COOKIE = 0x2112a442
const MAGIC_BYTES = Buffer.from([0x21, 0x12, 0xa4, 0x42])
const BINDING_REQUEST = 0x0001
const BINDING_RESPONSE = 0x0101
const ATTR_XOR_MAPPED_ADDRESS = 0x0020

export class StunServer {
  #socket = null
  #port = 0
  #host
  #wantedPort
  #logger
  #closed = false

  constructor({ host = '0.0.0.0', port = 0, logger } = {}) {
    this.#host = host
    this.#wantedPort = port
    this.#logger = logger
  }

  get port() {
    return this.#port
  }

  get running() {
    return Boolean(this.#socket)
  }

  async start() {
    if (this.#socket) return this.#port
    this.#closed = false
    try {
      this.#port = await this.#bind(this.#wantedPort)
    } catch (error) {
      if (error?.code !== 'EADDRINUSE' || this.#wantedPort === 0) throw error
      this.#logger?.warn?.(`[lan-chat] STUN 端口 ${this.#wantedPort} 被占用，改用随机端口`)
      this.#port = await this.#bind(0)
    }
    this.#logger?.info?.(`[lan-chat] STUN 已启动：udp ${this.#host}:${this.#port}`)
    return this.#port
  }

  async stop() {
    const socket = this.#socket
    this.#socket = null
    this.#closed = true
    this.#port = 0
    if (!socket) return
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, 500)
      try {
        socket.close(() => {
          clearTimeout(timer)
          resolve()
        })
      } catch {
        clearTimeout(timer)
        resolve()
      }
    })
  }

  async #bind(port) {
    const socket = dgram.createSocket('udp4')
    await new Promise((resolve, reject) => {
      const onListening = () => {
        socket.off('error', onError)
        resolve()
      }
      const onError = (error) => {
        socket.off('listening', onListening)
        reject(error)
      }
      socket.once('error', onError)
      socket.once('listening', onListening)
      socket.bind(port, this.#host)
    })
    socket.on('error', (error) => {
      this.#logger?.warn?.(`[lan-chat] STUN 出错：${error?.message ?? error}`)
    })
    socket.on('message', (message, rinfo) => this.#respond(socket, message, rinfo))
    this.#socket = socket
    return socket.address().port
  }

  #respond(socket, message, rinfo) {
    if (this.#closed || !message || message.length < 20) return
    if (message.readUInt16BE(0) !== BINDING_REQUEST) return
    if (message.readUInt32BE(4) !== MAGIC_COOKIE) return
    const declared = message.readUInt16BE(2)
    if (declared + 20 > message.length) return
    if (rinfo.family !== 'IPv4') return
    const parts = String(rinfo.address).split('.').map((part) => Number(part))
    if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return

    const attribute = Buffer.alloc(12)
    attribute.writeUInt16BE(ATTR_XOR_MAPPED_ADDRESS, 0)
    attribute.writeUInt16BE(8, 2)
    attribute.writeUInt8(0, 4)
    attribute.writeUInt8(0x01, 5)
    attribute.writeUInt16BE(rinfo.port ^ (MAGIC_COOKIE >>> 16), 6)
    for (let index = 0; index < 4; index += 1) {
      attribute[8 + index] = parts[index] ^ MAGIC_BYTES[index]
    }

    const header = Buffer.alloc(20)
    header.writeUInt16BE(BINDING_RESPONSE, 0)
    header.writeUInt16BE(12, 2)
    header.writeUInt32BE(MAGIC_COOKIE, 4)
    message.copy(header, 8, 8, 20)

    try {
      socket.send(Buffer.concat([header, attribute]), rinfo.port, rinfo.address)
    } catch {
      // UDP 发送失败不影响 Hub
    }
  }
}
