// 远程控制 HTTP 集成测试：用假 provider 跑通申请→批准→拉帧→输入→停止的完整路由。
//   node scripts/remote-http.test.mjs
import assert from 'node:assert/strict'
import os from 'node:os'
import { HubServer, isHostAddress } from '../src/host/hub-server.js'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const injectors = []
let frameNumber = 0
const provider = {
  platform: 'macos',
  supported: true,
  label: 'fake',
  async probe() { return { screen: true, accessibility: true } },
  async listDisplays() {
    return [
      { id: '1', label: '内置屏', width: 320, height: 200, pixelWidth: 640, pixelHeight: 400, primary: true, nativeId: 11 },
      { id: '2', label: '外接屏', width: 640, height: 360, pixelWidth: 1280, pixelHeight: 720, primary: false, nativeId: 22 },
    ]
  },
  async capture({ displayId } = {}) {
    frameNumber += 1
    const secondary = displayId === '2'
    return { buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9, frameNumber & 0xff, secondary ? 2 : 1]), mime: 'image/jpeg', width: secondary ? 640 : 320, height: secondary ? 360 : 200 }
  },
  async createInjector() {
    const injector = { ops: [], stopped: 0, async send(ops) { this.ops.push(...ops) }, async releaseAll() {}, async stop() { this.stopped += 1 } }
    injectors.push(injector)
    return injector
  },
}

const logger = { info() {}, warn() {} }
// 测试都在本机 loopback 上跑；用可空的地址注入模拟“远端浏览器”，空字符串时回落到真实 socket 地址。
let simulatedAddress = '203.0.113.10'
const hub = new HubServer({ settings: { port: 0, roomName: '远程测试', maxClients: 10, remoteControl: false }, logger, remoteProvider: provider, remoteAbortGraceMs: 30, remoteAddressOf: () => simulatedAddress })
await hub.start()
const base = `http://127.0.0.1:${hub.port}`

let failures = 0
async function check(label, fn) {
  try { await fn(); console.log(`  ✓ ${label}`) }
  catch (error) { failures += 1; console.error(`  ✗ ${label}: ${error?.stack ?? error}`) }
}

async function join(name) {
  const response = await fetch(`${base}/api/chat/join`, {
    method: 'POST',
    headers: { origin: base, 'content-type': 'application/json' },
    body: JSON.stringify({ name }),
  })
  assert.equal(response.status, 200)
  const cookie = (response.headers.get('set-cookie') ?? '').split(';')[0]
  assert.ok(cookie)
  return cookie
}

async function call(pathname, cookie, options = {}) {
  const headers = { origin: base, ...(options.headers ?? {}) }
  if (cookie) headers.cookie = cookie
  if (options.body !== undefined) headers['content-type'] = 'application/json'
  const response = await fetch(base + pathname, {
    method: options.method ?? (options.body !== undefined ? 'POST' : 'GET'),
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  })
  const type = response.headers.get('content-type') ?? ''
  let body = null
  if (type.includes('application/json')) body = await response.json()
  else body = Buffer.from(await response.arrayBuffer())
  return { response, status: response.status, body }
}

try {
  const cookieA = await join('甲')
  const cookieB = await join('乙')

  await check('未加入的客户端拿不到远程状态', async () => {
    const { status } = await call('/api/chat/remote/status', null)
    assert.equal(status, 401)
  })

  await check('远程控制默认关闭，申请返回 remote-disabled', async () => {
    const initial = await call('/api/chat/remote/status', cookieB)
    assert.equal(initial.status, 200)
    assert.equal(initial.body.enabled, false)
    assert.equal(initial.body.host, false)
    assert.equal(initial.body.request, null)
    assert.equal(initial.body.session, null)
    const request = await call('/api/chat/remote/request', cookieB, { body: {} })
    assert.equal(request.status, 403)
    assert.equal(request.body.error, 'remote-disabled')
    assert.equal(hub.remoteState().pending.length, 0)
  })

  hub.setRemoteControlEnabled(true)
  await check('申请进入待批准；未批准不能拉帧也不能输入', async () => {
    const request = await call('/api/chat/remote/request', cookieB, { body: {} })
    assert.equal(request.status, 200)
    assert.ok(request.body.request?.id)
    assert.equal(hub.remoteState().pending.length, 1)
    assert.equal(hub.remoteState().pending[0].clientName, '乙')
    const own = await call('/api/chat/remote/status', cookieB)
    assert.equal(own.body.request.id, request.body.request.id)
    const other = await call('/api/chat/remote/status', cookieA)
    assert.equal(other.body.request, null)
    const frame = await call('/api/chat/remote/screen?after=0', cookieB)
    assert.equal(frame.status, 403)
    assert.equal(frame.body.error, 'remote-not-active')
    const input = await call('/api/chat/remote/input', cookieB, { body: { events: [{ t: 'm', x: 0.2, y: 0.2 }] } })
    assert.equal(input.status, 403)
    assert.equal(input.body.error, 'remote-not-active')
  })

  let requestId = ''
  let lastSeq = 0
  await check('本机批准控制后，只有该观看端能拿帧和输入', async () => {
    requestId = hub.remoteState().pending[0].id
    const state = await hub.remoteAction({ action: 'approve', requestId, control: true })
    assert.equal(state.sessions.length, 1)
    assert.equal(state.sessions[0].control, true)
    assert.equal(state.pending.length, 0)
    const own = await call('/api/chat/remote/status', cookieB)
    assert.equal(own.body.session.control, true)
    const frame = await call('/api/chat/remote/screen?after=0', cookieB)
    assert.equal(frame.status, 200)
    assert.equal(frame.response.headers.get('content-type'), 'image/jpeg')
    const seq = Number(frame.response.headers.get('x-frame-seq'))
    lastSeq = seq
    assert.ok(seq >= 1)
    assert.equal(frame.body[0], 0xff)
    assert.equal(frame.body[1], 0xd8)
    assert.equal(frame.response.headers.get('x-frame-display'), '1')
    assert.equal(frame.response.headers.get('x-frame-width'), '320')
    assert.equal(own.body.session.displayId, '1')
    assert.equal(own.body.session.displayLabel, '内置屏')
    assert.equal(own.body.session.displays.length, 2)
    const deniedA = await call('/api/chat/remote/screen?after=0', cookieA)
    assert.equal(deniedA.status, 403)
    assert.equal(deniedA.body.error, 'remote-not-active')
    const deniedInputA = await call('/api/chat/remote/input', cookieA, { body: { events: [{ t: 'm', x: 0.1, y: 0.1 }] } })
    assert.equal(deniedInputA.status, 403)
    const input = await call('/api/chat/remote/input', cookieB, {
      body: { events: [{ t: 'm', x: 0.25, y: 0.75 }, { t: 'd', b: 'left', x: 0.25, y: 0.75 }, { t: 'u', b: 'left', x: 0.25, y: 0.75 }, { t: 'k', code: 'KeyA', down: true, flags: ['shift'] }, { t: 'k', code: 'KeyA', down: false }] },
    })
    assert.equal(input.status, 200)
    assert.equal(input.body.count, 5)
    assert.equal(injectors.length, 1)
    assert.equal(injectors[0].ops.length, 5)
    assert.equal(injectors[0].ops[0].op, 'mouseMove')
    assert.equal(injectors[0].ops[1].op, 'mouseDown')
    assert.deepEqual(injectors[0].ops[3].flags, ['shift'])
    const bad = await call('/api/chat/remote/input', cookieB, { body: { events: [{ t: 'd', b: 'middle', x: 0.1, y: 0.1 }] } })
    assert.equal(bad.status, 400)
    assert.equal(bad.body.error, 'bad-input')
  })

  await check('切换显示器：新帧来自外接屏，输入坐标带外接屏 nativeId', async () => {
    const switched = await call('/api/chat/remote/display', cookieB, { body: { displayId: '2' } })
    assert.equal(switched.status, 200)
    assert.equal(switched.body.session.displayId, '2')
    assert.equal(switched.body.session.displayLabel, '外接屏')
    assert.equal(switched.body.displays.length, 2)
    const frame = await call(`/api/chat/remote/screen?after=${lastSeq}`, cookieB)
    assert.equal(frame.status, 200)
    assert.equal(frame.response.headers.get('x-frame-display'), '2')
    assert.equal(frame.response.headers.get('x-frame-width'), '640')
    assert.equal(frame.response.headers.get('x-frame-height'), '360')
    lastSeq = Number(frame.response.headers.get('x-frame-seq'))
    const input = await call('/api/chat/remote/input', cookieB, { body: { events: [{ t: 'm', x: 0.5, y: 0.5 }] } })
    assert.equal(input.status, 200)
    assert.equal(injectors[0].ops.at(-1).displayId, 22)
    const deniedA = await call('/api/chat/remote/display', cookieA, { body: { displayId: '2' } })
    assert.equal(deniedA.status, 403)
    assert.equal(deniedA.body.error, 'remote-not-active')
    const bad = await call('/api/chat/remote/display', cookieB, { body: { displayId: '999' } })
    assert.equal(bad.status, 400)
    assert.equal(bad.body.error, 'bad-display')
    const status = await call('/api/chat/remote/status', cookieB)
    assert.equal(status.body.session.displayId, '2')
  })
  await check('观看端断开立即撤销并可重新申请（仅观看）', async () => {
    const leave = await call('/api/chat/remote/leave', cookieB, { body: {} })
    assert.equal(leave.status, 200)
    await sleep(30)
    assert.equal(hub.remoteState().active, false)
    const again = await call('/api/chat/remote/screen?after=0', cookieB)
    assert.equal(again.status, 403)
    const request = await call('/api/chat/remote/request', cookieB, { body: {} })
    assert.equal(request.status, 200)
    await hub.remoteAction({ action: 'approve', requestId: request.body.request.id, control: false })
    const frame = await call('/api/chat/remote/screen?after=0', cookieB)
    assert.equal(frame.status, 200)
    const denied = await call('/api/chat/remote/input', cookieB, { body: { events: [{ t: 'm', x: 0.5, y: 0.5 }] } })
    assert.equal(denied.status, 403)
    assert.equal(denied.body.error, 'control-not-allowed')
  })

  await check('关闭远程控制开关会立刻结束会话；拒绝申请会清空待批准', async () => {
    hub.setRemoteControlEnabled(false)
    await sleep(20)
    assert.equal(hub.remoteState().enabled, false)
    assert.equal(hub.remoteState().sessions.length, 0)
    hub.setRemoteControlEnabled(true)
    const request = await call('/api/chat/remote/request', cookieA, { body: {} })
    assert.equal(request.status, 200)
    const denied = await hub.remoteAction({ action: 'deny', requestId: request.body.request.id })
    assert.equal(denied.pending.length, 0)
    assert.equal((await call('/api/chat/remote/status', cookieA)).body.request, null)
  })

  await check('单会话限制与远程状态不泄漏 cookie', async () => {
    const first = await call('/api/chat/remote/request', cookieA, { body: {} })
    assert.equal(first.status, 200)
    await hub.remoteAction({ action: 'approve', requestId: first.body.request.id, control: true })
    const second = await call('/api/chat/remote/request', cookieB, { body: {} })
    assert.equal(second.status, 409)
    assert.equal(second.body.error, 'remote-busy')
    const state = hub.remoteState()
    assert.equal(JSON.stringify(state).includes(cookieA), false)
    assert.equal(JSON.stringify(state).includes(cookieB), false)
    await hub.remoteAction({ action: 'stop' })
    await sleep(20)
    assert.equal(hub.remoteState().active, false)
  })

  await check('拉帧长轮询被中止后，宽限内没有新请求就撤销会话', async () => {
    const request = await call('/api/chat/remote/request', cookieA, { body: {} })
    assert.equal(request.status, 200)
    await hub.remoteAction({ action: 'approve', requestId: request.body.request.id, control: true })
    const first = await call('/api/chat/remote/screen?after=0', cookieA)
    assert.equal(first.status, 200)
    const seq = Number(first.response.headers.get('x-frame-seq'))
    const controller = new AbortController()
    const pending = fetch(`${base}/api/chat/remote/screen?after=${seq}`, {
      headers: { origin: base, cookie: cookieA },
      signal: controller.signal,
    }).catch(() => null)
    await sleep(20)
    assert.equal(hub.remoteState().active, true, 'session should be active while long-poll waits')
    controller.abort()
    await pending
    await sleep(70)
    assert.equal(hub.remoteState().active, false, 'aborted screen poll should revoke session after grace')
    const denied = await call('/api/chat/remote/input', cookieA, { body: { events: [{ t: 'm', x: 0.5, y: 0.5 }] } })
    assert.equal(denied.status, 403)
  })

  await check('页面刷新在宽限内重新拉帧会保留同一会话', async () => {
    const request = await call('/api/chat/remote/request', cookieA, { body: {} })
    assert.equal(request.status, 200)
    await hub.remoteAction({ action: 'approve', requestId: request.body.request.id, control: true })
    const before = await call('/api/chat/remote/status', cookieA)
    const sessionId = before.body.session.id
    const first = await call('/api/chat/remote/screen?after=0', cookieA)
    assert.equal(first.status, 200)
    const seq = Number(first.response.headers.get('x-frame-seq'))
    const controller = new AbortController()
    const pending = fetch(`${base}/api/chat/remote/screen?after=${seq}`, {
      headers: { origin: base, cookie: cookieA },
      signal: controller.signal,
    }).catch(() => null)
    await sleep(15)
    controller.abort()
    await pending
    // 刷新后的页面在宽限内重新开始拉帧，服务端应保留同一会话（generation 变化）。
    const resumed = await call(`/api/chat/remote/screen?after=${seq}`, cookieA)
    assert.equal(resumed.status, 200)
    const after = await call('/api/chat/remote/status', cookieA)
    assert.equal(after.body.session?.id, sessionId)
    assert.equal(hub.remoteState().active, true)
    await call('/api/chat/remote/leave', cookieA, { body: {} })
    await sleep(20)
    assert.equal(hub.remoteState().active, false)
  })

  await check('本机 loopback 浏览器被判定为主机，申请被拒绝且不留下 pending', async () => {
    simulatedAddress = ''
    const hostCookie = await join('主机浏览器')
    const status = await call('/api/chat/remote/status', hostCookie)
    assert.equal(status.status, 200)
    assert.equal(status.body.host, true)
    assert.equal(status.body.request, null)
    const request = await call('/api/chat/remote/request', hostCookie, { body: {} })
    assert.equal(request.status, 403)
    assert.equal(request.body.error, 'remote-self')
    assert.equal(hub.remoteState().pending.length, 0)
    simulatedAddress = '203.0.113.10'
  })

  await check('本机网卡地址也算主机；非本机地址不算', async () => {
    const lan = Object.values(os.networkInterfaces()).flat().find((item) => item && item.family === 'IPv4' && !item.internal)?.address || ''
    assert.equal(isHostAddress('127.0.0.1'), true)
    assert.equal(isHostAddress('::1'), true)
    assert.equal(isHostAddress('::ffff:127.0.0.1'), true)
    assert.equal(isHostAddress('203.0.113.10'), false)
    if (lan) {
      assert.equal(isHostAddress(lan, { en0: [{ address: lan }] }), true)
      simulatedAddress = lan
      const hostCookie = await join('主机浏览器（局域网地址）')
      const status = await call('/api/chat/remote/status', hostCookie)
      assert.equal(status.body.host, true)
      const request = await call('/api/chat/remote/request', hostCookie, { body: {} })
      assert.equal(request.status, 403)
      assert.equal(request.body.error, 'remote-self')
      assert.equal(hub.remoteState().pending.length, 0)
      simulatedAddress = '203.0.113.10'
    }
  })
} finally {
  await hub.stop()
}

console.log('')
if (failures > 0) {
  console.error(`FAILED: ${failures} check(s)`)
  process.exitCode = 1
} else {
  console.log('remote control HTTP tests ok')
}
