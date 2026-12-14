// RTC shared constants + relay HTTP helpers (split from legacy web/rtc.js).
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

export { CHUNK_SIZE, HIGH_WATER, LOW_WATER, CONNECT_TIMEOUT, FINISH_TIMEOUT, DISCONNECT_GRACE, P2P_ATTEMPT_MS, P2P_MAX_ATTEMPTS, P2P_RETRY_DELAY, P2P_COOLDOWN_MS, RELAY_CHUNK, RELAY_WAIT_MS, ACTIVE_STATUS, isActive, asMessage, sleep, relayJson, createRelayFile, uploadRelayChunk, deleteRelayFile, relayDownloadUrl };