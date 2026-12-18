// Normalisation helpers carried over from the legacy app.js (same field tolerance).
import { normaliseAt, safeFileName } from './util.js';
import { imageExtensionForMime, looksLikeImageDataUrl, parseImageDataUrl } from './attachments.js';
import type { ChatClient, ChatItem, FileItem, FileStatus, TextItem } from './chat-types';

export const NAME_KEY = 'lan-chat:name';
export const CLEARED_KEY = 'lan-chat:clearedAt';
export const DEFAULT_MAX_FILE = 64 * 1024 * 1024;
export const MEMORY_WARN_BYTES = 64 * 1024 * 1024;
export const MAX_TEXT = 4000;
export const FILE_STATUSES = new Set<FileStatus>([
  'offered', 'accepted', 'connecting', 'transferring', 'finishing', 'completed', 'rejected', 'canceled', 'failed',
]);
export const ACTIVE_FILE_STATUSES = new Set<FileStatus>(['offered', 'accepted', 'connecting', 'transferring', 'finishing']);

export function isActiveFileStatus(status: FileStatus): boolean {
  return ACTIVE_FILE_STATUSES.has(status);
}

export function hasFileSystemAccess(): boolean {
  return typeof (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker === 'function';
}

export function cleanName(raw: unknown): string {
  const source = String(raw == null ? '' : raw);
  const chars: string[] = [];
  let lastSpace = false;
  for (const ch of source) {
    const code = ch.charCodeAt(0);
    const isSpace = code <= 32 || code === 127 || code === 160;
    if (isSpace) {
      if (!lastSpace && chars.length) { chars.push(' '); lastSpace = true; }
      continue;
    }
    chars.push(ch);
    lastSpace = false;
  }
  while (chars.length && chars[chars.length - 1] === ' ') chars.pop();
  const name = chars.join('');
  if (!name) throw new Error('请输入昵称');
  if (Array.from(name).length > 24) throw new Error('昵称最多 24 个字符');
  return name;
}

export function roomLabel(room: unknown): string {
  if (!room) return '局域网聊天';
  if (typeof room === 'string' && room.trim()) return room.trim();
  if (typeof room === 'object' && room !== null) {
    const name = (room as { name?: unknown }).name;
    if (typeof name === 'string' && name.trim()) return name.trim();
  }
  return '局域网聊天';
}

function hashText(value: string): string {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

export function normalizeClient(raw: unknown): ChatClient | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = r.id != null ? String(r.id) : r.clientId != null ? String(r.clientId) : '';
  if (!id) return null;
  const rawName = typeof r.name === 'string' && r.name.trim() ? r.name.trim().slice(0, 48) : '匿名';
  return { id, name: rawName, ip: typeof r.ip === 'string' ? r.ip : '', joinedAt: r.joinedAt != null ? r.joinedAt : null, online: r.online !== false };
}

export function normalizeMessage(raw: unknown): TextItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const text = typeof r.text === 'string' ? r.text : '';
  if (!text) return null;
  const from = r.from && typeof r.from === 'object' ? r.from as Record<string, unknown> : null;
  const at = normaliseAt(r.at != null ? r.at : r.time);
  const fromId = from && from.id != null ? String(from.id) : r.fromId != null ? String(r.fromId) : 'unknown';
  const fromName = from && typeof from.name === 'string'
    ? from.name.slice(0, 48)
    : typeof r.fromName === 'string' && r.fromName ? r.fromName.slice(0, 48) : '未知';
  const id = r.id != null && String(r.id) ? String(r.id) : 'm:' + at + ':' + fromId + ':' + hashText(text);
  const image = parseImageDataUrl(text);
  const item: TextItem = { kind: 'text', id, at, fromId, fromName, text: image ? text : text.slice(0, 20000) };
  const caption = typeof r.caption === 'string' ? r.caption.trim() : '';
  const imageHint = image || looksLikeImageDataUrl(text);
  if (imageHint) {
    const normalizedImage = r.image && typeof r.image === 'object' ? r.image as Record<string, unknown> : null;
    const rawName = typeof r.imageName === 'string' ? r.imageName
      : normalizedImage && typeof normalizedImage.name === 'string' ? normalizedImage.name : '';
    const name = rawName.trim() ? rawName : '图片.' + imageExtensionForMime(imageHint.mime);
    item.image = { name: safeFileName(name), mime: imageHint.mime };
    if (caption) item.caption = caption.slice(0, MAX_TEXT);
  }
  return item;
}

export function normalizeFile(raw: unknown): FileItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = r.id != null && String(r.id) ? String(r.id) : '';
  if (!id) return null;
  const direction = r.direction === 'in' ? 'in' : 'out';
  const rawStatus = r.status as FileStatus;
  const status: FileStatus = FILE_STATUSES.has(rawStatus) ? rawStatus : 'failed';
  const size = Number(r.size);
  return {
    kind: 'file', id, at: normaliseAt(r.at),
    transferId: r.transferId != null ? String(r.transferId) : id,
    direction,
    peerId: r.peerId != null ? String(r.peerId) : '',
    peerName: typeof r.peerName === 'string' && r.peerName ? r.peerName.slice(0, 48) : '同事',
    fromId: r.fromId != null ? String(r.fromId) : 'unknown',
    fromName: typeof r.fromName === 'string' && r.fromName ? r.fromName.slice(0, 48) : '同事',
    name: safeFileName(typeof r.name === 'string' ? r.name : '未命名文件'),
    size: Number.isFinite(size) && size >= 0 ? size : 0,
    mime: typeof r.mime === 'string' && r.mime ? r.mime.slice(0, 200) : 'application/octet-stream',
    status,
    transport: r.transport === 'relay' ? 'relay' : 'p2p',
    transferred: Number.isFinite(Number(r.transferred)) ? Math.max(0, Number(r.transferred)) : 0,
    speed: Number.isFinite(Number(r.speed)) ? Math.max(0, Number(r.speed)) : 0,
    saved: typeof r.saved === 'string' ? r.saved : '',
    error: typeof r.error === 'string' ? r.error : '',
  };
}

export function fileItemFromRecord(record: Record<string, unknown>, self: { id: string; name: string } | null): FileItem | null {
  const isOut = record.direction === 'out';
  return normalizeFile(Object.assign({}, record, {
    transferId: record.id,
    fromId: isOut ? (self && self.id ? self.id : 'self') : record.peerId,
    fromName: isOut ? (self && self.name ? self.name : '我') : record.peerName,
  }));
}

export function compareItems(a: ChatItem, b: ChatItem): number {
  return a.at - b.at || String(a.id).localeCompare(String(b.id));
}

export function fileStatusText(item: FileItem): string {
  const percent = item.size > 0 ? Math.min(100, Math.floor((item.transferred / item.size) * 100)) : 0;
  const relay = item.transport === 'relay' ? '服务器中转（不落盘） · ' : '';
  if (item.status === 'offered') return item.direction === 'in' ? '等待你接收' : '等待对方接收…';
  if (item.status === 'accepted') return '已接受，正在建立点对点连接…';
  if (item.status === 'connecting') return '正在建立点对点连接…';
  if (item.status === 'transferring') {
    const speed = formatSpeedValue(item.speed);
    return relay + '传输中 ' + percent + '%' + (speed ? ' · ' + speed : '');
  }
  if (item.status === 'finishing') return relay + (item.direction === 'in' ? '正在保存…' : '已上传，等待对方保存…');
  if (item.status === 'completed') {
    if (item.direction === 'in') return item.saved === 'fs' ? '已保存到所选位置' : '已完成，浏览器正在下载';
    return '已完成';
  }
  if (item.status === 'rejected') return item.direction === 'in' ? '已拒绝' : '对方拒绝了文件';
  if (item.status === 'canceled') return item.error || '已取消';
  if (item.status === 'failed') return item.error ? '失败：' + item.error : '传输失败';
  return '';
}

import { formatSpeed } from './util.js';
function formatSpeedValue(value: number): string { return formatSpeed(value); }
