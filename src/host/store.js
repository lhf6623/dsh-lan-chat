// $DSH_HOME/lan 下的持久化：只存身份（peerId + 显示名）和可调配置。
// 聊天消息、文件内容、文件列表都不写盘；服务端只在内存里转发。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { DEFAULT_PORT, MAX_CLIENTS, DEFAULT_MAX_FILE_BYTES } from './constants.js'

export function dshHome() {
  return process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
}

export function lanDir() {
  return path.join(dshHome(), 'lan')
}

function readJson(file, fallback) {
  try {
    const text = fs.readFileSync(file, 'utf8')
    const value = JSON.parse(text)
    return value && typeof value === 'object' ? value : fallback
  } catch {
    return fallback
  }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.tmp`
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
  fs.renameSync(tmp, file)
}

/** 默认显示名：user@host；服务端模式下这个值只作为浏览器默认昵称。 */
function defaultName() {
  let user = ''
  try {
    user = os.userInfo().username
  } catch {
    /* 某些容器里没有 passwd 记录 */
  }
  const host = os.hostname().replace(/\.local$/i, '')
  return user ? `${user}@${host}` : host || 'lan'
}

export function loadIdentity(dir = lanDir()) {
  const file = path.join(dir, 'identity.json')
  const saved = readJson(file, null)
  if (saved && typeof saved.id === 'string' && saved.id.length >= 8) {
    return { id: saved.id, name: typeof saved.name === 'string' && saved.name ? saved.name : defaultName() }
  }
  const identity = { id: crypto.randomUUID(), name: defaultName() }
  writeJson(file, identity)
  return identity
}

export function saveIdentity(identity, dir = lanDir()) {
  writeJson(path.join(dir, 'identity.json'), { id: identity.id, name: identity.name })
}

function portOf(value, fallback) {
  const number = Number.parseInt(value, 10)
  return Number.isInteger(number) && number > 0 && number < 65536 ? number : fallback
}

function clampInt(value, fallback, min, max) {
  const number = Number.parseInt(value, 10)
  if (!Number.isInteger(number)) return fallback
  return Math.min(max, Math.max(min, number))
}

function cleanRoomName(value, fallback) {
  const text = String(value ?? '').trim().slice(0, 60)
  return text || fallback
}

/** config 默认值 + settings.json 覆盖值，合并成运行期设置。 */
export function loadSettings(config = {}, dir = lanDir()) {
  const saved = readJson(path.join(dir, 'settings.json'), {})
  return {
    enabled: typeof saved.enabled === 'boolean' ? saved.enabled : config.enabled !== false,
    port: portOf(saved.port ?? config.port, DEFAULT_PORT),
    autoStart: typeof saved.autoStart === 'boolean' ? saved.autoStart : config.autoStart !== false,
    roomName: cleanRoomName(saved.roomName ?? config.roomName, '局域网聊天'),
    maxClients: clampInt(saved.maxClients ?? config.maxClients, MAX_CLIENTS, 1, 500),
    maxFileBytes: clampInt(saved.maxFileBytes ?? config.maxFileBytes, DEFAULT_MAX_FILE_BYTES, 1, 4 * 1024 * 1024 * 1024),
    remoteControl: typeof saved.remoteControl === 'boolean' ? saved.remoteControl : config.remoteControl === true,
    remotePasswordHash: typeof saved.remotePasswordHash === 'string' ? saved.remotePasswordHash : '',
    remotePasswordSalt: typeof saved.remotePasswordSalt === 'string' ? saved.remotePasswordSalt : '',
  }
}

export function saveSettings(patch, dir = lanDir()) {
  const file = path.join(dir, 'settings.json')
  const current = readJson(file, {})
  const next = { ...current, ...patch }
  if (next.port !== undefined) next.port = portOf(next.port, DEFAULT_PORT)
  if (next.autoStart !== undefined) next.autoStart = next.autoStart !== false
  if (next.roomName !== undefined) next.roomName = cleanRoomName(next.roomName, '局域网聊天')
  if (next.maxClients !== undefined) next.maxClients = clampInt(next.maxClients, MAX_CLIENTS, 1, 500)
  if (next.maxFileBytes !== undefined) next.maxFileBytes = clampInt(next.maxFileBytes, DEFAULT_MAX_FILE_BYTES, 1, 4 * 1024 * 1024 * 1024)
  if (next.remoteControl !== undefined) next.remoteControl = next.remoteControl === true
  writeJson(file, next)
  return next
}

/** 面板里展示本机可达地址时用；只挑非内部 IPv4。 */
export function localAddresses() {
  const out = []
  const interfaces = os.networkInterfaces()
  for (const name of Object.keys(interfaces)) {
    for (const address of interfaces[name] ?? []) {
      if (address.family === 'IPv4' && !address.internal) out.push({ name, address: address.address })
    }
  }
  return out
}
