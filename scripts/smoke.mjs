// Hub 自测：不需要 DSH、不需要浏览器、不碰真实 $DSH_HOME。
//
//   node scripts/smoke.mjs
//
// 覆盖：启动/停止/重启、加入、在线、聊天、SSE、WebRTC 信令、同源围栏、
// 以及“服务器不落聊天/文件内容”的目录断言。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import dgram from 'node:dgram'
import { HubServer } from '../src/host/hub-server.js'
import { HubService } from '../src/host/service.js'
import { loadSettings, saveSettings } from '../src/host/store.js'

const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-lan-chat-'))
process.env.DSH_HOME = tempHome

const cleanups = []
let failures = 0

function check(label, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => console.log(`  ✓ ${label}`))
    .catch((error) => {
      failures += 1
      console.error(`  ✗ ${label}: ${error?.message ?? error}`)
    })
}

function waitFor(predicate, { timeoutMs = 4000, label = 'condition' } = {}) {
  const started = Date.now()
  return new Promise((resolve, reject) => {
    const tick = () => {
      let value
      try {
        value = predicate()
      } catch (error) {
        reject(error)
        return
      }
      if (value) return resolve(value)
      if (Date.now() - started > timeoutMs) return reject(new Error(`timeout waiting for ${label}`))
      setTimeout(tick, 25)
    }
    tick()
  })
}

async function stunBinding(port) {
  const socket = dgram.createSocket('udp4')
  await new Promise((resolve, reject) => {
    socket.once('error', reject)
    socket.bind(0, '127.0.0.1', resolve)
  })
  const clientPort = socket.address().port
  const transactionId = [9, 8, 7, 6, 5, 4, 3, 2, 1, 0, 1, 2]
  const request = Buffer.alloc(20)
  request.writeUInt16BE(0x0001, 0)
  request.writeUInt16BE(0, 2)
  request.writeUInt32BE(0x2112a442, 4)
  Buffer.from(transactionId).copy(request, 8)
  const response = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('STUN 响应超时')), 2000)
    socket.once('message', (data) => {
      clearTimeout(timer)
      resolve(data)
    })
    socket.send(request, port, '127.0.0.1')
  })
  socket.close()
  return { response, clientPort, transactionId }
}

async function startHub(settings = {}) {
  const hub = new HubServer({
    settings: {
      port: 0,
      roomName: '测试房间',
      maxClients: 10,
      maxFileBytes: 1024 * 1024,
      ...settings,
    },
  })
  const status = await hub.start()
  cleanups.push(() => hub.stop().catch(() => {}))
  return { hub, base: `http://127.0.0.1:${status.port}`, status }
}

async function join(base, name) {
  const response = await fetch(`${base}/api/chat/join`, {
    method: 'POST',
    headers: { origin: base, 'content-type': 'application/json' },
    body: JSON.stringify({ name }),
  })
  if (!response.ok) throw new Error(`join HTTP ${response.status}`)
  const body = await response.json()
  const setCookie = response.headers.get('set-cookie') ?? ''
  const cookie = setCookie.split(';')[0]
  if (!cookie) throw new Error('join did not set cookie')
  return { cookie, self: body.self, body }
}

async function openSse(base, cookie) {
  const controller = new AbortController()
  const response = await fetch(`${base}/api/chat/events`, {
    headers: { cookie, accept: 'text/event-stream' },
    signal: controller.signal,
  })
  if (!response.ok) throw new Error(`SSE HTTP ${response.status}`)
  const events = []
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  const pump = (async () => {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let index
      while ((index = buffer.indexOf('\n\n')) >= 0) {
        const chunk = buffer.slice(0, index)
        buffer = buffer.slice(index + 2)
        const data = chunk
          .split('\n')
          .filter((line) => line.startsWith('data: '))
          .map((line) => line.slice(6))
          .join('\n')
        if (!data) continue
        try {
          events.push(JSON.parse(data))
        } catch {
          /* 忽略坏帧 */
        }
      }
    }
  })().catch(() => {})
  return {
    events,
    close: async () => {
      controller.abort()
      await pump
    },
  }
}

async function main() {
  console.log('lan-chat hub smoke test')
  console.log(`DSH_HOME=${tempHome}\n`)

  const { base } = await startHub()

  await check('健康检查可达', async () => {
    const response = await fetch(`${base}/healthz`)
    const body = await response.json()
    if (!body.ok) throw new Error('health not ok')
  })

  await check('聊天页与静态资源可访问，并带 CSP', async () => {
    const page = await fetch(`${base}/`)
    if (!page.ok) throw new Error(`GET / HTTP ${page.status}`)
    const html = await page.text()
    if (!html.includes('局域网聊天')) throw new Error('missing page title')
    if (!page.headers.get('content-security-policy')) throw new Error('missing CSP')
    const css = await fetch(`${base}/app.css`)
    if (!css.ok || !String(css.headers.get('content-type')).includes('text/css')) throw new Error('css not served')
    const js = await fetch(`${base}/app.js`)
    if (!js.ok || !String(js.headers.get('content-type')).includes('javascript')) throw new Error('js not served')
  })

  await check('未加入时 state 只返回房间名', async () => {
    const response = await fetch(`${base}/api/chat/state`)
    const body = await response.json()
    if (!body.ok || body.self !== null) throw new Error('expected anonymous state')
    if (!body.room || !body.room.name) throw new Error('missing room name')
  })

  const alice = await join(base, 'Alice')
  const bob = await join(base, 'Bob')
  const aliceSse = await openSse(base, alice.cookie)
  const bobSse = await openSse(base, bob.cookie)
  cleanups.push(() => aliceSse.close())
  cleanups.push(() => bobSse.close())

  await check('两个客户端都拿到 ready 快照', async () => {
    await waitFor(() => aliceSse.events.some((event) => event.type === 'ready'), { label: 'alice ready' })
    await waitFor(() => bobSse.events.some((event) => event.type === 'ready'), { label: 'bob ready' })
    const ready = bobSse.events.find((event) => event.type === 'ready')
    if (ready.self.name !== 'Bob') throw new Error('self name wrong')
    if (!ready.clients.some((client) => client.name === 'Alice')) throw new Error('missing Alice in presence')
  })

  await check('Hub 自带 STUN：snapshot 带端口且能回 Binding 响应', async () => {
    const stunPort = alice.body.ice && alice.body.ice.stunPort
    if (!Number.isInteger(stunPort) || stunPort <= 0 || stunPort > 65535) throw new Error('join 里没有 ice.stunPort')
    const ready = bobSse.events.find((event) => event.type === 'ready')
    if (!ready.ice || ready.ice.stunPort !== stunPort) throw new Error('ready 里没有 ice.stunPort')
    const { response, clientPort, transactionId } = await stunBinding(stunPort)
    if (response.readUInt16BE(0) !== 0x0101) throw new Error('STUN 响应类型不对')
    if (response.readUInt32BE(4) !== 0x2112a442) throw new Error('STUN magic cookie 不对')
    if (response.subarray(8, 20).toString('hex') !== Buffer.from(transactionId).toString('hex')) {
      throw new Error('STUN 事务 ID 不对')
    }
    if ((response.readUInt16BE(26) ^ 0x2112) !== clientPort) throw new Error('STUN 返回端口不对')
    const ip = [0, 1, 2, 3].map((index) => response.readUInt8(28 + index) ^ [0x21, 0x12, 0xa4, 0x42][index]).join('.')
    if (ip !== '127.0.0.1') throw new Error('STUN 返回地址不对：' + ip)
  })

  await check('群聊消息推送到对端且来源正确', async () => {
    const response = await fetch(`${base}/api/chat/send`, {
      method: 'POST',
      headers: { origin: base, 'content-type': 'application/json', cookie: alice.cookie },
      body: JSON.stringify({ text: 'hello from alice' }),
    })
    if (!response.ok) throw new Error(`send HTTP ${response.status}`)
    const message = await waitFor(
      () => bobSse.events.find((event) => event.type === 'message' && event.message.text === 'hello from alice'),
      { label: 'bob message' },
    ).then((event) => event.message)
    if (message.from.id !== alice.self.id) throw new Error('wrong from.id')
    if (message.from.name !== 'Alice') throw new Error('wrong from.name')
  })

  await check('状态接口返回最近消息与在线列表', async () => {
    const response = await fetch(`${base}/api/chat/state`, { headers: { cookie: alice.cookie } })
    const body = await response.json()
    if (!body.ok) throw new Error('state not ok')
    if (!body.messages.some((message) => message.text === 'hello from alice')) throw new Error('missing message')
    if (!body.clients.some((client) => client.name === 'Bob')) throw new Error('missing Bob')
  })

  await check('WebRTC 信令点对点转发', async () => {
    const response = await fetch(`${base}/api/chat/signal`, {
      method: 'POST',
      headers: { origin: base, 'content-type': 'application/json', cookie: alice.cookie },
      body: JSON.stringify({ to: bob.self.id, data: { type: 'file-offer', transferId: 't1', name: 'a.txt', size: 3 } }),
    })
    const body = await response.json()
    if (!body.delivered) throw new Error('not delivered')
    const signal = await waitFor(
      () => bobSse.events.find((event) => event.type === 'signal' && event.signal.data.transferId === 't1'),
      { label: 'bob signal' },
    ).then((event) => event.signal)
    if (signal.from.id !== alice.self.id) throw new Error('wrong signal source')
    if (signal.data.type !== 'file-offer') throw new Error('wrong signal data')
  })

  await check('文件内存中转：创建/上传/下载/删除', async () => {
    const created = await fetch(`${base}/api/files`, {
      method: 'POST',
      headers: { origin: base, 'content-type': 'application/json', cookie: alice.cookie },
      body: JSON.stringify({ name: 'relay.txt', size: 5, mime: 'text/plain' }),
    })
    const createdBody = await created.json()
    if (!created.ok || !createdBody.file?.id) throw new Error('create failed')
    const fileId = createdBody.file.id

    const early = await fetch(`${base}/api/files/${fileId}`, { headers: { cookie: bob.cookie } })
    if (early.status !== 409) throw new Error(`expected 409 before upload, got ${early.status}`)

    const first = await fetch(`${base}/api/files/${fileId}/chunk`, {
      method: 'PUT',
      headers: { origin: base, 'content-type': 'application/octet-stream', cookie: alice.cookie },
      body: 'he',
    })
    if (!first.ok) throw new Error(`chunk1 HTTP ${first.status}`)
    const second = await fetch(`${base}/api/files/${fileId}/chunk`, {
      method: 'PUT',
      headers: { origin: base, 'content-type': 'application/octet-stream', cookie: alice.cookie },
      body: 'llo',
    })
    if (!second.ok) throw new Error(`chunk2 HTTP ${second.status}`)

    const download = await fetch(`${base}/api/files/${fileId}`, { headers: { cookie: bob.cookie } })
    if (!download.ok) throw new Error(`download HTTP ${download.status}`)
    if ((await download.text()) !== 'hello') throw new Error('download payload mismatch')

    const deleted = await fetch(`${base}/api/files/${fileId}`, {
      method: 'DELETE',
      headers: { origin: base, 'content-type': 'application/json', cookie: alice.cookie },
      body: '{}',
    })
    if (!deleted.ok) throw new Error(`delete HTTP ${deleted.status}`)
  })

  await check('发给离线客户端返回 delivered=false', async () => {
    const response = await fetch(`${base}/api/chat/signal`, {
      method: 'POST',
      headers: { origin: base, 'content-type': 'application/json', cookie: alice.cookie },
      body: JSON.stringify({ to: '99999999-9999-4999-8999-999999999999', data: { type: 'file-offer' } }),
    })
    const body = await response.json()
    if (body.delivered !== false) throw new Error('expected delivered=false')
  })

  await check('跨站 Origin 被拒绝', async () => {
    const response = await fetch(`${base}/api/chat/state`, {
      headers: { origin: 'http://evil.example' },
    })
    if (response.status !== 403) throw new Error(`expected 403, got ${response.status}`)
  })

  await check('非 JSON 的无 Origin POST 被拒绝', async () => {
    const response = await fetch(`${base}/api/chat/send`, {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: 'hello',
    })
    if (response.status !== 403) throw new Error(`expected 403, got ${response.status}`)
  })

  await check('路径穿越被拒绝', async () => {
    const response = await fetch(`${base}/%2e%2e/%2e%2e/package.json`)
    if (response.status === 200) throw new Error('path traversal served')
  })

  await check('服务停止后端口不再可用', async () => {
    const { hub, base: localBase } = await startHub()
    const portResponse = await fetch(`${localBase}/healthz`)
    if (!portResponse.ok) throw new Error('health before stop failed')
    await hub.stop()
    let failed = false
    try {
      await fetch(`${localBase}/healthz`)
    } catch {
      failed = true
    }
    if (!failed) throw new Error('server still reachable after stop')
  })

  await check('HubService 可以启动/停止/重启', async () => {
    const service = new HubService({
      identity: { id: 'id', name: 'Hub' },
      settings: { port: 0, autoStart: true, roomName: 'Svc', maxClients: 5, maxFileBytes: 1024 },
    })
    const events = []
    const unsubscribe = service.subscribe((event) => events.push(event))
    await service.start()
    if (!service.status().running) throw new Error('not running')
    const servicePort = service.status().port
    const base = `http://127.0.0.1:${servicePort}`
    const join = await fetch(`${base}/api/chat/join`, {
      method: 'POST',
      headers: { origin: base, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Watched' }),
    })
    if (!join.ok) throw new Error(`watched join HTTP ${join.status}`)
    await waitFor(() => events.some((event) => event.type === 'service' && event.service.online === 1), {
      timeoutMs: 5000,
      label: 'service status with online client',
    })
    const firstPort = service.status().port
    await service.restart()
    if (!service.status().running) throw new Error('not running after restart')
    if (!service.status().port) throw new Error('no port after restart')
    await service.stop()
    unsubscribe()
    if (service.status().running) throw new Error('still running after stop')
    if (firstPort && service.status().port) throw new Error('port should clear after stop')
  })

  await check('设置能持久化，且只写配置', async () => {
    const dir = path.join(tempHome, 'lan')
    saveSettings({ port: 47123, roomName: '新房间', autoStart: false }, dir)
    const settings = loadSettings({}, dir)
    if (settings.port !== 47123) throw new Error('port not saved')
    if (settings.roomName !== '新房间') throw new Error('room not saved')
    if (settings.autoStart !== false) throw new Error('autoStart not saved')
    const files = fs.readdirSync(dir).sort()
    if (files.some((file) => /message|chat|inbox|upload|file/i.test(file))) {
      throw new Error(`unexpected content files: ${files.join(',')}`)
    }
  })

  console.log('')
  if (failures > 0) {
    console.error(`FAILED: ${failures} check(s)`,
    )
    await Promise.allSettled(cleanups.map((fn) => fn()))
    process.exitCode = 1
    return
  }
  console.log('all checks passed')
  await Promise.allSettled(cleanups.map((fn) => fn()))
}

main()
  .catch(async (error) => {
    console.error('smoke test crashed:', error)
    await Promise.allSettled(cleanups.map((fn) => fn()))
    process.exitCode = 1
  })
  .finally(() => {
    try {
      fs.rmSync(tempHome, { recursive: true, force: true })
    } catch {
      /* 忽略清理失败 */
    }
  })
