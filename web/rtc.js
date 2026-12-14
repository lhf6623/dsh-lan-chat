// 文件传输：优先 WebRTC DataChannel 直传；直连失败时自动退回 Hub 内存中转。
// 中转只占 Hub 内存、不写磁盘，并有大小上限和 TTL。
import { createId, downloadBlob, safeFileName } from './util.js';

const CHUNK_SIZE = 32 * 1024;
const HIGH_WATER = 1024 * 1024;
const LOW_WATER = 256 * 1024;
const CONNECT_TIMEOUT = 60000;
const FINISH_TIMEOUT = 60000;
const DISCONNECT_GRACE = 10000;
/** 单次点对点尝试的等待时间；超时后换一条新连接重试，再退回中转。 */
const P2P_ATTEMPT_MS = 12000;
/** 点对点最多尝试次数（首次 + 1 次重试）。 */
const P2P_MAX_ATTEMPTS = 2;
/** 重试前稍等，避开浏览器刚判定失败时的抖动。 */
const P2P_RETRY_DELAY = 400;
/** 重试仍失败后，同一对设备在此时段内直接走中转，避免每次传输都先等一轮失败。 */
const P2P_COOLDOWN_MS = 5 * 60 * 1000;
const RELAY_CHUNK = 1024 * 1024;
const RELAY_WAIT_MS = 5 * 60 * 1000;
const ACTIVE_STATUS = new Set(['offered', 'accepted', 'connecting', 'transferring', 'finishing']);

function isActive(status) {
  return ACTIVE_STATUS.has(status);
}

function asMessage(error) {
  if (!error) return '未知错误';
  if (typeof error === 'string') return error;
  if (typeof error.message === 'string' && error.message) return error.message;
  return String(error);
}

function sleep(milliseconds) {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

async function relayJson(response) {
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload || payload.ok === false) {
    const error = new Error((payload && typeof payload.error === 'string' && payload.error) || ('relay-http-' + response.status));
    error.status = response.status;
    throw error;
  }
  return payload;
}

async function createRelayFile(meta) {
  const response = await fetch('/api/files', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(meta),
  });
  const payload = await relayJson(response);
  return payload.file;
}

async function uploadRelayChunk(id, blob) {
  const response = await fetch('/api/files/' + encodeURIComponent(id) + '/chunk', {
    method: 'PUT',
    headers: { 'content-type': 'application/octet-stream' },
    body: blob,
  });
  return relayJson(response);
}

function deleteRelayFile(id) {
  return fetch('/api/files/' + encodeURIComponent(id), {
    method: 'DELETE',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  }).catch(() => {});
}

function relayDownloadUrl(id) {
  return '/api/files/' + encodeURIComponent(id);
}

export class FileTransferManager {
  constructor(options) {
    const opts = options || {};
    this.sendSignal = opts.sendSignal;
    this.getSelfId = opts.getSelfId || (() => '');
    this.getSelfName = opts.getSelfName || (() => '我');
    this.getPeerName = opts.getPeerName || (() => '同事');
    this.getMaxFileBytes = opts.getMaxFileBytes || (() => 64 * 1024 * 1024);
    this.getIceServers = opts.getIceServers || (() => []);
    this.onNew = opts.onNew || (() => {});
    this.onUpdate = opts.onUpdate || (() => {});
    this.onError = opts.onError || (() => {});
    this.onNotice = opts.onNotice || (() => {});
    this.forceRelay = opts.forceRelay === true;
    this.records = new Map();
    this.internals = new Map();
    this.p2pCooldowns = new Map();
  }

  get supported() {
    // 即使浏览器没有 WebRTC，也还能走 Hub 内存中转。
    return true;
  }

  iceServers() {
    try {
      const value = this.getIceServers();
      return Array.isArray(value) ? value : [];
    } catch {
      return [];
    }
  }

  get(transferId) {
    return this.records.get(transferId) || null;
  }

  createOffer(file, target) {
    if (!this.supported) {
      this.onError('当前浏览器不支持 WebRTC，无法直传文件');
      return null;
    }
    const transferId = createId('ft');
    const record = {
      id: transferId,
      at: Date.now(),
      direction: 'out',
      peerId: String(target.id),
      peerName: String(target.name == null ? '同事' : target.name),
      fromId: String(this.getSelfId() == null ? '' : this.getSelfId()),
      fromName: String(this.getSelfName() == null ? '我' : this.getSelfName()),
      name: safeFileName(file.name),
      size: file.size,
      mime: file.type || 'application/octet-stream',
      transport: 'p2p',
      status: 'offered',
      transferred: 0,
      speed: 0,
      saved: '',
      error: '',
    };
    this.records.set(transferId, record);
    this.internals.set(transferId, {
      role: 'sender',
      file,
      canceled: false,
      attempt: 0,
      opened: false,
      retrying: false,
      retryTimer: null,
      pendingIce: [],
      chunks: null,
      queue: null,
      relayStarted: false,
      relayId: null,
      fallbackTimer: null,
    });
    this.emitNew(record);
    this.sendSignal(record.peerId, {
      type: 'file-offer',
      transferId,
      name: record.name,
      size: record.size,
      mime: record.mime,
    }).catch((error) => {
      this.fail(transferId, '发送文件报价失败：' + asMessage(error));
    });
    return record;
  }

  receiveOffer(fromId, transferId, data, fromName) {
    const size = Number(data.size);
    if (!Number.isFinite(size) || size < 0) return;
    const maxBytes = Number(this.getMaxFileBytes());
    if (Number.isFinite(maxBytes) && maxBytes > 0 && size > maxBytes) {
      this.sendSignal(fromId, { type: 'file-reject', transferId }).catch(() => {});
      this.onError('收到的文件超过大小上限，已自动拒绝');
      return;
    }
    const peerName = String(fromName || this.getPeerName(fromId) || '同事');
    const record = {
      id: transferId,
      at: Date.now(),
      direction: 'in',
      peerId: String(fromId),
      peerName,
      fromId: String(fromId),
      fromName: peerName,
      name: safeFileName(data.name),
      size,
      mime: typeof data.mime === 'string' && data.mime ? data.mime.slice(0, 200) : 'application/octet-stream',
      transport: 'p2p',
      status: 'offered',
      transferred: 0,
      speed: 0,
      saved: '',
      error: '',
    };
    this.records.set(transferId, record);
    this.internals.set(transferId, {
      role: 'receiver',
      handle: null,
      writable: null,
      attempt: -1,
      opened: false,
      waitingRetry: false,
      chunks: [],
      received: 0,
      finishing: false,
      canceled: false,
      pendingIce: [],
      queue: Promise.resolve(),
      relayStarted: false,
      relayPending: false,
      relayId: null,
    });
    this.emitNew(record);
  }

  async accept(transferId, options) {
    const record = this.records.get(transferId);
    const internals = this.internals.get(transferId);
    if (!record || record.direction !== 'in' || record.status !== 'offered' || !internals) return false;
    const opts = options || {};
    internals.handle = opts.handle || null;
    record.status = 'accepted';
    record.error = '';
    record.speed = 0;
    this.touch(record, true);
    this.armTimer(transferId, CONNECT_TIMEOUT, '等待发送方建立 P2P 连接超时');
    try {
      await this.sendSignal(record.peerId, { type: 'file-accept', transferId });
    } catch (error) {
      this.fail(transferId, '发送接收确认失败：' + asMessage(error));
      return false;
    }
    return true;
  }

  reject(transferId) {
    const record = this.records.get(transferId);
    if (!record || record.direction !== 'in' || !isActive(record.status)) return;
    this.sendSignal(record.peerId, { type: 'file-reject', transferId }).catch(() => {});
    record.status = 'rejected';
    record.error = '';
    record.speed = 0;
    this.touch(record, true);
    this.cleanup(transferId, true);
  }

  cancel(transferId) {
    const record = this.records.get(transferId);
    if (!record || !isActive(record.status)) return;
    this.sendSignal(record.peerId, { type: 'file-cancel', transferId }).catch(() => {});
    record.status = 'canceled';
    record.error = '';
    record.speed = 0;
    this.touch(record, true);
    this.cleanup(transferId, true);
  }

  cancelAll() {
    for (const transferId of Array.from(this.records.keys())) {
      const record = this.records.get(transferId);
      if (record && isActive(record.status)) this.cancel(transferId);
    }
  }

  handleSignal(fromId, data, fromName) {
    if (!fromId || !data || typeof data !== 'object') return;
    const type = typeof data.type === 'string' ? data.type : '';
    const transferId = typeof data.transferId === 'string' ? data.transferId : '';
    if (!type || !transferId) return;

    if (type === 'file-offer') {
      if (!this.records.has(transferId)) this.receiveOffer(fromId, transferId, data, fromName);
      return;
    }

    const record = this.records.get(transferId);
    if (!record) return;
    if (record.peerId && record.peerId !== fromId) return;

    if (type === 'file-accept') {
      this.handleAccept(record);
    } else if (type === 'file-relay') {
      this.handleRelaySignal(record, data).catch((error) => {
        this.fail(transferId, '服务器中转接收失败：' + asMessage(error));
      });
    } else if (type === 'file-reject') {
      if (record.direction === 'out' && isActive(record.status)) {
        record.status = 'rejected';
        record.error = '对方拒绝了文件';
        record.speed = 0;
        this.touch(record, true);
        this.cleanup(transferId, true);
      }
    } else if (type === 'file-cancel') {
      if (isActive(record.status)) {
        record.status = 'canceled';
        record.error = '对方已取消';
        record.speed = 0;
        this.touch(record, true);
        this.cleanup(transferId, true);
      }
    } else if (type === 'file-complete') {
      if (record.direction === 'out' && isActive(record.status)) {
        record.status = 'completed';
        record.transferred = record.size;
        record.speed = 0;
        record.error = '';
        this.touch(record, true);
        this.cleanup(transferId, false);
      }
    } else if (type === 'webrtc-offer') {
      this.handleOffer(transferId, data.sdp || data.offer || data.description, data.attempt).catch((error) => {
        this.fail(transferId, '建立 P2P 连接失败：' + asMessage(error));
      });
    } else if (type === 'p2p-retry') {
      // 接收端先发现直连失败时，通知发送端立即重试，不用等满一个超时周期。
      const state = this.internals.get(transferId);
      if (state && Number.isInteger(data.attempt) && data.attempt !== state.attempt) return;
      this.retryOrFallback(transferId, '对方报告直连失败');
    } else if (type === 'webrtc-answer') {
      this.handleAnswer(transferId, data.sdp || data.answer || data.description, data.attempt).catch((error) => {
        this.fail(transferId, '建立 P2P 连接失败：' + asMessage(error));
      });
    } else if (type === 'webrtc-ice') {
      this.handleIce(transferId, data.candidate, data.attempt).catch(() => {});
    }
  }

  handleAccept(record) {
    if (record.direction !== 'out') return;
    const internals = this.internals.get(record.id);
    if (!internals || internals.started) return;
    if (record.status !== 'offered') return;
    record.status = 'accepted';
    record.error = '';
    this.touch(record, true);
    internals.started = true;
    this.startSender(record.id).catch((error) => {
      this.retryOrFallback(record.id, '建立连接失败：' + asMessage(error));
    });
  }

  async startSender(transferId) {
    const record = this.records.get(transferId);
    const internals = this.internals.get(transferId);
    if (!record || !internals || internals.canceled) return;
    if (this.forceRelay) {
      this.fallbackToRelay(transferId, 'forced');
      return;
    }
    const cooldownUntil = this.p2pCooldowns.get(record.peerId) || 0;
    if (Date.now() < cooldownUntil) {
      this.fallbackToRelay(transferId, 'cooldown');
      return;
    }
    internals.attempt = 0;
    internals.opened = false;
    this.createSenderPeer(transferId);
    await this.sendOffer(transferId);
  }

  createSenderPeer(transferId) {
    const record = this.records.get(transferId);
    const internals = this.internals.get(transferId);
    if (!record || !internals || internals.canceled) return null;
    const pc = new RTCPeerConnection({ iceServers: this.iceServers() });
    internals.pc = pc;
    const channel = pc.createDataChannel('lan-file', { ordered: true });
    channel.binaryType = 'arraybuffer';
    channel.bufferedAmountLowThreshold = LOW_WATER;
    internals.dc = channel;
    channel.onopen = () => {
      if (internals.canceled) return;
      internals.opened = true;
      this.p2pCooldowns.delete(record.peerId);
      this.clearTimer(internals);
      this.clearFallbackTimer(internals);
      record.status = 'transferring';
      record.error = '';
      this.touch(record, true);
      this.sendFile(transferId).catch((error) => {
        if (!internals.canceled) this.fail(transferId, '发送失败：' + asMessage(error));
      });
    };
    channel.onclose = () => this.onChannelClosed(transferId);
    channel.onerror = () => {};
    pc.onicecandidate = (event) => {
      if (!event.candidate) return;
      const candidate = typeof event.candidate.toJSON === 'function' ? event.candidate.toJSON() : event.candidate;
      this.sendSignal(record.peerId, { type: 'webrtc-ice', transferId, attempt: internals.attempt, candidate }).catch(() => {});
    };
    pc.onconnectionstatechange = () => this.onConnectionState(transferId);
    return pc;
  }

  async sendOffer(transferId) {
    const record = this.records.get(transferId);
    const internals = this.internals.get(transferId);
    if (!record || !internals || !internals.pc || internals.canceled) return;
    this.armFallbackTimer(transferId, P2P_ATTEMPT_MS);
    const offer = await internals.pc.createOffer();
    await internals.pc.setLocalDescription(offer);
    await this.sendSignal(record.peerId, {
      type: 'webrtc-offer',
      transferId,
      attempt: internals.attempt,
      sdp: { type: 'offer', sdp: internals.pc.localDescription.sdp },
    });
  }

  /** 直连失败时先换一条全新的连接重试一次；仍失败才退回中转。 */
  retryOrFallback(transferId, reason) {
    const record = this.records.get(transferId);
    const internals = this.internals.get(transferId);
    if (!record || !internals || record.direction !== 'out') return;
    if (!isActive(record.status) || internals.relayStarted || internals.retrying) return;
    if (record.status === 'finishing' || record.transferred >= record.size) return;
    const canRetry = !internals.opened
      && record.transferred === 0
      && !internals.canceled
      && internals.attempt + 1 < P2P_MAX_ATTEMPTS;
    if (!canRetry) {
      this.fallbackToRelay(transferId, reason);
      return;
    }
    internals.retrying = true;
    this.clearFallbackTimer(internals);
    const nextAttempt = internals.attempt + 1;
    this.onNotice('点对点直连失败，正在自动重试…');
    if (internals.retryTimer) clearTimeout(internals.retryTimer);
    internals.retryTimer = setTimeout(() => {
      internals.retryTimer = null;
      const current = this.records.get(transferId);
      const state = this.internals.get(transferId);
      if (!current || !state || state.canceled || !isActive(current.status) || state.relayStarted) return;
      // 换一条全新的 PeerConnection（等价于手动再发一次），而不是只做 ICE 重启。
      this.closePc(state);
      state.opened = false;
      state.attempt = nextAttempt;
      state.retrying = false;
      try {
        if (!this.createSenderPeer(transferId)) return;
      } catch (error) {
        this.fallbackToRelay(transferId, '建立连接失败：' + asMessage(error));
        return;
      }
      this.sendOffer(transferId).catch((error) => {
        this.fallbackToRelay(transferId, '建立连接失败：' + asMessage(error));
      });
    }, P2P_RETRY_DELAY);
  }

  async sendFile(transferId) {
    const record = this.records.get(transferId);
    const internals = this.internals.get(transferId);
    if (!record || !internals || !internals.file) throw new Error('文件已不可用');
    const channel = internals.dc;
    if (!channel || channel.readyState !== 'open') throw new Error('数据通道没有打开');

    channel.send(JSON.stringify({
      type: 'meta',
      transferId,
      name: record.name,
      size: record.size,
      mime: record.mime,
    }));

    let offset = 0;
    let tickAt = performance.now();
    let tickBytes = 0;
    while (offset < record.size) {
      if (internals.canceled) return;
      if (channel.readyState !== 'open') throw new Error('数据通道已关闭');
      if (channel.bufferedAmount > HIGH_WATER) {
        await this.waitForDrain(channel, internals);
        if (internals.canceled) return;
        if (channel.readyState !== 'open') throw new Error('数据通道已关闭');
        tickAt = performance.now();
        tickBytes = offset;
      }
      const end = Math.min(offset + CHUNK_SIZE, record.size);
      const buffer = await internals.file.slice(offset, end).arrayBuffer();
      if (internals.canceled) return;
      if (channel.readyState !== 'open') throw new Error('数据通道已关闭');
      channel.send(buffer);
      offset += buffer.byteLength;
      record.transferred = offset;
      const now = performance.now();
      if (now - tickAt >= 250) {
        record.speed = Math.max(0, ((offset - tickBytes) * 1000) / (now - tickAt));
        tickAt = now;
        tickBytes = offset;
      }
      this.touch(record);
    }
    if (internals.canceled) return;
    channel.send(JSON.stringify({ type: 'done', transferId }));
    record.status = 'finishing';
    record.transferred = record.size;
    record.speed = 0;
    this.touch(record, true);
    this.armTimer(transferId, FINISH_TIMEOUT, '等待对方保存文件超时');
  }

  /** P2P 失败/超时后切到 Hub 内存中转。 */
  fallbackToRelay(transferId, reason) {
    const record = this.records.get(transferId);
    const internals = this.internals.get(transferId);
    if (!record || !internals || record.direction !== 'out' || !isActive(record.status) || internals.relayStarted) return;
    if (reason !== 'forced' && reason !== 'cooldown' && internals.attempt > 0 && record.transferred === 0) {
      this.p2pCooldowns.set(record.peerId, Date.now() + P2P_COOLDOWN_MS);
    }
    internals.relayStarted = true;
    internals.retrying = false;
    this.clearTimer(internals);
    this.clearFallbackTimer(internals);
    if (internals.retryTimer) {
      clearTimeout(internals.retryTimer);
      internals.retryTimer = null;
    }
    this.closePc(internals);
    record.transport = 'relay';
    record.transferred = 0;
    record.speed = 0;
    record.error = '';
    record.status = 'transferring';
    this.touch(record, true);
    this.onNotice(reason === 'cooldown'
      ? '这台设备直连不稳定，已改用服务器中转（不落盘）'
      : 'P2P 直连失败，已改用服务器中转（不落盘）');
    this.startRelay(transferId).catch((error) => {
      this.fail(transferId, '服务器中转失败：' + asMessage(error));
    });
  }

  async startRelay(transferId) {
    const record = this.records.get(transferId);
    const internals = this.internals.get(transferId);
    if (!record || !internals || !internals.file) throw new Error('文件已不可用');
    const created = await createRelayFile({
      name: record.name,
      size: record.size,
      mime: record.mime,
    });
    if (internals.canceled) {
      deleteRelayFile(created.id).catch(() => {});
      return;
    }
    internals.relayId = created.id;
    await this.sendSignal(record.peerId, {
      type: 'file-relay',
      transferId,
      relayId: created.id,
      name: record.name,
      size: record.size,
      mime: record.mime,
    });
    this.armTimer(transferId, RELAY_WAIT_MS, '服务器中转超时');
    let offset = 0;
    let tickAt = performance.now();
    let tickBytes = 0;
    while (offset < record.size) {
      if (internals.canceled) return;
      const end = Math.min(offset + RELAY_CHUNK, record.size);
      await uploadRelayChunk(created.id, internals.file.slice(offset, end));
      offset = end;
      record.transferred = offset;
      const now = performance.now();
      if (now - tickAt >= 250) {
        record.speed = Math.max(0, ((offset - tickBytes) * 1000) / (now - tickAt));
        tickAt = now;
        tickBytes = offset;
      }
      this.touch(record);
    }
    if (internals.canceled) return;
    record.status = 'finishing';
    record.transferred = record.size;
    record.speed = 0;
    this.touch(record, true);
    this.armTimer(transferId, RELAY_WAIT_MS, '等待对方保存文件超时');
  }

  /** 接收端在 P2P 失败后先保持等待，收到 file-relay 信令再下载。 */
  prepareRelayReceiver(transferId) {
    const record = this.records.get(transferId);
    const internals = this.internals.get(transferId);
    if (!record || !internals || record.direction !== 'in' || !isActive(record.status)) return;
    if (internals.relayStarted || internals.relayPending) return;
    internals.relayPending = true;
    this.clearTimer(internals);
    this.clearFallbackTimer(internals);
    this.closePc(internals);
    record.transport = 'relay';
    record.status = 'transferring';
    record.transferred = 0;
    record.speed = 0;
    this.touch(record, true);
    this.onNotice('P2P 直连失败，等待服务器中转…');
    this.armTimer(transferId, RELAY_WAIT_MS, '等待服务器中转超时');
  }

  async handleRelaySignal(record, data) {
    const internals = this.internals.get(record.id);
    if (!record || !internals || record.direction !== 'in') return;
    const relayId = typeof data.relayId === 'string' ? data.relayId : '';
    if (!relayId) throw new Error('missing relay id');
    internals.relayId = relayId;
    internals.relayStarted = true;
    internals.relayPending = false;
    this.clearTimer(internals);
    this.clearFallbackTimer(internals);
    this.closePc(internals);
    if (internals.writable) {
      try { Promise.resolve(internals.writable.abort()).catch(() => {}); } catch { /* 忽略 */ }
    }
    internals.writable = null;
    internals.received = 0;
    internals.chunks = [];
    internals.finishing = false;
    record.transport = 'relay';
    record.status = 'transferring';
    record.transferred = 0;
    record.speed = 0;
    record.error = '';
    this.touch(record, true);
    this.onNotice('正在通过服务器中转接收（不落盘）');
    this.armTimer(record.id, RELAY_WAIT_MS, '服务器中转接收超时');
    await this.downloadRelay(record, internals);
  }

  async downloadRelay(record, internals) {
    const deadline = Date.now() + RELAY_WAIT_MS;
    let response = null;
    while (Date.now() < deadline) {
      if (internals.canceled) return;
      response = await fetch(relayDownloadUrl(internals.relayId), { cache: 'no-store' });
      if (response.status === 409) {
        await sleep(400);
        continue;
      }
      if (!response.ok) throw new Error('relay-download-' + response.status);
      break;
    }
    if (!response || !response.ok) throw new Error('relay-timeout');
    if (response.body && typeof response.body.getReader === 'function') {
      const reader = response.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (internals.canceled) return;
        await this.receiveData(record.id, value);
      }
    } else {
      const buffer = await response.arrayBuffer();
      if (internals.canceled) return;
      await this.receiveData(record.id, buffer);
    }
    if (internals.canceled) return;
    await this.finalizeReceiver(record.id);
  }

  armFallbackTimer(transferId, milliseconds) {
    const internals = this.internals.get(transferId);
    if (!internals) return;
    this.clearFallbackTimer(internals);
    internals.fallbackTimer = setTimeout(() => {
      const record = this.records.get(transferId);
      if (record && isActive(record.status) && !internals.relayStarted) {
        this.retryOrFallback(transferId, 'P2P 连接超时');
      }
    }, milliseconds);
  }

  clearFallbackTimer(internals) {
    if (!internals) return;
    if (internals.fallbackTimer) clearTimeout(internals.fallbackTimer);
    internals.fallbackTimer = null;
  }

  /** 关闭 PeerConnection/DataChannel，并摘掉回调，避免关闭事件反过来触发重试。 */
  closePc(internals) {
    if (!internals) return;
    const pc = internals.pc;
    const channel = internals.dc;
    internals.pc = null;
    internals.dc = null;
    if (pc) {
      pc.onicecandidate = null;
      pc.onconnectionstatechange = null;
      pc.ondatachannel = null;
    }
    if (channel) {
      channel.onopen = null;
      channel.onclose = null;
      channel.onmessage = null;
      channel.onerror = null;
    }
    try { if (channel) channel.close(); } catch { /* 已关闭 */ }
    try { if (pc) pc.close(); } catch { /* 已关闭 */ }
  }

  waitForDrain(channel, internals) {
    return new Promise((resolve, reject) => {
      if (channel.readyState !== 'open') {
        reject(new Error('数据通道已关闭'));
        return;
      }
      let settled = false;
      let timer = null;
      let poll = null;
      const cleanup = () => {
        if (timer) clearTimeout(timer);
        if (poll) clearInterval(poll);
        channel.removeEventListener('bufferedamountlow', onLow);
        channel.removeEventListener('close', onClose);
      };
      const settle = (fn, value) => {
        if (settled) return;
        settled = true;
        cleanup();
        fn(value);
      };
      const onLow = () => settle(resolve);
      const onClose = () => settle(reject, new Error('数据通道已关闭'));
      channel.addEventListener('bufferedamountlow', onLow);
      channel.addEventListener('close', onClose);
      poll = setInterval(() => {
        if (settled) return;
        if (internals.canceled || channel.readyState !== 'open') settle(reject, new Error('数据通道已关闭'));
        else if (channel.bufferedAmount <= LOW_WATER) settle(resolve);
      }, 80);
      timer = setTimeout(() => settle(resolve), 5000);
    });
  }

  async handleOffer(transferId, sdp, attemptValue) {
    const record = this.records.get(transferId);
    const internals = this.internals.get(transferId);
    if (!record || !internals || record.direction !== 'in') return;
    if (record.status !== 'accepted' && record.status !== 'transferring') return;
    if (internals.relayStarted || internals.relayPending || internals.finishing) return;
    const attempt = Number.isInteger(attemptValue) ? attemptValue : 0;
    // 重复的旧 offer 忽略；更大的 attempt 表示发送方在做直连重试。
    if (internals.pc && attempt <= internals.attempt) return;
    const description = sdp && typeof sdp === 'object' ? sdp : { type: 'offer', sdp: typeof sdp === 'string' ? sdp : '' };
    if (typeof description.sdp !== 'string' || !description.sdp) return;

    if (internals.pc && attempt > internals.attempt) {
      // 发送方换了一条全新连接重试，接收端也重新建一条，效果等同手动再发一次。
      this.closePc(internals);
      internals.opened = false;
      internals.received = 0;
      if (Array.isArray(internals.chunks)) internals.chunks = [];
    }
    internals.attempt = attempt;
    internals.waitingRetry = false;
    this.armTimer(transferId, CONNECT_TIMEOUT, '等待发送方建立 P2P 连接超时');

    let pc = internals.pc;
    if (!pc || pc.connectionState === 'closed') {
      pc = new RTCPeerConnection({ iceServers: this.iceServers() });
      internals.pc = pc;
      pc.ondatachannel = (event) => this.setupReceiverChannel(transferId, event.channel);
      pc.onicecandidate = (event) => {
        if (!event.candidate) return;
        const candidate = typeof event.candidate.toJSON === 'function' ? event.candidate.toJSON() : event.candidate;
        this.sendSignal(record.peerId, { type: 'webrtc-ice', transferId, attempt: internals.attempt, candidate }).catch(() => {});
      };
      pc.onconnectionstatechange = () => this.onConnectionState(transferId);
    }

    await pc.setRemoteDescription({ type: 'offer', sdp: description.sdp });
    await this.flushIce(internals);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await this.sendSignal(record.peerId, {
      type: 'webrtc-answer',
      transferId,
      attempt,
      sdp: { type: 'answer', sdp: pc.localDescription.sdp },
    });
  }

  async handleAnswer(transferId, sdp, attemptValue) {
    const record = this.records.get(transferId);
    const internals = this.internals.get(transferId);
    if (!record || !internals || record.direction !== 'out' || !internals.pc) return;
    if (Number.isInteger(attemptValue) && attemptValue !== internals.attempt) return;
    const description = sdp && typeof sdp === 'object' ? sdp : { type: 'answer', sdp: typeof sdp === 'string' ? sdp : '' };
    if (typeof description.sdp !== 'string' || !description.sdp) return;
    if (internals.pc.signalingState === 'stable') return;
    await internals.pc.setRemoteDescription({ type: 'answer', sdp: description.sdp });
    await this.flushIce(internals);
  }

  async handleIce(transferId, candidate, attemptValue) {
    const internals = this.internals.get(transferId);
    if (!internals || !candidate || typeof candidate !== 'object') return;
    if (typeof candidate.candidate !== 'string') return;
    const attempt = Number.isInteger(attemptValue) ? attemptValue : null;
    if (!internals.pc) {
      internals.pendingIce.push({ candidate, attempt });
      return;
    }
    if (attempt != null && attempt !== internals.attempt) {
      // 下一轮直连的候选先存着，等对应的 offer 到达后再加。
      if (attempt > internals.attempt) internals.pendingIce.push({ candidate, attempt });
      return;
    }
    if (!internals.pc.remoteDescription) {
      internals.pendingIce.push({ candidate, attempt });
      return;
    }
    try {
      await internals.pc.addIceCandidate(candidate);
    } catch {
      // 单个候选失败不影响其它候选
    }
  }

  async flushIce(internals) {
    if (!internals || !internals.pc) return;
    const pending = internals.pendingIce.splice(0);
    for (const entry of pending) {
      const queued = entry && typeof entry === 'object' && entry.candidate && typeof entry.candidate === 'object' ? entry : null;
      const candidate = queued ? queued.candidate : entry;
      const attempt = queued && Number.isInteger(queued.attempt) ? queued.attempt : null;
      if (attempt != null && attempt !== internals.attempt) continue;
      try {
        await internals.pc.addIceCandidate(candidate);
      } catch {
        // 忽略过期候选
      }
    }
  }

  setupReceiverChannel(transferId, channel) {
    const record = this.records.get(transferId);
    const internals = this.internals.get(transferId);
    if (!record || !internals) return;
    internals.dc = channel;
    channel.binaryType = 'arraybuffer';
    channel.onopen = () => {
      if (internals.canceled) return;
      internals.opened = true;
      this.clearTimer(internals);
      record.status = 'transferring';
      record.error = '';
      this.touch(record, true);
    };
    channel.onmessage = (event) => {
      if (internals.finishing || internals.canceled) return;
      internals.queue = internals.queue
        .then(() => this.receiveData(transferId, event.data))
        .catch((error) => {
          this.fail(transferId, '接收文件失败：' + asMessage(error));
        });
    };
    channel.onclose = () => this.onChannelClosed(transferId);
  }

  async receiveData(transferId, data) {
    const record = this.records.get(transferId);
    const internals = this.internals.get(transferId);
    if (!record || !internals || internals.canceled || internals.finishing) return;

    if (typeof data === 'string') {
      let message = null;
      try {
        message = JSON.parse(data);
      } catch {
        return;
      }
      if (!message || typeof message !== 'object') return;
      if (message.type === 'meta') {
        const size = Number(message.size);
        const maxBytes = Number(this.getMaxFileBytes());
        if (Number.isFinite(size) && Number.isFinite(maxBytes) && maxBytes > 0 && size > maxBytes) {
          this.fail(transferId, '文件超过大小上限');
          return;
        }
        if (Number.isFinite(size) && size >= 0) record.size = size;
      } else if (message.type === 'done') {
        await this.finalizeReceiver(transferId);
      } else if (message.type === 'cancel') {
        this.cancel(transferId);
      }
      return;
    }

    let buffer = null;
    if (data instanceof ArrayBuffer) buffer = data;
    else if (ArrayBuffer.isView(data)) buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
    else if (data && typeof data.arrayBuffer === 'function') buffer = await data.arrayBuffer();
    if (!buffer || !buffer.byteLength) return;

    if (!internals.writable && internals.handle) {
      try {
        internals.writable = await internals.handle.createWritable();
      } catch {
        internals.handle = null;
        internals.writable = null;
        this.onError('无法写入所选保存位置，已改为浏览器下载');
      }
    }
    if (internals.writable) await internals.writable.write(new Uint8Array(buffer));
    else internals.chunks.push(buffer);

    internals.received += buffer.byteLength;
    record.transferred = Math.min(internals.received, record.size);
    if (internals.received > record.size) {
      this.fail(transferId, '接收到的数据超过文件大小');
      return;
    }
    this.touch(record);
  }

  async finalizeReceiver(transferId) {
    const record = this.records.get(transferId);
    const internals = this.internals.get(transferId);
    if (!record || !internals || internals.finishing) return;
    internals.finishing = true;
    if (internals.received !== record.size) {
      this.fail(transferId, `接收到的字节数与文件大小不一致（${internals.received}/${record.size}）`);
      return;
    }
    let saved = 'download';
    try {
      if (internals.writable) {
        await internals.writable.close();
        internals.writable = null;
        saved = 'fs';
      } else {
        const blob = new Blob(internals.chunks, { type: record.mime });
        internals.chunks = [];
        downloadBlob(blob, record.name);
        saved = 'download';
      }
    } catch (error) {
      this.fail(transferId, '保存文件失败：' + asMessage(error));
      return;
    }
    record.status = 'completed';
    record.transferred = record.size;
    record.speed = 0;
    record.error = '';
    record.saved = saved;
    this.touch(record, true);
    this.sendSignal(record.peerId, { type: 'file-complete', transferId }).catch(() => {});
    this.cleanup(transferId, false);
  }

  onChannelClosed(transferId) {
    const record = this.records.get(transferId);
    const internals = this.internals.get(transferId);
    if (!record) return;
    if (record.direction === 'out' && record.transferred >= record.size) {
      if (record.status === 'transferring') {
        record.status = 'finishing';
        this.touch(record, true);
        this.armTimer(transferId, FINISH_TIMEOUT, '等待对方保存文件超时');
      }
      return;
    }
    if (internals && internals.finishing) return;
    if (internals && (internals.relayStarted || internals.relayPending)) return;
    if (!isActive(record.status)) return;
    if (record.direction === 'out') this.retryOrFallback(transferId, '数据通道已关闭');
    else this.waitRelayOrRetry(transferId);
  }

  onConnectionState(transferId) {
    const record = this.records.get(transferId);
    const internals = this.internals.get(transferId);
    if (!record || !internals || !internals.pc || !isActive(record.status)) return;
    if (internals.relayStarted || internals.relayPending) return;
    const state = internals.pc.connectionState;
    if (state === 'connected') {
      this.clearTimer(internals);
      this.clearFallbackTimer(internals);
      if (internals.disconnectTimer) {
        clearTimeout(internals.disconnectTimer);
        internals.disconnectTimer = null;
      }
    } else if (state === 'failed' || state === 'closed') {
      if (record.transferred >= record.size && record.status === 'finishing') return;
      if (record.direction === 'out') this.retryOrFallback(transferId, state === 'closed' ? 'P2P 连接已关闭' : 'P2P 连接失败');
      else this.waitRelayOrRetry(transferId);
    } else if (state === 'disconnected' && !internals.disconnectTimer) {
      internals.disconnectTimer = setTimeout(() => {
        const current = this.records.get(transferId);
        if (current && isActive(current.status)) {
          if (record.direction === 'out') this.retryOrFallback(transferId, 'P2P 连接中断');
          else this.waitRelayOrRetry(transferId);
        }
      }, DISCONNECT_GRACE);
    }
  }

  /** 接收端：直连失败先等发送方重试，等不到再转服务器中转。 */
  waitRelayOrRetry(transferId) {
    const record = this.records.get(transferId);
    const internals = this.internals.get(transferId);
    if (!record || !internals || record.direction !== 'in' || !isActive(record.status)) return;
    if (internals.relayStarted || internals.relayPending || internals.finishing) return;
    if (internals.received > 0 || internals.opened) {
      this.prepareRelayReceiver(transferId);
      return;
    }
    if (internals.waitingRetry) return;
    internals.waitingRetry = true;
    this.onNotice('点对点直连失败，正在等待重试…');
    this.sendSignal(record.peerId, { type: 'p2p-retry', transferId, attempt: internals.attempt }).catch(() => {});
  }

  armTimer(transferId, milliseconds, message) {
    const internals = this.internals.get(transferId);
    if (!internals) return;
    this.clearTimer(internals);
    internals.timer = setTimeout(() => {
      const record = this.records.get(transferId);
      if (record && isActive(record.status)) this.fail(transferId, message);
    }, milliseconds);
  }

  clearTimer(internals) {
    if (!internals) return;
    if (internals.timer) {
      clearTimeout(internals.timer);
      internals.timer = null;
    }
  }

  fail(transferId, message) {
    const record = this.records.get(transferId);
    const internals = this.internals.get(transferId);
    if (!record || !isActive(record.status)) return;
    record.status = 'failed';
    record.error = String(message || '传输失败');
    record.speed = 0;
    this.touch(record, true);
    if (internals) this.sendSignal(record.peerId, { type: 'file-cancel', transferId }).catch(() => {});
    this.cleanup(transferId, true);
  }

  cleanup(transferId, abortWrite) {
    const internals = this.internals.get(transferId);
    if (!internals) return;
    internals.canceled = true;
    this.clearTimer(internals);
    this.clearFallbackTimer(internals);
    if (internals.retryTimer) {
      clearTimeout(internals.retryTimer);
      internals.retryTimer = null;
    }
    if (internals.disconnectTimer) {
      clearTimeout(internals.disconnectTimer);
      internals.disconnectTimer = null;
    }
    this.closePc(internals);
    if (abortWrite && internals.writable) {
      try {
        Promise.resolve(internals.writable.abort()).catch(() => {});
      } catch {
        // 忽略
      }
    }
    internals.writable = null;
    if (Array.isArray(internals.chunks)) internals.chunks.length = 0;
    if (internals.role === 'sender' && internals.relayId) deleteRelayFile(internals.relayId).catch(() => {});
    this.internals.delete(transferId);
  }

  emitNew(record) {
    record.lastEmitAt = Date.now();
    this.onNew(Object.assign({}, record));
  }

  touch(record, force) {
    const now = Date.now();
    if (!force && now - (record.lastEmitAt || 0) < 120) return;
    record.lastEmitAt = now;
    this.onUpdate(Object.assign({}, record));
  }
}
