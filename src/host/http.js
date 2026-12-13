// Hub 的 HTTP 小工具：JSON、body、cookie、Host/Origin 围栏、MIME。
// 这些函数刻意不依赖 DSH，便于脱离宿主单测。
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'

export function sendJson(res, status, value) {
  const body = Buffer.from(JSON.stringify(value))
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': body.length,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(body)
}

export function sendText(res, status, text, type = 'text/plain; charset=utf-8') {
  const body = Buffer.from(text)
  res.writeHead(status, {
    'content-type': type,
    'content-length': body.length,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(body)
}

export function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(Object.assign(new Error('body too large'), { code: 'too-large' }))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

export async function readJson(req, limit = 64 * 1024) {
  const raw = await readBody(req, limit)
  if (!raw.length) return {}
  try {
    return JSON.parse(raw.toString('utf8'))
  } catch {
    throw Object.assign(new Error('bad json'), { code: 'bad-json' })
  }
}

export function parseCookies(header) {
  const out = Object.create(null)
  for (const part of String(header ?? '').split(';')) {
    const index = part.indexOf('=')
    if (index < 0) continue
    const key = part.slice(0, index).trim()
    if (!key) continue
    let value = part.slice(index + 1).trim()
    if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1)
    try {
      out[key] = decodeURIComponent(value)
    } catch {
      out[key] = value
    }
  }
  return out
}

export function getCookie(req, name) {
  return parseCookies(req.headers.cookie)[name]
}

export function setCookie(res, name, value, { maxAge = 365 * 24 * 3600, httpOnly = true } = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'SameSite=Lax', `Max-Age=${maxAge}`]
  if (httpOnly) parts.push('HttpOnly')
  res.setHeader('set-cookie', parts.join('; '))
}

export function clearCookie(res, name) {
  res.setHeader('set-cookie', `${name}=; Path=/; SameSite=Lax; Max-Age=0; HttpOnly`)
}

export function newClientId() {
  return crypto.randomUUID()
}

export function validClientId(value) {
  return typeof value === 'string' && /^[a-zA-Z0-9-]{8,64}$/.test(value)
}

export function sanitizeName(value, fallback = '') {
  const text = String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40)
  return text || fallback
}

/** Host 只接受 IP、localhost、本机主机名和 *.local；挡 DNS rebinding。 */
export function isAllowedHost(hostHeader) {
  if (!hostHeader) return false
  let hostname = ''
  try {
    hostname = new URL(`http://${hostHeader}`).hostname
  } catch {
    return false
  }
  if (hostname.startsWith('[') && hostname.endsWith(']')) hostname = hostname.slice(1, -1)
  if (!hostname) return false
  if (hostname === 'localhost') return true
  if (net.isIP(hostname)) return true
  if (hostname.toLowerCase().endsWith('.local')) return true
  const own = os.hostname().replace(/\.local$/i, '').toLowerCase()
  return hostname.toLowerCase() === own
}

/**
 * LAN 面的同源围栏：
 * - Host 必须是 IP / localhost / *.local / 本机名（防 DNS rebinding）
 * - 带 Origin 时必须与 Host 同源
 * - 不带 Origin 的写请求必须是 application/json（跨站表单发不出这个类型）
 * - 明确跨站的 Sec-Fetch-Site 直接拒绝
 */
export function checkFence(req) {
  if (!isAllowedHost(req.headers.host)) return false
  if (String(req.headers['sec-fetch-site'] ?? '').toLowerCase() === 'cross-site') return false
  const origin = req.headers.origin
  if (origin) {
    try {
      const parsed = new URL(origin)
      return parsed.host === req.headers.host
    } catch {
      return false
    }
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    const type = String(req.headers['content-type'] ?? '').toLowerCase()
    return type.startsWith('application/json')
  }
  return true
}

export function sseHead(res) {
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-store, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
    'x-content-type-options': 'nosniff',
  })
  res.write('retry: 3000\n\n')
}

export function sseSend(res, payload) {
  try {
    res.write(`data: ${JSON.stringify(payload)}\n\n`)
    return true
  } catch {
    return false
  }
}

export function ssePing(res) {
  try {
    res.write(': ping\n\n')
    return true
  } catch {
    return false
  }
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
}

export function mimeFor(file) {
  return MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream'
}
