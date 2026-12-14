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

const remoteInjected = []
const fakeRemoteProvider = {
  platform: 'macos',
  supported: true,
  label: 'test',
  async probe() { return { screen: true, accessibility: true } },
  async listDisplays() {
    return [
      { id: '1', label: '内置屏', width: 320, height: 200, pixelWidth: 640, pixelHeight: 400, primary: true, nativeId: 11 },
      { id: '2', label: '外接屏', width: 640, height: 360, pixelWidth: 1280, pixelHeight: 720, primary: false, nativeId: 22 },
    ]
  },
  async capture() { return { buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]), mime: 'image/jpeg', width: 320, height: 200 } },
  async createInjector() {
    const injector = {
      async send(ops) { remoteInjected.push(...ops) },
      async releaseAll() {},
      async stop() {},
    }
    return injector
  },
}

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
  remoteControl: false,
  remoteProvider: fakeRemoteProvider,
  // Hub HTTP 测试从 loopback 发起，但这里扮演的是另一台设备上的浏览器；空实现以外仍走真实 socket 判定。
  remoteAddressOf: () => '203.0.113.42',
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
    if (body.service.remote?.enabled !== false) throw new Error('remote should default off')
    if (body.service.remote?.passwordSet !== false) throw new Error('password should start unset')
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

  const adminRemotePassword = 'harness-control-4321'
  await check('远程控制可开启并设置控制密码：只存哈希，不存明文', async () => {
    const before = await json('/api/lan/remote')
    if (before.body.remote.enabled !== false) throw new Error('should start disabled')
    if (before.body.remote.passwordSet !== false) throw new Error('password should start unset')
    const enabled = await json('/api/lan/settings', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: base },
      body: JSON.stringify({ remoteControl: true }),
    })
    if (enabled.status !== 200 || !enabled.body.ok) throw new Error('enable failed')
    if (enabled.body.settings.remoteControl !== true) throw new Error('settings did not persist remoteControl')
    if (enabled.body.service.remote.enabled !== true) throw new Error('remote not enabled in live service')
    if (enabled.body.settings.remotePasswordSet !== false) throw new Error('password set before it was configured')
    const saved = await json('/api/lan/settings', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: base },
      body: JSON.stringify({ remotePassword: adminRemotePassword }),
    })
    if (saved.status !== 200 || !saved.body.ok) throw new Error('save password failed')
    if (saved.body.settings.remotePasswordSet !== true) throw new Error('passwordSet missing from public settings')
    if (saved.body.service.remote.passwordSet !== true) throw new Error('live remote state did not get passwordSet')
    const raw = fs.readFileSync(path.join(tempHome, 'lan', 'settings.json'), 'utf8')
    if (raw.includes(adminRemotePassword)) throw new Error('plaintext password persisted to settings.json')
    if (!raw.includes('remotePasswordHash') || !raw.includes('remotePasswordSalt')) throw new Error('password hash not persisted')
    const short = await json('/api/lan/settings', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: base },
      body: JSON.stringify({ remotePassword: '123' }),
    })
    if (short.status !== 400 || short.body.error !== 'remote-password-short') throw new Error('short password should be rejected')
    // 校验失败不得破坏已保存的密码。
    if ((await json('/api/lan/remote')).body.remote.passwordSet !== true) throw new Error('password lost after rejected update')
  })

  await check('浏览器输入密码后直接控制；同一时间只允许一个人，管理面可停止', async () => {
    const service = await json('/api/lan/service')
    const hubPort = service.body.service.port
    const hubBase = 'http://127.0.0.1:' + hubPort
    async function joinViewer(name) {
      const joined = await fetch(hubBase + '/api/chat/join', {
        method: 'POST',
        headers: { origin: hubBase, 'content-type': 'application/json' },
        body: JSON.stringify({ name }),
      })
      if (!joined.ok) throw new Error('join hub HTTP ' + joined.status)
      const cookie = (joined.headers.get('set-cookie') ?? '').split(';')[0]
      return cookie
    }
    async function askRemote(cookie, password) {
      const res = await fetch(hubBase + '/api/chat/remote/request', {
        method: 'POST',
        headers: { origin: hubBase, cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ password }),
      })
      return { status: res.status, body: await res.json() }
    }
    const cookie = await joinViewer('远程观看端')
    const wrong = await askRemote(cookie, 'definitely-wrong-pass')
    if (wrong.status !== 403 || wrong.body.error !== 'remote-password-wrong') throw new Error('wrong password was not rejected')
    if ((await json('/api/lan/remote')).body.remote.active) throw new Error('wrong password must not create a session')
    const requested = await askRemote(cookie, adminRemotePassword)
    if (requested.status !== 200 || !requested.body.session?.id) throw new Error('password did not start a session')
    const active = await json('/api/lan/remote')
    if (active.body.remote.sessions.length !== 1) throw new Error('expected exactly one session')
    if (active.body.remote.sessions[0].control !== true) throw new Error('password session should have control')
    if (active.body.remote.displays.length !== 2) throw new Error('multi-display list not exposed')
    if (active.body.remote.sessions[0].displayId !== '1') throw new Error('default display is not main')
    const secondCookie = await joinViewer('第二个观看端')
    const second = await askRemote(secondCookie, adminRemotePassword)
    if (second.status !== 409 || second.body.error !== 'remote-busy') throw new Error('a second controller was allowed')
    const frame = await fetch(hubBase + '/api/chat/remote/screen?after=0', { headers: { origin: hubBase, cookie } })
    if (frame.status !== 200 || frame.headers.get('content-type') !== 'image/jpeg') throw new Error('frame HTTP ' + frame.status)
    const bytes = Buffer.from(await frame.arrayBuffer())
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error('not a JPEG frame')
    const input = await fetch(hubBase + '/api/chat/remote/input', {
      method: 'POST',
      headers: { origin: hubBase, cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ events: [{ t: 'm', x: 0.5, y: 0.5 }] }),
    })
    if (input.status !== 200) throw new Error('input HTTP ' + input.status)
    if (remoteInjected.length !== 1 || remoteInjected[0].op !== 'mouseMove') throw new Error('injector not called')
    const stopped = await json('/api/lan/remote', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: base },
      body: JSON.stringify({ action: 'stop' }),
    })
    if (stopped.body.remote.active) throw new Error('active after stop')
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