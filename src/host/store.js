// $DSH_HOME/lan 下的持久化：身份（peerId + 显示名）和用户设置。
// 注意：这里只存插件自己的运行期状态；可调默认值仍然走插件的 Config（cordis.patch.yml），
// 用户在面板里改的值写进 settings.json，覆盖 config。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { DEFAULT_PORT, DEFAULT_DISCOVERY_PORT } from './constants.js'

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

/** 默认显示名：user@host，同网段重名时 UI 里还能靠 IP 区分。 */
function defaultName() {
  let user = ''
  try {
    user = os.userInfo().username
  } catch {
    /* 某些容器里没有 passwd 记录 */
  }
  const host = os.hostname().replace(/\.local$/i, '')
  return user ? `${user}@${host}` : host || 'dsh-lan'
}

/**
 * 读取（必要时创建）本机身份。peerId 一旦生成就不再变化——它是同事眼里"你是谁"的主键。
 */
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

/** config 里的默认值 + settings.json 的覆盖值合并成运行期设置。 */
export function loadSettings(config = {}, dir = lanDir()) {
  const saved = readJson(path.join(dir, 'settings.json'), {})
  const number = (value, fallback) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback)
  return {
    enabled: typeof saved.enabled === 'boolean' ? saved.enabled : config.enabled !== false,
    port: number(saved.port, number(config.port, DEFAULT_PORT)),
    discoveryPort: number(saved.discoveryPort, number(config.discoveryPort, DEFAULT_DISCOVERY_PORT)),
    autoDiscover: typeof saved.autoDiscover === 'boolean' ? saved.autoDiscover : config.autoDiscover !== false,
    seeds: normaliseSeeds(saved.seeds ?? config.seeds ?? []),
    roomSecret: typeof saved.roomSecret === 'string' ? saved.roomSecret : typeof config.roomSecret === 'string' ? config.roomSecret : '',
    acceptFiles: typeof saved.acceptFiles === 'boolean' ? saved.acceptFiles : config.acceptFiles !== false,
    maxFileBytes: number(saved.maxFileBytes, number(config.maxFileBytes, 512 * 1024 * 1024)),
    allowRemoteControl: saved.allowRemoteControl === true,
    screenFps: number(saved.screenFps, number(config.screenFps, 10)),
    screenQuality: number(saved.screenQuality, number(config.screenQuality, 65)),
  }
}

export function saveSettings(patch, dir = lanDir()) {
  const file = path.join(dir, 'settings.json')
  const current = readJson(file, {})
  const next = { ...current, ...patch }
  if (Array.isArray(next.seeds)) next.seeds = normaliseSeeds(next.seeds)
  writeJson(file, next)
  return next
}

/** seeds 允许 "1.2.3.4:47110" 或 { host, port }。 */
export function normaliseSeeds(value) {
  if (!Array.isArray(value)) return []
  const out = []
  for (const entry of value.slice(0, 50)) {
    if (typeof entry === 'string') {
      const [host, rawPort] = entry.trim().split(':')
      const port = Number.parseInt(rawPort ?? '', 10)
      if (host && Number.isInteger(port) && port > 0 && port < 65536) out.push({ host, port })
      continue
    }
    if (entry && typeof entry === 'object') {
      const host = String(entry.host ?? '').trim()
      const port = Number.parseInt(entry.port, 10)
      if (host && Number.isInteger(port) && port > 0 && port < 65536) out.push({ host, port })
    }
  }
  return out
}

/** 面板里展示本机可达地址时用；只挑私有网段的 IPv4。 */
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
