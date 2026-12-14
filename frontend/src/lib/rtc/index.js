// FileTransferManager receiver path; re-exports the assembled class.
import { CHUNK_SIZE, HIGH_WATER, LOW_WATER, CONNECT_TIMEOUT, FINISH_TIMEOUT, DISCONNECT_GRACE, P2P_ATTEMPT_MS, P2P_MAX_ATTEMPTS, P2P_RETRY_DELAY, P2P_COOLDOWN_MS, RELAY_CHUNK, RELAY_WAIT_MS, isActive, asMessage, sleep, createRelayFile, uploadRelayChunk, deleteRelayFile, relayDownloadUrl } from './shared.js';
import { downloadBlob } from '../util.js';
import { FileTransferManagerSender } from './sender.js';

export class FileTransferManager extends FileTransferManagerSender {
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
