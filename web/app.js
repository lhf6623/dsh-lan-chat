// 页面控制器：加入、聊天、SSE、在线列表、本地历史、文件直传 UI。
// 所有用户文本都通过 textContent 写入 DOM，本文件不拼接任何 HTML 字符串。
import * as store from './db.js';
import { ChatStream, describeError, getState, joinRoom, sendSignal, sendText } from './api.js';
import { FileTransferManager } from './rtc.js';
import { initRemote } from './remote.js';
import {
  MAX_TEXT,
  dayKey,
  formatBytes,
  formatClock,
  formatDay,
  formatSpeed,
  hueFromString,
  initialOf,
  normaliseAt,
  safeFileName,
} from './util.js';

const NAME_KEY = 'lan-chat:name';
const CLEARED_KEY = 'lan-chat:clearedAt';
const DEFAULT_MAX_FILE = 64 * 1024 * 1024;
const DEFAULT_MAX_TEXT = MAX_TEXT;
const MEMORY_WARN_BYTES = 64 * 1024 * 1024;
const FORCE_RELAY = (() => {
  try {
    return new URLSearchParams(location.search).has('relay');
  } catch {
    return false;
  }
})();
const FILE_STATUSES = new Set([
  'offered',
  'accepted',
  'connecting',
  'transferring',
  'finishing',
  'completed',
  'rejected',
  'canceled',
  'failed',
]);
const ACTIVE_FILE_STATUSES = new Set(['offered', 'accepted', 'connecting', 'transferring', 'finishing']);

function byId(id) {
  return document.getElementById(id);
}

function readStoredName() {
  try {
    const value = localStorage.getItem(NAME_KEY);
    return typeof value === 'string' ? value.trim() : '';
  } catch {
    return '';
  }
}

function readClearedAt() {
  try {
    const value = Number(localStorage.getItem(CLEARED_KEY));
    return Number.isFinite(value) && value > 0 ? value : 0;
  } catch {
    return 0;
  }
}

function storeName(name) {
  try {
    localStorage.setItem(NAME_KEY, name);
  } catch {
    // 隐私模式下可能不可写，忽略
  }
}

function storeClearedAt(value) {
  try {
    localStorage.setItem(CLEARED_KEY, String(value));
  } catch {
    // 忽略
  }
}

const els = {
  app: byId('app'),
  gate: byId('gate'),
  gateForm: byId('gate-form'),
  gateName: byId('gate-name'),
  gateError: byId('gate-error'),
  gateSubmit: byId('gate-submit'),
  roomName: byId('room-name'),
  conn: byId('conn-status'),
  connText: byId('conn-text'),
  btnPeople: byId('btn-people'),
  peopleCountMobile: byId('people-count-mobile'),
  btnRename: byId('btn-rename'),
  selfAvatar: byId('self-avatar'),
  selfName: byId('self-name'),
  btnClear: byId('btn-clear'),
  messages: byId('messages'),
  empty: byId('empty'),
  jump: byId('jump-latest'),
  dropHint: byId('drop-hint'),
  composer: byId('composer'),
  attach: byId('btn-attach'),
  target: byId('target-select'),
  text: byId('text-input'),
  send: byId('btn-send'),
  charCount: byId('char-count'),
  fileInput: byId('file-input'),
  people: byId('people'),
  peopleList: byId('people-list'),
  peopleCount: byId('people-count'),
  peopleEmpty: byId('people-empty'),
  btnPeopleClose: byId('btn-people-close'),
  peopleBackdrop: byId('people-backdrop'),
  renameDialog: byId('rename-dialog'),
  renameForm: byId('rename-form'),
  renameInput: byId('rename-input'),
  renameError: byId('rename-error'),
  renameCancel: byId('rename-cancel'),
  renameSubmit: byId('rename-submit'),
  toasts: byId('toasts'),
  tplMessage: byId('tpl-message'),
  tplDay: byId('tpl-day'),
  tplFile: byId('tpl-file'),
};

const state = {
  name: readStoredName(),
  self: null,
  room: null,
  clients: [],
  limits: { maxMessageChars: DEFAULT_MAX_TEXT, maxFileBytes: DEFAULT_MAX_FILE },
  ice: {},
  timeline: [],
  items: new Map(),
  cardEls: new Map(),
  fileStatusPersisted: new Map(),
  stream: null,
  rtc: null,
  sessionLost: false,
  rejoinInFlight: false,
  joining: false,
  sending: false,
  pendingNew: 0,
  lastDay: null,
  lastSender: null,
  lastItemAt: 0,
  fileTarget: 'all',
  clearedAt: readClearedAt(),
  dbWarned: false,
};

let refreshTimer = null;
let remote = null;

// ---------- 通用 UI ----------

function setText(element, value) {
  if (element) element.textContent = String(value == null ? '' : value);
}

function toast(message, kind) {
  const type = kind || 'info';
  const node = document.createElement('div');
  node.className = 'toast ' + type;
  node.textContent = String(message == null ? '' : message);
  els.toasts.appendChild(node);
  while (els.toasts.children.length > 4) els.toasts.firstElementChild.remove();
  setTimeout(() => {
    node.classList.add('leaving');
    setTimeout(() => node.remove(), 260);
  }, type === 'error' ? 6500 : 4200);
}

function setConn(kind, text) {
  if (els.conn.dataset.state !== kind) els.conn.dataset.state = kind;
  setText(els.connText, text);
}

function setGateError(message) {
  setText(els.gateError, message || '');
}

function setGateBusy(busy, label) {
  els.gateSubmit.disabled = !!busy;
  els.gateName.disabled = !!busy;
  setText(els.gateSubmit, busy ? label || '请稍候…' : '进入聊天');
}

function showGate() {
  els.app.hidden = true;
  els.gate.hidden = false;
  if (!els.gateName.value && state.name) els.gateName.value = state.name;
  requestAnimationFrame(() => els.gateName.focus());
}

function cleanName(raw) {
  const source = String(raw == null ? '' : raw);
  const chars = [];
  let lastSpace = false;
  for (const ch of source) {
    const code = ch.charCodeAt(0);
    const isSpace = code <= 32 || code === 127 || code === 160;
    if (isSpace) {
      if (!lastSpace && chars.length) {
        chars.push(' ');
        lastSpace = true;
      }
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

function roomLabel(room) {
  if (!room) return '局域网聊天';
  if (typeof room === 'string' && room.trim()) return room.trim();
  if (typeof room.name === 'string' && room.name.trim()) return room.name.trim();
  return '局域网聊天';
}

function updateRoomTitle() {
  const label = roomLabel(state.room);
  setText(els.roomName, label);
  document.title = label === '局域网聊天' ? label : label + ' · 局域网聊天';
}

function hasFileSystemAccess() {
  return typeof window.showSaveFilePicker === 'function';
}

function reportDbError(error) {
  if (state.dbWarned) return;
  state.dbWarned = true;
  console.warn('[lan-chat] 本地记录不可用：', error);
  toast('本机记录不可用（可能是隐私模式），聊天仍可继续', 'warn');
}

// ---------- 数据规范化 ----------

function hashText(value) {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function normalizeClient(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = raw.id != null ? String(raw.id) : raw.clientId != null ? String(raw.clientId) : '';
  if (!id) return null;
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 48) : '匿名';
  return {
    id,
    name,
    ip: typeof raw.ip === 'string' ? raw.ip : '',
    joinedAt: raw.joinedAt != null ? raw.joinedAt : null,
    online: raw.online !== false,
  };
}

function normalizeMessage(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const text = typeof raw.text === 'string' ? raw.text : '';
  if (!text) return null;
  const from = raw.from && typeof raw.from === 'object' ? raw.from : null;
  const at = normaliseAt(raw.at != null ? raw.at : raw.time);
  const fromId = from && from.id != null ? String(from.id) : raw.fromId != null ? String(raw.fromId) : 'unknown';
  const fromName = from && typeof from.name === 'string'
    ? from.name.slice(0, 48)
    : typeof raw.fromName === 'string' && raw.fromName
      ? raw.fromName.slice(0, 48)
      : '未知';
  const id = raw.id != null && String(raw.id) ? String(raw.id) : 'm:' + at + ':' + fromId + ':' + hashText(text);
  return {
    kind: 'text',
    id,
    at,
    fromId,
    fromName,
    text: text.slice(0, 20000),
  };
}

function normalizeFile(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = raw.id != null && String(raw.id) ? String(raw.id) : '';
  if (!id) return null;
  const direction = raw.direction === 'in' ? 'in' : 'out';
  const status = FILE_STATUSES.has(raw.status) ? raw.status : 'failed';
  const size = Number(raw.size);
  return {
    kind: 'file',
    id,
    at: normaliseAt(raw.at),
    transferId: raw.transferId != null ? String(raw.transferId) : id,
    direction,
    peerId: raw.peerId != null ? String(raw.peerId) : '',
    peerName: typeof raw.peerName === 'string' && raw.peerName ? raw.peerName.slice(0, 48) : '同事',
    fromId: raw.fromId != null ? String(raw.fromId) : 'unknown',
    fromName: typeof raw.fromName === 'string' && raw.fromName ? raw.fromName.slice(0, 48) : '同事',
    name: safeFileName(typeof raw.name === 'string' ? raw.name : '未命名文件'),
    size: Number.isFinite(size) && size >= 0 ? size : 0,
    mime: typeof raw.mime === 'string' && raw.mime ? raw.mime.slice(0, 200) : 'application/octet-stream',
    status,
    transport: raw.transport === 'relay' ? 'relay' : 'p2p',
    transferred: Number.isFinite(Number(raw.transferred)) ? Math.max(0, Number(raw.transferred)) : 0,
    speed: Number.isFinite(Number(raw.speed)) ? Math.max(0, Number(raw.speed)) : 0,
    saved: typeof raw.saved === 'string' ? raw.saved : '',
    error: typeof raw.error === 'string' ? raw.error : '',
  };
}

function fileItemFromRecord(record) {
  const isOut = record.direction === 'out';
  const self = state.self;
  return normalizeFile(Object.assign({}, record, {
    transferId: record.id,
    fromId: isOut ? (self && self.id ? self.id : 'self') : record.peerId,
    fromName: isOut ? (self && self.name ? self.name : '我') : record.peerName,
  }));
}

function compareItems(a, b) {
  return a.at - b.at || String(a.id).localeCompare(String(b.id));
}

// ---------- 时间线 ----------

function isNearBottom() {
  const box = els.messages;
  return box.scrollHeight - box.scrollTop - box.clientHeight < 150;
}

function scrollToBottom(smooth) {
  const box = els.messages;
  box.scrollTo({ top: box.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
}

function updateJump() {
  const visible = state.pendingNew > 0;
  if (els.jump.hidden === !visible) els.jump.hidden = !visible;
  setText(els.jump, visible ? '回到最新 · ' + state.pendingNew + ' 条' : '回到最新');
}

function maybeScroll(wasAtBottom, count, force) {
  if (force || wasAtBottom) {
    requestAnimationFrame(() => {
      scrollToBottom(true);
      state.pendingNew = 0;
      updateJump();
    });
    return;
  }
  if (count > 0) {
    state.pendingNew += count;
    updateJump();
  }
}

function updateEmpty() {
  els.empty.hidden = state.timeline.length > 0;
}

function buildDayNode(timestamp) {
  const node = els.tplDay.content.firstElementChild.cloneNode(true);
  node.textContent = formatDay(timestamp);
  return node;
}

function buildMessageNode(item, continuation) {
  const node = els.tplMessage.content.firstElementChild.cloneNode(true);
  const isSelf = !!state.self && item.fromId === state.self.id;
  if (isSelf) node.classList.add('self');
  if (continuation) node.classList.add('continuation');
  const avatar = node.querySelector('.avatar');
  avatar.textContent = initialOf(item.fromName);
  avatar.style.setProperty('--avatar-hue', String(hueFromString(item.fromId)));
  setText(node.querySelector('.msg-name'), isSelf ? '我' : item.fromName);
  const time = node.querySelector('.msg-time');
  setText(time, formatClock(item.at));
  const date = new Date(item.at);
  if (!Number.isNaN(date.getTime())) time.setAttribute('datetime', date.toISOString());
  setText(node.querySelector('.bubble'), item.text);
  return node;
}

function buildFileRow(item) {
  const row = els.tplFile.content.firstElementChild.cloneNode(true);
  row.dataset.transferId = item.id;
  updateFileCard(row, item);
  state.cardEls.set(item.id, row);
  return row;
}

function appendItem(item, container) {
  const parent = container || els.messages;
  const key = dayKey(item.at);
  if (key !== state.lastDay) {
    state.lastDay = key;
    state.lastSender = null;
    state.lastItemAt = 0;
    parent.appendChild(buildDayNode(item.at));
  }
  if (item.kind === 'text') {
    const continuation = item.fromId === state.lastSender && item.at - state.lastItemAt < 300000;
    parent.appendChild(buildMessageNode(item, continuation));
    state.lastSender = item.fromId;
    state.lastItemAt = item.at;
    return;
  }
  parent.appendChild(buildFileRow(item));
  state.lastSender = null;
  state.lastItemAt = item.at;
}

function renderAll() {
  const fragment = document.createDocumentFragment();
  state.cardEls.clear();
  state.lastDay = null;
  state.lastSender = null;
  state.lastItemAt = 0;
  for (const item of state.timeline) appendItem(item, fragment);
  els.messages.replaceChildren(fragment);
  updateEmpty();
}

function addTimelineItems(rawItems, options) {
  const opts = options || {};
  if (!Array.isArray(rawItems) || rawItems.length === 0) return 0;
  const wasAtBottom = isNearBottom();
  const previousLast = state.timeline.length ? state.timeline[state.timeline.length - 1].at : null;
  const fresh = [];
  for (const raw of rawItems) {
    let item = raw && raw.kind === 'file' ? normalizeFile(raw) : normalizeMessage(raw);
    if (!item) continue;
    if (opts.history && state.clearedAt && item.at <= state.clearedAt) continue;
    const existing = state.items.get(item.id);
    if (existing) {
      if (existing.kind === 'file') continue;
      const sameText = existing.kind === 'text' && existing.text === item.text;
      if (sameText && Math.abs(existing.at - item.at) < 2000) continue;
      item = Object.assign({}, item, { id: item.id + '#' + item.at });
      if (state.items.has(item.id)) continue;
    }
    state.items.set(item.id, item);
    fresh.push(item);
  }
  if (fresh.length === 0) return 0;
  state.timeline.push.apply(state.timeline, fresh);
  state.timeline.sort(compareItems);

  if (opts.persist) {
    const texts = fresh.filter((item) => item.kind === 'text');
    if (texts.length) store.saveMessages(texts).catch(reportDbError);
    for (const item of fresh) {
      if (item.kind !== 'file') continue;
      if (!state.fileStatusPersisted.has(item.id)) state.fileStatusPersisted.set(item.id, item.status);
      store.saveFile(item).catch(reportDbError);
    }
  }

  const outOfOrder = previousLast != null && fresh.some((item) => item.at < previousLast);
  if (fresh.length > 30 || outOfOrder) {
    renderAll();
  } else {
    const sorted = fresh.slice().sort(compareItems);
    for (const item of sorted) appendItem(item);
  }
  updateEmpty();
  maybeScroll(wasAtBottom, fresh.length, opts.forceScroll);
  return fresh.length;
}

// ---------- 在线成员 ----------

function renderPeople() {
  const self = state.self;
  const clients = state.clients.slice();
  if (self && self.id && !clients.some((client) => client.id === self.id)) {
    clients.push({ id: self.id, name: self.name, ip: '', joinedAt: null });
  }
  clients.sort((a, b) => {
    if (self && a.id === self.id) return -1;
    if (self && b.id === self.id) return 1;
    return a.name.localeCompare(b.name, 'zh-CN');
  });
  els.peopleList.replaceChildren();
  for (const client of clients) {
    const li = document.createElement('li');
    const isSelf = !!self && client.id === self.id;
    li.className = isSelf ? 'person self' : 'person';
    const avatar = document.createElement('span');
    avatar.className = 'avatar';
    avatar.textContent = initialOf(client.name);
    avatar.style.setProperty('--avatar-hue', String(hueFromString(client.id)));
    const meta = document.createElement('div');
    meta.className = 'person-meta';
    const name = document.createElement('span');
    name.className = 'person-name';
    name.textContent = client.name;
    meta.appendChild(name);
    if (isSelf) {
      const badge = document.createElement('span');
      badge.className = 'badge';
      badge.textContent = '我';
      meta.appendChild(badge);
    } else if (client.ip) {
      const ip = document.createElement('span');
      ip.className = 'person-ip';
      ip.textContent = client.ip;
      meta.appendChild(ip);
    }
    li.appendChild(avatar);
    li.appendChild(meta);
    els.peopleList.appendChild(li);
  }
  const count = clients.length;
  setText(els.peopleCount, count);
  setText(els.peopleCountMobile, count);
  els.peopleEmpty.hidden = count > 1;
  if (count <= 1) {
    setText(els.peopleEmpty, self
      ? '还没有其他人在线。把页面地址发给同网段的同事，对方打开即可加入。'
      : '正在等待连接…');
  }
}

function buildFileTargets() {
  const selfId = state.self ? state.self.id : '';
  const others = state.clients.filter((client) => client.id !== selfId);
  const previous = state.fileTarget || els.target.value || 'all';
  els.target.replaceChildren();
  const all = document.createElement('option');
  all.value = 'all';
  all.textContent = others.length ? '文件：所有在线（' + others.length + '）' : '文件：暂无其他在线';
  els.target.appendChild(all);
  for (const client of others) {
    const option = document.createElement('option');
    option.value = client.id;
    option.textContent = '发给 ' + client.name;
    els.target.appendChild(option);
  }
  const valid = Array.from(els.target.options).some((option) => option.value === previous);
  els.target.value = valid ? previous : 'all';
  state.fileTarget = els.target.value;
  els.target.disabled = others.length === 0;
}

function getFileTargets() {
  const selfId = state.self ? state.self.id : '';
  const others = state.clients.filter((client) => client.id !== selfId);
  const value = state.fileTarget || 'all';
  if (!value || value === 'all') return others;
  const one = others.find((client) => client.id === value);
  return one ? [one] : [];
}

// ---------- 头像与在线状态 ----------

function updateSelfUi() {
  const self = state.self;
  setText(els.selfName, self && self.name ? self.name : '未加入');
  setText(els.selfAvatar, initialOf(self && self.name ? self.name : '?'));
  if (self && self.id) els.selfAvatar.style.setProperty('--avatar-hue', String(hueFromString(self.id)));
  els.btnRename.disabled = !self;
}

function updateLimits(snapshot) {
  if (!snapshot || !snapshot.limits || typeof snapshot.limits !== 'object') return;
  const maxChars = Number(snapshot.limits.maxMessageChars);
  const maxFile = Number(snapshot.limits.maxFileBytes);
  if (Number.isFinite(maxChars) && maxChars > 0) state.limits.maxMessageChars = Math.floor(maxChars);
  if (Number.isFinite(maxFile) && maxFile > 0) state.limits.maxFileBytes = Math.floor(maxFile);
  els.text.maxLength = state.limits.maxMessageChars;
  updateCharCount();
}

function getMaxMessageChars() {
  return state.limits.maxMessageChars || DEFAULT_MAX_TEXT;
}

function getMaxFileBytes() {
  return state.limits.maxFileBytes || DEFAULT_MAX_FILE;
}

/** Hub 顺手提供的 STUN；有它就能拿到真实 IP 的 srflx 候选，绕开被拦的 mDNS。 */
function getIceServers() {
  const port = Number(state.ice && state.ice.stunPort);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return [];
  const host = location.hostname;
  if (!host || host.includes(':')) return [];
  return [{ urls: 'stun:' + host + ':' + port }];
}

function applySnapshot(snapshot, options) {
  if (!snapshot) return;
  const opts = options || {};
  updateLimits(snapshot);
  if (snapshot.ice && typeof snapshot.ice === 'object') {
    const stunPort = Number(snapshot.ice.stunPort);
    state.ice = { stunPort: Number.isInteger(stunPort) && stunPort > 0 && stunPort < 65536 ? stunPort : 0 };
  }
  if (snapshot.room) {
    state.room = snapshot.room;
    updateRoomTitle();
  }
  if (snapshot.self && snapshot.self.id != null) {
    const name = typeof snapshot.self.name === 'string' && snapshot.self.name.trim()
      ? snapshot.self.name.trim().slice(0, 48)
      : state.name;
    state.self = { id: String(snapshot.self.id), name };
    if (name) {
      state.name = name;
      storeName(name);
    }
  }
  if (Array.isArray(snapshot.clients)) {
    state.clients = snapshot.clients.map(normalizeClient).filter((client) => client && client.online);
  }
  if (Array.isArray(snapshot.messages) && opts.merge !== false) {
    addTimelineItems(snapshot.messages, { persist: true, history: true });
  }
  updateSelfUi();
  renderPeople();
  buildFileTargets();
}

function enterChat() {
  const firstShow = els.app.hidden;
  els.gate.hidden = true;
  els.app.hidden = false;
  updateSelfUi();
  renderPeople();
  buildFileTargets();
  updateEmpty();
  updateRoomTitle();
  if (firstShow) {
    requestAnimationFrame(() => {
      scrollToBottom(false);
      els.text.focus({ preventScroll: true });
    });
  }
  // 刷新后若本浏览器仍有自己的远程控制会话，自动恢复观看界面。
  if (remote) remote.resume();
}

// ---------- 连接与加入 ----------

async function joinWithName(rawName) {
  const name = cleanName(rawName);
  const snapshot = await joinRoom(name);
  if (!snapshot.self || snapshot.self.id == null) throw new Error('服务器没有返回身份');
  state.name = name;
  storeName(name);
  state.sessionLost = false;
  applySnapshot(snapshot, { merge: true });
  enterChat();
  setConn('connecting', '正在建立实时消息连接…');
  startStream();
  return snapshot;
}

function startStream() {
  if (state.stream) {
    state.stream.stop();
    state.stream = null;
  }
  const stream = new ChatStream({
    onStatus: (status) => {
      if (status === 'online') {
        if (state.self) setConn('online', '已连接');
      } else if (status === 'connecting') {
        setConn('connecting', '正在连接实时消息…');
      } else if (status === 'offline') {
        setConn('offline', '连接已断开，正在重连…');
      }
    },
    onOpen: () => {
      if (state.self) setConn('online', '已连接');
    },
    onReady: (snapshot) => {
      if (snapshot.self) {
        state.sessionLost = false;
        applySnapshot(snapshot, { merge: true });
        enterChat();
        setConn('online', '已连接');
      } else {
        state.sessionLost = true;
        ensureRejoin();
      }
    },
    onMessage: (raw) => {
      const item = normalizeMessage(raw);
      if (item) addTimelineItems([item], { persist: true });
    },
    onPresence: (clients) => {
      if (Array.isArray(clients)) {
        state.clients = clients.map(normalizeClient).filter((client) => client && client.online);
        renderPeople();
        buildFileTargets();
      } else {
        refreshState();
      }
    },
    onSignal: (fromId, data, fromName) => {
      if (state.rtc) state.rtc.handleSignal(fromId, data, fromName);
    },
    onRoom: (room) => {
      if (room) {
        state.room = room;
        updateRoomTitle();
      }
    },
    onError: (message) => toast(message, 'error'),
    onRetry: (attempt, wait) => {
      const seconds = Math.max(1, Math.round(wait / 1000));
      setConn('offline', '连接已断开，' + seconds + ' 秒后重连（第 ' + attempt + ' 次）');
      verifySession();
    },
  });
  state.stream = stream;
  stream.start();
}

// Hub 重启后房间清空、cookie 还在时，SSE 会一直 401。
// 每次重连前先查一次身份，失效就用昵称重新 join，再重启 SSE，避免无限 401 循环。
let verifyInFlight = false;

async function verifySession() {
  if (verifyInFlight || !state.name) return;
  verifyInFlight = true;
  try {
    const snapshot = await getState();
    if (snapshot.self) {
      applySnapshot(snapshot, { merge: true });
      enterChat();
      return;
    }
    state.sessionLost = true;
    await ensureRejoin();
  } catch {
    // 服务器或网络仍不可用，交给 SSE 的退避重连
  } finally {
    verifyInFlight = false;
  }
}

function refreshState() {
  if (refreshTimer) return;
  refreshTimer = setTimeout(async () => {
    refreshTimer = null;
    try {
      const snapshot = await getState();
      if (snapshot.self) {
        applySnapshot(snapshot, { merge: false });
      } else if (!state.sessionLost) {
        state.sessionLost = true;
        ensureRejoin();
      }
    } catch {
      // SSE 会自行重连
    }
  }, 500);
}

async function ensureRejoin() {
  if (state.rejoinInFlight || !state.name) return;
  state.rejoinInFlight = true;
  setConn('connecting', '身份已失效，正在重新加入…');
  try {
    await joinWithName(state.name);
    toast('已重新加入聊天', 'success');
  } catch (error) {
    toast('重新加入失败：' + describeError(error), 'error');
    setConn('offline', '重新加入失败，稍后重试…');
    setTimeout(() => {
      if (state.sessionLost) ensureRejoin();
    }, 5000);
  } finally {
    state.rejoinInFlight = false;
  }
}

// ---------- 文本消息 ----------

function autoGrowTextarea() {
  els.text.style.height = 'auto';
  els.text.style.height = Math.min(160, Math.max(42, els.text.scrollHeight)) + 'px';
}

function updateCharCount() {
  const length = els.text.value.length;
  const max = getMaxMessageChars();
  setText(els.charCount, length ? length + ' / ' + max : '');
  els.charCount.classList.toggle('over', length > max);
}

function setSending(sending) {
  els.send.disabled = !!sending;
  setText(els.send, sending ? '发送中…' : '发送');
}

async function onComposerSubmit(event) {
  event.preventDefault();
  if (state.sending) return;
  const text = els.text.value.trim();
  if (!text) return;
  if (!state.self) {
    toast('还没有加入聊天', 'warn');
    return;
  }
  const maxChars = getMaxMessageChars();
  if (text.length > maxChars) {
    toast('消息不能超过 ' + maxChars + ' 个字符', 'warn');
    return;
  }
  state.sending = true;
  setSending(true);
  try {
    const raw = await sendText(text);
    const item = raw ? normalizeMessage(raw) : null;
    if (item) addTimelineItems([item], { persist: true, forceScroll: true });
    else scrollToBottom(true);
    els.text.value = '';
    autoGrowTextarea();
    updateCharCount();
  } catch (error) {
    toast('发送失败：' + describeError(error), 'error');
  } finally {
    state.sending = false;
    setSending(false);
    els.text.focus();
  }
}

// ---------- 文件 ----------

function isActiveFileStatus(status) {
  return ACTIVE_FILE_STATUSES.has(status);
}

function fileStatusText(item) {
  const percent = item.size > 0 ? Math.min(100, Math.floor((item.transferred / item.size) * 100)) : 0;
  const relay = item.transport === 'relay' ? '服务器中转（不落盘） · ' : '';
  if (item.status === 'offered') return item.direction === 'in' ? '等待你接收' : '等待对方接收…';
  if (item.status === 'accepted') return '已接受，正在建立点对点连接…';
  if (item.status === 'connecting') return '正在建立点对点连接…';
  if (item.status === 'transferring') {
    const speed = formatSpeed(item.speed);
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

function updateFileCard(row, item) {
  const card = row.querySelector('.file-card');
  if (!card) return;
  const isOut = item.direction === 'out';
  row.classList.toggle('out', isOut);
  card.dataset.status = item.status;
  setText(row.querySelector('.file-name'), item.name);
  let meta = formatBytes(item.size) + ' · ' + (isOut ? '发给 ' : '来自 ') + item.peerName;
  if (item.transport === 'relay') meta += ' · 服务器中转';
  if (item.direction === 'in' && item.size > MEMORY_WARN_BYTES && !hasFileSystemAccess()) {
    meta += ' · 大文件会占用较多内存';
  }
  setText(row.querySelector('.file-meta'), meta);
  setText(row.querySelector('.file-status'), fileStatusText(item));

  const progress = row.querySelector('.file-progress');
  const bar = row.querySelector('.file-bar');
  const showsProgress = item.status === 'accepted'
    || item.status === 'connecting'
    || item.status === 'transferring'
    || item.status === 'finishing'
    || item.status === 'completed';
  progress.hidden = !showsProgress;
  progress.classList.toggle('waiting', item.status === 'accepted' || item.status === 'connecting');
  let percent = 0;
  if (item.status === 'completed') percent = 100;
  else if (item.status === 'accepted' || item.status === 'connecting') percent = 30;
  else if (item.size > 0) percent = Math.min(100, Math.round((item.transferred / item.size) * 100));
  bar.style.width = percent + '%';

  const actions = row.querySelector('.file-actions');
  actions.replaceChildren();
  const addButton = (label, action, primary) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = primary ? 'mini-btn primary' : 'mini-btn';
    button.dataset.fileAction = action;
    button.dataset.transferId = item.id;
    button.textContent = label;
    actions.appendChild(button);
  };
  if (item.direction === 'in' && item.status === 'offered') {
    addButton('接收', 'accept', true);
    addButton('拒绝', 'reject', false);
  } else if (isActiveFileStatus(item.status)) {
    addButton('取消', 'cancel', false);
  }
}

function handleRtcNew(record) {
  const item = fileItemFromRecord(record);
  if (!item) return;
  const added = addTimelineItems([item], { persist: true });
  if (!added) return;
  state.fileStatusPersisted.set(item.id, item.status);
  if (item.direction === 'in' && item.status === 'offered') {
    toast('收到 ' + item.peerName + ' 的文件：' + item.name, 'info');
  }
}

function handleRtcUpdate(record) {
  const item = fileItemFromRecord(record);
  if (!item) return;
  const existing = state.items.get(item.id);
  if (!existing) {
    handleRtcNew(record);
    return;
  }
  const before = existing.status;
  const beforeTransport = existing.transport;
  Object.assign(existing, item);
  const row = state.cardEls.get(existing.id);
  if (row) updateFileCard(row, existing);
  if (state.fileStatusPersisted.get(existing.id) !== existing.status || beforeTransport !== existing.transport) {
    state.fileStatusPersisted.set(existing.id, existing.status);
    store.saveFile(existing).catch(reportDbError);
    if (before !== existing.status) announceFileStatus(existing);
  }
}

function announceFileStatus(item) {
  if (item.status === 'completed') {
    toast(item.direction === 'in' ? '文件已保存：' + item.name : '文件已发送：' + item.name, 'success');
  } else if (item.status === 'failed') {
    toast((item.direction === 'in' ? '接收失败：' : '发送失败：') + item.name + (item.error ? '（' + item.error + '）' : ''), 'error');
  } else if (item.status === 'rejected' && item.direction === 'out') {
    toast(item.peerName + ' 拒绝接收：' + item.name, 'warn');
  }
}

function createRtc() {
  state.rtc = new FileTransferManager({
    sendSignal: (to, data, options) => sendSignal(to, data, options),
    getSelfId: () => (state.self && state.self.id ? state.self.id : ''),
    getSelfName: () => (state.self && state.self.name ? state.self.name : '我'),
    getPeerName: (id) => {
      const client = state.clients.find((entry) => entry.id === id);
      return client && client.name ? client.name : '同事';
    },
    getMaxFileBytes,
    getIceServers: () => getIceServers(),
    onNew: handleRtcNew,
    onUpdate: handleRtcUpdate,
    onError: (message) => toast(message, 'warn'),
    onNotice: (message) => toast(message, 'warn'),
    forceRelay: FORCE_RELAY,
  });
}

async function onFileAction(transferId, action) {
  const rtc = state.rtc;
  if (!rtc) return;
  const record = rtc.get(transferId);
  if (!record) return;
  if (action === 'accept') {
    let handle = null;
    if (hasFileSystemAccess()) {
      try {
        handle = await window.showSaveFilePicker({ suggestedName: safeFileName(record.name) });
      } catch (error) {
        if (error && error.name === 'AbortError') {
          toast('已取消选择保存位置', 'info');
          return;
        }
        toast('无法使用文件保存对话框，将改为浏览器下载', 'warn');
      }
    }
    const accepted = await rtc.accept(transferId, { handle });
    if (!accepted) toast('接收失败，文件可能已经失效', 'error');
  } else if (action === 'reject') {
    rtc.reject(transferId);
  } else if (action === 'cancel') {
    rtc.cancel(transferId);
  }
}

function handleSelectedFiles(files) {
  const list = Array.from(files || []).filter((file) => file && typeof file.size === 'number');
  if (!list.length) return;
  if (!state.self) {
    toast('加入聊天后才能发送文件', 'warn');
    return;
  }
  if (!state.rtc || !state.rtc.supported) {
    toast('当前浏览器不支持 WebRTC，无法直传文件', 'error');
    return;
  }
  const maxBytes = getMaxFileBytes();
  const allowed = [];
  const rejected = [];
  for (const file of list) {
    if (file.size > maxBytes) rejected.push(file.name);
    else allowed.push(file);
  }
  if (rejected.length) {
    toast('超过 ' + formatBytes(maxBytes) + ' 上限，未发送：' + rejected.join('、'), 'error');
  }
  if (!allowed.length) return;
  const targets = getFileTargets();
  if (!targets.length) {
    toast('暂无其他在线成员，无法发送文件', 'warn');
    return;
  }
  for (const file of allowed) {
    for (const target of targets) state.rtc.createOffer(file, target);
  }
  if (allowed.some((file) => file.size > MEMORY_WARN_BYTES)) {
    toast('大文件在部分浏览器上接收时需要占用较多内存', 'warn');
  }
  if (allowed.length === 1 && targets.length === 1) {
    toast('已向 ' + targets[0].name + ' 发送文件报价', 'info');
  } else {
    toast('已发送 ' + allowed.length + ' 个文件报价（' + targets.length + ' 位接收者）', 'info');
  }
}

function onMessagesClick(event) {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const button = target.closest('button[data-file-action]');
  if (!button) return;
  const transferId = button.dataset.transferId;
  const action = button.dataset.fileAction;
  if (!transferId || !action) return;
  onFileAction(transferId, action).catch((error) => {
    toast('文件操作失败：' + describeError(error), 'error');
  });
}

// ---------- 在线列表抽屉 ----------

function togglePeople(open) {
  els.people.classList.toggle('open', !!open);
  els.btnPeople.setAttribute('aria-expanded', open ? 'true' : 'false');
  els.peopleBackdrop.hidden = !open;
}

// ---------- 改名与本地记录 ----------

function openRename() {
  if (!state.self) return;
  togglePeople(false);
  setText(els.renameError, '');
  els.renameInput.value = state.name || state.self.name || '';
  els.renameSubmit.disabled = false;
  if (typeof els.renameDialog.showModal === 'function') {
    els.renameDialog.showModal();
    requestAnimationFrame(() => els.renameInput.focus());
  } else {
    const next = window.prompt('新的昵称', els.renameInput.value);
    if (next) doRename(next);
  }
}

async function doRename(rawName) {
  const name = cleanName(rawName);
  if (name === state.name) {
    els.renameDialog.close();
    return;
  }
  els.renameSubmit.disabled = true;
  setText(els.renameError, '');
  try {
    await joinWithName(name);
    els.renameDialog.close();
    toast('昵称已更新', 'success');
  } catch (error) {
    setText(els.renameError, describeError(error));
  } finally {
    els.renameSubmit.disabled = false;
  }
}

async function clearLocalHistory() {
  const hasText = state.timeline.some((item) => item.kind === 'text');
  if (!hasText) {
    toast('本机没有文字记录可清空', 'info');
    return;
  }
  const confirmed = window.confirm('清空这个浏览器保存的文字聊天记录？只影响本机，不会撤回已经发出的消息。');
  if (!confirmed) return;
  try {
    await store.clearMessages();
  } catch (error) {
    toast('清空失败：' + describeError(error), 'error');
    return;
  }
  const now = Date.now();
  state.clearedAt = now;
  storeClearedAt(now);
  const keep = [];
  for (const item of state.timeline) {
    if (item.kind === 'text') state.items.delete(item.id);
    else keep.push(item);
  }
  state.timeline = keep;
  renderAll();
  toast('本地文字记录已清空', 'success');
}

// ---------- 本地历史 ----------

async function loadLocalHistory() {
  let messages = [];
  let files = [];
  try {
    const loaded = await Promise.all([store.loadMessages(), store.loadFiles()]);
    messages = loaded[0];
    files = loaded[1];
  } catch (error) {
    reportDbError(error);
    return;
  }
  const items = [];
  for (const raw of messages) {
    const item = normalizeMessage(raw);
    if (item) items.push(item);
  }
  for (const raw of files) {
    const item = normalizeFile(raw);
    if (!item) continue;
    if (isActiveFileStatus(item.status)) {
      item.status = 'failed';
      item.error = '页面刷新导致传输中断';
      store.saveFile(item).catch(reportDbError);
    }
    state.fileStatusPersisted.set(item.id, item.status);
    items.push(item);
  }
  items.sort(compareItems);
  for (const item of items) {
    if (state.items.has(item.id)) continue;
    state.items.set(item.id, item);
    state.timeline.push(item);
  }
  renderAll();
}

// ---------- 拖拽 ----------

function hasFileDrag(event) {
  const data = event.dataTransfer;
  if (!data) return false;
  if (data.types && typeof data.types.length === 'number') {
    for (let i = 0; i < data.types.length; i += 1) {
      if (data.types[i] === 'Files') return true;
    }
  }
  return false;
}

function showDropHint(visible) {
  els.dropHint.hidden = !visible;
}

function onWindowDragOver(event) {
  if (!hasFileDrag(event)) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  if (!els.app.hidden && event.target && els.app.contains(event.target)) showDropHint(true);
}

function onWindowDragLeave(event) {
  if (!event.relatedTarget) showDropHint(false);
}

function onWindowDrop(event) {
  if (!hasFileDrag(event)) return;
  event.preventDefault();
  showDropHint(false);
  if (els.app.hidden) return;
  if (!event.target || !els.app.contains(event.target)) return;
  const files = event.dataTransfer ? event.dataTransfer.files : null;
  if (files && files.length) handleSelectedFiles(files);
}

// ---------- 事件装配 ----------

function wireEvents() {
  els.gateForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (state.joining) return;
    setGateError('');
    state.joining = true;
    setGateBusy(true, '正在加入…');
    try {
      await joinWithName(els.gateName.value);
    } catch (error) {
      setGateError(describeError(error));
    } finally {
      state.joining = false;
      setGateBusy(false);
    }
  });

  els.composer.addEventListener('submit', onComposerSubmit);
  els.text.addEventListener('input', () => {
    autoGrowTextarea();
    updateCharCount();
  });
  els.text.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      if (typeof els.composer.requestSubmit === 'function') els.composer.requestSubmit();
    }
  });
  els.attach.addEventListener('click', () => els.fileInput.click());
  els.fileInput.addEventListener('change', () => {
    const files = Array.from(els.fileInput.files || []);
    els.fileInput.value = '';
    handleSelectedFiles(files);
  });
  els.target.addEventListener('change', () => {
    state.fileTarget = els.target.value;
  });
  els.btnRename.addEventListener('click', openRename);
  els.renameForm.addEventListener('submit', (event) => {
    event.preventDefault();
    doRename(els.renameInput.value).catch((error) => {
      setText(els.renameError, describeError(error));
    });
  });
  els.renameCancel.addEventListener('click', () => els.renameDialog.close());
  els.btnClear.addEventListener('click', clearLocalHistory);
  els.btnPeople.addEventListener('click', () => togglePeople(true));
  els.btnPeopleClose.addEventListener('click', () => togglePeople(false));
  els.peopleBackdrop.addEventListener('click', () => togglePeople(false));
  els.jump.addEventListener('click', () => {
    scrollToBottom(true);
    state.pendingNew = 0;
    updateJump();
  });
  els.messages.addEventListener('click', onMessagesClick);
  els.messages.addEventListener('scroll', () => {
    if (isNearBottom() && state.pendingNew) {
      state.pendingNew = 0;
      updateJump();
    }
  }, { passive: true });
  window.addEventListener('dragover', onWindowDragOver);
  window.addEventListener('dragleave', onWindowDragLeave);
  window.addEventListener('drop', onWindowDrop);
  window.addEventListener('online', () => {
    setConn('connecting', '网络已恢复，正在重连…');
    if (state.stream) state.stream.reconnectNow();
  });
  window.addEventListener('offline', () => {
    setConn('offline', '网络已断开，等待恢复…');
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && state.stream && !state.stream.isOpen) state.stream.reconnectNow();
  });
  window.addEventListener('pagehide', () => {
    if (state.rtc) state.rtc.cancelAll();
  });
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') togglePeople(false);
  });
  if (typeof window.matchMedia === 'function') {
    const query = window.matchMedia('(max-width: 800px)');
    if (typeof query.addEventListener === 'function') {
      query.addEventListener('change', (event) => {
        if (!event.matches) togglePeople(false);
      });
    }
  }
}

// ---------- 启动 ----------

async function boot() {
  wireEvents();
  remote = initRemote({
    canOpen: () => !!state.self,
    notify: (message, kind) => toast(message, kind),
  });
  createRtc();
  updateRoomTitle();
  els.text.maxLength = getMaxMessageChars();
  updateCharCount();
  await loadLocalHistory();
  renderPeople();
  buildFileTargets();

  if (!state.name) {
    setGateBusy(false);
    showGate();
    return;
  }

  els.gateName.value = state.name;
  setGateBusy(true, '正在连接…');
  try {
    const snapshot = await getState();
    if (snapshot.self) {
      applySnapshot(snapshot, { merge: true });
      enterChat();
      setConn('connecting', '正在建立实时消息连接…');
      startStream();
    } else {
      await joinWithName(state.name);
    }
  } catch (error) {
    setGateBusy(false);
    setGateError(describeError(error));
    showGate();
  }
}

boot().catch((error) => {
  console.error('[lan-chat] 初始化失败：', error);
  setGateBusy(false);
  setGateError('初始化失败：' + describeError(error));
  showGate();
});
