// FileTransferManager core: offer/receive bookkeeping, timers, signalling dispatch.
import { CHUNK_SIZE, HIGH_WATER, LOW_WATER, CONNECT_TIMEOUT, FINISH_TIMEOUT, DISCONNECT_GRACE, P2P_ATTEMPT_MS, P2P_MAX_ATTEMPTS, P2P_RETRY_DELAY, P2P_COOLDOWN_MS, RELAY_CHUNK, RELAY_WAIT_MS, isActive, asMessage, sleep, createRelayFile, uploadRelayChunk, deleteRelayFile, relayDownloadUrl } from './shared.js';
import { createId, safeFileName } from '../util.js';

export class FileTransferManagerBase {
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
}
