// 纯格式化与浏览器小工具。所有用户文本一律交给 textContent，本文件不拼接 HTML。
export const MAX_TEXT = 4000;

const clockFormatter = new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});
const monthDayFormatter = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric' });
const fullDateFormatter = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
});

export function formatClock(timestamp) {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '--:--';
  return clockFormatter.format(date);
}

export function dayKey(timestamp) {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return 'invalid';
  return date.getFullYear() + '-' + (date.getMonth() + 1) + '-' + date.getDate();
}

export function formatDay(timestamp) {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const dayStart = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diffDays = Math.round((todayStart - dayStart) / 86400000);
  if (diffDays === 0) return '今天';
  if (diffDays === 1) return '昨天';
  if (date.getFullYear() === now.getFullYear()) return monthDayFormatter.format(date);
  return fullDateFormatter.format(date);
}

export function normaliseAt(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const milliseconds = value < 1e12 ? value * 1000 : value;
    if (milliseconds > 0 && milliseconds < Date.now() + 172800000) return Math.round(milliseconds);
    return Date.now();
  }
  if (typeof value === 'string' && value) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return Date.now();
}

export function formatBytes(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value < 0) return '未知大小';
  if (value < 1024) return value + ' B';
  const units = ['KB', 'MB', 'GB', 'TB'];
  let size = value / 1024;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  let text = size >= 100 ? String(Math.round(size)) : size.toFixed(size >= 10 ? 1 : 2);
  while (text.indexOf('.') >= 0 && text.endsWith('0')) text = text.slice(0, -1);
  if (text.endsWith('.')) text = text.slice(0, -1);
  return text + ' ' + units[unit];
}

export function formatSpeed(bytesPerSecond) {
  const value = Number(bytesPerSecond);
  if (!Number.isFinite(value) || value <= 0) return '';
  return formatBytes(value) + '/s';
}

export function createId(prefix) {
  const head = prefix || 'id';
  const cryptoApi = globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') {
    return head + '_' + cryptoApi.randomUUID();
  }
  // 局域网 HTTP 不是安全上下文，randomUUID/subtle 可能不存在；getRandomValues 仍可用。
  if (cryptoApi && typeof cryptoApi.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    cryptoApi.getRandomValues(bytes);
    let hex = '';
    for (const byte of bytes) hex += byte.toString(16).padStart(2, '0');
    return head + '_' + hex;
  }
  return head + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
}

export function safeParseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function delay(milliseconds) {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

export function hueFromString(value) {
  const text = String(value == null ? '' : value);
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) hash = (hash * 31 + text.charCodeAt(i)) | 0;
  return Math.abs(hash) % 360;
}

export function initialOf(name) {
  const chars = Array.from(String(name == null ? '' : name).trim());
  if (!chars.length) return '?';
  return chars[0].toUpperCase();
}

// 只保留文件名部分并过滤文件系统保留字符；结果只用于展示和下载建议名。
export function safeFileName(name) {
  const raw = String(name == null ? '' : name);
  const chars = Array.from(raw);
  let start = 0;
  for (let i = 0; i < chars.length; i += 1) {
    const code = chars[i].charCodeAt(0);
    if (code === 47 || code === 92) start = i + 1;
  }
  const forbidden = '<>:"|?*';
  const cleaned = [];
  for (const ch of chars.slice(start)) {
    const code = ch.charCodeAt(0);
    if (code < 32 || code === 127 || forbidden.includes(ch)) cleaned.push('_');
    else cleaned.push(ch);
  }
  let result = cleaned.join('').trim();
  if (result === '.' || result === '..') result = '';
  if (result.length > 180) {
    const dot = result.lastIndexOf('.');
    const extension = dot > 0 ? result.slice(dot).slice(0, 20) : '';
    result = result.slice(0, 180 - extension.length) + extension;
  }
  return result || '未命名文件';
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = safeFileName(filename);
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
