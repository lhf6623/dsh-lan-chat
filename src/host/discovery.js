// UDP 广播发现。
//
// 每个节点每 3 秒向「本机每个网卡所在子网的广播地址」发一条 announce；同网段的节点在
// 发现端口上收到后，用它给的 HTTP 端口回探，核对 id 之后才算 online。
//
// 之所以不只用 255.255.255.255：装了 VPN / 多网卡时，受限广播会走默认路由（比如 tun0），
// 根本到不了公司网段。按网卡算广播地址才稳。
import dgram from 'node:dgram'
import os from 'node:os'
import { EventEmitter } from 'node:events'
import { PROTOCOL_VERSION, ANNOUNCE_INTERVAL_MS } from './constants.js'

const ANNOUNCE_T = 'lan-announce'

function ipToInt(ip) {
  const parts = ip.split('.')
  if (parts.length !== 4) return null
  let value = 0
  for (const part of parts) {
    const octet = Number(part)
    if (!Number.isInteger(octet) || octet < 0 || octet > 255) return null
    value = (value << 8) | octet
  }
  return value >>> 0
}

function intToIp(value) {
  return [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255].join('.')
}

/** 本机每个 IPv4 网卡的子网广播地址（去重）。 */
export function subnetBroadcasts() {
  const out = new Set()
  const interfaces = os.networkInterfaces()
  for (const name of Object.keys(interfaces)) {
    for (const address of interfaces[name] ?? []) {
      if (address.family !== 'IPv4' || address.internal) continue
      const ip = ipToInt(address.address)
      const mask = ipToInt(address.netmask)
      if (ip === null || mask === null) continue
      out.add(intToIp((ip & mask) | (~mask >>> 0)))
    }
  }
  return [...out]
}

export class Discovery extends EventEmitter {
  #socket = null
  #timer = null
  #payload = null
  #seeds = []
  #closed = false

  /** 实际监听端口（传 0 时用于自测）。 */
  port = 0

  /**
   * @param {{ id: string, name: string, port: number, discoveryPort?: number, enabled?: boolean, seeds?: Array<{host:string, port:number}> }} options
   */
  async start(options) {
    this.#seeds = Array.isArray(options.seeds) ? options.seeds.slice(0, 50) : []
    this.#payload = { t: ANNOUNCE_T, v: PROTOCOL_VERSION, id: options.id, name: options.name, port: options.port }

    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true })
    this.#socket = socket
    socket.on('message', (buffer, rinfo) => this.#onMessage(buffer, rinfo))
    socket.on('error', (error) => this.emit('error', error))

    const bound = await new Promise((resolve) => {
      const onListening = () => {
        socket.off('error', onError)
        resolve(true)
      }
      const onError = (error) => {
        this.emit('error', error)
        socket.off('listening', onListening)
        resolve(false)
      }
      socket.once('listening', onListening)
      socket.once('error', onError)
      try {
        socket.bind(options.discoveryPort ?? 0)
      } catch (error) {
        this.emit('error', error)
        resolve(false)
      }
    })

    if (!bound) {
      this.closeSocket()
      return false
    }
    try {
      socket.setBroadcast(true)
    } catch {
      /* 某些容器的网络栈不允许，单播 seeds 仍然能用 */
    }
    this.port = socket.address()?.port ?? 0

    if (options.enabled !== false) {
      this.announceNow()
      this.#timer = setInterval(() => this.announceNow(), ANNOUNCE_INTERVAL_MS)
      this.#timer.unref?.()
    }
    return true
  }

  /** 立刻广播一次（启动时或用户点「重新发现」时调）。 */
  announceNow() {
    const payload = this.#payload
    if (!payload || this.#closed) return
    const buf = Buffer.from(JSON.stringify(payload))
    const targets = new Set(['255.255.255.255'])
    for (const address of subnetBroadcasts()) targets.add(address)
    for (const address of targets) {
      try {
        this.#socket?.send(buf, 0, buf.length, this.port, address)
      } catch (error) {
        this.emit('error', error)
      }
    }
    for (const seed of this.#seeds) this.announceTo(seed.host, seed.port)
  }

  /** 单播一条 announce，用于手动添加 peer 与自测。 */
  announceTo(host, port) {
    const payload = this.#payload
    if (!payload || this.#closed || !this.#socket) return
    const buf = Buffer.from(JSON.stringify(payload))
    try {
      this.#socket.send(buf, 0, buf.length, port, host)
    } catch (error) {
      this.emit('error', error)
    }
  }

  #onMessage(buffer, rinfo) {
    if (this.#closed || !buffer?.length || buffer.length > 8192) return
    let message
    try {
      message = JSON.parse(buffer.toString('utf8'))
    } catch {
      return
    }
    if (!message || message.t !== ANNOUNCE_T) return
    if (message.v !== PROTOCOL_VERSION) return
    if (typeof message.id !== 'string' || message.id.length < 8) return
    if (message.id === this.#payload?.id) return
    const port = Number(message.port)
    if (!Number.isInteger(port) || port <= 0 || port >= 65536) return
    const name = typeof message.name === 'string' ? message.name.slice(0, 80) : ''
    this.emit('announce', { id: message.id, name, port, address: rinfo.address, at: Date.now() })
  }

  closeSocket() {
    try {
      this.#socket?.close()
    } catch {
      /* 已关闭 */
    }
    this.#socket = null
  }

  async stop() {
    this.#closed = true
    if (this.#timer) clearInterval(this.#timer)
    this.#timer = null
    this.closeSocket()
  }
}
