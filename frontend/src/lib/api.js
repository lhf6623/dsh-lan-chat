// Hub 聊天 API 与 SSE。只请求同源 /api/chat/*，不连接任何外部服务。
import { safeParseJson } from './util.js';

const BASE = '/api/chat';

const ERROR_MESSAGES = {
  'invalid-name': '昵称不合法，请换一个',
  'name-taken': '这个昵称已经有人用了，请换一个',
  'room-full': '房间已满，无法加入',
  'rate-limited': '操作太频繁，请稍后再试',
  'message-too-long': '消息太长，请删减后再发',
  'image-too-large': '这张图片太大，暂时无法作为图片消息发送',
  'message-too-large': '消息太大，无法发送',
  'empty-message': '消息不能为空',
  'signal-too-large': '信令数据过大',
  'forbidden': '服务器拒绝了请求',
  'not-found': '服务器接口不存在',
  'client-gone': '对方已离线',
  'delivery-failed': '对方已离线',
  'not-joined': '会话已失效，正在重新加入，请稍后再试',
  'bad-json': '请求格式不正确',
  'bad-signal': '信令数据不正确',
  'method-not-allowed': '服务器不接受这个请求',
  'internal': '服务器内部错误',
};

function request(path, options) {
  const opts = options || {};
  const init = {
    method: opts.method || 'GET',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: {},
  };
  if (opts.body !== undefined) {
    init.headers['content-type'] = 'application/json';
    init.body = JSON.stringify(opts.body);
  }
  if (opts.keepalive) init.keepalive = true;
  return fetch(BASE + path, init).then((response) => {
    const contentType = response.headers.get('content-type') || '';
    const parse = contentType.indexOf('application/json') >= 0 ? response.json().catch(() => null) : Promise.resolve(null);
    return parse.then((payload) => {
      if (!response.ok || (payload && payload.ok === false)) {
        const code = payload && typeof payload.error === 'string' ? payload.error : '';
        const error = new Error(code || 'HTTP ' + response.status);
        error.status = response.status;
        if (code) error.code = code;
        throw error;
      }
      return payload;
    });
  }).catch((error) => {
    if (error && error.status) throw error;
    const detail = error && error.message ? error.message : '网络错误';
    throw new Error('无法连接服务器（' + detail + '）');
  });
}

export function describeError(error) {
  if (!error) return '操作失败';
  const code = typeof error.code === 'string' ? error.code : '';
  if (code && ERROR_MESSAGES[code]) return ERROR_MESSAGES[code];
  const message = typeof error.message === 'string' ? error.message : String(error);
  if (ERROR_MESSAGES[message]) return ERROR_MESSAGES[message];
  if (message === 'Failed to fetch') return '无法连接服务器，请检查网络或服务状态';
  if (message.indexOf('HTTP ') === 0) return '服务器返回错误（' + message + '）';
  return message || '操作失败';
}

export function snapshotFrom(payload) {
  const source = payload && typeof payload === 'object' ? payload : {};
  const state = source.state && typeof source.state === 'object'
    ? source.state
    : source.snapshot && typeof source.snapshot === 'object'
      ? source.snapshot
      : source;
  const self = state.self && typeof state.self === 'object' ? state.self : null;
  const room = state.room && typeof state.room === 'object'
    ? state.room
    : typeof state.room === 'string'
      ? { name: state.room }
      : null;
  return {
    self,
    room,
    clients: Array.isArray(state.clients) ? state.clients : [],
    messages: Array.isArray(state.messages) ? state.messages : [],
    limits: state.limits && typeof state.limits === 'object' ? state.limits : {},
    ice: state.ice && typeof state.ice === 'object' ? state.ice : {},
  };
}

export function messageFrom(payload) {
  if (!payload || typeof payload !== 'object') return null;
  const message = payload.message && typeof payload.message === 'object' ? payload.message : payload;
  if (!message || typeof message.text !== 'string') return null;
  return message;
}

function errorText(payload) {
  const value = payload && typeof payload === 'object' ? payload.error : payload;
  if (typeof value === 'string' && value) return value;
  if (value && typeof value === 'object') {
    if (typeof value.message === 'string' && value.message) return value.message;
    if (typeof value.code === 'string' && value.code) return ERROR_MESSAGES[value.code] || value.code;
  }
  if (payload && typeof payload.message === 'string' && payload.message) return payload.message;
  return '服务器返回了一个错误';
}

export function getState() {
  return request('/state').then(snapshotFrom);
}

export function joinRoom(name) {
  return request('/join', { method: 'POST', body: { name } }).then(snapshotFrom);
}

export function sendText(text, imageName, caption) {
  const body = imageName ? { text, imageName } : { text };
  if (imageName && caption) body.caption = caption;
  return request('/send', { method: 'POST', body }).then((payload) => {
    if (!payload) return null;
    if (payload.message && typeof payload.message === 'object') return payload.message;
    if (payload.data && payload.data.message) return payload.data.message;
    return null;
  });
}

export function sendSignal(to, data, options) {
  const opts = options || {};
  return request('/signal', {
    method: 'POST',
    body: { to, data },
    keepalive: !!opts.keepalive,
  }).then((payload) => {
    if (payload && payload.ok === true && payload.delivered === false) {
      const error = new Error('delivery-failed');
      error.code = 'delivery-failed';
      throw error;
    }
    return payload;
  });
}

export class ChatStream {
  constructor(handlers) {
    this.handlers = handlers || {};
    this.source = null;
    this.timer = null;
    this.attempt = 0;
    this.stopped = true;
    this.status = 'idle';
  }

  get isOpen() {
    return !!this.source && this.source.readyState === 1;
  }

  start() {
    if (!this.stopped) return;
    this.stopped = false;
    this.connect();
  }

  stop() {
    this.stopped = true;
    this.clearTimer();
    this.closeSource();
    this.setStatus('idle');
  }

  reconnectNow() {
    if (this.stopped) return;
    this.clearTimer();
    this.attempt = 0;
    this.closeSource();
    this.connect();
  }

  clearTimer() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  closeSource() {
    if (!this.source) return;
    const source = this.source;
    this.source = null;
    try {
      source.close();
    } catch {
      // 已经关闭
    }
  }

  setStatus(status) {
    if (this.status === status) return;
    this.status = status;
    if (this.handlers.onStatus) this.handlers.onStatus(status);
  }

  connect() {
    if (this.stopped) return;
    this.setStatus('connecting');
    let source;
    try {
      source = new EventSource(BASE + '/events', { withCredentials: true });
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.source = source;
    source.onopen = () => {
      if (this.source !== source) return;
      this.attempt = 0;
      this.setStatus('online');
      if (this.handlers.onOpen) this.handlers.onOpen();
    };
    source.onmessage = (event) => {
      if (this.source !== source) return;
      const payload = safeParseJson(event.data);
      if (payload && typeof payload === 'object') this.dispatch(payload);
    };
    source.onerror = () => {
      if (this.source !== source) return;
      this.closeSource();
      this.setStatus('offline');
      this.scheduleReconnect();
    };
  }

  scheduleReconnect() {
    if (this.stopped || this.timer) return;
    this.attempt += 1;
    const step = Math.min(this.attempt, 6);
    const base = Math.min(30000, 1000 * Math.pow(2, step - 1));
    const wait = Math.round(base * (0.8 + Math.random() * 0.4));
    if (this.handlers.onRetry) this.handlers.onRetry(this.attempt, wait);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.connect();
    }, wait);
  }

  dispatch(payload) {
    const handlers = this.handlers;
    const type = typeof payload.type === 'string' ? payload.type : '';

    if (type === 'ready') {
      if (handlers.onReady) handlers.onReady(snapshotFrom(payload));
      return;
    }

    if (type === 'message') {
      const message = messageFrom(payload);
      if (message && handlers.onMessage) handlers.onMessage(message);
      return;
    }

    if (type === 'presence') {
      if (handlers.onPresence) handlers.onPresence(Array.isArray(payload.clients) ? payload.clients : null);
      return;
    }

    if (type === 'signal') {
      const signal = payload.signal && typeof payload.signal === 'object' ? payload.signal : payload;
      const from = signal.from;
      let fromId = '';
      let fromName = '';
      if (typeof from === 'string') fromId = from;
      else if (from && typeof from === 'object') {
        if (from.id != null) fromId = String(from.id);
        if (typeof from.name === 'string') fromName = from.name;
      }
      if (!fromId && signal.fromId != null) fromId = String(signal.fromId);
      let data = signal.data;
      if (typeof data === 'string') data = safeParseJson(data);
      if (fromId && data && typeof data === 'object' && typeof data.type === 'string') {
        if (handlers.onSignal) handlers.onSignal(fromId, data, fromName);
      }
      return;
    }

    if (type === 'room') {
      const room = payload.room && typeof payload.room === 'object' ? payload.room : null;
      if (handlers.onRoom) handlers.onRoom(room);
      return;
    }

    if (type === 'error') {
      if (handlers.onError) handlers.onError(errorText(payload));
      return;
    }

    // 宽容处理没有 type 字段的旧格式。
    if (payload.message && typeof payload.message === 'object') {
      const message = messageFrom(payload);
      if (message && handlers.onMessage) handlers.onMessage(message);
    } else if (Array.isArray(payload.clients)) {
      if (handlers.onPresence) handlers.onPresence(payload.clients);
    }
  }
}
