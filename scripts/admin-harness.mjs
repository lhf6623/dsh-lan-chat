// 管理面装配自测：用桩 ctx 跑一遍 index.js 的 apply，
// 再把注册的 /api/lan 路由挂到真实 http server 上，验证启停/设置/围栏。
//
//   node scripts/admin-harness.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'

const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-lan-admin-'))
process.env.DSH_HOME = tempHome

const { apply } = await import('../index.js')

const disposers = []
const registrations = []
const ctx = {
  logger: { info() {}, warn() {} },
  effect(callback) {
    const dispose = callback()
    if (typeof dispose === 'function') disposers.push(dispose)
    return () => {}
  },
  get() {
    return undefined
  },
  webServer: {
    register(options) {
      registrations.push(options)
      return () => {}
    },
  },
}

apply(ctx, {
  enabled: true,
  autoStart: false,
  port: 0,
  roomName: 'Admin Test',
  maxClients: 5,
  maxFileBytes: 1024 * 1024,
})

const registration = registrations.find((item) => item.path === '/api/lan' && item.kind === 'prefix')
if (!registration) throw new Error('missing /api/lan registration')

const server = http.createServer((req, res) => registration.handler(req, res))
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const port = server.address().port
const base = `http://127.0.0.1:${port}`

let failures = 0
async function check(label, fn) {
  try {
    await fn()
    console.log(`  ✓ ${label}`)
  } catch (error) {
    failures += 1
    console.error(`  ✗ ${label}: ${error?.message ?? error}`)
  }
}
async function json(pathname, init) {
  const response = await fetch(base + pathname, init)
  return { status: response.status, body: await response.json() }
}

try {
  await check('服务初始为停止状态', async () => {
    const { status, body } = await json('/api/lan/service')
    if (status !== 200) throw new Error(`HTTP ${status}`)
    if (body.service.running) throw new Error('should be stopped')
    if (body.service.roomName !== 'Admin Test') throw new Error(`roomName ${body.service.roomName}`)
  })

  await check('POST start 能启动服务', async () => {
    const { body } = await json('/api/lan/service', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: base },
      body: JSON.stringify({ action: 'start' }),
    })
    if (!body.ok) throw new Error(body.error || 'start failed')
    if (!body.service.running) throw new Error('not running')
    if (!body.service.port) throw new Error('no port')
  })

  await check('GET /settings 返回公开配置', async () => {
    const { body } = await json('/api/lan/settings')
    if (!body.ok) throw new Error('settings not ok')
    if (body.settings.roomName !== 'Admin Test') throw new Error('wrong room')
  })

  await check('改端口返回 restartRequired', async () => {
    const { body } = await json('/api/lan/settings', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: base },
      body: JSON.stringify({ port: 47124, roomName: 'Renamed' }),
    })
    if (!body.ok) throw new Error(body.error || 'settings failed')
    if (!body.restartRequired) throw new Error('expected restartRequired')
    if (body.settings.roomName !== 'Renamed') throw new Error('room not updated')
  })

  await check('POST restart 后仍在运行', async () => {
    const { body } = await json('/api/lan/service', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: base },
      body: JSON.stringify({ action: 'restart' }),
    })
    if (!body.ok) throw new Error(body.error || 'restart failed')
    if (!body.service.running) throw new Error('not running after restart')
  })

  await check('POST stop 能停止服务', async () => {
    const { body } = await json('/api/lan/service', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: base },
      body: JSON.stringify({ action: 'stop' }),
    })
    if (!body.ok) throw new Error(body.error || 'stop failed')
    if (body.service.running) throw new Error('still running')
  })

  await check('跨站 Origin 被管理面拒绝', async () => {
    const response = await fetch(base + '/api/lan/service', { headers: { origin: 'http://evil.example' } })
    if (response.status !== 403) throw new Error(`expected 403, got ${response.status}`)
  })

  await check('管理面只写配置，不写聊天/文件内容', async () => {
    const dir = path.join(tempHome, 'lan')
    const files = fs.readdirSync(dir).sort()
    const allowed = new Set(['identity.json', 'settings.json'])
    const unexpected = files.filter((file) => !allowed.has(file))
    if (unexpected.length) throw new Error(`unexpected files: ${unexpected.join(',')}`)
  })

  console.log('')
  if (failures > 0) {
    console.error(`FAILED: ${failures} check(s)`)
    process.exitCode = 1
  } else {
    console.log('admin harness ok')
  }
} finally {
  for (const dispose of disposers.reverse()) {
    try {
      await dispose()
    } catch {
      /* 忽略清理失败 */
    }
  }
  await new Promise((resolve) => server.close(resolve))
  fs.rmSync(tempHome, { recursive: true, force: true })
}
