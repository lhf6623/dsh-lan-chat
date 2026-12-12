// 双节点自测：不需要 DSH、不需要浏览器、不碰真实 $DSH_HOME。
//
//   node scripts/smoke.mjs
//
// 覆盖：UDP 发现（单播通路）→ 身份核对 → 在线状态 → 聊天投递 → 房间口令拦截。
import { LanNode } from '../src/host/node.js'
import { PROTOCOL_VERSION } from '../src/host/constants.js'

function settings(overrides = {}) {
  return {
    enabled: true,
    port: 0,
    discoveryPort: 0,
    autoDiscover: true,
    seeds: [],
    roomSecret: '',
    acceptFiles: true,
    maxFileBytes: 1024 * 1024,
    allowRemoteControl: false,
    screenFps: 10,
    screenQuality: 65,
    ...overrides,
  }
}

function identity(id, name) {
  return { id, name }
}

function waitFor(predicate, { timeoutMs = 5000, label = 'condition', intervalMs = 50 } = {}) {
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
      if (value) {
        resolve(value)
        return
      }
      if (Date.now() - started > timeoutMs) {
        reject(new Error(`timeout waiting for ${label}`))
        return
      }
      setTimeout(tick, intervalMs)
    }
    tick()
  })
}

function onceMessage(node, predicate) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      unsubscribe()
      reject(new Error('timeout waiting for message'))
    }, 4000)
    const unsubscribe = node.subscribe((payload) => {
      if (payload.type !== 'message') return
      if (!predicate(payload.message)) return
      clearTimeout(timer)
      unsubscribe()
      resolve(payload.message)
    })
  })
}

const cleanups = []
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

async function makeNode(id, name, overrides) {
  const node = new LanNode({ identity: identity(id, name), settings: settings(overrides) })
  cleanups.push(() => node.stop().catch(() => {}))
  await node.start()
  return node
}

async function main() {
  console.log('dsh-lan smoke test')
  console.log(`protocol v${PROTOCOL_VERSION}\n`)

  const alice = await makeNode('11111111-1111-4111-8111-111111111111', 'Alice', {})
  const bob = await makeNode('22222222-2222-4222-8222-222222222222', 'Bob', {})
  console.log(`  node A: http ${alice.port}, discovery ${alice.discoveryPort}`)
  console.log(`  node B: http ${bob.port}, discovery ${bob.discoveryPort}\n`)

  await check('两个节点各自监听随机端口', async () => {
    if (!alice.port || !bob.port || alice.port === bob.port) throw new Error(`ports ${alice.port}/${bob.port}`)
  })

  await check('UDP 发现后互相标记 online', async () => {
    alice.announce('127.0.0.1', bob.discoveryPort)
    bob.announce('127.0.0.1', alice.discoveryPort)
    await waitFor(() => alice.state().peers.some((peer) => peer.online) && bob.state().peers.some((peer) => peer.online), {
      label: 'both peers online',
    })
    const peerOfAlice = alice.state().peers.find((peer) => peer.online)
    if (peerOfAlice?.name !== 'Bob') throw new Error(`unexpected peer name ${peerOfAlice?.name}`)
  })

  await check('聊天消息投递到对端并带正确来源', async () => {
    const received = onceMessage(bob, (message) => message.text === 'hello from alice')
    const sent = alice.sendText('hello from alice')
    if (sent?.kind !== 'text') throw new Error('sendText returned no event')
    const message = await received
    if (message.from.id !== alice.identity.id) throw new Error(`from.id ${message.from.id}`)
    if (message.from.name !== 'Alice') throw new Error(`from.name ${message.from.name}`)
  })

  await check('本机面板能读到消息历史', async () => {
    const state = alice.state()
    if (!state.messages.some((message) => message.text === 'hello from alice')) throw new Error('missing local history')
    if (state.self.name !== 'Alice') throw new Error('self name wrong')
  })

  await check('不可达 peer 不会把节点拖死', async () => {
    const ghost = await makeNode('33333333-3333-4333-8333-333333333333', 'Ghost', {})
    const survivor = await makeNode('44444444-4444-4444-8444-444444444444', 'Survivor', {})
    await ghost.addPeer('127.0.0.1', survivor.port).catch(() => {})
    await survivor.addPeer('127.0.0.1', 1).catch(() => {})
    if (!survivor.state().peers.every((peer) => typeof peer.online === 'boolean')) throw new Error('peer state malformed')
  })

  await check('房间口令：错误 token 被 403 拒绝', async () => {
    const secret = 'room-secret-for-test'
    const guarded = await makeNode('55555555-5555-4555-8555-555555555555', 'Guarded', { roomSecret: secret })
    const response = await fetch(`http://127.0.0.1:${guarded.port}/v1/message`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-lan-token': 'nope' },
      body: JSON.stringify({ id: 'x', kind: 'text', text: 'hi', from: { id: 'evil-evil-evil', name: 'Eve' } }),
    })
    if (response.status !== 403) throw new Error(`expected 403, got ${response.status}`)
    const info = await fetch(`http://127.0.0.1:${guarded.port}/v1/info`)
    if (!info.ok) throw new Error('info should stay reachable')
  })

  await check('同端口真实广播发现（公司网段实际走的路径）', async () => {
    const a = new LanNode({
      identity: identity('66666666-6666-4666-8666-666666666666', 'BcastA'),
      settings: settings({ discoveryPort: 47111 }),
    })
    const b = new LanNode({
      identity: identity('77777777-7777-4777-8777-777777777777', 'BcastB'),
      settings: settings({ discoveryPort: 47111 }),
    })
    cleanups.push(() => a.stop().catch(() => {}))
    cleanups.push(() => b.stop().catch(() => {}))
    try {
      await a.start()
      await b.start()
    } catch (error) {
      if (error?.code === 'EADDRINUSE') {
        console.log('    (跳过：47111 已被占用，本机可能已装了本插件)')
        return
      }
      throw error
    }
    await waitFor(() => a.state().peers.some((peer) => peer.online) && b.state().peers.some((peer) => peer.online), {
      timeoutMs: 6000,
      label: 'broadcast discovery',
    })
  })

  console.log('')
  if (failures > 0) {
    console.error(`FAILED: ${failures} check(s)`)
    await Promise.allSettled(cleanups.map((fn) => fn()))
    process.exitCode = 1
    return
  }
  console.log('all checks passed')
  await Promise.allSettled(cleanups.map((fn) => fn()))
}

main().catch(async (error) => {
  console.error('smoke test crashed:', error)
  await Promise.allSettled(cleanups.map((fn) => fn()))
  process.exitCode = 1
})
