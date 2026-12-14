// dsh-lan-chat —— Host 半边（服务端模式）。
//
// 两件事：
//   1. 管理 HubService：一个监听 0.0.0.0:<port> 的局域网聊天/文件信令服务
//   2. 在 DSH 自己的 webServer 上注册同源 /api/lan/*，只给本机管理面板用
//
// 管理面只允许 loopback；LAN 面由 HubServer 自己校验 Host/Origin，
// 只暴露聊天页和 /api/chat/*，不会把 DSH 的 API/文件/终端带出去。
import { HubService } from './src/host/service.js'
import {
  lanDir,
  loadIdentity,
  loadSettings,
  saveSettings,
} from './src/host/store.js'
import {
  readJson,
  sendJson,
  sseHead,
  ssePing,
  sseSend,
} from './src/host/http.js'
import { HEARTBEAT_MS } from './src/host/constants.js'
import { hashRemotePassword, validateRemotePassword } from './src/host/remote-password.js'

const ADMIN_PREFIX = '/api/lan'

export const inject = ['webServer']

export function apply(ctx, config = {}) {
  const dir = lanDir()
  const identity = loadIdentity(dir)
  const initial = loadSettings(config, dir)
  let settings = initial

  const logger = {
    warn: (message) => ctx.logger?.warn?.(message),
    info: (message) => ctx.logger?.info?.(message),
  }

  const service = new HubService({ identity, settings, logger, remoteProvider: config.remoteProvider, remoteAddressOf: config.remoteAddressOf })

  ctx.effect(() => {
    if (settings.enabled === false || settings.autoStart === false) return () => {}
    service.start().catch((error) => logger.warn?.(`[lan-chat] 自动启动失败：${error?.message ?? error}`))
    return () => {
      service.stop().catch(() => {})
    }
  }, 'lan: hub service')

  ctx.effect(() => {
    const fence = createAdminFence(ctx)
    return ctx.webServer.register({
      kind: 'prefix',
      path: ADMIN_PREFIX,
      handler: (req, res) => {
        handleAdmin({ ctx, service, dir, config, fence, req, res, getSettings: () => settings, setSettings: (next) => (settings = next) }).catch((error) => {
          logger.warn?.(`[lan-chat] /api/lan 处理失败：${error?.message ?? error}`)
          try {
            sendJson(res, 500, { ok: false, error: 'internal' })
          } catch {
            /* headers 已发出 */
          }
        })
      },
    })
  }, 'lan: admin api')

}

/** 管理面只给本机 DSH GUI：Host 必须是 loopback，Origin 必须同源。 */
function createAdminFence(ctx) {
  return (req) => {
    const connection = optionalService(ctx, 'connection')
    if (connection && typeof connection.requestRejection === 'function') {
      try {
        if (connection.requestRejection(req) === undefined) return true
      } catch {
        /* 交给下面的退路 */
      }
    }
    if (req.headers['sec-fetch-site'] === 'cross-site') return false
    const host = String(req.headers.host ?? '')
    if (!host) return false
    let hostname = ''
    try {
      hostname = new URL(`http://${host}`).hostname
    } catch {
      return false
    }
    if (hostname.startsWith('[') && hostname.endsWith(']')) hostname = hostname.slice(1, -1)
    const loopback = hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '::1'
    if (!loopback) return false
    const origin = req.headers.origin
    if (!origin) return true
    try {
      return new URL(origin).host === host
    } catch {
      return false
    }
  }
}

function optionalService(ctx, name) {
  try {
    if (typeof ctx.get === 'function') return ctx.get(name)
    return ctx[name]
  } catch {
    return undefined
  }
}

async function handleAdmin({ service, dir, config, fence, req, res, getSettings, setSettings }) {
  if (!fence(req)) {
    sendJson(res, 403, { ok: false, error: 'forbidden' })
    return
  }
  const url = new URL(req.url ?? '/', 'http://dsh.internal')
  const route = url.pathname.slice(ADMIN_PREFIX.length) || '/'

  if (route === '/service' && req.method === 'GET') {
    sendJson(res, 200, { ok: true, service: service.status() })
    return
  }

  if (route === '/service' && req.method === 'POST') {
    let body
    try {
      body = await readJson(req, 8 * 1024)
    } catch {
      sendJson(res, 400, { ok: false, error: 'bad-json' })
      return
    }
    const action = String(body.action ?? '')
    try {
      if (action === 'start') await service.start()
      else if (action === 'stop') await service.stop()
      else if (action === 'restart') await service.restart()
      else {
        sendJson(res, 400, { ok: false, error: 'bad-action' })
        return
      }
      sendJson(res, 200, { ok: true, service: service.status() })
    } catch (error) {
      sendJson(res, 500, { ok: false, error: error?.message ?? 'start-failed', service: service.status() })
    }
    return
  }

  if (route === '/settings' && req.method === 'GET') {
    sendJson(res, 200, { ok: true, settings: service.publicSettings() })
    return
  }

  if (route === '/settings' && req.method === 'POST') {
    let body
    try {
      body = await readJson(req, 16 * 1024)
    } catch {
      sendJson(res, 400, { ok: false, error: 'bad-json' })
      return
    }
    const patch = {}
    if (body.port !== undefined) {
      const port = Number.parseInt(body.port, 10)
      if (!Number.isInteger(port) || port <= 0 || port >= 65536) {
        sendJson(res, 400, { ok: false, error: 'bad-port' })
        return
      }
      patch.port = port
    }
    if (typeof body.autoStart === 'boolean') patch.autoStart = body.autoStart
    if (typeof body.roomName === 'string') patch.roomName = body.roomName
    if (body.maxClients !== undefined) {
      const value = Number.parseInt(body.maxClients, 10)
      if (!Number.isInteger(value) || value <= 0 || value > 500) {
        sendJson(res, 400, { ok: false, error: 'bad-max-clients' })
        return
      }
      patch.maxClients = value
    }
    if (body.maxFileBytes !== undefined) {
      const value = Number.parseInt(body.maxFileBytes, 10)
      if (!Number.isInteger(value) || value <= 0) {
        sendJson(res, 400, { ok: false, error: 'bad-max-file-bytes' })
        return
      }
      patch.maxFileBytes = value
    }
    if (body.remoteControl !== undefined) {
      if (typeof body.remoteControl !== 'boolean') {
        sendJson(res, 400, { ok: false, error: 'bad-remote-control' })
        return
      }
      patch.remoteControl = body.remoteControl
    }
    if (body.remotePassword !== undefined) {
      const issue = validateRemotePassword(body.remotePassword)
      if (issue) {
        sendJson(res, 400, { ok: false, error: issue })
        return
      }
      const hashed = hashRemotePassword(body.remotePassword)
      patch.remotePasswordHash = hashed.hash
      patch.remotePasswordSalt = hashed.salt
    }
    saveSettings(patch, dir)
    const next = loadSettings(config, dir)
    setSettings(next)
    const { restartRequired } = service.applySettings(next)
    sendJson(res, 200, {
      ok: true,
      restartRequired,
      settings: service.publicSettings(),
      service: service.status(),
    })
    return
  }

  if (route === '/events' && req.method === 'GET') {
    sseHead(res)
    sseSend(res, { type: 'service', service: service.status() })
    const unsubscribe = service.subscribe((payload) => sseSend(res, payload))
    const heartbeat = setInterval(() => ssePing(res), HEARTBEAT_MS)
    heartbeat.unref?.()
    req.on('close', () => {
      clearInterval(heartbeat)
      unsubscribe()
    })
    return
  }

  if (route === '/remote' && req.method === 'GET') {
    sendJson(res, 200, { ok: true, remote: service.remoteState() })
    return
  }

  if (route === '/remote' && req.method === 'POST') {
    let body
    try {
      body = await readJson(req, 8 * 1024)
    } catch {
      sendJson(res, 400, { ok: false, error: 'bad-json' })
      return
    }
    try {
      const remote = await service.remoteAction(body)
      sendJson(res, 200, { ok: true, remote })
    } catch (error) {
      const code = error?.code || 'remote-failed'
      const status = code === 'service-stopped' ? 503 : code === 'not-found' ? 404 : code === 'remote-busy' ? 409 : 400
      sendJson(res, status, { ok: false, error: code })
    }
    return
  }

  sendJson(res, 404, { ok: false, error: 'not-found' })
}

// 保留给调试：当前 settings 快照（不包含任何聊天内容）。
export function describeSettings(settings) {
  return {
    port: settings.port,
    autoStart: settings.autoStart,
    roomName: settings.roomName,
    maxClients: settings.maxClients,
    maxFileBytes: settings.maxFileBytes,
    remoteControl: settings.remoteControl === true,
    remotePasswordSet: Boolean(settings.remotePasswordHash && settings.remotePasswordSalt),
  }
}
