// RemoteControlManager 单元测试：不需要浏览器、不需要真实屏幕/键鼠。
//   node scripts/remote-control.test.mjs
import assert from 'node:assert/strict'
import { RemoteControlManager } from '../src/host/remote-control.js'
import { normalizeInputEvents, MAC_KEYCODES } from '../src/host/remote/keymap.js'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function makeProvider() {
  const state = { captures: 0, probes: 0, injectors: [], captureGate: null, failCapture: false, capturedDisplays: [] }
  const provider = {
    platform: 'macos',
    supported: true,
    label: 'fake',
    async probe() {
      state.probes += 1
      return { screen: true, accessibility: true }
    },
    async listDisplays() {
      return [
        { id: '1', label: '内置屏', width: 320, height: 200, pixelWidth: 640, pixelHeight: 400, primary: true, nativeId: 101 },
        { id: '2', label: '外接屏', width: 640, height: 360, pixelWidth: 1280, pixelHeight: 720, primary: false, nativeId: 202 },
      ]
    },
    async capture({ displayId } = {}) {
      if (state.captureGate) await state.captureGate
      if (state.failCapture) throw new Error('fake capture failure')
      state.captures += 1
      state.capturedDisplays.push(displayId)
      const secondary = displayId === '2'
      return { buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9, state.captures, secondary ? 2 : 1]), mime: 'image/jpeg', width: secondary ? 640 : 320, height: secondary ? 360 : 200 }
    },
    async createInjector() {
      const injector = {
        ops: [],
        released: 0,
        stopped: 0,
        async send(ops) { this.ops.push(...ops) },
        async releaseAll() { this.released += 1 },
        async stop() { this.stopped += 1 },
      }
      state.injectors.push(injector)
      return injector
    },
  }
  return { provider, state }
}

function expectCode(fn, code) {
  assert.throws(fn, (error) => error?.code === code, `expected ${code}`)
}

let failures = 0
async function check(label, fn) {
  try {
    await fn()
    console.log(`  ✓ ${label}`)
  } catch (error) {
    failures += 1
    console.error(`  ✗ ${label}: ${error?.stack ?? error}`)
  }
}

await check('默认关闭：拒绝请求，状态为未开启', async () => {
  const { provider } = makeProvider()
  const manager = new RemoteControlManager({ provider })
  try {
    assert.equal(manager.state().enabled, false)
    expectCode(() => manager.request('viewer-a', '小王'), 'remote-disabled')
    assert.equal(manager.state().pending.length, 0)
    assert.equal(manager.state().sessions.length, 0)
  } finally {
    await manager.close()
  }
})

await check('开启后探测权限；请求→本机批准→收到画面→键鼠输入', async () => {
  const { provider, state } = makeProvider()
  const manager = new RemoteControlManager({ provider, captureIntervalMs: 10, onChange: () => {} })
  try {
    manager.setEnabled(true)
    const probed = await manager.probePermissions()
    assert.equal(probed.permissions.screen, true)
    assert.equal(probed.permissions.accessibility, true)
    assert.equal(probed.displays.length, 2)
    assert.equal(probed.displays[0].primary, true)
    const requested = manager.request('viewer-a', '小王')
    assert.ok(requested.request.id)
    assert.equal(manager.state().pending.length, 1)
    assert.equal(manager.state().pending[0].clientName, '小王')
    assert.equal(manager.viewerStatus('viewer-a').request.id, requested.request.id)
    assert.equal(manager.viewerStatus('viewer-b').request, null)
    assert.equal(manager.state().active, false)
    await manager.approve(requested.request.id, { control: true })
    assert.equal(manager.state().active, true)
    assert.equal(manager.state().sessions[0].control, true)
    assert.equal(manager.state().sessions[0].displayId, '1')
    assert.equal(manager.viewerStatus('viewer-a').session.control, true)
    assert.equal(manager.viewerStatus('viewer-a').session.displayId, '1')
    assert.equal(manager.viewerStatus('viewer-a').session.displays.length, 2)
    assert.equal(manager.viewerStatus('viewer-b').session, null)
    const first = await manager.waitFrame('viewer-a', 0, { timeoutMs: 1000 })
    assert.ok(first.seq >= 1)
    assert.ok(Buffer.isBuffer(first.frame))
    assert.equal(first.frame[0], 0xff)
    assert.equal(first.displayId, '1')
    const second = await manager.waitFrame('viewer-a', first.seq, { timeoutMs: 1000 })
    assert.ok(second.seq > first.seq)
    const rejected = await manager.waitFrame('viewer-b', first.seq, { timeoutMs: 50 })
    assert.equal(rejected.error, 'remote-not-active')
    const count = await manager.input('viewer-a', [
      { t: 'm', x: 0.5, y: 0.5 },
      { t: 'd', b: 'left', x: 0.5, y: 0.5, n: 2 },
      { t: 'u', b: 'left', x: 0.5, y: 0.5 },
      { t: 'k', code: 'KeyA', down: true, flags: ['meta'] },
      { t: 'k', code: 'KeyA', down: false },
      { t: 'x', text: '你好' },
    ])
    assert.equal(count, 6)
    assert.equal(state.injectors.length, 1)
    assert.equal(state.injectors[0].ops[0].op, 'mouseMove')
    assert.equal(state.injectors[0].ops[0].displayId, 101)
    assert.equal(state.injectors[0].ops[1].count, 2)
    assert.deepEqual(state.injectors[0].ops[3].flags, ['meta'])
    assert.equal(state.injectors[0].ops[5].op, 'text')
    await assert.rejects(() => manager.input('viewer-b', [{ t: 'm', x: 0, y: 0 }]), (error) => error.code === 'remote-not-active')
    await assert.rejects(() => manager.input('viewer-a', [{ t: 'm', x: 'bad', y: 0 }]), (error) => error.code === 'bad-input')
    manager.stop()
    assert.equal(manager.state().sessions.length, 0)
    const ended = await manager.waitFrame('viewer-a', 0, { timeoutMs: 100 })
    assert.equal(ended.error, 'remote-not-active')
    await sleep(20)
    assert.equal(state.injectors[0].stopped, 1)
  } finally {
    await manager.close()
  }
})

await check('多显示器：默认主屏，切换后丢弃旧屏帧并按新屏 nativeId 注入', async () => {
  const { provider, state } = makeProvider()
  const manager = new RemoteControlManager({ provider, captureIntervalMs: 10 })
  try {
    manager.setEnabled(true)
    const probed = await manager.probePermissions()
    assert.deepEqual(probed.displays.map((display) => display.label), ['内置屏', '外接屏'])
    const requested = manager.request('viewer-a', '小王')
    const approved = await manager.approve(requested.request.id, { control: true })
    assert.equal(approved.sessions[0].displayId, '1')
    const first = await manager.waitFrame('viewer-a', 0, { timeoutMs: 1000 })
    assert.equal(first.displayId, '1')
    assert.equal(first.width, 320)
    await manager.input('viewer-a', [{ t: 'm', x: 0.5, y: 0.5 }])
    assert.equal(state.injectors[0].ops.at(-1).displayId, 101)
    let release
    state.captureGate = new Promise((resolve) => { release = resolve })
    await sleep(30) // 让下一次采集在旧屏上进入在途状态
    const switched = await manager.setDisplay('viewer-a', '2')
    assert.equal(switched.displayId, '2')
    assert.equal(switched.displayLabel, '外接屏')
    assert.equal(state.injectors[0].released, 1, '切换屏幕时应释放仍按下的旧输入')
    release()
    state.captureGate = null
    const second = await manager.waitFrame('viewer-a', first.seq, { timeoutMs: 1000 })
    assert.equal(second.displayId, '2')
    assert.equal(second.width, 640)
    assert.equal(second.frame.at(-1), 2, '切换前在途的旧屏帧必须丢弃')
    await manager.input('viewer-a', [{ t: 'w', x: 0.5, y: 0.5, dx: 0, dy: -10 }])
    assert.equal(state.injectors[0].ops.at(-1).displayId, 202)
    await assert.rejects(() => manager.setDisplay('viewer-a', '999'), (error) => error.code === 'bad-display')
    await assert.rejects(() => manager.setDisplay('viewer-b', '2'), (error) => error.code === 'remote-not-active')
  } finally {
    await manager.close()
  }
})
await check('仅观看不能注入；拒绝申请后清空', async () => {
  const { provider, state } = makeProvider()
  const manager = new RemoteControlManager({ provider, captureIntervalMs: 20 })
  try {
    manager.setEnabled(true)
    const denied = manager.request('viewer-a', '小王')
    manager.deny(denied.request.id)
    assert.equal(manager.state().pending.length, 0)
    assert.equal(manager.viewerStatus('viewer-a').request, null)
    const req = manager.request('viewer-a', '小王')
    await manager.approve(req.request.id, { control: false })
    assert.equal(manager.state().sessions[0].control, false)
    await assert.rejects(() => manager.input('viewer-a', [{ t: 'm', x: 0.1, y: 0.1 }]), (error) => error.code === 'control-not-allowed')
    assert.equal(state.injectors.length, 0, '仅观看不应启动键鼠注入器')
    const frame = await manager.waitFrame('viewer-a', 0, { timeoutMs: 1000 })
    assert.ok(frame.frame)
    manager.leave('viewer-a')
    assert.equal(manager.state().active, false)
  } finally {
    await manager.close()
  }
})

await check('单会话限制；第二个请求会被拒绝', async () => {
  const { provider } = makeProvider()
  const manager = new RemoteControlManager({ provider, captureIntervalMs: 20 })
  try {
    manager.setEnabled(true)
    const first = manager.request('viewer-a', '小王')
    await manager.approve(first.request.id, { control: true })
    expectCode(() => manager.request('viewer-b', '小李'), 'remote-busy')
    const same = manager.request('viewer-a', '小王')
    assert.ok(same.session)
    manager.setEnabled(false)
    assert.equal(manager.state().enabled, false)
    assert.equal(manager.state().active, false)
    assert.equal(manager.state().pending.length, 0)
    expectCode(() => manager.request('viewer-b', '小李'), 'remote-disabled')
  } finally {
    await manager.close()
  }
})

await check('待批准超时与观看端空闲超时会自动结束', async () => {
  const { provider } = makeProvider()
  const manager = new RemoteControlManager({ provider, captureIntervalMs: 20, pendingTtlMs: 30, idleMs: 40, sweepIntervalMs: 10 })
  try {
    manager.setEnabled(true)
    manager.request('viewer-a', '小王')
    await sleep(80)
    assert.equal(manager.state().pending.length, 0)
    const req = manager.request('viewer-b', '小李')
    await manager.approve(req.request.id, { control: true })
    assert.equal(manager.state().active, true)
    await sleep(120)
    assert.equal(manager.state().active, false)
  } finally {
    await manager.close()
  }
})

await check('输入事件白名单与键码映射', async () => {
  assert.equal(MAC_KEYCODES.KeyA, 0)
  assert.equal(MAC_KEYCODES.Enter, 36)
  const ops = normalizeInputEvents([
    { t: 'm', x: -0.2, y: 2 },
    { t: 'w', x: 0.5, y: 0.5, dx: 3, dy: -20000 },
    { t: 'k', code: 'NotAKey', down: true },
    { t: 'r' },
  ])
  assert.deepEqual(ops[0], { op: 'mouseMove', x: 0, y: 1 })
  assert.equal(ops[1].dy, -2000)
  assert.equal(ops[1].dx, 3)
  assert.equal(ops[2].op, 'releaseAll')
  assert.equal(ops.length, 3)
  assert.throws(() => normalizeInputEvents([]))
  assert.throws(() => normalizeInputEvents([{ t: 'd', b: 'middle', x: 0, y: 0 }]))
  assert.throws(() => normalizeInputEvents([{ t: 'k', code: 'KeyA', down: 'yes' }]))
  assert.throws(() => normalizeInputEvents([{ t: 'x', text: '' }]))
  assert.throws(() => normalizeInputEvents([{ t: 'w', x: 0, y: 0, dy: 'x' }]))
})

await check('采集失败会返回 capture-failed，恢复后继续出帧', async () => {
  const { provider, state } = makeProvider()
  state.failCapture = true
  const manager = new RemoteControlManager({ provider, captureIntervalMs: 15 })
  try {
    manager.setEnabled(true)
    const req = manager.request('viewer-a', '小王')
    await manager.approve(req.request.id, { control: true })
    const failed = await manager.waitFrame('viewer-a', 0, { timeoutMs: 500 })
    assert.equal(failed.error, 'capture-failed')
    assert.match(manager.state().error, /屏幕采集失败/)
    state.failCapture = false
    const ok = await manager.waitFrame('viewer-a', 0, { timeoutMs: 1000 })
    assert.ok(ok.frame)
    assert.ok(ok.seq >= 1)
  } finally {
    await manager.close()
  }
})

console.log('')
if (failures > 0) {
  console.error(`FAILED: ${failures} check(s)`)
  process.exitCode = 1
} else {
  console.log('remote control unit tests ok')
}