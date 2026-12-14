// 远程控制口令：只保存随机盐 + scrypt 派生值；校验时使用常数时间比较。
import crypto from 'node:crypto'

export const REMOTE_PASSWORD_MIN_LENGTH = 8
export const REMOTE_PASSWORD_MAX_LENGTH = 128

export function validateRemotePassword(password) {
  if (typeof password !== 'string' || !password || !password.trim()) return 'remote-password-required'
  if (password.length < REMOTE_PASSWORD_MIN_LENGTH) return 'remote-password-short'
  if (password.length > REMOTE_PASSWORD_MAX_LENGTH) return 'remote-password-long'
  return ''
}

export function hashRemotePassword(password) {
  const salt = crypto.randomBytes(16).toString('hex')
  const hash = crypto.scryptSync(String(password), salt, 32).toString('hex')
  return { salt, hash }
}

export function verifyRemotePassword(password, salt, hash) {
  if (typeof password !== 'string' || !password) return false
  if (typeof salt !== 'string' || !salt || typeof hash !== 'string' || !hash) return false
  const expected = Buffer.from(hash, 'hex')
  if (expected.length !== 32) return false
  try {
    const actual = crypto.scryptSync(password, salt, expected.length)
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected)
  } catch {
    return false
  }
}
