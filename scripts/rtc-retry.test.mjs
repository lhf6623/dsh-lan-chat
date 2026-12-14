// 直连重试逻辑回归：不依赖真实浏览器。
import assert from 'node:assert/strict';

class FakeChannel {
  constructor() {
    this.readyState = 'connecting';
    this.bufferedAmount = 0;
    this.bufferedAmountLowThreshold = 0;
    this.onopen = null;
    this.onclose = null;
    this.onmessage = null;
    this.onerror = null;
    this.sent = [];
  }
  send(value) { this.sent.push(value); }
  close() { this.readyState = 'closed'; if (this.onclose) this.onclose(); }
  addEventListener() {}
  removeEventListener() {}
}

class FakePeerConnection {
  static instances = [];
  constructor() {
    this.connectionState = 'new';
    this.signalingState = 'stable';
    this.localDescription = null;
    this.remoteDescription = null;
    this.onicecandidate = null;
    this.ondatachannel = null;
    this.onconnectionstatechange = null;
    this.offers = [];
    this.answers = [];
    this.candidates = [];
    this.channel = null;
    FakePeerConnection.instances.push(this);
  }
  createDataChannel() { this.channel = new FakeChannel(); return this.channel; }
  async createOffer(options) {
    const offer = { type: 'offer', sdp: 'offer-' + (this.offers.length + 1), iceRestart: Boolean(options && options.iceRestart) };
    this.offers.push(offer);
    return offer;
  }
  async createAnswer() { const answer = { type: 'answer', sdp: 'answer' }; this.answers.push(answer); return answer; }
  async setLocalDescription(description) {
    this.localDescription = description;
    this.signalingState = description.type === 'offer' ? 'have-local-offer' : 'stable';
  }
  async setRemoteDescription(description) { this.remoteDescription = description; this.signalingState = 'stable'; }
  async addIceCandidate(candidate) { this.candidates.push(candidate); }
  close() { this.connectionState = 'closed'; }
  emit(state) { this.connectionState = state; if (this.onconnectionstatechange) this.onconnectionstatechange(); }
}

globalThis.RTCPeerConnection = FakePeerConnection;

const relayRequests = [];
globalThis.fetch = async (url, options) => {
  relayRequests.push({ url: String(url), method: (options && options.method) || 'GET' });
  return {
    ok: true,
    status: 200,
    json: async () => ({ ok: true, file: { id: 'relay-1', name: 'x', size: 4, mime: 'image/png' }, received: 4, complete: true }),
    async arrayBuffer() { return new ArrayBuffer(0); },
    body: null,
  };
};

const { FileTransferManager } = await import('../frontend/src/lib/rtc/index.js');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function makeSender(file) {
  const signals = [];
  const notices = [];
  const manager = new FileTransferManager({
    sendSignal: async (to, data) => { signals.push({ to, data }); },
    getSelfId: () => 'self-1',
    getSelfName: () => '我',
    getPeerName: () => '同事',
    getMaxFileBytes: () => 64 * 1024 * 1024,
    onNotice: (text) => notices.push(text),
    onError: (text) => notices.push(text),
  });
  const record = manager.createOffer(file, { id: 'peer-1', name: '乙' });
  return { manager, record, signals, notices };
}

const file = new File([new Uint8Array(8)], 'photo.png', { type: 'image/png' });

// 1. 发送端：首次失败 -> ICE 重启重试 -> 再失败才转中转。
{
  FakePeerConnection.instances.length = 0;
  const { manager, record, signals, notices } = makeSender(file);
  manager.handleSignal('peer-1', { type: 'file-accept', transferId: record.id });
  await sleep(30);
  const offers = signals.filter((entry) => entry.data.type === 'webrtc-offer');
  assert.equal(offers.length, 1, 'accept 后应发出 1 个 offer');
  assert.equal(offers[0].data.attempt, 0);
  assert.equal(offers[0].data.sdp.type, 'offer');
  const pc = FakePeerConnection.instances[0];
  assert.ok(pc, '应创建 PeerConnection');

  pc.emit('failed');
  await sleep(500);
  const retried = signals.filter((entry) => entry.data.type === 'webrtc-offer');
  assert.equal(retried.length, 2, '首次失败后应重发 offer');
  assert.equal(retried[1].data.attempt, 1);
  assert.equal(FakePeerConnection.instances.length, 2, '重试应新建一条 PeerConnection');
  assert.equal(pc.connectionState, 'closed', '旧连接应被关闭');
  assert.equal(FakePeerConnection.instances[1].offers.length, 1, '新连接应重新协商');
  assert.equal(record.transport, 'p2p', '重试期间不应转中转');
  assert.ok(notices.some((text) => text.includes('重试')), '应提示正在重试');

  FakePeerConnection.instances[1].emit('failed');
  await sleep(50);
  assert.equal(record.transport, 'relay', '第二次失败后应退回中转');
  assert.ok(relayRequests.some((entry) => entry.url === '/api/files' && entry.method === 'POST'), '应创建内存中转文件');

  // 同一对设备在冷却期内再发文件，应直接走中转，不再重试。
  const offerCount = signals.filter((entry) => entry.data.type === 'webrtc-offer').length;
  const second = manager.createOffer(file, { id: 'peer-1', name: '乙' });
  manager.handleSignal('peer-1', { type: 'file-accept', transferId: second.id });
  await sleep(50);
  assert.equal(second.transport, 'relay', '冷却期内应直接用中转');
  assert.equal(signals.filter((entry) => entry.data.type === 'webrtc-offer').length, offerCount, '冷却期内不应再发 offer');
}

// 2. 接收端：能接受同一 transferId 的重试 offer，并回对应 attempt 的 answer。
{
  FakePeerConnection.instances.length = 0;
  const signals = [];
  const manager = new FileTransferManager({
    sendSignal: async (to, data) => { signals.push({ to, data }); },
    getSelfId: () => 'self-2',
    getSelfName: () => '我',
    getPeerName: () => '同事',
    getMaxFileBytes: () => 64 * 1024 * 1024,
  });
  manager.receiveOffer('peer-1', 'ft-1', { name: 'photo.png', size: 8, mime: 'image/png' }, '甲');
  assert.equal(await manager.accept('ft-1'), true);

  manager.handleSignal('peer-1', { type: 'webrtc-offer', transferId: 'ft-1', attempt: 0, sdp: { type: 'offer', sdp: 'offer-0' } });
  await sleep(30);
  const pc = FakePeerConnection.instances[0];
  assert.equal(pc.remoteDescription.sdp, 'offer-0');
  assert.equal(pc.answers.length, 1);

  pc.emit('failed');
  manager.handleSignal('peer-1', { type: 'webrtc-offer', transferId: 'ft-1', attempt: 1, sdp: { type: 'offer', sdp: 'offer-1' } });
  await sleep(30);
  const retryNotice = signals.find((entry) => entry.data.type === 'p2p-retry');
  assert.ok(retryNotice, '接收端发现直连失败后应通知发送端重试');
  assert.equal(retryNotice.data.attempt, 0, '重试通知应带上当前 attempt');
  const retryPc = FakePeerConnection.instances[1];
  assert.ok(retryPc, '重试时应新建接收端连接');
  assert.equal(pc.connectionState, 'closed', '接收端旧连接应被关闭');
  assert.equal(retryPc.remoteDescription.sdp, 'offer-1', '重试 offer 应被接受');
  assert.equal(retryPc.answers.length, 1, '重试 offer 应回复 answer');
  const answers = signals.filter((entry) => entry.data.type === 'webrtc-answer');
  assert.equal(answers.length, 2);
  assert.equal(answers[1].data.attempt, 1);

  // 旧 attempt 的 ICT 候选不应被加入；新 attempt 的候选应被加入。
  manager.handleSignal('peer-1', { type: 'webrtc-ice', transferId: 'ft-1', attempt: 0, candidate: { candidate: 'candidate:old' } });
  await sleep(10);
  assert.equal(retryPc.candidates.some((candidate) => candidate.candidate === 'candidate:old'), false, '旧 attempt 的候选应丢弃');
  manager.handleSignal('peer-1', { type: 'webrtc-ice', transferId: 'ft-1', attempt: 1, candidate: { candidate: 'candidate:new' } });
  await sleep(10);
  assert.equal(retryPc.candidates.some((candidate) => candidate.candidate === 'candidate:new'), true, '新 attempt 的候选应加入');
}

// 3. 发送端收到接收端的重试通知后，应立即重发 offer（不必等到超时）。
{
  FakePeerConnection.instances.length = 0;
  const { manager, record, signals } = makeSender(file);
  manager.handleSignal('peer-1', { type: 'file-accept', transferId: record.id });
  await sleep(30);
  manager.handleSignal('peer-1', { type: 'p2p-retry', transferId: record.id });
  await sleep(500);
  const offers = signals.filter((entry) => entry.data.type === 'webrtc-offer');
  assert.equal(offers.length, 2, '收到重试通知后应补发 offer');
  assert.equal(offers[1].data.attempt, 1);
  assert.equal(record.transport, 'p2p');
  manager.handleSignal('peer-1', { type: 'p2p-retry', transferId: record.id, attempt: 0 });
  await sleep(500);
  assert.equal(record.transport, 'p2p', '上一轮迟到的重试通知不应触发中转');
}

console.log('rtc-retry: ok');
process.exit(0);
