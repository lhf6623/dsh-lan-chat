// dsh-lan —— Host 半边。
//
// 两件事：
//   1. 起一个 LanNode（局域网节点：UDP 发现 + 同事间 HTTP 通道）
//   2. 在 DSH 自己的 webServer 上注册同源 /api/lan/*，给本机面板（client.js）用
//
// 同源路由没有内建鉴权，所以每个请求都要过 fence()：优先用 ctx.connection.requestRejection，
// 拿不到就退化成 Origin/Host 比对（见 dsh-better-sidebar 的同类做法）。
import { LanNode } from './src/host/node.js'
import { MAX_MESSAGE_BYTES } from './src/host/constants.js'
import {
  lanDir,
  loadIdentity,
  loadSettings,
  saveIdentity,
  saveSettings,
  localAddresses,
  normaliseSeeds,
} from './src/host/store.js'

const LOCAL_PREFIX = '/api/lan'

export const inject = ['webServer']

export function apply(ctx, config = {}) {
  const dir = lanDir()
  const identity = loadIdentity(dir)
  let settings = loadSettings(config, dir)
  let applied = { port: settings.port, discoveryPort: settings.discoveryPort }

  const logger = {
    warn: (message) => ctx.logger?.warn?.(message),
    info: (message) => ctx.logger?.info?.(message),
  }

  const node = new LanNode({ identity, settings, logger })

  ctx.effect(() => {
    if (settings.enabled === false) return () => {}
    node
      .start()
      .then(({ port, discoveryPort }) => {
        applied = { port, discoveryPort: discoveryPort || settings.discoveryPort }
        logger.info?.(`[dsh-lan] 局域网节点已启动：http://0.0.0.0:${port}，发现端口 ${discoveryPort || '未启用'}`)
      })
      .catch((error) => logger.warn?.(`[dsh-lan] 启动失败：${error?.message ?? error}`))
    return () => {
      node.stop().catch(() => {})
    }
  }, 'dsh-lan: node')

  ctx.effect(() => {
    const fence = createFence(ctx)
    return ctx.webServer.register({
      kind: 'prefix',
      path: LOCAL_PREFIX,
      handler: (req, res) => {
        handleRequest({ node, dir, config, fence, req, res, getApplied: () => applied, setApplied: (next) => (applied = next) }).catch((error) => {
          logger.warn?.(`[dsh-lan] /api/lan 处理失败：${error?.message ?? error}`)
          try {
            sendJson(res, 500, { ok: false, error: 'internal' })
          } catch {
            /* headers 已发出 */
          }
        })
      },
    })
  }, 'dsh-lan: local api')
}

function createFence(ctx) {
  return (req) => {
    const connection = ctx.connection
    if (connection && typeof connection.requestRejection === 'function') {
      try {
        return connection.requestRejection(req) === undefined
      } catch {
        return false
      }
    }
    const origin = req.headers.origin
    if (!origin) return true
    try {
      return new URL(origin).host === req.headers.host
    } catch {
      return false
    }
  }
}

function sendJson(res, status, value) {
  const body = Buffer.from(JSON.stringify(value))
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': body.length,
    'cache-control': 'no-store',
  })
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

async function readJson(req, limit = 64 * 1024) {
  const raw = await readBody(req, limit)
  if (!raw.length) return {}
  return JSON.parse(raw.toString('utf8'))
}

async function handleRequest({ node, dir, config, fence, req, res, getApplied, setApplied }) {
  if (!fence(req)) return sendJson(res, 403, { ok: false, error: 'forbidden' })

  const url = new URL(req.url ?? '/', 'http://dsh.internal')
  const route = url.pathname.slice(LOCAL_PREFIX.length) || '/'

  if (route === '/state' && req.method === 'GET') {
    return sendJson(res, 200, {
      ok: true,
      state: {
        ...node.state(),
        addresses: localAddresses(),
      },
    })
  }

  if (route === '/events' && req.method === 'GET') {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    })
    const write = (payload) => {
      try {
        res.write(`data: ${JSON.stringify(payload)}\n\n`)
      } catch {
        /* 连接已断 */
      }
    }
    write({ type: 'ready', state: node.state() })
    const unsubscribe = node.subscribe(write)
    const heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n')
      } catch {
        /* 连接已断 */
      }
    }, 20_000)
    heartbeat.unref?.()
    req.on('close', () => {
      clearInterval(heartbeat)
      unsubscribe()
    })
    return undefined
  }

  if (route === '/send' && req.method === 'POST') {
    const body = await readJson(req, MAX_MESSAGE_BYTES)
    const event = node.sendText(body.text, typeof body.to === 'string' ? body.to : undefined)
    if (!event) return sendJson(res, 400, { ok: false, error: 'empty-message' })
    return sendJson(res, 200, { ok: true, message: event })
  }

  if (route === '/peers/add' && req.method === 'POST') {
    const body = await readJson(req)
    const host = String(body.host ?? '').trim()
    const port = Number.parseInt(body.port, 10)
    if (!host || !Number.isInteger(port) || port <= 0 || port >= 65536) {
      return sendJson(res, 400, { ok: false, error: 'bad-address' })
    }
    const peer = await node.addPeer(host, port)
    return sendJson(res, 200, { ok: true, peer: { id: peer.id, online: peer.online, name: peer.name } })
  }

  if (route === '/settings' && req.method === 'POST') {
    const body = await readJson(req)
    const patch = {}

    if (typeof body.displayName === 'string' && body.displayName.trim()) {
      const identity = node.rename(body.displayName)
      saveIdentity(identity, dir)
      patch.name = identity.name
    }
    if (body.port !== undefined) {
      const port = Number.parseInt(body.port, 10)
      if (!Number.isInteger(port) || port <= 0 || port >= 65536) return sendJson(res, 400, { ok: false, error: 'bad-port' })
      patch.port = port
    }
    if (body.discoveryPort !== undefined) {
      const port = Number.parseInt(body.discoveryPort, 10)
      if (!Number.isInteger(port) || port <= 0 || port >= 65536) return sendJson(res, 400, { ok: false, error: 'bad-port' })
      patch.discoveryPort = port
    }
    if (typeof body.roomSecret === 'string') patch.roomSecret = body.roomSecret.slice(0, 128)
    if (body.seeds !== undefined) patch.seeds = normaliseSeeds(body.seeds)
    if (typeof body.autoDiscover === 'boolean') patch.autoDiscover = body.autoDiscover
    if (typeof body.allowRemoteControl === 'boolean') patch.allowRemoteControl = body.allowRemoteControl

    const saved = saveSettings(patch, dir)
    node.applySettings(loadSettings(baseConfig, dir))

    const applied = getApplied()
    const restartRequired = (patch.port !== undefined && patch.port !== applied.port) || (patch.discoveryPort !== undefined && patch.discoveryPort !== applied.discoveryPort)
    if (!restartRequired) setApplied({ port: saved.port, discoveryPort: saved.discoveryPort })
    return sendJson(res, 200, { ok: true, restartRequired, settings: node.state().settings, name: node.state().self.name })
  }

  return sendJson(res, 404, { ok: false, error: 'not-found' })
}
