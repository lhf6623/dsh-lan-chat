// macOS 远程控制 provider：枚举并采集任意在线显示器 + Swift 助手注入键鼠。
// Provider 不保存任何画面；帧只经 RemoteControlManager 发给已获批准的观看端。
import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

const execFileAsync = promisify(execFile)
const HERE = path.dirname(fileURLToPath(import.meta.url))
const HELPER_SOURCE = path.join(HERE, 'macos-input.swift')
let helperBuild = null

function shortError(error) {
  const text = String(error?.stderr || error?.message || error || 'unknown')
  return text.replace(/\s+/g, ' ').trim().slice(0, 240)
}

/** 按源码哈希编译到临时目录；源码改变后自动编译新版本。 */
export async function ensureMacHelper() {
  if (process.platform !== 'darwin') throw new Error('macOS only')
  if (!helperBuild) {
    helperBuild = (async () => {
      const source = await fs.readFile(HELPER_SOURCE, 'utf8')
      const hash = crypto.createHash('sha256').update(source).digest('hex').slice(0, 16)
      const bin = path.join(os.tmpdir(), `dsh-lan-remote-input-${hash}`)
      try {
        await fs.access(bin, fs.constants.X_OK)
        return bin
      } catch {
        /* 还没编译 */
      }
      const temp = `${bin}.${process.pid}.tmp`
      try {
        await execFileAsync('/usr/bin/swiftc', [HELPER_SOURCE, '-o', temp], { timeout: 60_000, maxBuffer: 1024 * 1024 })
        await fs.chmod(temp, 0o755)
        await fs.rename(temp, bin)
        return bin
      } catch (error) {
        await fs.rm(temp, { force: true }).catch(() => {})
        if (error?.code === 'ENOENT') throw new Error('找不到 swiftc（需要安装 Xcode Command Line Tools）')
        throw new Error(`编译键鼠注入助手失败：${shortError(error)}`)
      }
    })()
    helperBuild.catch(() => { helperBuild = null })
  }
  return helperBuild
}

export async function probeMacPermissions() {
  const bin = await ensureMacHelper()
  const { stdout } = await execFileAsync(bin, ['--check'], { timeout: 8_000 })
  const value = JSON.parse(String(stdout).trim() || '{}')
  return { screen: value.screen === true, accessibility: value.accessibility === true }
}

/** 持久 Swift 助手：发送一行一条 JSON；退出/停止时释放仍然按下的键鼠。 */
export class MacInputInjector {
  #proc = null
  #starting = null
  #logger

  constructor({ logger } = {}) {
    this.#logger = logger
  }

  get alive() {
    return Boolean(this.#proc && this.#proc.exitCode === null)
  }

  async start() {
    if (this.alive) return
    if (this.#starting) return this.#starting
    this.#starting = this.#spawn().catch((error) => {
      this.#starting = null
      throw error
    })
    return this.#starting
  }

  async #spawn() {
    const bin = await ensureMacHelper()
    const proc = spawn(bin, [], { stdio: ['pipe', 'pipe', 'pipe'] })
    this.#proc = proc
    let stderr = ''
    proc.stdin.on('error', () => {})
    proc.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-2000) })
    proc.stderr.resume?.()
    await new Promise((resolve, reject) => {
      let buffer = ''
      const timer = setTimeout(() => { cleanup(); reject(new Error('键鼠注入助手没有就绪')) }, 5_000)
      const cleanup = () => {
        clearTimeout(timer)
        proc.stdout.off('data', onData)
        proc.off('exit', onExit)
        proc.off('error', onError)
      }
      const onData = (chunk) => {
        buffer += chunk.toString('utf8')
        let index
        while ((index = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, index).trim()
          buffer = buffer.slice(index + 1)
          if (line === 'READY') { cleanup(); resolve(); return }
        }
      }
      const onExit = (code, signal) => {
        cleanup()
        reject(new Error(`键鼠注入助手提前退出：${stderr.trim() || code || signal || 'unknown'}`))
      }
      const onError = (error) => { cleanup(); reject(error) }
      proc.stdout.on('data', onData)
      proc.once('exit', onExit)
      proc.once('error', onError)
    }).catch((error) => {
      try { proc.kill('SIGKILL') } catch { /* 已退出 */ }
      if (this.#proc === proc) this.#proc = null
      throw error
    })
    proc.once('exit', () => {
      if (this.#proc === proc) {
        this.#proc = null
        this.#starting = null
      }
    })
    proc.stdout.resume?.()
    this.#logger?.info?.('[lan-chat] 本机键鼠注入助手已就绪')
  }

  async send(ops) {
    if (!ops.length) return
    await this.start()
    const proc = this.#proc
    if (!proc || proc.exitCode !== null) throw new Error('键鼠注入助手未运行')
    const payload = `${ops.map((op) => JSON.stringify(op)).join('\n')}\n`
    await new Promise((resolve, reject) => {
      const cleanup = () => { proc.off('exit', onExit); proc.stdin.off('error', onError) }
      const onExit = () => { cleanup(); reject(new Error('键鼠注入助手已退出')) }
      const onError = (error) => { cleanup(); reject(error) }
      proc.once('exit', onExit)
      proc.stdin.once('error', onError)
      proc.stdin.write(payload, (error) => {
        cleanup()
        if (error) reject(error)
        else resolve()
      })
    })
  }

  async releaseAll() {
    const proc = this.#proc
    if (!proc || proc.exitCode !== null) return
    try { proc.stdin.write('{"op":"releaseAll"}\n') } catch { /* 已关闭 */ }
  }

  async stop() {
    const proc = this.#proc
    this.#proc = null
    this.#starting = null
    if (!proc) return
    try {
      if (proc.exitCode === null) {
        proc.stdin.write('{"op":"releaseAll"}\n')
        proc.stdin.end()
      }
    } catch { /* 已关闭 */ }
    await new Promise((resolve) => {
      if (proc.exitCode !== null) { resolve(); return }
      const timer = setTimeout(() => {
        try { proc.kill('SIGTERM') } catch { /* 已退出 */ }
        resolve()
      }, 400)
      proc.once('exit', () => { clearTimeout(timer); resolve() })
    })
  }
}

function jpegSize(buffer) {
  if (!buffer || buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) return { width: 0, height: 0 }
  let offset = 2
  while (offset + 4 <= buffer.length) {
    if (buffer[offset] !== 0xff) { offset += 1; continue }
    const marker = buffer[offset + 1]
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue }
    const length = buffer.readUInt16BE(offset + 2)
    if (length < 2) break
    const isSof = (marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) || (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf)
    if (isSof && offset + 9 <= buffer.length) {
      return { height: buffer.readUInt16BE(offset + 5), width: buffer.readUInt16BE(offset + 7) }
    }
    offset += 2 + length
  }
  return { width: 0, height: 0 }
}

export class MacRemoteProvider {
  platform = 'macos'
  supported = true
  label = 'macOS'

  async probe() {
    const permissions = await probeMacPermissions()
    return { screen: permissions.screen, accessibility: permissions.accessibility }
  }

  /** NSScreen 顺序即 screencapture -D 的 1-based 显示器编号；主屏在前。 */
  async listDisplays() {
    const bin = await ensureMacHelper()
    const { stdout } = await execFileAsync(bin, ['--displays'], { timeout: 8_000 })
    const raw = JSON.parse(String(stdout).trim() || '[]')
    if (!Array.isArray(raw)) throw new Error('invalid display list')
    return raw
      .filter((item) => item && Number.isInteger(item.index) && item.index > 0)
      .map((item) => ({
        id: String(item.index),
        label: String(item.label || `显示器 ${item.index}`),
        width: Number(item.width) || 0,
        height: Number(item.height) || 0,
        pixelWidth: Number(item.pixelWidth) || 0,
        pixelHeight: Number(item.pixelHeight) || 0,
        primary: item.primary === true,
        nativeId: Number(item.nativeId) || 0,
      }))
  }

  async capture({ displayId = '1', maxWidth = 1600, quality = 55 } = {}) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-lan-screen-'))
    const raw = path.join(dir, 'raw.jpg')
    const out = path.join(dir, 'out.jpg')
    try {
      await execFileAsync('/usr/sbin/screencapture', ['-x', '-t', 'jpg', '-D', String(displayId || '1'), raw], { timeout: 8_000 })
      let file = raw
      try {
        await execFileAsync('/usr/bin/sips', ['-Z', String(maxWidth), '-s', 'format', 'jpeg', '-s', 'formatOptions', String(quality), raw, '--out', out], { timeout: 8_000 })
        file = out
      } catch {
        /* sips 不可用时回退原始截图 */
      }
      const buffer = await fs.readFile(file)
      if (!buffer.length) throw new Error('empty screen frame')
      return { buffer, mime: 'image/jpeg', ...jpegSize(buffer) }
    } finally {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {})
    }
  }

  async createInjector() {
    return new MacInputInjector()
  }
}
