// FileTransferManager sender/P2P path (retry + relay fallback + P2P send).
import { CHUNK_SIZE, HIGH_WATER, LOW_WATER, CONNECT_TIMEOUT, FINISH_TIMEOUT, DISCONNECT_GRACE, P2P_ATTEMPT_MS, P2P_MAX_ATTEMPTS, P2P_RETRY_DELAY, P2P_COOLDOWN_MS, RELAY_CHUNK, RELAY_WAIT_MS, isActive, asMessage, sleep, createRelayFile, uploadRelayChunk, deleteRelayFile, relayDownloadUrl } from './shared.js';
import { FileTransferManagerBase } from './base.js';

export class FileTransferManagerSender extends FileTransferManagerBase {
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
}
