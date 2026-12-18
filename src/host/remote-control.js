// RemoteControlManager：远程控制的内存会话状态机。
// 安全边界：默认关闭；访客口令在 HubServer 校验通过后才可调用 claim；一次只有一个会话；
// 未通过密码拿不到帧、发不了输入；本机停止/功能关闭/观看端离开/空闲超时会立刻销毁会话并释放按键。
import crypto from 'node:crypto'
import {
  REMOTE_IDLE_MS,
  REMOTE_CAPTURE_INTERVAL_MS,
  REMOTE_FRAME_WAIT_MS,
  REMOTE_INPUT_RATE_LIMIT,
} from './constants.js'
import { normalizeInputEvents } from './remote/keymap.js'
import { createPlatformRemoteProvider } from './remote/index.js'

function codedError(code) {
  return Object.assign(new Error(code), { code })
}

function short(value) {
  return String(value?.message || value || 'unknown').replace(/\s+/g, ' ').trim().slice(0, 180)
}

function cleanName(value) {
  const text = String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40)
  return text || '同事'
}

export class RemoteControlManager {
  #provider
  #logger
  #enabled
  #now
  #captureIntervalMs
  #idleMs
  #frameWaitMs
  #inputRateLimit
  #onChange
  #sessions = new Map()
  #permissions = { screen: null, accessibility: null }
  #displays = []
  #displaysPromise = null
  #supported
  #platform
  #lastError = ''
  #probing = null
  #sweepTimer = null
  #closed = false

  constructor(options = {}) {
    this.#provider = options.provider ?? createPlatformRemoteProvider()
    this.#logger = options.logger
    this.#enabled = options.enabled === true
    this.#now = typeof options.now === 'function' ? options.now : Date.now
    this.#captureIntervalMs = options.captureIntervalMs ?? REMOTE_CAPTURE_INTERVAL_MS
    this.#idleMs = options.idleMs ?? REMOTE_IDLE_MS
    this.#frameWaitMs = options.frameWaitMs ?? REMOTE_FRAME_WAIT_MS
    this.#inputRateLimit = options.inputRateLimit ?? REMOTE_INPUT_RATE_LIMIT
    this.#onChange = typeof options.onChange === 'function' ? options.onChange : () => {}
    this.#supported = this.#provider?.supported === true
    this.#platform = String(this.#provider?.platform || process.platform)
    const sweepInterval = options.sweepIntervalMs ?? 1_000
    this.#sweepTimer = setInterval(() => this.#sweep(), sweepInterval)
    this.#sweepTimer.unref?.()
    if (this.#enabled && this.#supported) this.probePermissions().catch(() => {})
  }

  get enabled() { return this.#enabled }
  get supported() { return this.#supported }

  /** 管理面看到的脱敏状态：不含帧、输入或观看端 cookie。 */
  state() {
    return {
      enabled: this.#enabled,
      supported: this.#supported,
      platform: this.#platform,
      active: this.#sessions.size > 0,
      sessions: [...this.#sessions.values()].map((session) => ({
        id: session.id,
        clientName: session.clientName,
        control: session.control,
        startedAt: session.startedAt,
        lastSeenAt: session.lastSeenAt,
        displayId: session.displayId,
        displayLabel: session.displayLabel,
      })),
      displays: this.#publicDisplays(),
      permissions: { ...this.#permissions },
      error: this.#lastError,
    }
  }

  async probePermissions() {
    if (!this.#supported || typeof this.#provider.probe !== 'function') return this.state()
    if (this.#probing) return this.#probing
    this.#probing = (async () => {
      try {
        const result = await this.#provider.probe()
        if (result && typeof result === 'object') {
          this.#permissions = {
            screen: result.screen === true ? true : result.screen === false ? false : null,
            accessibility: result.accessibility === true ? true : result.accessibility === false ? false : null,
          }
        }
        await this.#refreshDisplays()
        this.#lastError = ''
      } catch (error) {
        this.#lastError = `权限或显示器检查失败：${short(error)}`
      } finally {
        this.#probing = null
        this.#emit()
      }
      return this.state()
    })()
    return this.#probing
  }

  setEnabled(enabled) {
    const next = enabled === true
    if (next === this.#enabled) {
      if (next && this.#supported && this.#permissions.screen == null) this.probePermissions().catch(() => {})
      return this.state()
    }
    this.#enabled = next
    if (!next) {
      for (const session of [...this.#sessions.values()]) {
        void this.#stopSession(session, '功能已关闭', { silent: true })
      }
      this.#logger?.info?.('[lan-chat] 远程控制已关闭')
      this.#emit()
    } else {
      this.#logger?.info?.('[lan-chat] 远程控制已开启（访客输入控制密码后直接连接）')
      this.#emit()
      if (this.#supported) this.probePermissions().catch(() => {})
    }
    return this.state()
  }

  /** 控制密码验证通过后直接开始控制。已有自己的会话时复用；其他会话进行中时拒绝接管。 */
  async claim(clientId, clientName) {
    if (!this.#enabled) throw codedError('remote-disabled')
    if (!this.#supported) throw codedError('remote-unsupported')
    const active = this.#sessionFor(clientId)
    if (active) return { session: this.#viewerSession(active) }
    if (this.#sessions.size > 0) throw codedError('remote-busy')
    await this.#ensureDisplays(true)
    if (this.#sessions.size > 0) throw codedError('remote-busy')
    if (!this.#displays.length) throw codedError('no-display')
    const now = this.#now()
    const display = this.#displays.find((item) => item.primary) || this.#displays[0]
    const session = {
      id: crypto.randomUUID(),
      clientId,
      clientName: cleanName(clientName),
      control: true,
      displayId: display.id,
      displayLabel: display.label,
      startedAt: now,
      lastSeenAt: now,
      seq: 0,
      frame: null,
      mime: 'image/jpeg',
      width: 0,
      height: 0,
      frameAt: 0,
      captureError: '',
      waiters: new Set(),
      injector: null,
      injectorPromise: null,
      inputWindowStart: now,
      inputCount: 0,
    }
    this.#sessions.set(session.id, session)
    this.#lastError = ''
    this.#logger?.info?.(`[lan-chat] 控制密码验证通过：${session.clientName} 开始控制这台电脑`)
    this.#emit()
    this.#startCapture(session)
    return { session: this.#viewerSession(session) }
  }

  /** 观看端自己可见的轮询状态（不泄露其他观看端 cookie / 名称）。 */
  viewerStatus(clientId) {
    const session = this.#sessionFor(clientId)
    return {
      enabled: this.#enabled,
      session: session ? this.#viewerSession(session) : null,
      displays: this.#publicDisplays(),
      busy: this.#sessions.size > 0,
    }
  }

  /** 观看端切换正在查看/控制的显示器；不改变授权，清掉旧屏帧等下一帧。 */
  async setDisplay(clientId, displayId) {
    const session = this.#sessionFor(clientId)
    if (!session) throw codedError('remote-not-active')
    await this.#ensureDisplays()
    if (this.#sessions.get(session.id) !== session) throw codedError('remote-not-active')
    const display = this.#displayById(displayId)
    if (!display) throw codedError('bad-display')
    if (session.displayId === display.id) return this.#viewerSession(session)
    session.displayId = display.id
    session.displayLabel = display.label
    session.frame = null
    session.width = 0
    session.height = 0
    session.captureError = ''
    session.lastSeenAt = this.#now()
    if (session.injector) {
      try { await session.injector.releaseAll?.() } catch { /* 忽略释放失败 */ }
    }
    if (this.#sessions.get(session.id) !== session) throw codedError('remote-not-active')
    this.#logger?.info?.(`[lan-chat] 远程控制切换屏幕：${session.clientName} → ${display.label}`)
    this.#emit()
    return this.#viewerSession(session)
  }
  stop(sessionId) {
    if (sessionId != null) {
      const session = this.#sessions.get(String(sessionId))
      if (!session) throw codedError('not-found')
      void this.#stopSession(session, '本机停止')
    } else {
      for (const session of [...this.#sessions.values()]) {
        void this.#stopSession(session, '本机停止')
      }
    }
    return this.state()
  }

  /** 观看端主动断开自己的会话。 */
  leave(clientId) {
    const session = this.#sessionFor(clientId)
    if (session) void this.#stopSession(session, '观看端已断开')
    return { ok: true }
  }

  /** 接受观看端的原始输入事件；只有当前控制会话能注入。 */
  async input(clientId, events) {
    const session = this.#sessionFor(clientId)
    if (!session) throw codedError('remote-not-active')
    if (!session.control) throw codedError('control-not-allowed')
    let ops
    try {
      ops = normalizeInputEvents(events)
    } catch {
      throw codedError('bad-input')
    }
    if (!ops.length) return 0
    const now = this.#now()
    if (now - session.inputWindowStart >= 1_000) {
      session.inputWindowStart = now
      session.inputCount = 0
    }
    if (session.inputCount + ops.length > this.#inputRateLimit) throw codedError('too-fast')
    session.inputCount += ops.length
    session.lastSeenAt = now
    if (ops.length === 1 && ops[0].op === 'releaseAll') {
      try { await session.injector?.releaseAll?.() } catch { /* 忽略释放失败 */ }
      return 1
    }
    try {
      const injector = await this.#ensureInjector(session)
      if (this.#sessions.get(session.id) !== session) throw codedError('remote-not-active')
      const display = this.#displayById(session.displayId)
      const displayId = display?.nativeId || 0
      const enriched = ops.map((op) => (Object.prototype.hasOwnProperty.call(op, 'x') ? { ...op, displayId } : op))
      await injector.send(enriched)
    } catch (error) {
      if (error?.code) throw error
      const detail = short(error)
      this.#lastError = `键鼠注入不可用：${detail}`
      this.#logger?.warn?.(`[lan-chat] 键鼠注入失败：${detail}`)
      const injector = session.injector
      session.injector = null
      session.injectorPromise = null
      try { await injector?.stop?.() } catch { /* 已退出 */ }
      this.#emit()
      throw codedError('input-unavailable')
    }
    return ops.length
  }

  /** 长轮询等待比 after 更新的下一帧；最多等待 frameWaitMs。 */
  waitFrame(clientId, afterValue, options = {}) {
    const session = this.#sessionFor(clientId)
    if (!session) return Promise.resolve({ error: 'remote-not-active' })
    session.lastSeenAt = this.#now()
    const after = Number.isFinite(Number(afterValue)) ? Math.max(0, Math.floor(Number(afterValue))) : 0
    // 切换显示器会清空 frame 但保留 seq，以便下一帧取得新序号；
    // 旧序号不能配上已经清空的帧返回。
    if (session.seq > after && session.frame) return Promise.resolve(this.#frameResult(session))
    const timeoutMs = options.timeoutMs ?? this.#frameWaitMs
    return new Promise((resolve) => {
      let settled = false
      let timer = null
      const waiter = {
        after,
        settle: (value) => {
          if (settled) return
          settled = true
          if (timer) clearTimeout(timer)
          session.waiters.delete(waiter)
          resolve(value)
        },
      }
      timer = setTimeout(() => {
        if (this.#sessions.get(session.id) !== session) return waiter.settle({ error: 'remote-not-active' })
        if (session.seq > after && session.frame) return waiter.settle(this.#frameResult(session))
        if (!session.frame && session.captureError) return waiter.settle({ error: 'capture-failed', detail: session.captureError })
        waiter.settle({ empty: true, seq: session.seq })
      }, timeoutMs)
      timer.unref?.()
      session.waiters.add(waiter)
      if (session.seq > after && session.frame) waiter.settle(this.#frameResult(session))
    })
  }

  async close() {
    if (this.#closed) return
    this.#closed = true
    if (this.#sweepTimer) clearInterval(this.#sweepTimer)
    this.#sweepTimer = null
    await Promise.all([...this.#sessions.values()].map((session) => this.#stopSession(session, '服务停止', { silent: true })))
  }

  #sessionFor(clientId) {
    for (const session of this.#sessions.values()) if (session.clientId === clientId) return session
    return null
  }

  #viewerSession(session) {
    return {
      id: session.id,
      control: session.control,
      startedAt: session.startedAt,
      displayId: session.displayId,
      displayLabel: session.displayLabel,
      displays: this.#publicDisplays(),
    }
  }

  #frameResult(session) {
    return {
      frame: session.frame,
      seq: session.seq,
      mime: session.mime,
      width: session.width,
      height: session.height,
      at: session.frameAt,
      displayId: session.displayId,
    }
  }

  #resolveWaitersForFrame(session) {
    for (const waiter of [...session.waiters]) {
      if (session.seq > waiter.after) waiter.settle(this.#frameResult(session))
    }
  }

  #publicDisplays() {
    return this.#displays.map((display) => ({
      id: display.id,
      label: display.label,
      width: display.width,
      height: display.height,
      pixelWidth: display.pixelWidth,
      pixelHeight: display.pixelHeight,
      primary: display.primary,
    }))
  }

  #displayById(value) {
    const id = String(value ?? '')
    return this.#displays.find((display) => display.id === id) || null
  }

  async #refreshDisplays() {
    if (!this.#supported || typeof this.#provider.listDisplays !== 'function') return this.#displays
    if (this.#displaysPromise) return this.#displaysPromise
    this.#displaysPromise = (async () => {
      try {
        const raw = await this.#provider.listDisplays()
        const displays = []
        const seen = new Set()
        for (const item of Array.isArray(raw) ? raw : []) {
          if (!item || typeof item !== 'object') continue
          const id = String(item.id ?? '')
          if (!id || seen.has(id)) continue
          seen.add(id)
          displays.push({
            id,
            label: String(item.label || `显示器 ${id}`).slice(0, 80) || `显示器 ${id}`,
            width: Number(item.width) || 0,
            height: Number(item.height) || 0,
            pixelWidth: Number(item.pixelWidth) || 0,
            pixelHeight: Number(item.pixelHeight) || 0,
            primary: item.primary === true,
            nativeId: Number(item.nativeId) || 0,
          })
        }
        if (!displays.length) throw new Error('未发现可采集的显示器')
        this.#displays = displays
        return displays
      } finally {
        this.#displaysPromise = null
      }
    })()
    return this.#displaysPromise
  }

  async #ensureDisplays(refresh = false) {
    if (!refresh && this.#displays.length) return this.#displays
    try {
      await this.#refreshDisplays()
    } catch (error) {
      this.#lastError = `显示器列表读取失败：${short(error)}`
      this.#emit()
    }
    return this.#displays
  }
  async #ensureInjector(session) {
    if (session.injector) return session.injector
    if (session.injectorPromise) return session.injectorPromise
    session.injectorPromise = (async () => {
      try {
        const injector = await this.#provider.createInjector({ logger: this.#logger })
        if (!injector || typeof injector.send !== 'function') throw new Error('no injector')
        if (this.#sessions.get(session.id) !== session) {
          try { await injector.stop?.() } catch { /* 已结束 */ }
          throw codedError('remote-not-active')
        }
        session.injector = injector
        return injector
      } catch (error) {
        if (error?.code) throw error
        throw new Error(short(error))
      } finally {
        session.injectorPromise = null
      }
    })()
    return session.injectorPromise
  }

  #startCapture(session) {
    void (async () => {
      let lastLogAt = 0
      while (!this.#closed && this.#sessions.get(session.id) === session) {
        const started = this.#now()
        const displayId = session.displayId
        try {
          const frame = await this.#provider.capture({ displayId, maxWidth: 1280, quality: 45 })
          if (this.#sessions.get(session.id) !== session) break
          // 切换显示器时，切换前已经在途的旧屏帧直接丢弃，继续采新屏。
          if (session.displayId !== displayId) continue
          if (!frame || !frame.buffer || !frame.buffer.length) throw new Error('empty screen frame')
          session.seq += 1
          session.frame = frame.buffer
          session.mime = typeof frame.mime === 'string' ? frame.mime : 'image/jpeg'
          session.width = Number(frame.width) || 0
          session.height = Number(frame.height) || 0
          session.frameAt = this.#now()
          const hadError = Boolean(session.captureError)
          session.captureError = ''
          this.#lastError = ''
          this.#resolveWaitersForFrame(session)
          if (hadError) this.#emit()
        } catch (error) {
          if (this.#sessions.get(session.id) !== session) break
          session.captureError = short(error)
          if (this.#now() - lastLogAt > 5_000) {
            lastLogAt = this.#now()
            this.#lastError = `屏幕采集失败：${session.captureError}`
            this.#logger?.warn?.(`[lan-chat] 远程屏幕采集失败：${session.captureError}`)
            this.#emit()
          }
        }
        const elapsed = this.#now() - started
        const wait = Math.max(0, this.#captureIntervalMs - elapsed)
        if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
      }
    })()
  }

  async #stopSession(session, reason, options = {}) {
    if (!this.#sessions.delete(session.id)) return
    for (const waiter of [...session.waiters]) waiter.settle({ error: 'remote-not-active' })
    const injector = session.injector
    session.injector = null
    session.injectorPromise = null
    if (!options.silent) {
      this.#logger?.info?.(`[lan-chat] 远程控制已结束：${session.clientName}${reason ? `（${reason}）` : ''}`)
    }
    this.#emit()
    if (injector) {
      try { await injector.stop?.() } catch (error) {
        this.#logger?.warn?.(`[lan-chat] 释放键鼠失败：${short(error)}`)
      }
    }
  }

  #sweep() {
    if (this.#closed) return
    const now = this.#now()
    for (const session of [...this.#sessions.values()]) {
      if (now - session.lastSeenAt > this.#idleMs) {
        void this.#stopSession(session, '观看端超时')
      }
    }
  }

  #emit() {
    try {
      this.#onChange(this.state())
    } catch (error) {
      this.#logger?.warn?.(`[lan-chat] 远程控制状态通知失败：${short(error)}`)
    }
  }
}
